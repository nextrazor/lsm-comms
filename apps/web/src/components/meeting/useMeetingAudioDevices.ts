import { ConnectionState, type Room, Track } from "livekit-client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { isLocalAudioTrackHealthy } from "../../lib/livekitResilience";
import {
  detectNewlyConnectedHeadset,
  isMobileAudioEnvironment,
  partitionMediaDevices,
  resolveAudioDeviceSelection,
} from "../../lib/mediaDevices";
import {
  type PreJoinMediaConfig,
  saveMediaConfig,
  updateActiveCallRecoveryMediaConfig,
} from "../../lib/mediaPrefs";
import { type MediaDevicesState, useMediaDevicesList } from "../../lib/mediaStudio";
import type { PushToastFn } from "./meetingTypes";

const DEVICE_RECONCILE_DELAYS_MS = [350, 1100, 2400] as const;

export function useResolvedPreJoinAudioDevices(
  config: PreJoinMediaConfig,
  setConfig: Dispatch<SetStateAction<PreJoinMediaConfig>>,
): MediaDevicesState & { isMobileEnv: boolean; effectiveMicId: string } {
  const devices = useMediaDevicesList();
  const isMobileEnv = isMobileAudioEnvironment();
  const resolvedIn = resolveAudioDeviceSelection({
    devices: devices.audioInputs,
    preferredDeviceId: config.audioInputDeviceId,
    preferredDeviceLabel: config.audioInputDeviceLabel,
    autoPreferHeadset: isMobileEnv,
  });
  const resolvedOut = resolveAudioDeviceSelection({
    devices: devices.audioOutputs,
    preferredDeviceId: config.audioOutputDeviceId,
    preferredDeviceLabel: config.audioOutputDeviceLabel,
    autoPreferHeadset: isMobileEnv,
  });
  useEffect(() => {
    if (
      (resolvedIn.reboundDeviceId && resolvedIn.deviceId) ||
      (resolvedOut.reboundDeviceId && resolvedOut.deviceId)
    ) {
      setConfig((p) => ({
        ...p,
        ...(resolvedIn.reboundDeviceId && resolvedIn.deviceId
          ? {
              audioInputDeviceId: resolvedIn.deviceId,
              audioInputDeviceLabel: resolvedIn.label || p.audioInputDeviceLabel,
            }
          : {}),
        ...(resolvedOut.reboundDeviceId && resolvedOut.deviceId
          ? {
              audioOutputDeviceId: resolvedOut.deviceId,
              audioOutputDeviceLabel: resolvedOut.label || p.audioOutputDeviceLabel,
            }
          : {}),
      }));
    }
  }, [
    resolvedIn.deviceId,
    resolvedIn.label,
    resolvedIn.reboundDeviceId,
    resolvedOut.deviceId,
    resolvedOut.label,
    resolvedOut.reboundDeviceId,
    setConfig,
  ]);
  return { ...devices, isMobileEnv, effectiveMicId: resolvedIn.deviceId };
}

export interface ResolvedMeetingAudioTargets {
  inputDeviceId: string;
  inputLabel: string;
  inputAutoHeadset: boolean;
  outputDeviceId: string;
  outputLabel: string;
  outputAutoHeadset: boolean;
  waitingForPreferredInput: boolean;
}

export function buildDeviceConfigPatch(
  prev: PreJoinMediaConfig,
  kind: "audioinput" | "audiooutput" | "videoinput",
  deviceId: string,
  devices: readonly MediaDeviceInfo[],
): PreJoinMediaConfig {
  const matched = deviceId ? devices.find((d) => d.deviceId === deviceId) : undefined;
  const label = deviceId ? matched?.label?.trim() || "" : "";
  if (kind === "audioinput") {
    return {
      ...prev,
      audioInputDeviceId: deviceId,
      audioInputDeviceLabel: label || (deviceId ? prev.audioInputDeviceLabel || "" : ""),
    };
  }
  if (kind === "audiooutput") {
    return {
      ...prev,
      audioOutputDeviceId: deviceId,
      audioOutputDeviceLabel: label || (deviceId ? prev.audioOutputDeviceLabel || "" : ""),
    };
  }
  return {
    ...prev,
    videoInputDeviceId: deviceId,
    videoInputDeviceLabel: label || (deviceId ? prev.videoInputDeviceLabel || "" : ""),
  };
}

