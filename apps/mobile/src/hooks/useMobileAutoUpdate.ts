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
 * Downloads Android APK updates in the background without blocking the screen,
 * tracks percentage progress, and triggers install on tap (or after an active call ends).
 * On iOS (OS limitation: no direct APK/IPA background install), tapping opens the info modal.
 */
export function useMobileAutoUpdate(params: {
  serverUrl: string;
  release: ClientReleaseDTO | null;
  updateAvailable: boolean;
  isCallBusy: boolean;
  onOpenFallbackModal: () => void;
}) {
  const { serverUrl, release, updateAvailable, isCallBusy, onOpenFallbackModal } = params;
  const [state, setState] = useState<MobileBackgroundUpdateState>(INITIAL_STATE);
  const inFlightReleaseIdRef = useRef<string | null>(null);
  const isCallBusyRef = useRef(isCallBusy);
  isCallBusyRef.current = isCallBusy;

  const releaseId = updateAvailable && release ? release.id : null;

  const startDownload = useCallback(
    async (targetRelease: ClientReleaseDTO) => {
      if (Platform.OS !== "android") return;
      if (inFlightReleaseIdRef.current === targetRelease.id) return;
      inFlightReleaseIdRef.current = targetRelease.id;
      setState({
        phase: "downloading",
        releaseId: targetRelease.id,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: targetRelease.sizeBytes,
        downloadedPath: null,
        deferredInstall: false,
        errorMessage: null,
      });
      try {
        const res = await downloadMobileUpdate(serverUrl, targetRelease, (progress) => {
          setState((prev) =>
            prev.releaseId === targetRelease.id && prev.phase === "downloading"
              ? {
                  ...prev,
                  percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
                  downloadedBytes: progress.downloadedBytes,
                  totalBytes: progress.totalBytes || targetRelease.sizeBytes,
                }
              : prev,
          );
        });
        setState({
          phase: "ready",
          releaseId: targetRelease.id,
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
          prev.releaseId === targetRelease.id
            ? {
                ...prev,
                phase: "error",
                errorMessage: msg,
              }
            : prev,
        );
      } finally {
        if (inFlightReleaseIdRef.current === targetRelease.id) {
          inFlightReleaseIdRef.current = null;
        }
      }
    },
    [serverUrl],
  );

  // Auto-download on Android as soon as a new release is detected.
  useEffect(() => {
    if (!releaseId || !release) {
      setState(INITIAL_STATE);
      return;
    }
    if (Platform.OS !== "android") {
      setState({
        phase: "available",
        releaseId,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: release.sizeBytes,
        downloadedPath: null,
        deferredInstall: false,
        errorMessage: null,
      });
      return;
    }
    if (
      state.releaseId === releaseId &&
      (state.phase === "downloading" ||
        state.phase === "ready" ||
        state.phase === "permission_needed")
    ) {
      return;
    }
    void startDownload(release);
  }, [releaseId, release, startDownload, state.phase, state.releaseId]);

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

  // Resume install after returning from Android "Install unknown apps" settings.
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

  // Execute deferred install automatically once active call finishes.
  useEffect(() => {
    if (isCallBusy || !state.deferredInstall || !state.downloadedPath) return;
    void triggerInstall(state.downloadedPath);
  }, [isCallBusy, state.deferredInstall, state.downloadedPath, triggerInstall]);

  const handleBubblePress = useCallback(() => {
    if (!release) return;
    if (Platform.OS !== "android") {
      onOpenFallbackModal();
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
    if (state.phase === "available" || state.phase === "error") {
      void startDownload(release);
    }
  }, [
    onOpenFallbackModal,
    release,
    startDownload,
    state.downloadedPath,
    state.phase,
    triggerInstall,
  ]);

  return {
    state,
    handleBubblePress,
  };
}
