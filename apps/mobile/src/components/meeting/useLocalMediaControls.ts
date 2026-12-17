import {
  ConnectionState,
  type LocalAudioTrack,
  type LocalParticipant,
  type Participant,
  type Room,
  RoomEvent,
  Track,
} from "livekit-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { attachMobileAppStateRecovery } from "../../callResilience";
import type { MeetingToastInput } from "../../hooks/useMeetingSession";
import { ensureMicrophonePermission, openAppPermissionSettings } from "../../mediaPermissions";
import {
  classifyMicEnableError,
  isLocalMicTrackHealthy,
  needsMicTrackRecreation,
} from "../../meetingMicControl";
import { ensureCallMicUnmuted } from "../../nativeAudioRouting";
import type { MobileSocket } from "../../socket";
import { playToneProfile } from "../../soundEffects";
import { buildMobileAudioCaptureOptions, type MobileNoiseSuppressionMode } from "../../storage";
import {
  buildMobileVideoCaptureOptions,
  buildMobileVideoPublishOptions,
  type MobileVideoStreamConfig,
} from "../../videoPresets";

export function useLocalMediaControls({
  room,
  localParticipant,
  isMicrophoneEnabled,
  isCameraEnabled,
  socket,
  switchingRoomRef,
  refreshInvites,
  desiredAudio,
  desiredVideo,
  isSuspended = false,
  onDesiredAudioChange,
  onDesiredVideoChange,
  onRecoverAudioSession,
  onMicPermissionGranted,
  onShowToast,
  noiseMode,
  videoStreamConfig,
  initialFacing,
}: {
  room: Room;
  localParticipant: LocalParticipant;
  isMicrophoneEnabled: boolean;
  isCameraEnabled: boolean;
  socket: MobileSocket | null;
  switchingRoomRef: { current: boolean };
  refreshInvites: () => void;
  desiredAudio: boolean;
  desiredVideo: boolean;
  isSuspended?: boolean;
  onDesiredAudioChange: (next: boolean) => void;
  onDesiredVideoChange: (next: boolean) => void;
  onRecoverAudioSession: () => Promise<void>;
  onMicPermissionGranted: () => void;
  onShowToast?: (toast: MeetingToastInput) => void;
  noiseMode: MobileNoiseSuppressionMode;
  videoStreamConfig: MobileVideoStreamConfig;
  initialFacing: "user" | "environment";
}) {
  const [micBusy, setMicBusy] = useState(false);
  const micToggleInFlightRef = useRef(false);
  const desiredMicRef = useRef(desiredAudio);
  desiredMicRef.current = desiredAudio;
  const desiredCamRef = useRef(desiredVideo);
  desiredCamRef.current = desiredVideo;
  const isSuspendedRef = useRef(isSuspended);
  isSuspendedRef.current = isSuspended;
  const prevSuspendedRef = useRef(isSuspended);
  const noiseModeRef = useRef(noiseMode);
  noiseModeRef.current = noiseMode;
  const prevNoiseModeRef = useRef(noiseMode);
  const facingAppliedRef = useRef(false);
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const flipCamera = useCallback(() => {
    const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as
      | { mediaStreamTrack?: { _switchCamera?: () => void } }
      | undefined;
    track?.mediaStreamTrack?._switchCamera?.();
  }, [localParticipant]);

  useEffect(() => {
    if (initialFacing === "environment" && isCameraEnabled && !facingAppliedRef.current) {
      facingAppliedRef.current = true;
      flipCamera();
    }
  }, [flipCamera, initialFacing, isCameraEnabled]);

  const enableMicReliably = useCallback(
    async (mode: MobileNoiseSuppressionMode): Promise<void> => {
      const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      if (needsMicTrackRecreation(micPub)) {
        await localParticipant.setMicrophoneEnabled(false).catch(() => {});
      }
      await localParticipant.setMicrophoneEnabled(true, buildMobileAudioCaptureOptions(mode));
      const updatedPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      if (!localParticipant.isMicrophoneEnabled || !isLocalMicTrackHealthy(updatedPub)) {
        await localParticipant.setMicrophoneEnabled(false).catch(() => {});
        await localParticipant.setMicrophoneEnabled(true, buildMobileAudioCaptureOptions(mode));
      }
    },
    [localParticipant],
  );

  // Apply noise-suppression changes in-place without tearing down LiveKitRoom.
  useEffect(() => {
    if (prevNoiseModeRef.current === noiseMode) return;
    prevNoiseModeRef.current = noiseMode;
    if (!localParticipant.isMicrophoneEnabled) return;
    const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
    const audioTrack = micPub?.track as LocalAudioTrack | undefined;
    if (audioTrack && typeof audioTrack.restartTrack === "function") {
      void audioTrack.restartTrack(buildMobileAudioCaptureOptions(noiseMode)).catch(() => {});
    }
  }, [localParticipant, noiseMode]);

  const resyncLocalMedia = useCallback(async () => {
    if (isSuspendedRef.current) return;
    await onRecoverAudioSession().catch(() => {});
    if (desiredMicRef.current && room.state === ConnectionState.Connected) {
      const perm = await ensureMicrophonePermission();
      if (perm === "granted") {
        onMicPermissionGranted();
        await ensureCallMicUnmuted();
        const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
        if (!localParticipant.isMicrophoneEnabled || !isLocalMicTrackHealthy(micPub)) {
          await enableMicReliably(noiseModeRef.current).catch(() => {});
        }
      } else {
        onDesiredAudioChange(false);
      }
    }
    if (
      desiredCamRef.current &&
      room.state === ConnectionState.Connected &&
      !localParticipant.isCameraEnabled
    ) {
      await localParticipant
        .setCameraEnabled(
          true,
          buildMobileVideoCaptureOptions(videoStreamConfig),
          buildMobileVideoPublishOptions(videoStreamConfig),
        )
        .catch(() => {});
    }
  }, [
    enableMicReliably,
    localParticipant,
    onDesiredAudioChange,
    onMicPermissionGranted,
    onRecoverAudioSession,
    room,
    videoStreamConfig,
  ]);

  useEffect(() => {
    let connectSettleTimer: ReturnType<typeof setTimeout> | null = null;
    const onConnected = () => {
      if (connectSettleTimer) clearTimeout(connectSettleTimer);
      connectSettleTimer = setTimeout(() => {
        connectSettleTimer = null;
        if (!desiredMicRef.current || room.state !== ConnectionState.Connected) return;
        const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
        if (!localParticipant.isMicrophoneEnabled || !isLocalMicTrackHealthy(micPub)) {
          void resyncLocalMedia();
        }
      }, 700);
    };
    const onReconnected = () => {
      refreshInvites();
      void resyncLocalMedia();
    };
    const onTrackMuted = (
      pub: { source?: Track.Source; track?: { mediaStreamTrack?: MediaStreamTrack } },
      part: Participant,
    ) => {
      if (
        !part.isLocal ||
        switchingRoomRef.current ||
        room.state === ConnectionState.Disconnected
      ) {
        return;
      }
      if (pub.source === Track.Source.Microphone) {
        const mst = pub.track?.mediaStreamTrack;
        if (AppState.currentState === "active" && mst?.readyState === "live" && !mst.muted) {
          onDesiredAudioChange(false);
        }
      } else if (pub.source === Track.Source.Camera && AppState.currentState === "active") {
        onDesiredVideoChange(false);
      }
    };
    room
      .on(RoomEvent.Connected, onConnected)
      .on(RoomEvent.Reconnected, onReconnected)
      .on(RoomEvent.TrackMuted, onTrackMuted);
    return () => {
      if (connectSettleTimer) clearTimeout(connectSettleTimer);
      room
        .off(RoomEvent.Connected, onConnected)
        .off(RoomEvent.Reconnected, onReconnected)
        .off(RoomEvent.TrackMuted, onTrackMuted);
    };
  }, [
    localParticipant,
    onDesiredAudioChange,
    onDesiredVideoChange,
    refreshInvites,
    resyncLocalMedia,
    room,
    switchingRoomRef,
  ]);

  useEffect(() => {
    const wasSuspended = prevSuspendedRef.current;
    prevSuspendedRef.current = isSuspended;
    if (!wasSuspended && isSuspended) {
      void localParticipant.setMicrophoneEnabled(false).catch(() => {});
      void localParticipant.setCameraEnabled(false).catch(() => {});
    } else if (wasSuspended && !isSuspended) {
      void resyncLocalMedia();
    }
  }, [isSuspended, localParticipant, resyncLocalMedia]);

  useEffect(
    () => attachMobileAppStateRecovery(socket, () => void resyncLocalMedia()),
    [resyncLocalMedia, socket],
  );

  const toggleMic = useCallback(async () => {
    if (micToggleInFlightRef.current) return;
    micToggleInFlightRef.current = true;
    setMicBusy(true);
    const next = !isMicrophoneEnabled;
    try {
      if (!next) {
        onDesiredAudioChange(false);
        await localParticipant.setMicrophoneEnabled(false);
        void playToneProfile("mic_mute");
        return;
      }

      const perm = await ensureMicrophonePermission();
      if (perm !== "granted") {
        onDesiredAudioChange(false);
        const advice = classifyMicEnableError(null, perm);
        onShowToastRef.current?.({
          title: advice.title,
          body: advice.body,
          kind: "warning",
          actionLabel: advice.shouldOpenSettings ? "Настройки" : undefined,
          onAction: advice.shouldOpenSettings ? () => void openAppPermissionSettings() : undefined,
        });
        return;
      }

      onMicPermissionGranted();
      onDesiredAudioChange(true);
      await ensureCallMicUnmuted();

      if (room.state !== ConnectionState.Connected) {
        onShowToastRef.current?.({
          title: "Подключение к встрече...",
          body: "Микрофон включится сразу после восстановления связи.",
          kind: "info",
        });
        return;
      }

      await enableMicReliably(noiseModeRef.current);
      void playToneProfile("mic_unmute");
    } catch (err) {
      const actual = localParticipant.isMicrophoneEnabled;
      onDesiredAudioChange(actual);
      if (next && !actual) {
        const advice = classifyMicEnableError(err, "granted");
        onShowToastRef.current?.({
          title: advice.title,
          body: advice.body,
          kind: "warning",
          actionLabel: advice.shouldOpenSettings ? "Настройки" : undefined,
          onAction: advice.shouldOpenSettings ? () => void openAppPermissionSettings() : undefined,
        });
      }
    } finally {
      micToggleInFlightRef.current = false;
      setMicBusy(false);
    }
  }, [
    enableMicReliably,
    isMicrophoneEnabled,
    localParticipant,
    onDesiredAudioChange,
    onMicPermissionGranted,
    room,
  ]);

  const toggleCam = useCallback(async () => {
    const next = !isCameraEnabled;
    onDesiredVideoChange(next);
    try {
      await localParticipant.setCameraEnabled(
        next,
        next ? buildMobileVideoCaptureOptions(videoStreamConfig) : undefined,
        next ? buildMobileVideoPublishOptions(videoStreamConfig) : undefined,
      );
    } catch {
      onDesiredVideoChange(localParticipant.isCameraEnabled);
      if (next) {
        onShowToastRef.current?.({
          title: "Не удалось включить камеру",
          body: "Проверьте разрешение камеры в настройках Android.",
          kind: "warning",
          actionLabel: "Настройки",
          onAction: () => void openAppPermissionSettings(),
        });
      }
    }
  }, [isCameraEnabled, localParticipant, onDesiredVideoChange, videoStreamConfig]);

  return {
    micBusy,
    flipCamera,
    toggleMic,
    toggleCam,
  };
}
