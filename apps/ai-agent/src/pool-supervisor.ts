import { type ChildProcess, fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  AgentPoolEventDTO,
  AgentPoolMode,
  AgentPoolStatusDTO,
  AgentSessionRequestedWebhook,
  AgentWebhookPayload,
  AgentWorkerMeetingDTO,
  AgentWorkerStatusDTO,
  AiAgentRuntimeConfigDTO,
  MeetingCatchUpResponseDTO,
  ScaleAgentPoolInput,
} from "@lsm/shared/agent";
import {
  getCachedPlushkinConfig,
  getLastConfigSyncTimestamp,
  getPlushkinConfig,
  invalidatePlushkinConfigCache,
} from "./config-client.js";
import { setBoundedMapEntry } from "./lib/http-client.js";
import {
  createWorkerRuntime,
  type SupervisorToWorkerMsg,
  type WorkerRuntime,
  type WorkerToSupervisorMsg,
} from "./worker.js";

interface ManagedWorker {
  workerId: string;
  inProcess: boolean;
  child: ChildProcess | null;
  pid: number | null;
  status: AgentWorkerStatusDTO["status"];
  activeSessions: number;
  activePostProcessJobs: number;
  memoryRssMb: number;
  uptimeSec: number;
  totalHandledSessions: number;
  meetings: AgentWorkerMeetingDTO[];
  startedAt: number;
  lastBusyAt: number;
  readyResolve?: () => void;
  readyPromise: Promise<void>;
  isConnected: () => boolean;
  sendMsg: (msg: SupervisorToWorkerMsg) => void;
}
interface PoolPolicy {
  poolMode: AgentPoolMode;
  minWorkers: number;
  maxWorkers: number;
  desiredWorkers: number;
  maxSessionsPerWorker: number;
  scaleUpUtilizationPct: number;
  scaleDownIdleSec: number;
  maxConcurrentPostProcess: number;
}
interface PendingRpc {
  workerId: string;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  fallback?: unknown;
  hasFallback: boolean;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(n)));
const rssMb = () => Math.round(process.memoryUsage().rss / (1024 * 1024));

function resolveWorkerEntry(): { scriptPath: string; isTs: boolean } {
  const isTs = (import.meta.filename ?? "").endsWith(".ts");
  const dir = import.meta.dirname;
  const cands = isTs
    ? [
        path.resolve(dir, "worker.ts"),
        path.resolve(dir, "../src/worker.ts"),
        path.resolve(dir, "worker.js"),
      ]
    : [path.resolve(dir, "worker.js"), path.resolve(dir, "../dist/worker.js")];
  return { scriptPath: cands.find((p) => existsSync(p)) ?? cands[0]!, isTs };
}

export class PlushkinPoolSupervisor {
  private workers = new Map<string, ManagedWorker>();
  private worker0Runtime: WorkerRuntime | null = null;
  private sessionToWorker = new Map<string, string>();
  private meetingToWorker = new Map<string, string>();
  private meetingToLastSession = new Map<string, string>();
  private conversationToWorker = new Map<string, string>();
  private pendingRpcs = new Map<string, PendingRpc>();
  private events: AgentPoolEventDTO[] = [];
  private workerSeq = 0;
  private lastPushedConfigTs = 0;
  private isShuttingDown = false;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileInFlight: Promise<void> | null = null;
  private reconcilePending = false;
  private reconcilePendingForce = false;
  private crashTimestamps: number[] = [];
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDesiredOverride: number | null = null;
  private postProcessQueue: AgentWebhookPayload[] = [];
  private policy: PoolPolicy = {
    poolMode: "auto",
    minWorkers: 1,
    maxWorkers: 6,
    desiredWorkers: 1,
    maxSessionsPerWorker: 3,
    scaleUpUtilizationPct: 70,
    scaleDownIdleSec: 120,
    maxConcurrentPostProcess: 2,
  };

  public async start(): Promise<void> {
    this.isShuttingDown = false;
    await this.syncPolicyFromConfig(true);
    this.ensureInProcessWorker0();
    const target =
      this.policy.poolMode === "manual"
        ? clamp(this.policy.desiredWorkers, this.policy.minWorkers, this.policy.maxWorkers)
        : this.policy.minWorkers;
    if (target > 1) await Promise.all(Array.from({ length: target - 1 }, () => this.spawnWorker()));
    this.reconcileTimer = setInterval(() => void this.reconcilePool(), 5_000);
    this.reconcileTimer.unref?.();
  }

