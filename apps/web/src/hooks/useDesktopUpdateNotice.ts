import type { ClientReleaseDTO } from "@lsm/shared/client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { api } from "../api";
import {
  isDesktopReleasePlatform,
  mapDesktopBridgePlatform,
  parseDesktopUpdaterState,
} from "../lib/clientDownloads";
import { type DesktopUpdaterStateSnapshot, getDesktopBridge } from "../lib/desktopBridge";
import { acquireSharedSocket } from "../lib/sharedSocket";

const LEGACY_POLL_INTERVAL_MS = 30 * 60 * 1000;

const ACTIVE_UPDATE_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
  "error",
]);

function triggerReleaseDownload(downloadUrl: string, fileName: string): void {
  if (typeof document === "undefined") return;
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

interface DesktopUpdateFullSnapshot {
  state: DesktopUpdaterStateSnapshot | null;
  release: DesktopUpdaterStateSnapshot["release"];
  updateAvailable: boolean;
  mandatory: boolean;
  dismissed: boolean;
  checking: boolean;
}

interface DesktopUpdateNavSnapshot {
  desktopUpdateVersion: string | null;
  desktopUpdateMandatory: boolean;
}

interface DesktopUpdateModalSnapshot {
  desktopUpdateState: DesktopUpdaterStateSnapshot | null;
  checkingDesktopUpdates: boolean;
}

export interface DesktopUpdateStore {
  getState: () => DesktopUpdaterStateSnapshot | null;
  setState: (next: DesktopUpdaterStateSnapshot | null) => void;
  setCheckingManual: (checking: boolean) => void;
  dismiss: () => void;
  subscribeFull: (listener: () => void) => () => void;
  getFullSnapshot: () => DesktopUpdateFullSnapshot;
  subscribeNav: (listener: () => void) => () => void;
  getNavSnapshot: () => DesktopUpdateNavSnapshot;
  subscribeModal: (listener: () => void) => () => void;
  getModalSnapshot: () => DesktopUpdateModalSnapshot;
}

function sameModalRelevantState(
  a: DesktopUpdaterStateSnapshot | null,
  b: DesktopUpdaterStateSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.status === b.status &&
    a.currentBuild === b.currentBuild &&
    a.errorMessage === b.errorMessage &&
    (a.release?.id ?? null) === (b.release?.id ?? null) &&
    (a.release?.version ?? null) === (b.release?.version ?? null)
  );
}

/**
 * Isolates high-frequency updater progress events (`percent`, `downloadedBytes`) so only
 * progress-aware subscribers (the floating banner) re-render during downloads while
 * `WorkspaceApp`, shell navigation, and modals stay completely idle.
 */
export function createDesktopUpdateStore(): DesktopUpdateStore {
  let state: DesktopUpdaterStateSnapshot | null = null;
  let checkingManual = false;
  let dismissedReleaseId: string | null = null;

  const fullListeners = new Set<() => void>();
  const navListeners = new Set<() => void>();
  const modalListeners = new Set<() => void>();

  let fullSnapshot: DesktopUpdateFullSnapshot = {
    state: null,
    release: null,
    updateAvailable: false,
    mandatory: false,
    dismissed: false,
    checking: false,
  };
  let navSnapshot: DesktopUpdateNavSnapshot = {
    desktopUpdateVersion: null,
    desktopUpdateMandatory: false,
  };
  let modalSnapshot: DesktopUpdateModalSnapshot = {
    desktopUpdateState: null,
    checkingDesktopUpdates: false,
  };

  const emit = (listeners: Set<() => void>) => {
    for (const listener of listeners) listener();
  };

  const recompute = () => {
    const release = state?.release ?? null;
    if (dismissedReleaseId && release?.id !== dismissedReleaseId) {
      dismissedReleaseId = null;
    }
    const mandatory = Boolean(state?.mandatory || release?.mandatory);
    const updateAvailable = Boolean(state && release && ACTIVE_UPDATE_STATUSES.has(state.status));
    const dismissed = Boolean(release && dismissedReleaseId === release.id);
    const checking = checkingManual || state?.status === "checking";
    const availableVersion = updateAvailable ? (release?.version ?? null) : null;

    fullSnapshot = {
      state,
      release,
      updateAvailable,
      mandatory,
      dismissed,
      checking,
    };
    emit(fullListeners);

    if (
      navSnapshot.desktopUpdateVersion !== availableVersion ||
      navSnapshot.desktopUpdateMandatory !== mandatory
    ) {
      navSnapshot = {
        desktopUpdateVersion: availableVersion,
        desktopUpdateMandatory: mandatory,
      };
      emit(navListeners);
    }

    if (
      modalSnapshot.checkingDesktopUpdates !== checking ||
      !sameModalRelevantState(modalSnapshot.desktopUpdateState, state)
    ) {
      modalSnapshot = {
        desktopUpdateState: state,
        checkingDesktopUpdates: checking,
      };
      emit(modalListeners);
    }
  };

  return {
    getState: () => state,
    setState: (next) => {
      state = next;
      recompute();
    },
    setCheckingManual: (checking) => {
      if (checkingManual === checking) return;
      checkingManual = checking;
      recompute();
    },
    dismiss: () => {
      const releaseId = state?.release?.id ?? null;
      if (!releaseId || dismissedReleaseId === releaseId) return;
      dismissedReleaseId = releaseId;
      recompute();
    },
    subscribeFull: (listener) => {
      fullListeners.add(listener);
      return () => {
        fullListeners.delete(listener);
      };
    },
    getFullSnapshot: () => fullSnapshot,
    subscribeNav: (listener) => {
      navListeners.add(listener);
      return () => {
        navListeners.delete(listener);
      };
    },
    getNavSnapshot: () => navSnapshot,
    subscribeModal: (listener) => {
      modalListeners.add(listener);
      return () => {
        modalListeners.delete(listener);
      };
    },
    getModalSnapshot: () => modalSnapshot,
  };
}

