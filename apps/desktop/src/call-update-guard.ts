export interface PowerSaveBlockerLike {
  start(type: "prevent-display-sleep"): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
}

export interface DesktopCallUpdateGuardDeps {
  powerSaveBlocker: PowerSaveBlockerLike;
  onClearIdleCacheTimer: () => void;
  onDisableBackgroundThrottling: () => void;
  onCallActiveChanged: (active: boolean) => void;
  onClearCacheAndReload: () => Promise<void>;
}

/**
 * Coordinates Electron active-call state with display sleep prevention and update/reload deferral,
 * guaranteeing cache reloads and pending updates wait until active meetings finish.
 */
export function createDesktopCallUpdateGuard(deps: DesktopCallUpdateGuardDeps) {
  let callActive = false;
  let pendingCacheReload = false;
  let powerSaveId: number | null = null;

  const isCallActive = (): boolean => callActive;

  function setCallActive(active: boolean): void {
    callActive = active;
    if (active) {
      deps.onClearIdleCacheTimer();
      if (powerSaveId === null || !deps.powerSaveBlocker.isStarted(powerSaveId)) {
        powerSaveId = deps.powerSaveBlocker.start("prevent-display-sleep");
      }
    } else if (powerSaveId !== null) {
      if (deps.powerSaveBlocker.isStarted(powerSaveId)) {
        deps.powerSaveBlocker.stop(powerSaveId);
      }
      powerSaveId = null;
    }
    deps.onDisableBackgroundThrottling();
    deps.onCallActiveChanged(active);
    if (!active && pendingCacheReload) {
      pendingCacheReload = false;
      void deps.onClearCacheAndReload();
    }
  }

  async function requestCacheReload(
    immediateReload?: () => Promise<void>,
  ): Promise<{ ok: true; deferred?: boolean }> {
    if (callActive) {
      pendingCacheReload = true;
      return { ok: true, deferred: true };
    }
    pendingCacheReload = false;
    await (immediateReload ? immediateReload() : deps.onClearCacheAndReload());
    return { ok: true };
  }

  return {
    isCallActive,
    setCallActive,
    requestCacheReload,
    hasPendingCacheReload: () => pendingCacheReload,
  };
}
