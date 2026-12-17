import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import type { ClientReleaseDTO } from "../types";
import {
  canInstallPackages,
  downloadMobileUpdate,
  installMobileApk,
  openInstallPermissionSettings,
} from "../updater";

type MobileBackgroundUpdatePhase =
  | "idle"
  | "available"
  | "downloading"
  | "ready"
  | "permission_needed"
  | "error";

export interface MobileBackgroundUpdateState {
  phase: MobileBackgroundUpdatePhase;
  releaseId: string | null;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  downloadedPath: string | null;
  deferredInstall: boolean;
  errorMessage: string | null;
}

const INITIAL_STATE: MobileBackgroundUpdateState = {
  phase: "idle",
  releaseId: null,
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  downloadedPath: null,
  deferredInstall: false,
  errorMessage: null,
};

/**
 * Staged mobile updater state machine:
 * 1. Available: waits in "available" so the floating pill is shown (user can inspect changelog).
 * 2. Downloading: triggered by download button on pill or changelog modal; runs in background.
 * 3. Ready: shows circular restart button; tapping installs APK (or defers until active call ends).
 * On iOS (OS limitation: no direct APK/IPA background install), opens the info modal instead.
 */
export function useMobileAutoUpdate(params: {
  serverUrl: string;
  release: ClientReleaseDTO | null;
  updateAvailable: boolean;
  isCallBusy: boolean;
  onOpenChangelogModal: () => void;
}) {
  const { serverUrl, release, updateAvailable, isCallBusy, onOpenChangelogModal } = params;
  const [state, setState] = useState<MobileBackgroundUpdateState>(INITIAL_STATE);
  const inFlightReleaseIdRef = useRef<string | null>(null);
  const isCallBusyRef = useRef(isCallBusy);
  isCallBusyRef.current = isCallBusy;

  const releaseId = updateAvailable && release ? release.id : null;

  useEffect(() => {
    if (!releaseId || !release) {
      setState(INITIAL_STATE);
      return;
    }
    setState((prev) => {
      if (prev.releaseId === releaseId && prev.phase !== "idle") return prev;
      return {
        phase: "available",
        releaseId,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: release.sizeBytes,
        downloadedPath: null,
        deferredInstall: false,
        errorMessage: null,
      };
    });
  }, [releaseId, release]);

  const startDownload = useCallback(async () => {
    if (!release) return;
    if (Platform.OS !== "android") {
      onOpenChangelogModal();
      return;
    }
    if (inFlightReleaseIdRef.current === release.id) return;
    inFlightReleaseIdRef.current = release.id;
    setState({
      phase: "downloading",
      releaseId: release.id,
      percent: 0,
      downloadedBytes: 0,
      totalBytes: release.sizeBytes,
      downloadedPath: null,
      deferredInstall: false,
      errorMessage: null,
    });
    try {
      const res = await downloadMobileUpdate(serverUrl, release, (progress) => {
        setState((prev) =>
          prev.releaseId === release.id && prev.phase === "downloading"
            ? {
                ...prev,
                percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
                downloadedBytes: progress.downloadedBytes,
                totalBytes: progress.totalBytes || release.sizeBytes,
              }
            : prev,
        );
      });
      setState({
        phase: "ready",
        releaseId: release.id,
        percent: 100,
        downloadedBytes: res.sizeBytes,
        totalBytes: res.sizeBytes,
        downloadedPath: res.filePath,
        deferredInstall: false,
        errorMessage: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось скачать обновление";
      setState((prev) =>
        prev.releaseId === release.id
          ? {
              ...prev,
              phase: "error",
              errorMessage: msg,
            }
          : prev,
      );
    } finally {
      if (inFlightReleaseIdRef.current === release.id) {
        inFlightReleaseIdRef.current = null;
      }
    }
  }, [onOpenChangelogModal, release, serverUrl]);

  const triggerInstall = useCallback(async (filePath: string) => {
    if (isCallBusyRef.current) {
      setState((prev) => ({ ...prev, deferredInstall: true }));
      return;
    }
    try {
      const allowed = await canInstallPackages();
      if (!allowed) {
        setState((prev) => ({ ...prev, phase: "permission_needed", deferredInstall: false }));
        await openInstallPermissionSettings();
        return;
      }
      setState((prev) => ({ ...prev, phase: "ready", deferredInstall: false, errorMessage: null }));
      await installMobileApk(filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось запустить установку";
      if (msg.includes("INSTALL_PERMISSION_REQUIRED")) {
        setState((prev) => ({ ...prev, phase: "permission_needed", deferredInstall: false }));
        await openInstallPermissionSettings().catch(() => {});
        return;
      }
      setState((prev) => ({ ...prev, phase: "error", errorMessage: msg }));
    }
  }, []);

  useEffect(() => {
    if (state.phase !== "permission_needed" || !state.downloadedPath) return;
    const path = state.downloadedPath;
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      void canInstallPackages().then((ok) => {
        if (ok) void triggerInstall(path);
      });
    });
    return () => sub.remove();
  }, [state.phase, state.downloadedPath, triggerInstall]);

  useEffect(() => {
    if (isCallBusy || !state.deferredInstall || !state.downloadedPath) return;
    void triggerInstall(state.downloadedPath);
  }, [isCallBusy, state.deferredInstall, state.downloadedPath, triggerInstall]);

  const handleInstallPress = useCallback(() => {
    if (Platform.OS !== "android") {
      onOpenChangelogModal();
      return;
    }
    if (state.phase === "ready" && state.downloadedPath) {
      void triggerInstall(state.downloadedPath);
      return;
    }
    if (state.phase === "permission_needed") {
      void openInstallPermissionSettings().catch(() => {});
      return;
    }
    if (state.phase === "error") {
      void startDownload();
    }
  }, [onOpenChangelogModal, startDownload, state.downloadedPath, state.phase, triggerInstall]);

  return {
    state,
    startDownload,
    handleInstallPress,
  };
}
