import {
  BackPriority,
  type BackStackManager,
  createBackStackManager,
  ROOT_BACK_SCOPE,
} from "@lsm/shared/client";

export { BackPriority };

export const BACK_SENTINEL_KEY = "__lsmBackSentinel";

interface HistoryLike {
  readonly state: unknown;
  pushState: (data: unknown, unused: string, url?: string | URL | null) => void;
  back: () => void;
}

export interface WebBackNavEnv {
  history: HistoryLike;
  getCurrentUrl: () => string;
  addPopStateListener: (fn: () => void) => () => void;
  schedule: (fn: () => void, delayMs: number) => () => void;
}

export interface WebBackHistoryController {
  setActive: (active: boolean) => void;
  isSentinelPushed: () => boolean;
  destroy: () => void;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

let controllerSeq = 0;

/**
 * Single-sentinel History API bridge for mobile browsers and installed PWAs.
 *
 * Keeps at most one synthetic history entry on top whenever any back-navigable
 * UI layer (modal, fullscreen call, chat/mail/meeting detail, drawer, or non-home tab)
 * is open. When the OS/browser back gesture fires `popstate`, the highest-priority
 * handler runs instead of leaving the app; once back at the root screen, the sentinel
 * is cleanly popped so a subsequent back gesture exits normally.
 */
export function createWebBackHistoryController(
  manager: BackStackManager,
  env: WebBackNavEnv,
  options?: { cleanupDelayMs?: number },
): WebBackHistoryController {
  const token = `lsm-back-${++controllerSeq}`;
  const cleanupDelayMs = options?.cleanupDelayMs ?? 50;
  let active = false;
  let sentinelPushed = false;
  let ignoringPopCount = 0;
  let pendingPostDispatchCancel: (() => void) | null = null;
  let pendingCleanupCancel: (() => void) | null = null;
  let destroyed = false;

  const isOurSentinel = (state: unknown): boolean =>
    isPlainRecord(state) && state[BACK_SENTINEL_KEY] === token;

  const cancelCleanup = () => {
    if (pendingCleanupCancel) {
      pendingCleanupCancel();
      pendingCleanupCancel = null;
    }
  };

  const cancelPostDispatch = () => {
    if (pendingPostDispatchCancel) {
      pendingPostDispatchCancel();
      pendingPostDispatchCancel = null;
    }
  };

  const ensureSentinel = () => {
    cancelCleanup();
    if (sentinelPushed && isOurSentinel(env.history.state)) return;
    const base = isPlainRecord(env.history.state) ? { ...env.history.state } : {};
    base[BACK_SENTINEL_KEY] = token;
    try {
      env.history.pushState(base, "", env.getCurrentUrl());
      sentinelPushed = true;
    } catch {
      sentinelPushed = false;
    }
  };

  const scheduleCleanup = () => {
    if (!sentinelPushed || pendingCleanupCancel) return;
    pendingCleanupCancel = env.schedule(() => {
      pendingCleanupCancel = null;
      if (destroyed) return;
      if (active && manager.hasHandlers(ROOT_BACK_SCOPE)) return;
      if (!sentinelPushed) return;
      if (isOurSentinel(env.history.state)) {
        sentinelPushed = false;
        ignoringPopCount += 1;
        env.history.back();
      } else {
        sentinelPushed = false;
      }
    }, cleanupDelayMs);
  };

  const sync = () => {
    if (destroyed || pendingPostDispatchCancel) return;
    if (active && manager.hasHandlers(ROOT_BACK_SCOPE)) {
      ensureSentinel();
    } else if (sentinelPushed) {
      scheduleCleanup();
    }
  };

  const handlePopState = () => {
    if (destroyed) return;
    if (ignoringPopCount > 0) {
      ignoringPopCount -= 1;
      return;
    }
    sentinelPushed = isOurSentinel(env.history.state);
    if (!active) return;

    const handled = manager.dispatch(ROOT_BACK_SCOPE);
    if (!handled) return;

    cancelCleanup();
    cancelPostDispatch();
    pendingPostDispatchCancel = env.schedule(() => {
      pendingPostDispatchCancel = null;
      if (destroyed) return;
      if (active && manager.hasHandlers(ROOT_BACK_SCOPE)) {
        ensureSentinel();
      }
    }, 0);
  };

  const unsubManager = manager.subscribe(sync);
  const unsubPop = env.addPopStateListener(handlePopState);

  return {
    setActive(nextActive) {
      if (destroyed || active === nextActive) return;
      active = nextActive;
      sync();
    },
    isSentinelPushed: () => sentinelPushed,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelCleanup();
      cancelPostDispatch();
      unsubManager();
      unsubPop();
    },
  };
}

export const webBackManager = createBackStackManager();

export function createBrowserBackNavEnv(): WebBackNavEnv {
  return {
    history: window.history,
    getCurrentUrl: () =>
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    addPopStateListener: (fn) => {
      window.addEventListener("popstate", fn);
      return () => window.removeEventListener("popstate", fn);
    },
    schedule: (fn, delayMs) => {
      const id = window.setTimeout(fn, delayMs);
      return () => window.clearTimeout(id);
    },
  };
}
