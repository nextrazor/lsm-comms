import { getDesktopBridge } from "./desktopBridge";

export interface WebBuildManifest {
  buildId: string;
  version: string;
  builtAt: string;
}
type WebUpdateStatus = "idle" | "checking" | "updating" | "deferred" | "loop_blocked";
export type WebUpdateReason = "version_changed" | "sw_activated" | "chunk_error" | null;
export interface WebUpdateState {
  status: WebUpdateStatus;
  currentBuildId: string;
  latestBuildId: string | null;
  latestVersion: string | null;
  latestBuiltAt: string | null;
  reason: WebUpdateReason;
  lastCheckedAt: number | null;
}
export interface WebAutoUpdaterStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export type WebAutoUpdaterTimerId = ReturnType<typeof globalThis.setTimeout>;
export type WebAutoUpdaterIntervalId = ReturnType<typeof globalThis.setInterval>;
export interface WebAutoUpdaterOptions {
  currentBuildId?: string;
  versionUrl?: string;
  pollIntervalMs?: number;
  initialCheckDelayMs?: number;
  minCheckGapMs?: number;
  reloadDelayMs?: number;
  reloadLoopCooldownMs?: number;
  isBusy?: () => boolean;
  onStateChange?: (state: WebUpdateState) => void;
  fetchImpl?: typeof fetch;
  clearCachesImpl?: () => Promise<number>;
  reloadImpl?: () => Promise<void> | void;
  storageImpl?: WebAutoUpdaterStorage | null;
  nowImpl?: () => number;
  setTimeoutImpl?: (callback: () => void, ms: number) => WebAutoUpdaterTimerId;
  clearTimeoutImpl?: (id: WebAutoUpdaterTimerId) => void;
  setIntervalImpl?: (callback: () => void, ms: number) => WebAutoUpdaterIntervalId;
  clearIntervalImpl?: (id: WebAutoUpdaterIntervalId) => void;
}

const RELOAD_GUARD_KEY = "lsm_web_updater_last_reload";
const CHUNK_ERROR_PATTERNS = [
  "failed to fetch dynamically imported module",
  "importing a module script failed",
  "loading chunk",
  "loading css chunk",
  "unable to preload css",
  "error loading dynamically imported module",
];

function getCurrentWebBuildId(): string {
  if (typeof __LSM_WEB_BUILD_ID__ === "string" && __LSM_WEB_BUILD_ID__.trim())
    return __LSM_WEB_BUILD_ID__.trim();
  const content =
    typeof document !== "undefined"
      ? document.querySelector('meta[name="lsm-web-build-id"]')?.getAttribute("content")?.trim()
      : undefined;
  return content || "dev";
}

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  const rec = typeof err === "object" ? (err as Record<string, unknown>) : null;
  const text =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? `${err.name} ${err.message}`
        : rec
          ? `${String(rec.name ?? "")} ${String(rec.message ?? "")} ${String(rec.reason ?? "")}`
          : "";
  const lower = text.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((p) => lower.includes(p));
}

async function clearAllWebCaches(): Promise<number> {
  let cleared = 0;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const controller = navigator.serviceWorker.controller;
      if (controller && typeof MessageChannel !== "undefined") {
        await new Promise<void>((resolve) => {
          const channel = new MessageChannel();
          const timer = setTimeout(resolve, 1500);
          channel.port1.onmessage = () => {
            clearTimeout(timer);
            resolve();
          };
          try {
            controller.postMessage({ type: "CLEAR_ALL_CACHES" }, [channel.port2]);
          } catch {
            clearTimeout(timer);
            resolve();
          }
        });
      }
    } catch {
      /* ignore */
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
        await reg.update().catch(() => {});
      }
    } catch {
      /* ignore */
    }
  }
  if (typeof caches !== "undefined") {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.map(async (key) => {
          if (await caches.delete(key)) cleared += 1;
        }),
      );
    } catch {
      /* ignore */
    }
  }
  return cleared;
}

async function defaultReload(): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop?.clearCacheAndReload) {
    try {
      await desktop.clearCacheAndReload();
      return;
    } catch {
      /* fallback */
    }
  }
  if (typeof window !== "undefined") window.location.reload();
}