  public stop(): void {
    this.isShuttingDown = true;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.failPendingRpcs(() => true, "Pool supervisor shutting down");
    for (const w of this.workers.values()) {
      if (w.inProcess) void this.worker0Runtime?.shutdown();
      else if (w.child) {
        try {
          w.child.send({ type: "shutdown" } satisfies SupervisorToWorkerMsg);
        } catch {
          w.child.kill();
        }
      }
    }
    this.workers.clear();
    this.worker0Runtime = null;
  }

  public async stopAndDrain(timeoutMs = 2_500): Promise<void> {
    const exits = Array.from(this.workers.values())
      .filter((w) => w.child)
      .map(
        (w) =>
          new Promise<void>((res) => {
            if (!w.child || w.child.exitCode !== null || w.child.killed) return res();
            w.child.once("exit", () => res());
          }),
      );
    const w0Shutdown = this.worker0Runtime?.shutdown() ?? Promise.resolve();
    this.stop();
    await Promise.race([
      Promise.allSettled([w0Shutdown, ...exits]),
      new Promise<void>((r) => setTimeout(r, timeoutMs).unref?.()),
    ]);
  }

  private failPendingRpcs(pred: (p: PendingRpc) => boolean, reason: string) {
    for (const [reqId, p] of this.pendingRpcs) {
      if (!pred(p)) continue;
      clearTimeout(p.timer);
      this.pendingRpcs.delete(reqId);
      p.hasFallback ? p.resolve(p.fallback) : p.reject(new Error(reason));
    }
  }