const sharedStore = createDesktopUpdateStore();

async function runLegacyCheck(): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge) return;
  const mappedPlatform = mapDesktopBridgePlatform(bridge.platform);
  if (!mappedPlatform) return;
  try {
    const res = await api.checkClientUpdate({
      platform: mappedPlatform,
      version: bridge.version,
      build: bridge.buildNumber,
      channel: "stable",
    });
    sharedStore.setState({
      status: res.updateAvailable && res.latest ? "available" : "up-to-date",
      platform: mappedPlatform,
      currentVersion: res.currentVersion || bridge.version,
      currentBuild: res.currentBuild ?? bridge.buildNumber,
      release:
        res.updateAvailable && res.latest
          ? {
              id: res.latest.id,
              platform: res.latest.platform,
              channel: res.latest.channel,
              version: res.latest.version,
              versionCode: res.latest.versionCode,
              minSupportedVersion: res.latest.minSupportedVersion,
              mandatory: res.latest.mandatory,
              releaseNotes: res.latest.releaseNotes,
              fileName: res.latest.fileName,
              sizeBytes: res.latest.sizeBytes,
              sha256: res.latest.sha256,
              downloadUrl: res.latest.downloadUrl,
              createdAt: res.latest.createdAt,
            }
          : null,
      mandatory: res.mandatory,
      percent: 0,
      errorMessage: null,
      lastCheckedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.debug("[desktop-update] legacy check failed:", err);
  }
}

function openDesktopUpdater(): void {
  const bridge = getDesktopBridge();
  if (bridge?.openUpdater) {
    bridge.openUpdater();
    return;
  }
  const release = sharedStore.getState()?.release ?? null;
  if (release?.downloadUrl) {
    triggerReleaseDownload(release.downloadUrl, release.fileName);
  }
}

function downloadDesktopUpdate(): void {
  const bridge = getDesktopBridge();
  if (bridge?.downloadUpdate) {
    void bridge.downloadUpdate().catch((err) => {
      console.debug("[desktop-update] downloadUpdate failed:", err);
    });
    return;
  }
  openDesktopUpdater();
}

function installDesktopUpdate(): void {
  const bridge = getDesktopBridge();
  if (bridge?.installUpdate) {
    void bridge.installUpdate().catch((err) => {
      console.debug("[desktop-update] installUpdate failed:", err);
    });
    return;
  }
  openDesktopUpdater();
}

function dismissDesktopUpdate(): void {
  sharedStore.dismiss();
}

async function checkDesktopUpdatesNow(): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge) return;
  const hasNativeUpdater = Boolean(bridge.onUpdaterState && bridge.getUpdaterState);
  sharedStore.setCheckingManual(true);
  try {
    if (hasNativeUpdater && bridge.checkForUpdates) {
      await bridge.checkForUpdates({ silent: false });
      if (bridge.getUpdaterState) {
        const parsed = parseDesktopUpdaterState(await bridge.getUpdaterState());
        if (parsed) sharedStore.setState(parsed);
      }
    } else {
      await runLegacyCheck();
    }
  } finally {
    sharedStore.setCheckingManual(false);
  }
}