function getDefaultStorage(): WebAutoUpdaterStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export class WebAutoUpdater {
  private readonly currentBuildId: string;
  private readonly versionUrl: string;
  private readonly pollIntervalMs: number;
  private readonly initialCheckDelayMs: number;
  private readonly minCheckGapMs: number;
  private readonly reloadDelayMs: number;
  private readonly reloadLoopCooldownMs: number;
  private readonly isBusy: () => boolean;
  private readonly onStateChange?: (state: WebUpdateState) => void;
  private readonly fetchImpl: typeof fetch;
  private readonly clearCachesImpl: () => Promise<number>;
  private readonly reloadImpl: () => Promise<void> | void;
  private readonly storageImpl: WebAutoUpdaterStorage | null;
  private readonly nowImpl: () => number;
  private readonly setTimeoutImpl: (callback: () => void, ms: number) => WebAutoUpdaterTimerId;
  private readonly clearTimeoutImpl: (id: WebAutoUpdaterTimerId) => void;
  private readonly setIntervalImpl: (callback: () => void, ms: number) => WebAutoUpdaterIntervalId;
  private readonly clearIntervalImpl: (id: WebAutoUpdaterIntervalId) => void;

  private state: WebUpdateState;
  private started = false;
  private checking = false;
  private applying = false;
  private lastCheckStartedAt = 0;
  private initialTimer: WebAutoUpdaterTimerId | null = null;
  private pollTimer: WebAutoUpdaterIntervalId | null = null;
  private reloadTimer: WebAutoUpdaterTimerId | null = null;
  private cleanups: Array<() => void> = [];

  constructor(options: WebAutoUpdaterOptions = {}) {
    this.currentBuildId = options.currentBuildId ?? getCurrentWebBuildId();
    this.versionUrl = options.versionUrl ?? "/version.json";
    this.pollIntervalMs = options.pollIntervalMs ?? 60_000;
    this.initialCheckDelayMs = options.initialCheckDelayMs ?? 4_000;
    this.minCheckGapMs = options.minCheckGapMs ?? 15_000;
    this.reloadDelayMs = options.reloadDelayMs ?? 1_200;
    this.reloadLoopCooldownMs = options.reloadLoopCooldownMs ?? 60_000;
    this.isBusy = options.isBusy ?? (() => false);
    this.onStateChange = options.onStateChange;
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.clearCachesImpl = options.clearCachesImpl ?? clearAllWebCaches;
    this.reloadImpl = options.reloadImpl ?? defaultReload;
    this.storageImpl =
      options.storageImpl === undefined ? getDefaultStorage() : options.storageImpl;
    this.nowImpl = options.nowImpl ?? (() => Date.now());
    this.setTimeoutImpl = options.setTimeoutImpl ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimeoutImpl = options.clearTimeoutImpl ?? ((id) => globalThis.clearTimeout(id));
    this.setIntervalImpl = options.setIntervalImpl ?? ((fn, ms) => globalThis.setInterval(fn, ms));
    this.clearIntervalImpl = options.clearIntervalImpl ?? ((id) => globalThis.clearInterval(id));
    this.state = {
      status: "idle",
      currentBuildId: this.currentBuildId,
      latestBuildId: null,
      latestVersion: null,
      latestBuiltAt: null,
      reason: null,
      lastCheckedAt: null,
    };
  }

  getState(): WebUpdateState {
    return { ...this.state };
  }
  private setState(patch: Partial<WebUpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.onStateChange?.(this.getState());
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.initialTimer = this.setTimeoutImpl(() => {
      this.initialTimer = null;
      void this.checkForUpdate({ force: true });
    }, this.initialCheckDelayMs);
    this.pollTimer = this.setIntervalImpl(() => {
      if (
        (typeof document !== "undefined" && document.hidden) ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      )
        return;
      void this.checkForUpdate();
    }, this.pollIntervalMs);

    if (typeof window !== "undefined") {
      const onVis = () => {
        if (typeof document !== "undefined" && !document.hidden) void this.checkForUpdate();
      };
      const onFocus = () => void this.checkForUpdate();
      const onOnline = () => void this.checkForUpdate({ force: true });
      const onPreloadErr = (ev: Event) => {
        ev.preventDefault?.();
        void this.handleChunkLoadError();
      };
      const onWinErr = (ev: ErrorEvent) => {
        if (isChunkLoadError(ev.error ?? ev.message)) void this.handleChunkLoadError();
      };
      const onRej = (ev: PromiseRejectionEvent) => {
        if (isChunkLoadError(ev.reason)) void this.handleChunkLoadError();
      };
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVis);
        this.cleanups.push(() => document.removeEventListener("visibilitychange", onVis));
      }
      window.addEventListener("focus", onFocus);
      window.addEventListener("online", onOnline);
      window.addEventListener("vite:preloadError", onPreloadErr);
      window.addEventListener("error", onWinErr);
      window.addEventListener("unhandledrejection", onRej);
      this.cleanups.push(() => {
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("online", onOnline);
        window.removeEventListener("vite:preloadError", onPreloadErr);
        window.removeEventListener("error", onWinErr);
        window.removeEventListener("unhandledrejection", onRej);
      });
    }

    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const onSwMsg = (ev: MessageEvent) => {
        const d = ev.data as { type?: string; buildId?: string } | null;
        if (
          d?.type === "LSM_SW_ACTIVATED" &&
          typeof d.buildId === "string" &&
          d.buildId &&
          d.buildId !== "__LSM_SW_BUILD_ID__" &&
          d.buildId !== this.currentBuildId
        ) {
          this.handleUpdateDetected(
            { buildId: d.buildId, version: "", builtAt: "" },
            "sw_activated",
          );
        }
      };
      const onCtrl = () => void this.checkForUpdate({ force: true, reason: "sw_activated" });
      navigator.serviceWorker.addEventListener("message", onSwMsg);
      navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
      this.cleanups.push(() => {
        navigator.serviceWorker.removeEventListener("message", onSwMsg);
        navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
      });
    }

    const desktopUnsub = getDesktopBridge()?.onSystemResumed?.(
      () => void this.checkForUpdate({ force: true }),
    );
    if (desktopUnsub) this.cleanups.push(desktopUnsub);
  }

  stop(): void {
    this.started = false;
    if (this.initialTimer !== null) {
      this.clearTimeoutImpl(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.pollTimer !== null) {
      this.clearIntervalImpl(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.reloadTimer !== null) {
      this.clearTimeoutImpl(this.reloadTimer);
      this.reloadTimer = null;
    }
    for (const cleanup of this.cleanups) {
      try {
        cleanup();
      } catch {
        /* ignore */
      }
    }
    this.cleanups = [];
  }

  async checkForUpdate(opts?: { force?: boolean; reason?: WebUpdateReason }): Promise<boolean> {
    if (this.checking || this.applying) return false;
    const now = this.nowImpl();
    if (!opts?.force && now - this.lastCheckStartedAt < this.minCheckGapMs) return false;
    this.checking = true;
    this.lastCheckStartedAt = now;
    if (this.state.status === "idle") this.setState({ status: "checking" });
    try {
      const res = await this.fetchImpl(
        `${this.versionUrl}${this.versionUrl.includes("?") ? "&" : "?"}t=${now}`,
        {
          method: "GET",
          cache: "no-store",
          headers: { "Cache-Control": "no-cache, no-store, must-revalidate", Pragma: "no-cache" },
        },
      );
      const manifest = res.ok ? ((await res.json()) as Partial<WebBuildManifest> | null) : null;
      const remoteBuildId = typeof manifest?.buildId === "string" ? manifest.buildId.trim() : "";
      if (!remoteBuildId) {
        if (this.state.status === "checking") this.setState({ status: "idle", lastCheckedAt: now });
        return false;
      }
      if (remoteBuildId !== this.currentBuildId) {
        this.handleUpdateDetected(
          {
            buildId: remoteBuildId,
            version: typeof manifest?.version === "string" ? manifest.version : "",
            builtAt: typeof manifest?.builtAt === "string" ? manifest.builtAt : "",
          },
          opts?.reason ?? "version_changed",
        );
        return true;
      }
      this.setState(
        this.state.status === "checking"
          ? { status: "idle", lastCheckedAt: now }
          : { lastCheckedAt: now },
      );
      return false;
    } catch {
      if (this.state.status === "checking") this.setState({ status: "idle", lastCheckedAt: now });
      return false;
    } finally {
      this.checking = false;
    }
  }

  private async handleChunkLoadError(): Promise<void> {
    const found = await this.checkForUpdate({ force: true, reason: "chunk_error" });
    if (!found && !this.applying && !this.isBusy()) {
      this.handleUpdateDetected(
        { buildId: `chunk-recovery-${this.currentBuildId}`, version: "", builtAt: "" },
        "chunk_error",
      );
    }
  }

  private isReloadBlockedByLoopGuard(targetBuildId: string): boolean {
    if (!this.storageImpl) return false;
    try {
      const raw = this.storageImpl.getItem(RELOAD_GUARD_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { buildId?: string; at?: number };
      return (
        parsed.buildId === targetBuildId &&
        typeof parsed.at === "number" &&
        this.nowImpl() - parsed.at < this.reloadLoopCooldownMs
      );
    } catch {
      return false;
    }
  }

  private recordReloadGuard(targetBuildId: string): void {
    try {
      this.storageImpl?.setItem(
        RELOAD_GUARD_KEY,
        JSON.stringify({ buildId: targetBuildId, at: this.nowImpl() }),
      );
    } catch {
      /* ignore */
    }
  }

  private handleUpdateDetected(manifest: WebBuildManifest, reason: WebUpdateReason): void {
    if (this.applying) return;
    const now = this.nowImpl();
    const meta = {
      latestBuildId: manifest.buildId,
      latestVersion: manifest.version || null,
      latestBuiltAt: manifest.builtAt || null,
      reason,
      lastCheckedAt: now,
    };
    if (this.isReloadBlockedByLoopGuard(manifest.buildId)) {
      this.setState({ status: "loop_blocked", ...meta });
      return;
    }
    if (this.isBusy()) {
      this.setState({ status: "deferred", ...meta });
      return;
    }
    this.setState({ status: "updating", ...meta });
    void this.applyUpdateNow({ immediate: reason === "chunk_error", bypassLoopGuard: false });
  }

  notifyBusyChanged(busy: boolean): void {
    if (busy) {
      if (this.reloadTimer !== null) {
        this.clearTimeoutImpl(this.reloadTimer);
        this.reloadTimer = null;
        this.applying = false;
        this.clearReloadGuard();
        if (this.state.status === "updating") {
          this.setState({ status: "deferred" });
        }
      }
      return;
    }
    if (!busy && this.state.status === "deferred" && !this.applying)
      void this.applyUpdateNow({ immediate: false, bypassLoopGuard: false });
  }

  private clearReloadGuard(): void {
    try {
      this.storageImpl?.removeItem(RELOAD_GUARD_KEY);
    } catch {
      /* ignore */
    }
  }

  async applyUpdateNow(opts?: {
    immediate?: boolean;
    bypassLoopGuard?: boolean;
    bypassBusy?: boolean;
  }): Promise<void> {
    if (this.applying) return;
    if (!opts?.bypassBusy && this.isBusy()) {
      this.setState({ status: "deferred" });
      return;
    }
    const targetBuildId = this.state.latestBuildId ?? `manual-${this.nowImpl()}`;
    if (!opts?.bypassLoopGuard && this.isReloadBlockedByLoopGuard(targetBuildId)) {
      this.setState({ status: "loop_blocked" });
      return;
    }
    this.applying = true;
    this.recordReloadGuard(targetBuildId);
    this.setState({ status: "updating" });
    const run = async () => {
      if (!opts?.bypassBusy && this.isBusy()) {
        this.applying = false;
        this.clearReloadGuard();
        this.setState({ status: "deferred" });
        return;
      }
      try {
        await this.clearCachesImpl();
      } catch {
        /* ignore */
      }
      if (!opts?.bypassBusy && this.isBusy()) {
        this.applying = false;
        this.clearReloadGuard();
        this.setState({ status: "deferred" });
        return;
      }
      await this.reloadImpl();
    };
    const delay = opts?.immediate ? 0 : this.reloadDelayMs;
    if (delay <= 0) {
      await run();
      return;
    }
    await new Promise<void>((resolve) => {
      this.reloadTimer = this.setTimeoutImpl(() => {
        this.reloadTimer = null;
        void run().finally(resolve);
      }, delay);
    });
  }
}

export function createWebAutoUpdater(options?: WebAutoUpdaterOptions): WebAutoUpdater {
  return new WebAutoUpdater(options);
}

let sharedBusy = false;
let sharedUpdater: WebAutoUpdater | null = null;
const sharedStateListeners = new Set<(state: WebUpdateState) => void>();

export function setWebAutoUpdaterBusy(busy: boolean): void {
  sharedBusy = Boolean(busy);
  sharedUpdater?.notifyBusyChanged(sharedBusy);
}

export function getSharedWebAutoUpdater(): WebAutoUpdater {
  if (!sharedUpdater) {
    sharedUpdater = createWebAutoUpdater({
      isBusy: () => sharedBusy,
      onStateChange: (next) => {
        for (const fn of sharedStateListeners) {
          try {
            fn(next);
          } catch {
            /* ignore */
          }
        }
      },
    });
  }
  return sharedUpdater;
}

export function subscribeWebAutoUpdater(listener: (state: WebUpdateState) => void): () => void {
  sharedStateListeners.add(listener);
  listener(getSharedWebAutoUpdater().getState());
  return () => {
    sharedStateListeners.delete(listener);
  };
}