  private sendRpc<T>(
    worker: ManagedWorker,
    buildMsg: (reqId: string) => SupervisorToWorkerMsg,
    timeoutMs: number,
    ...fallbackArg: [] | [T]
  ): Promise<T> {
    const hasFallback = fallbackArg.length > 0;
    const fallback = fallbackArg[0];
    const reqId = randomBytes(6).toString("hex");
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(reqId);
        hasFallback
          ? resolve(fallback as T)
          : reject(new Error(`Timeout waiting for ${worker.workerId}`));
      }, timeoutMs);
      timer.unref?.();
      this.pendingRpcs.set(reqId, {
        workerId: worker.workerId,
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
        fallback,
        hasFallback,
      });
      try {
        worker.sendMsg(buildMsg(reqId));
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpcs.delete(reqId);
        hasFallback
          ? resolve(fallback as T)
          : reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private recordEvent(
    action: AgentPoolEventDTO["action"],
    fromWorkers: number,
    toWorkers: number,
    reason: string,
  ): void {
    this.events.unshift({
      timestamp: new Date().toISOString(),
      action,
      fromWorkers,
      toWorkers,
      reason,
    });
    if (this.events.length > 40) this.events.length = 40;
  }

  private pushConfigToChildren(cfg: AiAgentRuntimeConfigDTO): void {
    for (const w of this.workers.values())
      if (!w.inProcess && w.isConnected()) w.sendMsg({ type: "reload_config", config: cfg });
  }

  public async syncPolicyFromConfig(forceRefresh = false): Promise<AiAgentRuntimeConfigDTO> {
    const cfg = await getPlushkinConfig(forceRefresh);
    const syncTs = getLastConfigSyncTimestamp();
    if (syncTs > this.lastPushedConfigTs) {
      this.lastPushedConfigTs = syncTs;
      this.pushConfigToChildren(cfg);
    }
    const minW = clamp(Number(cfg.poolMinWorkers || 1), 1, 16);
    const maxW = Math.max(minW, clamp(Number(cfg.poolMaxWorkers || 6), 1, 32));
    this.policy = {
      poolMode: cfg.poolMode === "manual" ? "manual" : "auto",
      minWorkers: minW,
      maxWorkers: maxW,
      desiredWorkers: clamp(
        this.manualDesiredOverride ?? Number(cfg.poolDesiredWorkers || minW),
        minW,
        maxW,
      ),
      maxSessionsPerWorker: clamp(Number(cfg.poolMaxSessionsPerWorker || 3), 1, 20),
      scaleUpUtilizationPct: clamp(Number(cfg.poolScaleUpUtilizationPct || 70), 30, 100),
      scaleDownIdleSec: clamp(Number(cfg.poolScaleDownIdleSec || 120), 15, 3600),
      maxConcurrentPostProcess: clamp(Number(cfg.poolMaxConcurrentPostProcess || 2), 1, 8),
    };
    return cfg;
  }

  private handleWorkerMessage(m: ManagedWorker, msg: WorkerToSupervisorMsg): void {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "ready") {
      m.pid = msg.pid;
      m.status = m.activeSessions >= this.policy.maxSessionsPerWorker ? "busy" : "ready";
      m.readyResolve?.();
      const cached = getCachedPlushkinConfig();
      if (!m.inProcess && cached && m.isConnected())
        m.sendMsg({ type: "reload_config", config: cached });
    } else if (msg.type === "session_ack" || msg.type === "catch_up_res") {
      const p = this.pendingRpcs.get(msg.reqId);
      if (!p) return;
      clearTimeout(p.timer);
      this.pendingRpcs.delete(msg.reqId);
      if (msg.type === "session_ack")
        msg.ok ? p.resolve(undefined) : p.reject(new Error(msg.error || "Worker rejected session"));
      else p.resolve(msg.ok && msg.data ? msg.data : null);
    } else if (msg.type === "stats") {
      Object.assign(m, {
        pid: msg.pid,
        activeSessions: msg.activeSessions,
        activePostProcessJobs: msg.activePostProcessJobs,
        memoryRssMb: msg.memoryRssMb,
        uptimeSec: msg.uptimeSec,
        totalHandledSessions: msg.totalHandledSessions,
        meetings: msg.meetings,
      });
      if (msg.activeSessions > 0 || msg.activePostProcessJobs > 0) m.lastBusyAt = Date.now();
      m.status = msg.draining
        ? "draining"
        : msg.activeSessions >= this.policy.maxSessionsPerWorker
          ? "busy"
          : "ready";
      this.drainPostProcessQueue();
    }
  }

  private ensureInProcessWorker0(): ManagedWorker {
    const existing = this.workers.get("plushkin-1");
    if (existing) return existing;
    if (this.workerSeq < 1) this.workerSeq = 1;
    const now = Date.now();
    const m: ManagedWorker = {
      workerId: "plushkin-1",
      inProcess: true,
      child: null,
      pid: process.pid,
      status: "ready",
      activeSessions: 0,
      activePostProcessJobs: 0,
      memoryRssMb: rssMb(),
      uptimeSec: Math.round(process.uptime()),
      totalHandledSessions: 0,
      meetings: [],
      startedAt: now,
      lastBusyAt: now,
      readyPromise: Promise.resolve(),
      isConnected: () => !this.isShuttingDown,
      sendMsg: (msg) => {
        void this.worker0Runtime!.handleMessage(msg).catch((err) =>
          console.error("[plushkin-1] runtime error:", err),
        );
      },
    };
    this.worker0Runtime = createWorkerRuntime({
      workerId: "plushkin-1",
      emit: (msg) => this.handleWorkerMessage(m, msg),
    });
    this.workers.set("plushkin-1", m);
    return m;
  }

  private async spawnWorker(): Promise<ManagedWorker> {
    if (!this.workers.has("plushkin-1")) return this.ensureInProcessWorker0();
    const workerId = `plushkin-${++this.workerSeq}`;
    const { scriptPath, isTs } = resolveWorkerEntry();
    const execArgv = [
      ...(isTs ? process.execArgv.filter((a) => !a.startsWith("--max-old-space-size")) : []),
      "--max-old-space-size=256",
    ];
    let readyResolve!: () => void;
    const readyPromise = new Promise<void>((r) => {
      readyResolve = r;
    });
    const child = fork(scriptPath, [], {
      execArgv,
      env: { ...process.env, PLUSHKIN_WORKER_ID: workerId },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const now = Date.now();
    const m: ManagedWorker = {
      workerId,
      inProcess: false,
      child,
      pid: child.pid ?? null,
      status: "starting",
      activeSessions: 0,
      activePostProcessJobs: 0,
      memoryRssMb: 0,
      uptimeSec: 0,
      totalHandledSessions: 0,
      meetings: [],
      startedAt: now,
      lastBusyAt: now,
      readyResolve,
      readyPromise,
      isConnected: () => child.connected,
      sendMsg: (msg) => child.send(msg),
    };
    this.workers.set(workerId, m);
    child.on("message", (msg: WorkerToSupervisorMsg) => this.handleWorkerMessage(m, msg));
    child.on("exit", (code) => {
      const wasDraining = m.status === "draining";
      this.workers.delete(workerId);
      this.failPendingRpcs(
        (p) => p.workerId === workerId,
        `Worker ${workerId} exited (code=${code ?? "null"})`,
      );
      for (const map of [this.sessionToWorker, this.meetingToWorker, this.conversationToWorker])
        for (const [k, wid] of map) if (wid === workerId) map.delete(k);
      if (!this.isShuttingDown && !wasDraining) {
        const ts = Date.now();
        this.crashTimestamps = this.crashTimestamps.filter((t) => ts - t < 60_000).concat(ts);
        const cnt = this.crashTimestamps.length;
        const delay =
          (cnt >= 5 ? 10_000 : Math.min(8_000, 400 * 2 ** (cnt - 1))) +
          Math.floor(Math.random() * 400);
        this.recordEvent(
          "worker_restart",
          this.workers.size + 1,
          this.workers.size,
          `Воркер ${workerId} завершился неожиданно (code=${code ?? "null"}), восстановление через ${Math.round(delay / 100) / 10}с (сбоев за мин: ${cnt})`,
        );
        if (!this.restartTimer) {
          this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            void this.reconcilePool();
          }, delay);
          this.restartTimer.unref?.();
        }
      }
    });
    await Promise.race([m.readyPromise, new Promise<void>((r) => setTimeout(r, 6_000))]);
    return m;
  }

  private getActive = () =>
    Array.from(this.workers.values()).filter((w) => w.status !== "draining");
  private getPostJobs = () =>
    Array.from(this.workers.values()).reduce((acc, w) => acc + w.activePostProcessJobs, 0);
  private liveWorker = (wid?: string) => {
    const w = wid ? this.workers.get(wid) : null;
    return w?.isConnected() ? w : null;
  };
  private pickLeastLoaded = () =>
    this.getActive()
      .filter((w) => w.isConnected())
      .sort(
        (a, b) =>
          a.activeSessions - b.activeSessions || a.activePostProcessJobs - b.activePostProcessJobs,
      )[0] ?? null;

  private drainWorkers(
    candidates: ManagedWorker[],
    count: number,
    action: AgentPoolEventDTO["action"],
    reason: string,
  ): number {
    let drained = 0;
    for (const w of candidates
      .filter((c) => !c.inProcess && c.status !== "draining")
      .sort((a, b) => a.activeSessions - b.activeSessions)) {
      if (drained >= count) break;
      w.status = "draining";
      if (w.isConnected()) w.sendMsg({ type: "drain" } satisfies SupervisorToWorkerMsg);
      drained++;
    }
    if (drained > 0)
      this.recordEvent(action, candidates.length, Math.max(0, candidates.length - drained), reason);
    return drained;
  }

  private async scaleWorkersTo(
    active: ManagedWorker[],
    target: number,
    action: AgentPoolEventDTO["action"],
    upReason: string,
    downReason = upReason,
  ): Promise<void> {
    if (target > active.length) {
      this.recordEvent(action, active.length, target, upReason);
      for (let i = 0; i < target - active.length; i++) await this.spawnWorker();
    } else if (target < active.length)
      this.drainWorkers(active, active.length - target, action, downReason);
  }

  private drainPostProcessQueue(): void {
    while (
      this.postProcessQueue.length > 0 &&
      this.getPostJobs() < this.policy.maxConcurrentPostProcess
    ) {
      const next = this.postProcessQueue.shift()!;
      const target = this.pickLeastLoaded();
      if (!target) {
        this.postProcessQueue.unshift(next);
        break;
      }
      target.activePostProcessJobs++;
      target.sendMsg({
        type: "webhook_event",
        payload: next,
        knownSessionId:
          "meetingId" in next && next.meetingId
            ? (this.meetingToLastSession.get(next.meetingId) ?? null)
            : null,
      } satisfies SupervisorToWorkerMsg);
    }
  }

  public async dispatchSessionRequested(
    payload: AgentSessionRequestedWebhook,
  ): Promise<{ workerId: string; sessionId: string }> {
    await this.syncPolicyFromConfig(false);
    let target = this.getActive()
      .filter((w) => w.isConnected() && w.activeSessions < this.policy.maxSessionsPerWorker)
      .sort((a, b) => a.activeSessions - b.activeSessions)[0];
    if (!target) {
      const cur = this.getActive().length;
      if (cur < this.policy.maxWorkers) {
        this.recordEvent(
          "scale_up",
          cur,
          cur + 1,
          `Автомасштабирование: все воркеры заняты, поднимаем нового «Плюшкина» для встречи ${payload.meetingId.slice(0, 8)}`,
        );
        target = await this.spawnWorker();
      } else target = this.pickLeastLoaded() ?? (await this.spawnWorker());
    }
    target.activeSessions++;
    target.lastBusyAt = Date.now();
    if (target.activeSessions >= this.policy.maxSessionsPerWorker) target.status = "busy";
    setBoundedMapEntry(this.sessionToWorker, payload.sessionId, target.workerId, 500);
    setBoundedMapEntry(this.meetingToWorker, payload.meetingId, target.workerId, 500);
    setBoundedMapEntry(this.meetingToLastSession, payload.meetingId, payload.sessionId, 500);
    setBoundedMapEntry(this.conversationToWorker, payload.conversationId, target.workerId, 500);
    try {
      await this.sendRpc<void>(
        target,
        (reqId) => ({ type: "session_requested", reqId, payload }),
        10_000,
      );
    } catch (err) {
      target.activeSessions = Math.max(0, target.activeSessions - 1);
      if (target.status === "busy" && target.activeSessions < this.policy.maxSessionsPerWorker)
        target.status = "ready";
      if (this.sessionToWorker.get(payload.sessionId) === target.workerId)
        this.sessionToWorker.delete(payload.sessionId);
      if (this.meetingToWorker.get(payload.meetingId) === target.workerId)
        this.meetingToWorker.delete(payload.meetingId);
      throw err;
    }
    void this.reconcilePool();
    return { workerId: target.workerId, sessionId: payload.sessionId };
  }

  public dispatchEvent(payload: AgentWebhookPayload): void {
    if (payload.event === "recording.ready") {
      if (this.getPostJobs() >= this.policy.maxConcurrentPostProcess) {
        if (this.postProcessQueue.length < 100) this.postProcessQueue.push(payload);
        return;
      }
      const sticky = this.liveWorker(this.meetingToWorker.get(payload.meetingId));
      const target = (sticky?.status !== "draining" ? sticky : null) ?? this.pickLeastLoaded();
      if (target) {
        target.activePostProcessJobs++;
        target.sendMsg({
          type: "webhook_event",
          payload,
          knownSessionId: this.meetingToLastSession.get(payload.meetingId) ?? null,
        } satisfies SupervisorToWorkerMsg);
      } else if (this.postProcessQueue.length < 100) this.postProcessQueue.push(payload);
      return;
    }
    const sticky =
      payload.event === "chat.mention"
        ? this.liveWorker(this.conversationToWorker.get(payload.conversationId))
        : (("sessionId" in payload && payload.sessionId
            ? this.liveWorker(this.sessionToWorker.get(payload.sessionId))
            : null) ??
          ("meetingId" in payload && payload.meetingId
            ? this.liveWorker(this.meetingToWorker.get(payload.meetingId))
            : null));
    const target =
      (payload.event === "chat.mention" && sticky?.status === "draining" ? null : sticky) ??
      this.pickLeastLoaded();
    if (payload.event === "agent.session.terminated" && "sessionId" in payload)
      this.sessionToWorker.delete(payload.sessionId);
    if (payload.event === "call.ended" && "meetingId" in payload)
      this.meetingToWorker.delete(payload.meetingId);
    target?.sendMsg({ type: "webhook_event", payload } satisfies SupervisorToWorkerMsg);
  }

  public requestCatchUp(
    sessionId: string,
    params: { meetingId?: string; requesterName?: string; sinceMinutes?: number },
  ): Promise<MeetingCatchUpResponseDTO | null> {
    const w = this.liveWorker(this.sessionToWorker.get(sessionId));
    return w
      ? this.sendRpc<MeetingCatchUpResponseDTO | null>(
          w,
          (reqId) => ({ type: "catch_up", reqId, sessionId, ...params }),
          16_000,
          null,
        )
      : Promise.resolve(null);
  }

  public triggerHeartbeatNow(sessionId: string): boolean {
    const w = this.liveWorker(this.sessionToWorker.get(sessionId));
    if (!w) return false;
    w.sendMsg({ type: "heartbeat_now", sessionId } satisfies SupervisorToWorkerMsg);
    return true;
  }

  public async reconcilePool(forceConfigRefresh = false): Promise<void> {
    if (this.isShuttingDown) return;
    if (this.reconcileInFlight !== null) {
      this.reconcilePending = true;
      if (forceConfigRefresh) this.reconcilePendingForce = true;
      return this.reconcileInFlight;
    }
    const run = (async () => {
      let force = forceConfigRefresh;
      do {
        this.reconcilePending = false;
        this.reconcilePendingForce = false;
        await this.reconcilePoolOnce(force);
        force = this.reconcilePendingForce;
      } while (this.reconcilePending && !this.isShuttingDown);
    })();
    this.reconcileInFlight = run;
    try {
      await run;
    } finally {
      if (this.reconcileInFlight === run) this.reconcileInFlight = null;
    }
  }

  private async reconcilePoolOnce(forceConfigRefresh = false): Promise<void> {
    if (this.isShuttingDown) return;
    if (forceConfigRefresh) invalidatePlushkinConfigCache();
    await this.syncPolicyFromConfig(forceConfigRefresh);
    const active = this.getActive();
    const count = active.length;
    if (count < this.policy.minWorkers)
      return this.scaleWorkersTo(
        active,
        this.policy.minWorkers,
        "scale_up",
        `Поддержание минимума воркеров (minWorkers=${this.policy.minWorkers})`,
      );
    if (this.policy.poolMode === "manual") {
      const desired = clamp(
        this.policy.desiredWorkers,
        this.policy.minWorkers,
        this.policy.maxWorkers,
      );
      return this.scaleWorkersTo(
        active,
        desired,
        "manual_scale",
        `Ручное масштабирование до ${desired} воркеров`,
        `Ручное сжатие пула до ${desired} воркеров (активные встречи завершатся мягко)`,
      );
    }
    const totalSessions = active.reduce((acc, w) => acc + w.activeSessions, 0);
    const cap = Math.max(1, count * this.policy.maxSessionsPerWorker);
    const util = Math.round((totalSessions / cap) * 100);
    if (util >= this.policy.scaleUpUtilizationPct && count < this.policy.maxWorkers) {
      this.recordEvent(
        "scale_up",
        count,
        count + 1,
        `Загрузка ${util}% ≥ порога ${this.policy.scaleUpUtilizationPct}% (${totalSessions}/${cap} слотов)`,
      );
      await this.spawnWorker();
    } else if (count > this.policy.minWorkers) {
      const idle = active.find(
        (w) =>
          !w.inProcess &&
          !w.activeSessions &&
          !w.activePostProcessJobs &&
          Date.now() - w.lastBusyAt >= this.policy.scaleDownIdleSec * 1000,
      );
      if (
        idle &&
        Math.round(
          (totalSessions / Math.max(1, (count - 1) * this.policy.maxSessionsPerWorker)) * 100,
        ) < this.policy.scaleUpUtilizationPct
      ) {
        this.drainWorkers(
          [idle],
          1,
          "scale_down",
          `Воркер ${idle.workerId} простаивал ≥ ${this.policy.scaleDownIdleSec} сек — освобождена RAM`,
        );
      }
    }
  }

  public async handleScaleCommand(input: ScaleAgentPoolInput): Promise<AgentPoolStatusDTO> {
    await this.syncPolicyFromConfig(true);
    const active = this.getActive();
    const count = active.length;
    if (input.action === "drain_worker" && input.workerId) {
      const t = this.workers.get(input.workerId);
      if (t && !t.inProcess && t.status !== "draining")
        this.drainWorkers([t], 1, "drain", `Мягкий вывод воркера ${t.workerId} администратором`);
    } else if (input.action === "scale_up" && count < this.policy.maxWorkers) {
      const next = count + 1;
      if (this.policy.poolMode === "manual") {
        this.manualDesiredOverride = next;
        this.policy.desiredWorkers = next;
      }
      this.recordEvent("manual_scale", count, next, "Администратор добавил +1 воркера «Плюшкин»");
      await this.spawnWorker();
    } else if (input.action === "scale_down" && count > this.policy.minWorkers) {
      const next = count - 1;
      if (this.policy.poolMode === "manual") {
        this.manualDesiredOverride = next;
        this.policy.desiredWorkers = next;
      }
      const cand = active
        .filter((w) => !w.inProcess)
        .sort((a, b) => a.activeSessions - b.activeSessions)[0];
      if (cand)
        this.drainWorkers(
          [cand],
          1,
          "manual_scale",
          `Администратор уменьшил пул (-1 воркер: ${cand.workerId})`,
        );
    } else if (input.action === "set_desired" && typeof input.desiredWorkers === "number") {
      const target = clamp(input.desiredWorkers, this.policy.minWorkers, this.policy.maxWorkers);
      this.manualDesiredOverride = target;
      this.policy.desiredWorkers = target;
      await this.scaleWorkersTo(
        active,
        target,
        "manual_scale",
        `Задано целевое число воркеров: ${target}`,
      );
    }
    return this.getStatus();
  }

  public clearManualOverride() {
    this.manualDesiredOverride = null;
  }
  public getAllSessionsSnapshot = (): Array<AgentWorkerMeetingDTO & { workerId: string }> =>
    Array.from(this.workers.values()).flatMap((w) =>
      w.meetings.map((m) => ({ ...m, workerId: w.workerId })),
    );

  public getStatus(): AgentPoolStatusDTO {
    const now = Date.now();
    const supRssMb = rssMb();
    const w0 = this.workers.get("plushkin-1");
    const snap = w0 && this.worker0Runtime ? this.worker0Runtime.getStatsSnapshot() : null;
    if (w0 && snap) {
      Object.assign(w0, {
        pid: snap.pid,
        activeSessions: snap.activeSessions,
        activePostProcessJobs: snap.activePostProcessJobs,
        memoryRssMb: supRssMb,
        uptimeSec: snap.uptimeSec,
        totalHandledSessions: snap.totalHandledSessions,
        meetings: snap.meetings,
        status: snap.activeSessions >= this.policy.maxSessionsPerWorker ? "busy" : "ready",
      });
      if (snap.activeSessions > 0 || snap.activePostProcessJobs > 0) w0.lastBusyAt = now;
    }
    const workers: AgentWorkerStatusDTO[] = Array.from(this.workers.values()).map((w) => ({
      workerId: w.workerId,
      pid: w.pid,
      status: w.status,
      activeSessions: w.activeSessions,
      maxSessions: this.policy.maxSessionsPerWorker,
      memoryRssMb: w.inProcess ? supRssMb : w.memoryRssMb,
      uptimeSec: w.uptimeSec,
      idleSec:
        w.activeSessions || w.activePostProcessJobs
          ? 0
          : Math.max(0, Math.floor((now - w.lastBusyAt) / 1000)),
      totalHandledSessions: w.totalHandledSessions,
      meetings: w.meetings,
      startedAt: new Date(w.startedAt).toISOString(),
    }));
    const nonDraining = workers.filter((w) => w.status !== "draining");
    const totalActiveSessions = workers.reduce((acc, w) => acc + w.activeSessions, 0);
    const totalCapacity = Math.max(1, nonDraining.length * this.policy.maxSessionsPerWorker);
    const childRssMb = Array.from(this.workers.values())
      .filter((w) => !w.inProcess)
      .reduce((acc, w) => acc + w.memoryRssMb, 0);
    return {
      available: true,
      service: "lsm-plushkin-pool-supervisor",
      ...this.policy,
      activeWorkers: nonDraining.length,
      totalActiveSessions,
      totalCapacity,
      utilizationPct: Math.min(100, Math.round((totalActiveSessions / totalCapacity) * 100)),
      totalMemoryRssMb: supRssMb + childRssMb,
      activePostProcessJobs: this.getPostJobs(),
      workers,
      recentEvents: this.events.slice(0, 20),
    };
  }
}
