import type { MeetingParticipantDTO } from "@lsm/shared/client";
import {
  ConnectionState,
  type LocalParticipant,
  type Participant,
  type Room,
  RoomEvent,
} from "livekit-client";
import { useCallback, useEffect, useRef } from "react";
import { api } from "../../api";
import {
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  sanitizeNoiseSuppressionConfig,
} from "../../lib/mediaPrefs";
import { AUDIO_VOLUME_DEFAULT_PERCENT, clampAudioVolumePercent } from "../../lib/mediaStudio";
import type { RemoteMicVolumeInfo } from "../../lib/participantAudioVolume";
import { CONTROL_DATA_TOPIC, parseParticipantMeta } from "./meetingTypes";

export function useBroadcastLocalAudioSettings({
  connectionState,
  localParticipant,
  room,
  micVolumePercent,
  noiseSuppression,
}: {
  connectionState: ConnectionState;
  localParticipant: LocalParticipant;
  room: Room;
  micVolumePercent: number;
  noiseSuppression: NoiseSuppressionConfig | undefined;
}): void {
  const safeNs = sanitizeNoiseSuppressionConfig(noiseSuppression);
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) return;
    const enc = new TextEncoder();
    const send = () => {
      void localParticipant
        .publishData(
          enc.encode(
            JSON.stringify({
              type: "mic_volume",
              volumePercent: micVolumePercent,
              appliedLocally: true,
            }),
          ),
          { reliable: true, topic: CONTROL_DATA_TOPIC },
        )
        .catch(() => {});
      void localParticipant
        .publishData(
          enc.encode(
            JSON.stringify({
              type: "noise_suppression",
              mode: safeNs.mode,
              strength: safeNs.strength,
            }),
          ),
          { reliable: true, topic: CONTROL_DATA_TOPIC },
        )
        .catch(() => {});
    };
    send();
    room.on(RoomEvent.ParticipantConnected, send);
    return () => {
      room.off(RoomEvent.ParticipantConnected, send);
    };
  }, [connectionState, localParticipant, micVolumePercent, room, safeNs.mode, safeNs.strength]);
}

export function formatNoiseSuppressionModeLabel(
  mode: NoiseSuppressionMode,
  strength?: number | null,
): string {
  if (mode === "off") return "Выкл";
  if (mode === "enhanced")
    return typeof strength === "number" ? `Усиленный (${strength}%)` : "Усиленный";
  return "Стандарт";
}

