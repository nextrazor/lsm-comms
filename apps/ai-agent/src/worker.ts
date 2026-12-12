import type {
  AgentFloorUpdateWebhook,
  AgentSessionRequestedWebhook,
  AgentWebhookPayload,
  AgentWorkerMeetingDTO,
  AiAgentRuntimeConfigDTO,
  MeetingCatchUpResponseDTO,
} from "@lsm/shared/agent";
import {
  getPlushkinConfig,
  invalidatePlushkinConfigCache,
  loadAiAgentEnv,
  setPlushkinConfigSnapshot,
} from "./config-client.js";
import { setBoundedMapEntry } from "./lib/http-client.js";
import { disposeRtcIfLoaded } from "./livekit-publisher.js";
import { SessionPriorityQueue } from "./priority-queue.js";
import {
  fastPathFloorBargeIn,
  generateSessionCatchUp,
  getActiveSessionsSnapshot,
  handleCallEnded,
  handleChatMention,
  handleFloorUpdated,
  handleModeChanged,
  handleSessionRequested,
  handleSessionTerminated,
  handleTranscriptBatch,
  handleTranscriptUtterance,
  shutdownAllSessions,
  triggerManualHeartbeatForSession,
} from "./session-manager.js";
import { processRecordingReadyWebhook } from "./stt/postprocess.js";

export type SupervisorToWorkerMsg =
  | { type: "session_requested"; reqId: string; payload: AgentSessionRequestedWebhook }
  | { type: "webhook_event"; payload: AgentWebhookPayload; knownSessionId?: string | null }
  | { type: "heartbeat_now"; sessionId: string }
  | {
      type: "catch_up";
      reqId: string;
      sessionId: string;
      meetingId?: string;
      requesterName?: string;
      sinceMinutes?: number;
    }
  | { type: "reload_config"; config?: AiAgentRuntimeConfigDTO }
  | { type: "drain" }
  | { type: "shutdown" };

export type WorkerToSupervisorMsg =
  | { type: "ready"; workerId: string; pid: number }
  | { type: "session_ack"; reqId: string; ok: boolean; error?: string }
  | {
      type: "catch_up_res";
      reqId: string;
      ok: boolean;
      data?: MeetingCatchUpResponseDTO;
      error?: string;
    }
  | {
      type: "stats";
      workerId: string;
      pid: number;
      draining: boolean;
      activeSessions: number;
      activePostProcessJobs: number;
      memoryRssMb: number;
      uptimeSec: number;
      totalHandledSessions: number;
      meetings: AgentWorkerMeetingDTO[];
    };

export type WorkerStatsMsg = Extract<WorkerToSupervisorMsg, { type: "stats" }>;

export interface WorkerRuntime {
  handleMessage: (msg: SupervisorToWorkerMsg) => Promise<void>;
  getStatsSnapshot: () => WorkerStatsMsg;
  reportStats: () => void;
  shutdown: () => Promise<void>;
}

