import type { ClientReleaseDTO } from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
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

export interface DesktopUpdateNoticeResult {
  isDesktop: boolean;
  state: DesktopUpdaterStateSnapshot | null;
  updateAvailable: boolean;
  mandatory: boolean;
  release: DesktopUpdaterStateSnapshot["release"];
  dismissed: boolean;
  dismiss: () => void;
  openUpdater: () => void;
  checkNow: () => Promise<void>;
  checking: boolean;
  navProps: {
    desktopUpdateVersion: string | null;
    desktopUpdateMandatory: boolean;
    onOpenDesktopUpdater: () => void;
  };
  bannerProps: {
    state: DesktopUpdaterStateSnapshot;
    onOpenUpdater: () => void;
    onDownloadUpdate: () => void;
    onInstallUpdate: () => void;
    onDismiss: () => void;
    mandatory: boolean;
    dismissed: boolean;
  } | null;
  modalUpdateProps: {
    desktopUpdateState: DesktopUpdaterStateSnapshot | null;
    onCheckDesktopUpdates: () => void;
    checkingDesktopUpdates: boolean;
    onOpenDesktopUpdater: () => void;
  };
}

/**
 * Tracks Desktop updater state over the Electron preload bridge (with legacy API polling fallback)
 * and reacts immediately when admins publish new Desktop releases via Socket.IO.
 */
export function useDesktopUpdateNotice(
  input: string | { token: string; onOpenDownloadApps?: () => void },
): DesktopUpdateNoticeResult {
  const token = typeof input === "string" ? input : input.token;
  const onOpenDownloadApps = typeof input === "string" ? undefined : input.onOpenDownloadApps;
  const onOpenDownloadAppsRef = useRef(onOpenDownloadApps);
  onOpenDownloadAppsRef.current = onOpenDownloadApps;

  const desktop = getDesktopBridge();
  const isDesktop = Boolean(desktop);
  const hasNativeUpdater = Boolean(desktop?.onUpdaterState && desktop?.getUpdaterState);

  const [state, setState] = useState<DesktopUpdaterStateSnapshot | null>(null);
  const [checkingManual, setCheckingManual] = useState(false);
  const [dismissedReleaseId, setDismissedReleaseId] = useState<string | null>(null);

  const runLegacyCheck = useCallback(async (): Promise<void> => {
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
      setState({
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
  }, []);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;

    if (bridge.onUpdaterState && bridge.getUpdaterState) {
      let active = true;
      const unsub = bridge.onUpdaterState((raw) => {
        if (!active) return;
        const parsed = parseDesktopUpdaterState(raw);
        if (parsed) setState(parsed);
      });
      void bridge
        .getUpdaterState()
        .then((raw) => {
          if (!active) return;
          const parsed = parseDesktopUpdaterState(raw);
          if (parsed) setState(parsed);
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
  }, [runLegacyCheck]);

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
  }, [token, runLegacyCheck]);

  const release = state?.release ?? null;
  const releaseId = release?.id ?? null;

  useEffect(() => {
    if (dismissedReleaseId && releaseId !== dismissedReleaseId) {
      setDismissedReleaseId(null);
    }
  }, [dismissedReleaseId, releaseId]);

  const mandatory = Boolean(state?.mandatory || release?.mandatory);
  const updateAvailable = Boolean(state && release && ACTIVE_UPDATE_STATUSES.has(state.status));
  const dismissed = Boolean(release && dismissedReleaseId === release.id);

  const dismiss = useCallback(() => {
    if (release) {
      setDismissedReleaseId(release.id);
    }
  }, [release]);

  const openUpdater = useCallback(() => {
    const bridge = getDesktopBridge();
    if (bridge?.openUpdater) {
      bridge.openUpdater();
      return;
    }
    if (release?.downloadUrl) {
      triggerReleaseDownload(release.downloadUrl, release.fileName);
      return;
    }
    onOpenDownloadAppsRef.current?.();
  }, [release]);

  const downloadUpdate = useCallback(() => {
    const bridge = getDesktopBridge();
    if (bridge?.downloadUpdate) {
      void bridge.downloadUpdate().catch((err) => {
        console.debug("[desktop-update] downloadUpdate failed:", err);
      });
      return;
    }
    openUpdater();
  }, [openUpdater]);

  const installUpdate = useCallback(() => {
    const bridge = getDesktopBridge();
    if (bridge?.installUpdate) {
      void bridge.installUpdate().catch((err) => {
        console.debug("[desktop-update] installUpdate failed:", err);
      });
      return;
    }
    openUpdater();
  }, [openUpdater]);

  const checkNow = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setCheckingManual(true);
    try {
      if (hasNativeUpdater && bridge.checkForUpdates) {
        await bridge.checkForUpdates({ silent: false });
        if (bridge.getUpdaterState) {
          const parsed = parseDesktopUpdaterState(await bridge.getUpdaterState());
          if (parsed) setState(parsed);
        }
      } else {
        await runLegacyCheck();
      }
    } finally {
      setCheckingManual(false);
    }
  }, [hasNativeUpdater, runLegacyCheck]);

  const checking = checkingManual || state?.status === "checking";
  const availableVersion = updateAvailable ? (release?.version ?? null) : null;

  return {
    isDesktop,
    state,
    updateAvailable,
    mandatory,
    release,
    dismissed,
    dismiss,
    openUpdater,
    checkNow,
    checking,
    navProps: {
      desktopUpdateVersion: availableVersion,
      desktopUpdateMandatory: mandatory,
      onOpenDesktopUpdater: openUpdater,
    },
    bannerProps:
      isDesktop && state
        ? {
            state,
            onOpenUpdater: openUpdater,
            onDownloadUpdate: downloadUpdate,
            onInstallUpdate: installUpdate,
            onDismiss: dismiss,
            mandatory,
            dismissed,
          }
        : null,
    modalUpdateProps: {
      desktopUpdateState: state,
      onCheckDesktopUpdates: () => void checkNow(),
      checkingDesktopUpdates: checking,
      onOpenDesktopUpdater: openUpdater,
    },
  };
}