export function useRemoteAudioModeration({
  userToken,
  meetingId,
  createdById,
  canModerateMeeting,
  isHost,
  meetingParticipants,
  remoteHumanParticipantsCount,
  remoteMicVolumes,
  onRemoteMicVolumeReceived,
  onRemoteNoiseSuppressionReceived,
  runWsAction,
  pushToast,
  adminAllMicVolumeBusy,
  setAdminAllMicVolumeBusy,
}: {
  userToken: string | null;
  meetingId: string;
  createdById: string | null | undefined;
  canModerateMeeting: boolean;
  isHost: boolean;
  meetingParticipants: MeetingParticipantDTO[];
  remoteHumanParticipantsCount: number;
  remoteMicVolumes: Record<string, RemoteMicVolumeInfo>;
  onRemoteMicVolumeReceived: (id: string, info: RemoteMicVolumeInfo) => void;
  onRemoteNoiseSuppressionReceived: (id: string, cfg: NoiseSuppressionConfig) => void;
  runWsAction: <T>(
    setBusy: ((b: boolean) => void) | null,
    fn: () => Promise<T>,
    fallbackError: string,
  ) => Promise<T | undefined>;
  pushToast: (t: {
    id?: string;
    message: string;
    tone: "info" | "success" | "warning";
    icon?: "join" | "leave" | "mute" | "hand" | "record";
  }) => void;
  adminAllMicVolumeBusy: boolean;
  setAdminAllMicVolumeBusy: (b: boolean) => void;
}) {
  const micVolDebounceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const noiseDebounceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(
    () => () => {
      for (const t of micVolDebounceTimersRef.current.values()) clearTimeout(t);
      micVolDebounceTimersRef.current.clear();
      for (const t of noiseDebounceTimersRef.current.values()) clearTimeout(t);
      noiseDebounceTimersRef.current.clear();
    },
    [],
  );

  const canModerateParticipant = useCallback(
    (part: Participant): boolean => {
      if (
        part.isLocal ||
        !canModerateMeeting ||
        !userToken ||
        parseParticipantMeta(part.identity, part.metadata).isAiAgent
      )
        return false;
      if (isHost) return true;
      const uid = part.identity.startsWith("user:") ? part.identity.slice(5) : null;
      const dto = uid ? meetingParticipants.find((mp) => mp.userId === uid) : undefined;
      return !(uid && ((createdById && uid === createdById) || dto?.role === "organizer"));
    },
    [canModerateMeeting, createdById, isHost, meetingParticipants, userToken],
  );

  const canModerateVolumeForParticipant = useCallback(
    (part: Participant): boolean =>
      remoteHumanParticipantsCount >= 2 && canModerateParticipant(part),
    [canModerateParticipant, remoteHumanParticipantsCount],
  );

  const handleModerateParticipantMicVolume = useCallback(
    (identity: string, volumePercent: number, immediate = false) => {
      if (!userToken || !canModerateMeeting) return;
      const clamped = clampAudioVolumePercent(volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
      onRemoteMicVolumeReceived(identity, {
        volumePercent: clamped,
        appliedLocally: remoteMicVolumes[identity]?.appliedLocally ?? true,
      });
      const sendReq = () =>
        runWsAction(
          null,
          () =>
            api.moderateMeeting(userToken, meetingId, {
              action: "set_participant_mic_volume",
              identity,
              volumePercent: clamped,
            }),
          "Не удалось изменить громкость микрофона участника",
        );
      const prevT = micVolDebounceTimersRef.current.get(identity);
      if (prevT) {
        clearTimeout(prevT);
        micVolDebounceTimersRef.current.delete(identity);
      }
      if (immediate) void sendReq();
      else
        micVolDebounceTimersRef.current.set(
          identity,
          setTimeout(() => {
            micVolDebounceTimersRef.current.delete(identity);
            void sendReq();
          }, 180),
        );
    },
    [
      canModerateMeeting,
      meetingId,
      onRemoteMicVolumeReceived,
      remoteMicVolumes,
      runWsAction,
      userToken,
    ],
  );

  const handleModerateParticipantNoiseSuppression = useCallback(
    (identity: string, next: NoiseSuppressionConfig, immediate = false) => {
      if (!userToken || !canModerateMeeting) return;
      const safe = sanitizeNoiseSuppressionConfig(next);
      onRemoteNoiseSuppressionReceived(identity, safe);
      const sendReq = () =>
        runWsAction(
          null,
          () =>
            api.moderateMeeting(userToken, meetingId, {
              action: "set_participant_noise_suppression",
              identity,
              noiseSuppressionMode: safe.mode,
              noiseSuppressionStrength: safe.strength,
            }),
          "Не удалось изменить шумоподавление участника",
        );
      const prevT = noiseDebounceTimersRef.current.get(identity);
      if (prevT) {
        clearTimeout(prevT);
        noiseDebounceTimersRef.current.delete(identity);
      }
      if (immediate) void sendReq();
      else
        noiseDebounceTimersRef.current.set(
          identity,
          setTimeout(() => {
            noiseDebounceTimersRef.current.delete(identity);
            void sendReq();
          }, 180),
        );
    },
    [canModerateMeeting, meetingId, onRemoteNoiseSuppressionReceived, runWsAction, userToken],
  );

  const handleModerateAllMicVolume = useCallback(
    (volumePercent: number) => {
      if (!userToken || !canModerateMeeting || adminAllMicVolumeBusy) return;
      const clamped = clampAudioVolumePercent(volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
      void runWsAction(
        setAdminAllMicVolumeBusy,
        async () => {
          await api.moderateMeeting(userToken, meetingId, {
            action: "set_all_mic_volume",
            volumePercent: clamped,
          });
          pushToast({
            message: `Громкость микрофона для всех установлена: ${clamped}%`,
            tone: "info",
            icon: "join",
          });
        },
        "Не удалось изменить громкость микрофона всем",
      );
    },
    [
      adminAllMicVolumeBusy,
      canModerateMeeting,
      meetingId,
      pushToast,
      runWsAction,
      setAdminAllMicVolumeBusy,
      userToken,
    ],
  );

  return {
    canModerateParticipant,
    canModerateVolumeForParticipant,
    handleModerateParticipantMicVolume,
    handleModerateParticipantNoiseSuppression,
    handleModerateAllMicVolume,
  };
}