function triggerCheckDesktopUpdates(): void {
  void checkDesktopUpdatesNow();
}

/**
 * Maintains the Electron updater bridge + Socket.IO release listener and returns ONLY
 * nav-rail props (`desktopUpdateVersion`, `desktopUpdateMandatory`, `onOpenDesktopUpdater`).
 * Does NOT re-render the caller on download progress ticks.
 */
export function useDesktopUpdateNav(token: string) {
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;

    if (bridge.onUpdaterState && bridge.getUpdaterState) {
      let active = true;
      const unsub = bridge.onUpdaterState((raw) => {
        if (!active) return;
        const parsed = parseDesktopUpdaterState(raw);
        if (parsed) sharedStore.setState(parsed);
      });
      void bridge
        .getUpdaterState()
        .then((raw) => {
          if (!active) return;
          const parsed = parseDesktopUpdaterState(raw);
          if (parsed) sharedStore.setState(parsed);
        })
        .catch((err) => {
          console.debug("[desktop-update] getUpdaterState failed:", err);
        });
      return () => {
        active = false;
        unsub();
      };
    }

    void runLegacyCheck();
    const timer = window.setInterval(() => {
      void runLegacyCheck();
    }, LEGACY_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge || !token) return;
    const { socket, release: releaseSocket } = acquireSharedSocket(token);
    const onReleasePublished = (payload: { release: ClientReleaseDTO }) => {
      if (!isDesktopReleasePlatform(payload.release.platform)) return;
      if (bridge.checkForUpdates) {
        void Promise.resolve(bridge.checkForUpdates({ silent: true })).catch((err) => {
          console.debug("[desktop-update] silent checkForUpdates failed:", err);
        });
      }
      if (!bridge.onUpdaterState || !bridge.getUpdaterState) {
        void runLegacyCheck();
      }
    };
    socket.on("app:release_published", onReleasePublished);
    return () => {
      socket.off("app:release_published", onReleasePublished);
      releaseSocket();
    };
  }, [token]);

  const nav = useSyncExternalStore(
    sharedStore.subscribeNav,
    sharedStore.getNavSnapshot,
    sharedStore.getNavSnapshot,
  );

  return useMemo(
    () => ({
      desktopUpdateVersion: nav.desktopUpdateVersion,
      desktopUpdateMandatory: nav.desktopUpdateMandatory,
      onOpenDesktopUpdater: openDesktopUpdater,
    }),
    [nav.desktopUpdateMandatory, nav.desktopUpdateVersion],
  );
}

/**
 * Subscribes to full Desktop updater state (including download progress) for the floating banner.
 */
export function useDesktopUpdateBannerProps() {
  const full = useSyncExternalStore(
    sharedStore.subscribeFull,
    sharedStore.getFullSnapshot,
    sharedStore.getFullSnapshot,
  );
  const isDesktop = Boolean(getDesktopBridge());
  if (!isDesktop || !full.state) return null;
  return {
    state: full.state,
    onOpenUpdater: openDesktopUpdater,
    onDownloadUpdate: downloadDesktopUpdate,
    onInstallUpdate: installDesktopUpdate,
    onDismiss: dismissDesktopUpdate,
    mandatory: full.mandatory,
    dismissed: full.dismissed,
  };
}

/**
 * Subscribes to status/release changes (ignoring download progress ticks) for `DownloadAppsModal`.
 */
export function useDesktopUpdateModalProps() {
  const modal = useSyncExternalStore(
    sharedStore.subscribeModal,
    sharedStore.getModalSnapshot,
    sharedStore.getModalSnapshot,
  );
  return {
    desktopUpdateState: modal.desktopUpdateState,
    onCheckDesktopUpdates: triggerCheckDesktopUpdates,
    checkingDesktopUpdates: modal.checkingDesktopUpdates,
    onOpenDesktopUpdater: openDesktopUpdater,
    onDownloadDesktopUpdate: downloadDesktopUpdate,
    onInstallDesktopUpdate: installDesktopUpdate,
  };
}