export function useMeetingAudioDevices(opts: {
  room: Room;
  mediaConfigRef: MutableRefObject<PreJoinMediaConfig>;
  setMediaConfig: (next: PreJoinMediaConfig) => void;
  leavingRef: MutableRefObject<boolean>;
  desiredMicRef: MutableRefObject<boolean>;
  micRecoveryNeededRef: MutableRefObject<boolean>;
  syncDesiredMediaTracksRef: MutableRefObject<
    ((reason: "device-change" | "foreground") => Promise<void>) | null
  >;
  applyExternalSinkId?: (deviceId: string) => void;
  pushToast: PushToastFn;
}) {
  const {
    room,
    mediaConfigRef,
    setMediaConfig,
    leavingRef,
    desiredMicRef,
    micRecoveryNeededRef,
    syncDesiredMediaTracksRef,
    applyExternalSinkId,
    pushToast,
  } = opts;

  const prevAudioInputsRef = useRef<MediaDeviceInfo[]>([]);
  const prevAudioOutputsRef = useRef<MediaDeviceInfo[]>([]);
  const lastAppliedInputIdRef = useRef<string>("");
  const lastAppliedOutputIdRef = useRef<string>("");
  const lastHeadsetToastRef = useRef<string>("");

  const resolveAudioTargets = useCallback(
    async (optsArg?: { allowHotPlugHeadset?: boolean }): Promise<ResolvedMeetingAudioTargets> => {
      const cfg = mediaConfigRef.current;
      const mobileEnv = isMobileAudioEnvironment();
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
        return {
          inputDeviceId: cfg.audioInputDeviceId || "",
          inputLabel: cfg.audioInputDeviceLabel || "",
          inputAutoHeadset: false,
          outputDeviceId: cfg.audioOutputDeviceId || "",
          outputLabel: cfg.audioOutputDeviceLabel || "",
          outputAutoHeadset: false,
          waitingForPreferredInput: false,
        };
      }

      let rawList: MediaDeviceInfo[] = [];
      try {
        rawList = await navigator.mediaDevices.enumerateDevices();
      } catch {
        return {
          inputDeviceId: cfg.audioInputDeviceId || "",
          inputLabel: cfg.audioInputDeviceLabel || "",
          inputAutoHeadset: false,
          outputDeviceId: cfg.audioOutputDeviceId || "",
          outputLabel: cfg.audioOutputDeviceLabel || "",
          outputAutoHeadset: false,
          waitingForPreferredInput: false,
        };
      }

      const partitioned = partitionMediaDevices(rawList);
      const hotPluggedIn = optsArg?.allowHotPlugHeadset
        ? detectNewlyConnectedHeadset(prevAudioInputsRef.current, partitioned.audioInputs)
        : null;
      const hotPluggedOut = optsArg?.allowHotPlugHeadset
        ? detectNewlyConnectedHeadset(prevAudioOutputsRef.current, partitioned.audioOutputs)
        : null;

      prevAudioInputsRef.current = partitioned.audioInputs;
      prevAudioOutputsRef.current = partitioned.audioOutputs;

      const resolvedIn = resolveAudioDeviceSelection({
        devices: partitioned.audioInputs,
        preferredDeviceId: cfg.audioInputDeviceId,
        preferredDeviceLabel: cfg.audioInputDeviceLabel,
        autoPreferHeadset: mobileEnv || Boolean(hotPluggedIn),
      });
      const resolvedOut = resolveAudioDeviceSelection({
        devices: partitioned.audioOutputs,
        preferredDeviceId: cfg.audioOutputDeviceId,
        preferredDeviceLabel: cfg.audioOutputDeviceLabel,
        autoPreferHeadset: mobileEnv || Boolean(hotPluggedOut),
      });

      // Persist rotated deviceId or missing label when matched cleanly so future recoveries work.
      let updatedCfg: PreJoinMediaConfig | null = null;
      if (
        cfg.audioInputDeviceId &&
        (resolvedIn.reboundDeviceId ||
          (resolvedIn.source === "exact" &&
            resolvedIn.label &&
            resolvedIn.label !== cfg.audioInputDeviceLabel))
      ) {
        updatedCfg = {
          ...(updatedCfg ?? cfg),
          audioInputDeviceId: resolvedIn.deviceId,
          audioInputDeviceLabel: resolvedIn.label,
        };
      }
      if (
        cfg.audioOutputDeviceId &&
        (resolvedOut.reboundDeviceId ||
          (resolvedOut.source === "exact" &&
            resolvedOut.label &&
            resolvedOut.label !== cfg.audioOutputDeviceLabel))
      ) {
        updatedCfg = {
          ...(updatedCfg ?? cfg),
          audioOutputDeviceId: resolvedOut.deviceId,
          audioOutputDeviceLabel: resolvedOut.label,
        };
      }
      if (updatedCfg) {
        mediaConfigRef.current = updatedCfg;
        saveMediaConfig(updatedCfg);
        updateActiveCallRecoveryMediaConfig(updatedCfg);
        setMediaConfig(updatedCfg);
      }

      return {
        inputDeviceId: resolvedIn.deviceId,
        inputLabel: resolvedIn.label,
        inputAutoHeadset: resolvedIn.source === "auto-headset",
        outputDeviceId: resolvedOut.deviceId,
        outputLabel: resolvedOut.label,
        outputAutoHeadset: resolvedOut.source === "auto-headset",
        waitingForPreferredInput: resolvedIn.source === "missing-fallback",
      };
    },
    [mediaConfigRef, setMediaConfig],
  );

  const applyResolvedOutput = useCallback(
    async (outputDeviceId: string) => {
      const target = outputDeviceId || "";
      lastAppliedOutputIdRef.current = target;
      applyExternalSinkId?.(target);
      try {
        await room.switchActiveDevice("audiooutput", target || "default");
      } catch {
        /* browser may not support setSinkId */
      }
    },
    [applyExternalSinkId, room],
  );

  const reconcileOnDeviceChange = useCallback(
    async (reason: "device-change" | "foreground") => {
      if (leavingRef.current || room.state !== ConnectionState.Connected) return;
      const targets = await resolveAudioTargets({
        allowHotPlugHeadset: reason === "device-change",
      });

      if (targets.outputDeviceId !== lastAppliedOutputIdRef.current || reason === "foreground") {
        await applyResolvedOutput(targets.outputDeviceId);
      }

      if (!desiredMicRef.current) return;

      const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const rawMst = pub?.track?.mediaStreamTrack;
      const currentTrackDeviceId = rawMst?.getSettings?.().deviceId ?? "";
      const trackUnhealthy = !isLocalAudioTrackHealthy(pub) || Boolean(rawMst?.muted);
      const desiredInputChanged =
        Boolean(targets.inputDeviceId) &&
        targets.inputDeviceId !== currentTrackDeviceId &&
        targets.inputDeviceId !== lastAppliedInputIdRef.current;

      if (trackUnhealthy || desiredInputChanged) {
        lastAppliedInputIdRef.current = targets.inputDeviceId;
        if (trackUnhealthy) {
          micRecoveryNeededRef.current = true;
          if (document.visibilityState === "visible") {
            await syncDesiredMediaTracksRef.current?.(reason);
          }
        } else if (desiredInputChanged) {
          try {
            await room.switchActiveDevice("audioinput", targets.inputDeviceId);
          } catch {
            micRecoveryNeededRef.current = true;
            if (document.visibilityState === "visible") {
              await syncDesiredMediaTracksRef.current?.(reason);
            }
          }
        }

        const headsetLabel = targets.inputLabel || targets.outputLabel;
        if (
          (targets.inputAutoHeadset || targets.outputAutoHeadset) &&
          headsetLabel &&
          headsetLabel !== lastHeadsetToastRef.current
        ) {
          lastHeadsetToastRef.current = headsetLabel;
          pushToast({ message: `Наушники подключены: ${headsetLabel}`, tone: "info" }, 3200);
        }
      }
    },
    [
      applyResolvedOutput,
      desiredMicRef,
      leavingRef,
      micRecoveryNeededRef,
      pushToast,
      resolveAudioTargets,
      room,
      syncDesiredMediaTracksRef,
    ],
  );

  const scheduleReconcileRetries = useCallback(
    (reason: "device-change" | "foreground", timersRef: MutableRefObject<number[]>) => {
      while (timersRef.current.length > 0) {
        const id = timersRef.current.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
      for (const delayMs of DEVICE_RECONCILE_DELAYS_MS) {
        timersRef.current.push(
          window.setTimeout(() => {
            void reconcileOnDeviceChange(reason);
          }, delayMs),
        );
      }
    },
    [reconcileOnDeviceChange],
  );

  const timersRef = useRef<number[]>([]);
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      scheduleReconcileRetries("device-change", timersRef);
    };
    const onForeground = () => {
      if (document.visibilityState === "visible") {
        scheduleReconcileRetries("foreground", timersRef);
      }
    };
    navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("pageshow", onForeground);
    return () => {
      while (timersRef.current.length > 0) {
        const id = timersRef.current.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
      navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("pageshow", onForeground);
    };
  }, [scheduleReconcileRetries]);

  const noteManualInputSelection = useCallback((deviceId: string) => {
    lastAppliedInputIdRef.current = deviceId;
  }, []);

  return {
    resolveAudioTargets,
    applyResolvedOutput,
    noteManualInputSelection,
  };
}