export function createWorkerRuntime(opts: {
  workerId: string;
  emit: (msg: WorkerToSupervisorMsg) => void;
  onDrainEmpty?: () => void;
}): WorkerRuntime {
  const { workerId, emit } = opts;
  let totalHandledSessions = 0;
  let startingSessions = 0;
  let activePostProcessJobs = 0;
  let isDraining = false;
  let shuttingDown = false;
  const queue = new SessionPriorityQueue();
  const pendingFloors = new Map<string, AgentFloorUpdateWebhook & { bargeInHandled?: boolean }>();
  const meetingToSession = new Map<string, string>();

  const getStatsSnapshot = (): WorkerStatsMsg => {
    const meetings: AgentWorkerMeetingDTO[] = getActiveSessionsSnapshot().map((s) => ({
      sessionId: s.sessionId,
      meetingId: s.meetingId,
      mode: s.mode,
      status: s.status,
      utterances: s.utterances,
      heartbeatTick: s.heartbeatTick,
      toolCallsCount: s.toolCallsCount,
    }));
    return {
      type: "stats",
      workerId,
      pid: process.pid,
      draining: isDraining,
      activeSessions: meetings.length + startingSessions,
      activePostProcessJobs,
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      uptimeSec: Math.round(process.uptime()),
      totalHandledSessions,
      meetings,
    };
  };

  const reportStats = () => {
    const s = getStatsSnapshot();
    emit(s);
    if (isDraining && !s.meetings.length && !startingSessions && !activePostProcessJobs)
      opts.onDrainEmpty?.();
  };
  const statsTimer = setInterval(reportStats, 2_000);
  statsTimer.unref?.();

  function enqueueFloorUpdate(p: AgentFloorUpdateWebhook) {
    const fastHandled = p.bargeIn ? fastPathFloorBargeIn(p) : false;
    const prev = pendingFloors.get(p.sessionId);
    pendingFloors.set(
      p.sessionId,
      prev
        ? {
            ...p,
            bargeIn: prev.bargeIn || p.bargeIn,
            bargeInBy: p.bargeIn ? p.bargeInBy : prev.bargeInBy,
            force: Boolean(prev.force || p.force),
            bargeInHandled: fastHandled || Boolean(prev.bargeInHandled && !p.bargeIn),
          }
        : { ...p, bargeInHandled: fastHandled },
    );
    return queue.enqueue(
      p.sessionId,
      0,
      async () => {
        const latest = pendingFloors.get(p.sessionId);
        pendingFloors.delete(p.sessionId);
        if (latest) await handleFloorUpdated(latest);
      },
      { coalesceKey: "floor" },
    );
  }

  async function dispatchWebhook(p: AgentWebhookPayload, knownSessionId?: string | null) {
    switch (p.event) {
      case "transcript.utterance": {
        const direct = p.priority === "direct" || Boolean(p.utterance?.wakeWordDetected);
        return queue.enqueue(
          p.sessionId,
          direct ? 1 : 2,
          () => handleTranscriptUtterance(p),
          direct ? undefined : { maxPendingForPriority: 30 },
        );
      }
      case "transcript.utterance_batch":
        return queue.enqueue(p.sessionId, 2, () => handleTranscriptBatch(p), {
          maxPendingForPriority: 15,
        });
      case "room.floor_updated":
        return enqueueFloorUpdate(p);
      case "agent.mode.changed":
        return queue.enqueue(p.sessionId, 0, () => handleModeChanged(p));
      case "agent.session.terminated":
        pendingFloors.delete(p.sessionId);
        await queue.enqueue(p.sessionId, 0, () => handleSessionTerminated(p));
        return reportStats();
      case "call.ended": {
        const sid = meetingToSession.get(p.meetingId);
        meetingToSession.delete(p.meetingId);
        if (sid) {
          pendingFloors.delete(sid);
          await queue.enqueue(sid, 0, () => handleCallEnded(p));
        } else {
          await queue.waitIdleAll();
          await handleCallEnded(p);
        }
        return reportStats();
      }
      case "recording.ready":
        activePostProcessJobs++;
        reportStats();
        void processRecordingReadyWebhook(p, knownSessionId)
          .catch((err) => console.error(`[${workerId}] recording.ready failed:`, err))
          .finally(() => {
            activePostProcessJobs = Math.max(0, activePostProcessJobs - 1);
            reportStats();
          });
        return;
      case "chat.mention":
        void handleChatMention(p).catch((err) =>
          console.error(`[${workerId}] chat.mention failed:`, err),
        );
    }
  }

  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(statsTimer);
    pendingFloors.clear();
    await shutdownAllSessions().catch(() => {});
  }

  async function handleMessage(msg: SupervisorToWorkerMsg) {
    switch (msg.type) {
      case "session_requested":
        totalHandledSessions++;
        startingSessions++;
        setBoundedMapEntry(meetingToSession, msg.payload.meetingId, msg.payload.sessionId, 500);
        try {
          await queue.enqueue(msg.payload.sessionId, 0, () =>
            handleSessionRequested(msg.payload).then(() => {}),
          );
          emit({ type: "session_ack", reqId: msg.reqId, ok: true });
          reportStats();
        } catch (err) {
          emit({
            type: "session_ack",
            reqId: msg.reqId,
            ok: false,
            error: err instanceof Error ? err.message : "Worker dispatch error",
          });
        } finally {
          startingSessions = Math.max(0, startingSessions - 1);
        }
        break;
      case "webhook_event":
        await dispatchWebhook(msg.payload, msg.knownSessionId);
        break;
      case "heartbeat_now":
        await queue.enqueue(msg.sessionId, 2, async () => {
          triggerManualHeartbeatForSession(msg.sessionId);
        });
        break;
      case "catch_up":
        void generateSessionCatchUp(msg.sessionId, {
          requesterName: msg.requesterName,
          sinceMinutes: msg.sinceMinutes,
        })
          .then((data) =>
            emit(
              data
                ? { type: "catch_up_res", reqId: msg.reqId, ok: true, data }
                : { type: "catch_up_res", reqId: msg.reqId, ok: false, error: "Session not found" },
            ),
          )
          .catch((err) =>
            emit({
              type: "catch_up_res",
              reqId: msg.reqId,
              ok: false,
              error: err instanceof Error ? err.message : "Catch-up generation failed",
            }),
          );
        break;
      case "reload_config":
        if (msg.config) setPlushkinConfigSnapshot(msg.config);
        else {
          invalidatePlushkinConfigCache();
          void getPlushkinConfig(true);
        }
        break;
      case "drain":
        isDraining = true;
        reportStats();
        break;
      case "shutdown":
        await shutdown();
        break;
    }
  }
  return { handleMessage, getStatsSnapshot, reportStats, shutdown };
}

if (process.env.PLUSHKIN_WORKER_ID) {
  loadAiAgentEnv(import.meta.dirname);
  const workerId = process.env.PLUSHKIN_WORKER_ID;
  const send = (msg: WorkerToSupervisorMsg) => {
    if (typeof process.send === "function") process.send(msg);
  };
  let exiting = false;
  const exitChild = async () => {
    if (!exiting) {
      exiting = true;
      setTimeout(() => process.exit(0), 4_000).unref?.();
      await runtime.shutdown();
      await disposeRtcIfLoaded();
      process.exit(0);
    }
  };
  const runtime = createWorkerRuntime({
    workerId,
    emit: send,
    onDrainEmpty: () => void exitChild(),
  });
  process.on("message", (msg: SupervisorToWorkerMsg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "shutdown") void exitChild();
    else
      void runtime
        .handleMessage(msg)
        .catch((err) => console.error(`[${workerId}] IPC message error:`, err));
  });
  for (const sig of ["disconnect", "SIGTERM", "SIGINT"] as const)
    process.on(sig, () => void exitChild());
  send({ type: "ready", workerId, pid: process.pid });
  runtime.reportStats();
}
