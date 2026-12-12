import Ionicons from "@expo/vector-icons/Ionicons";
import {
  AndroidAudioTypePresets,
  AudioSession,
  isTrackReference,
  LiveKitRoom,
  type TrackReference,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
  VideoTrack,
} from "@livekit/react-native";
import { canParticipantEnterRoom, getBreakoutDisplayTitle } from "@lsm/shared/client";
import {
  AudioPresets,
  type Participant,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type RoomConnectOptions,
  RoomEvent,
  type RoomOptions,
  Track,
} from "livekit-client";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { MobileFloorSpeakerSample } from "../agentAudio";
import { mobileApi } from "../api";
import { attachMobileAppStateRecovery, setMobileKeepScreenOn } from "../callResilience";
import {
  BreakoutCountdownText,
  CallDurationText,
  clampMobileVolumePercent,
  InviteModal,
  isAgentParticipant,
  MeetingChatModal,
  MicSettingsModal,
  MOBILE_AUDIO_VOL_DEFAULT,
  MOBILE_AUDIO_VOL_MIN,
  MOBILE_SCREEN_AUDIO_VOL_MIN,
  ParticipantsModal,
  ParticipantTile,
  type ParticipantTrackBundle,
  parseAvatarFromMetadata,
  RecordingModal,
} from "../components/MeetingSubModals";
import { MobileBreakoutModal } from "../components/MobileBreakoutModal";
import { PlushkinModal } from "../components/PlushkinModal";
import { type MeetingToastInput, useMeetingSession } from "../hooks/useMeetingSession";
import { requestMeetingMediaPermissions } from "../mediaPermissions";
import type { MobileSocket } from "../socket";
import {
  buildMobileAudioCaptureOptions,
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getNoiseSuppressionMode,
  getVideoStreamConfig,
  type MobileNoiseSuppressionMode,
  saveNoiseSuppressionMode,
  saveVideoStreamConfig,
} from "../storage";
import { getAvatarColor, useAppTheme } from "../theme";
import type {
  ActiveCallState,
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutRoomChatMessage,
  BreakoutSessionStateDTO,
  CallInviteDTO,
  MeetingParticipantDTO,
  ServerToClientEvents,
  UserRole,
} from "../types";
import { createThemedStyles, type IoniconName, PERF_FLATLIST_PROPS } from "../ui";
import {
  buildMobileVideoCaptureOptions,
  buildMobileVideoPublishOptions,
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
} from "../videoPresets";
import {
  DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  loadMobileVirtualBackground,
  type MobileVirtualBackgroundSelection,
  saveMobileVirtualBackground,
} from "../virtualBackgrounds";

interface MeetingRoomScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  callState: ActiveCallState;
  socket: MobileSocket | null;
  minimized: boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onLeave: () => void;
  onCallEndedRemotely?: (reasonMessage?: string) => void;
  onShowToast?: (toast: MeetingToastInput) => void;
}

const CONTROL_DATA_TOPIC = "lsm.room.control";
const encodeUtf8 = (str: string): Uint8Array<ArrayBuffer> => {
  if (typeof TextEncoder !== "undefined") {
    const e = new TextEncoder().encode(str);
    const out = new Uint8Array(new ArrayBuffer(e.byteLength));
    out.set(e);
    return out;
  }
  const u = unescape(encodeURIComponent(str));
  const out = new Uint8Array(new ArrayBuffer(u.length));
  for (let i = 0; i < u.length; i++) out[i] = u.charCodeAt(i);
  return out;
};
const decodeUtf8 = (bytes: Uint8Array): string => {
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(bytes);
    } catch {
      /* fallback */
    }
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += `%${bytes[i]!.toString(16).padStart(2, "0")}`;
  return decodeURIComponent(bin);
};
const selectOutputRoute = (speaker: boolean) =>
  AudioSession.selectAudioOutput(
    Platform.OS === "ios"
      ? speaker
        ? "force_speaker"
        : "default"
      : speaker
        ? "speaker"
        : "earpiece",
  );

interface RoomContentProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  meetingId: string;
  createdById?: string | null;
  title: string;
  isHost: boolean;
  isMeetingModerator: boolean;
  canModerateMeeting: boolean;
  meetingParticipants: MeetingParticipantDTO[];
  onUpdateMeetingParticipants: (next: MeetingParticipantDTO[]) => void;
  recordingActive: boolean;
  recordingMode: "audio_video" | "audio_only" | null;
  recordingLayout: "smart" | "speaker" | null;
  recordingBusy: boolean;
  onPressRecording: () => void;
  directCallRinging: boolean;
  startedAt: number;
  initialAudio: boolean;
  initialVideo: boolean;
  initialSpeakerEnabled: boolean;
  onDesiredAudioChange: (n: boolean) => void;
  onDesiredVideoChange: (n: boolean) => void;
  onSpeakerChange: (n: boolean) => void;
  switchingRoomRef: { current: boolean };
  minimized: boolean;
  ringingInvites: CallInviteDTO[];
  socket: MobileSocket | null;
  onSyncInvites: () => void;
  onCancelInvite: (id: string) => void;
  onOpenInvite: () => void;
  onOpenChat: () => void;
  onOpenPlushkin: () => void;
  micSettingsOpen: boolean;
  onOpenMicSettings: () => void;
  onCloseMicSettings: () => void;
  participantsModalOpen: boolean;
  onOpenParticipants: () => void;
  onCloseParticipants: () => void;
  canManageBreakouts: boolean;
  breakoutRoomsEnabled: boolean;
  togglingBreakoutsEnabled: boolean;
  onToggleBreakoutRoomsEnabled: (e: boolean) => void;
  breakoutState: BreakoutSessionStateDTO | null;
  activeBreakoutRoomId: string | null;
  activeBreakoutRoomName: string | null;
  switchingRoomLabel: string | null;
  lastBreakoutBroadcast: BreakoutBroadcastDTO | null;
  onDismissBreakoutBroadcast: () => void;
  pendingBreakoutInvite: { targetRoomId: string; targetRoomName: string } | null;
  onDismissPendingBreakoutInvite: () => void;
  incomingHelpAlert: BreakoutHelpRequestDTO | null;
  onDismissHelpAlert: (id: string) => void;
  onResolveHelpAlert: (id: string) => void;
  onSwitchBreakoutRoom: (roomId: string | null, name?: string) => void;
  onRequestBreakoutHelp: () => void;
  onOpenBreakouts: () => void;
  onReceiveBreakoutChat: (msg: BreakoutRoomChatMessage) => void;
  sendBreakoutChatRef: { current: ((t: string) => Promise<void>) | null };
  breakoutChatUnread: number;
  mainChatUnread: number;
  myDisplayName: string;
  onShowToast?: (toast: MeetingToastInput) => void;
  hasActiveAgent: boolean;
  hasActiveVoiceAgent: boolean;
  agentVoiceMuted: boolean;
  onFloorUpdate: (samples: MobileFloorSpeakerSample[], force?: boolean) => boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onLeave: () => void;
  onParticipantsChange: (ids: string[]) => void;
  noiseMode: MobileNoiseSuppressionMode;
  onChangeNoiseMode: (m: MobileNoiseSuppressionMode) => void;
  videoStreamConfig: MobileVideoStreamConfig;
  onChangeVideoStreamConfig: (c: MobileVideoStreamConfig) => void;
  allowMemeBackgrounds: boolean;
  virtualBackground: MobileVirtualBackgroundSelection;
  onChangeVirtualBackground: (b: MobileVirtualBackgroundSelection) => void;
}

const RoomContent = memo(function RoomContent(p: RoomContentProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const room = useRoomContext();
  const participants = useParticipants();
  const tracks = useTracks(
    [
      Track.Source.Camera,
      Track.Source.Microphone,
      Track.Source.ScreenShare,
      Track.Source.ScreenShareAudio,
    ],
    { onlySubscribed: false },
  );
  const trackByParticipantSid = useMemo(() => {
    const map = new Map<string, ParticipantTrackBundle>();
    for (const t of tracks) {
      if (!isTrackReference(t)) continue;
      const key = t.participant.sid || t.participant.identity;
      const prev = map.get(key) ?? {};
      if (t.source === Track.Source.ScreenShare) prev.screenPub = t;
      else if (t.source === Track.Source.Camera) prev.camPub = t;
      else if (t.source === Track.Source.Microphone) prev.micPub = t;
      map.set(key, prev);
    }
    return map;
  }, [tracks]);

  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const [speakerEnabled, setSpeakerEnabled] = useState(p.initialSpeakerEnabled);
  const [moderationBusyKey, setModerationBusyKey] = useState<string | null>(null);
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [moderationNotice, setModerationNotice] = useState<string | null>(null);
  const [noiseApplying, setNoiseApplying] = useState(false);
  const [videoApplying, setVideoApplying] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [selfMicVolumePercent, setSelfMicVolumePercent] = useState(MOBILE_AUDIO_VOL_DEFAULT);
  const selfMicVolumeRef = useRef(selfMicVolumePercent);
  selfMicVolumeRef.current = selfMicVolumePercent;
  const [localParticipantVolumes, setLocalParticipantVolumes] = useState<Record<string, number>>(
    {},
  );
  const [localScreenShareVolumes, setLocalScreenShareVolumes] = useState<Record<string, number>>(
    {},
  );
  const [remoteMicVolumes, setRemoteMicVolumes] = useState<
    Record<string, { volumePercent: number; appliedLocally: boolean }>
  >({});
  const [adminAllMicVolume, setAdminAllMicVolume] = useState(MOBILE_AUDIO_VOL_DEFAULT);
  const { height: winH, width: winW } = useWindowDimensions();

  const desiredMicRef = useRef(p.initialAudio);
  desiredMicRef.current = p.initialAudio;
  const desiredCamRef = useRef(p.initialVideo);
  desiredCamRef.current = p.initialVideo;
  const speakerEnabledRef = useRef(speakerEnabled);
  speakerEnabledRef.current = speakerEnabled;
  const noiseModeRef = useRef(p.noiseMode);
  noiseModeRef.current = p.noiseMode;
  const videoStreamRef = useRef(p.videoStreamConfig);
  videoStreamRef.current = p.videoStreamConfig;
  const syncInFlightRef = useRef(false);

  const prevIdsKeyRef = useRef("");
  useEffect(() => {
    setSpeakerEnabled(p.initialSpeakerEnabled);
    speakerEnabledRef.current = p.initialSpeakerEnabled;
  }, [p.initialSpeakerEnabled]);
  useEffect(() => {
    const nextIds = participants.map((x) => x.identity);
    const nextKey = nextIds.join(",");
    if (nextKey !== prevIdsKeyRef.current) {
      prevIdsKeyRef.current = nextKey;
      p.onParticipantsChange(nextIds);
    }
  }, [participants, p.onParticipantsChange]);

  useEffect(() => {
    const applyVideoSub = (pub: RemoteTrackPublication) => {
      if (pub.kind === Track.Kind.Video && typeof pub.setSubscribed === "function")
        pub.setSubscribed(!p.minimized);
    };
    for (const part of room.remoteParticipants.values())
      for (const pub of part.videoTrackPublications.values()) applyVideoSub(pub);
    if (!p.minimized) return;
    const onPub = (pub: RemoteTrackPublication) => applyVideoSub(pub);
    room.on(RoomEvent.TrackPublished, onPub);
    return () => {
      room.off(RoomEvent.TrackPublished, onPub);
    };
  }, [room, p.minimized]);

  const resyncLocalMedia = useCallback(async () => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    try {
      await AudioSession.startAudioSession().catch(() => {});
      if (desiredMicRef.current) {
        const pub = localParticipant.getTrackPublication(Track.Source.Microphone);
        if (!pub || pub.isMuted || pub.track?.mediaStreamTrack?.readyState !== "live") {
          await localParticipant
            .setMicrophoneEnabled(true, buildMobileAudioCaptureOptions(noiseModeRef.current))
            .catch(() => {});
        }
      }
      if (desiredCamRef.current) {
        const pub = localParticipant.getTrackPublication(Track.Source.Camera);
        if (!pub || pub.isMuted || pub.track?.mediaStreamTrack?.readyState !== "live") {
          await localParticipant
            .setCameraEnabled(
              true,
              buildMobileVideoCaptureOptions(videoStreamRef.current),
              buildMobileVideoPublishOptions(videoStreamRef.current),
            )
            .catch(() => {});
        }
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, [localParticipant]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onReconnecting = () => setReconnecting(true);
    const onReconnected = () => {
      setReconnecting(false);
      p.onSyncInvites();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void resyncLocalMedia();
      }, 300);
    };
    const onConnected = () => {
      setReconnecting(false);
      void selectOutputRoute(speakerEnabledRef.current).catch(() => {});
    };
    const onTrackMuted = (pub: { source?: Track.Source }, part: Participant) => {
      if (!part.isLocal || p.switchingRoomRef.current || room.state === "disconnected") return;
      if (pub.source === Track.Source.Microphone) {
        desiredMicRef.current = false;
        p.onDesiredAudioChange(false);
      } else if (pub.source === Track.Source.Camera) {
        desiredCamRef.current = false;
        p.onDesiredVideoChange(false);
      }
    };
    room
      .on(RoomEvent.Reconnecting, onReconnecting)
      .on(RoomEvent.Reconnected, onReconnected)
      .on(RoomEvent.Connected, onConnected)
      .on(RoomEvent.TrackMuted, onTrackMuted);
    return () => {
      if (timer) clearTimeout(timer);
      room
        .off(RoomEvent.Reconnecting, onReconnecting)
        .off(RoomEvent.Reconnected, onReconnected)
        .off(RoomEvent.Connected, onConnected)
        .off(RoomEvent.TrackMuted, onTrackMuted);
    };
  }, [
    room,
    resyncLocalMedia,
    p.onSyncInvites,
    p.onDesiredAudioChange,
    p.onDesiredVideoChange,
    p.switchingRoomRef,
  ]);

  useEffect(() => {
    const sendFn = async (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      const msg: BreakoutRoomChatMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        senderIdentity: localParticipant.identity,
        senderName: localParticipant.name || p.myDisplayName || localParticipant.identity,
        text,
        sentAt: new Date().toISOString(),
      };
      await localParticipant.publishData(
        encodeUtf8(JSON.stringify({ type: "breakout_chat", ...msg })),
        { reliable: true, topic: CONTROL_DATA_TOPIC },
      );
      p.onReceiveBreakoutChat(msg);
    };
    p.sendBreakoutChatRef.current = sendFn;
    return () => {
      if (p.sendBreakoutChatRef.current === sendFn) p.sendBreakoutChatRef.current = null;
    };
  }, [localParticipant, p.myDisplayName, p.onReceiveBreakoutChat, p.sendBreakoutChatRef]);

  useEffect(() => {
    const onData = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _k?: unknown,
      topic?: string,
    ) => {
      if (topic !== CONTROL_DATA_TOPIC) return;
      try {
        const parsed = JSON.parse(decodeUtf8(payload)) as {
          type?: string;
          id?: string;
          senderIdentity?: string;
          senderName?: string;
          text?: string;
          sentAt?: string;
          volumePercent?: number;
          appliedLocally?: boolean;
        };
        if (
          parsed.type === "mic_volume" &&
          typeof parsed.volumePercent === "number" &&
          participant?.identity
        ) {
          setRemoteMicVolumes((prev) => ({
            ...prev,
            [participant.identity]: {
              volumePercent: clampMobileVolumePercent(parsed.volumePercent),
              appliedLocally: parsed.appliedLocally !== false,
            },
          }));
        } else if (
          parsed.type === "breakout_chat" &&
          typeof parsed.id === "string" &&
          typeof parsed.text === "string" &&
          parsed.text.trim()
        ) {
          p.onReceiveBreakoutChat({
            id: parsed.id,
            senderIdentity: parsed.senderIdentity || participant?.identity || "unknown",
            senderName:
              parsed.senderName || participant?.name || participant?.identity || "Участник",
            text: parsed.text,
            sentAt: parsed.sentAt || new Date().toISOString(),
          });
        }
      } catch {
        /* ignore malformed packet */
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, p.onReceiveBreakoutChat]);

  useEffect(() => {
    const broadcastMicVolume = () => {
      const encoded = encodeUtf8(
        JSON.stringify({
          type: "mic_volume",
          volumePercent: selfMicVolumeRef.current,
          appliedLocally: false,
        }),
      );
      void localParticipant
        .publishData(encoded, { reliable: true, topic: CONTROL_DATA_TOPIC })
        .catch(() => {});
    };
    room
      .on(RoomEvent.ParticipantConnected, broadcastMicVolume)
      .on(RoomEvent.Connected, broadcastMicVolume)
      .on(RoomEvent.Reconnected, broadcastMicVolume);
    return () => {
      room
        .off(RoomEvent.ParticipantConnected, broadcastMicVolume)
        .off(RoomEvent.Connected, broadcastMicVolume)
        .off(RoomEvent.Reconnected, broadcastMicVolume);
    };
  }, [localParticipant, room]);

  useEffect(() => {
    const encoded = encodeUtf8(
      JSON.stringify({
        type: "mic_volume",
        volumePercent: selfMicVolumePercent,
        appliedLocally: false,
      }),
    );
    void localParticipant
      .publishData(encoded, { reliable: true, topic: CONTROL_DATA_TOPIC })
      .catch(() => {});
  }, [localParticipant, selfMicVolumePercent]);

  useEffect(() => {
    const syncRemoteVolumes = () => {
      for (const remote of room.remoteParticipants.values()) {
        const localPct = clampMobileVolumePercent(
          localParticipantVolumes[remote.identity],
          MOBILE_AUDIO_VOL_DEFAULT,
        );
        const rMic = remoteMicVolumes[remote.identity];
        let gain = localPct / 100;
        if (rMic && rMic.appliedLocally === false)
          gain *= clampMobileVolumePercent(rMic.volumePercent) / 100;
        const safeGain = Math.min(2.25, Math.max(0.05, Number(gain.toFixed(4))));
        const screenGain = Number(
          (
            clampMobileVolumePercent(
              localScreenShareVolumes[remote.identity],
              MOBILE_AUDIO_VOL_DEFAULT,
              MOBILE_SCREEN_AUDIO_VOL_MIN,
            ) / 100
          ).toFixed(4),
        );
        for (const pub of remote.audioTrackPublications.values()) {
          const track = pub.track as RemoteAudioTrack | undefined;
          if (track && typeof track.setVolume === "function") {
            try {
              track.setVolume(pub.source === Track.Source.ScreenShareAudio ? screenGain : safeGain);
            } catch {
              /* ignore */
            }
          }
        }
      }
    };
    syncRemoteVolumes();
    const evs = [
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnmuted,
      RoomEvent.ParticipantConnected,
      RoomEvent.Connected,
      RoomEvent.Reconnected,
    ] as const;
    for (const e of evs) room.on(e, syncRemoteVolumes);
    return () => {
      for (const e of evs) room.off(e, syncRemoteVolumes);
    };
  }, [room, localParticipantVolumes, localScreenShareVolumes, remoteMicVolumes]);

  useEffect(() => {
    const sock = p.socket;
    if (!sock) return;
    let noticeTimer: ReturnType<typeof setTimeout> | null = null;
    const showNotice = (msg: string) => {
      setModerationNotice(msg);
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        noticeTimer = null;
        setModerationNotice(null);
      }, 4500);
    };
    const onModerated: ServerToClientEvents["meeting:moderated"] = (ev) => {
      if (ev.meetingId !== p.meetingId) return;
      const myId = localParticipant.identity;
      const byId = Boolean(ev.targetIdentity && ev.targetIdentity === myId);
      const byUser = Boolean(ev.targetUserId && ev.targetUserId === p.currentUserId);
      if (ev.action === "set_participant_mic_volume" && typeof ev.volumePercent === "number") {
        const vol = clampMobileVolumePercent(ev.volumePercent);
        if (byId || byUser) {
          setSelfMicVolumePercent(vol);
          const msg = `Громкость вашего микрофона: ${vol}% (${ev.actorName})`;
          showNotice(msg);
          p.onShowToast?.({ title: "Модерация", body: msg, kind: "info" });
        }
        if (ev.targetIdentity)
          setRemoteMicVolumes((prev) => ({
            ...prev,
            [ev.targetIdentity!]: {
              volumePercent: vol,
              appliedLocally: prev[ev.targetIdentity!]?.appliedLocally ?? true,
            },
          }));
      } else if (ev.action === "set_all_mic_volume" && typeof ev.volumePercent === "number") {
        const vol = clampMobileVolumePercent(ev.volumePercent);
        const excl = new Set(ev.excludeIdentities ?? []);
        if (!(ev.actorIdentity === myId || excl.has(myId))) {
          setSelfMicVolumePercent(vol);
          const msg = `Громкость микрофона всем: ${vol}% (${ev.actorName})`;
          showNotice(msg);
          p.onShowToast?.({ title: "Модерация", body: msg, kind: "info" });
        }
        setRemoteMicVolumes((prev) => {
          const next = { ...prev };
          for (const rp of room.remoteParticipants.values()) {
            if (
              rp.identity.startsWith("agent:") ||
              rp.identity === ev.actorIdentity ||
              excl.has(rp.identity)
            )
              continue;
            next[rp.identity] = {
              volumePercent: vol,
              appliedLocally: prev[rp.identity]?.appliedLocally ?? true,
            };
          }
          return next;
        });
      } else if (ev.action === "mute_video" && byId) {
        desiredCamRef.current = false;
        p.onDesiredVideoChange(false);
        void localParticipant.setCameraEnabled(false).catch(() => {});
        const msg = `Камера выключена (${ev.actorName})`;
        showNotice(msg);
        p.onShowToast?.({ title: "Модерация", body: msg, kind: "warning" });
      } else if (
        (ev.action === "mute_participant" && byId) ||
        (ev.action === "mute_all" && !p.isHost && !p.isMeetingModerator)
      ) {
        desiredMicRef.current = false;
        p.onDesiredAudioChange(false);
        void localParticipant.setMicrophoneEnabled(false).catch(() => {});
        const msg = `${ev.action === "mute_all" ? "Микрофоны выключены" : "Микрофон выключен"} (${ev.actorName})`;
        showNotice(msg);
        p.onShowToast?.({ title: "Модерация", body: msg, kind: "warning" });
      } else if (ev.action === "role_changed" && byUser) {
        const msg =
          ev.newRole === "moderator"
            ? `${ev.actorName} назначил(а) вас модератором`
            : `${ev.actorName} снял(а) с вас роль модератора`;
        showNotice(msg);
        p.onShowToast?.({
          title: ev.newRole === "moderator" ? "Назначены права" : "Права обновлены",
          body: msg,
          kind: "info",
        });
      }
    };
    sock.on("meeting:moderated", onModerated);
    return () => {
      if (noticeTimer) clearTimeout(noticeTimer);
      sock.off("meeting:moderated", onModerated);
    };
  }, [
    p.socket,
    p.meetingId,
    localParticipant,
    p.currentUserId,
    p.isHost,
    p.isMeetingModerator,
    p.onDesiredAudioChange,
    p.onDesiredVideoChange,
    p.onShowToast,
    room,
  ]);

  useEffect(() => {
    if (!p.hasActiveVoiceAgent) return;
    let lastSpeakers: string[] = [];
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    const clearPoll = () => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };
    const readSamples = (sp?: Participant[]): MobileFloorSpeakerSample[] =>
      (sp ?? room.activeSpeakers ?? [])
        .filter(
          (sItem) =>
            !isAgentParticipant(sItem) &&
            (room.localParticipant.isMicrophoneEnabled ||
              sItem.identity !== room.localParticipant.identity),
        )
        .map((sItem) => ({
          identity: sItem.identity,
          audioLevel: typeof sItem.audioLevel === "number" ? sItem.audioLevel : undefined,
        }));
    const reportFloor = (samples: MobileFloorSpeakerSample[], force = false) => {
      lastSpeakers = samples.map((x) => x.identity);
      if (p.onFloorUpdate(samples, force)) {
        if (pollTimer === null)
          pollTimer = setTimeout(() => {
            pollTimer = null;
            reportFloor(readSamples(), false);
          }, 200);
      } else clearPoll();
    };
    const onSpeakers = (sp: Participant[]) => reportFloor(readSamples(sp), false);
    const onLocalMuted = () => {
      if (lastSpeakers.includes(room.localParticipant.identity)) reportFloor(readSamples(), true);
    };
    const hb = setInterval(() => {
      const cur = readSamples();
      if (cur.length > 0 || lastSpeakers.length > 0) reportFloor(cur, cur.length > 0);
    }, 1800);
    room
      .on(RoomEvent.ActiveSpeakersChanged, onSpeakers)
      .on(RoomEvent.TrackMuted, onLocalMuted)
      .on(RoomEvent.LocalTrackUnpublished, onLocalMuted);
    return () => {
      clearPoll();
      clearInterval(hb);
      room
        .off(RoomEvent.ActiveSpeakersChanged, onSpeakers)
        .off(RoomEvent.TrackMuted, onLocalMuted)
        .off(RoomEvent.LocalTrackUnpublished, onLocalMuted);
      if (lastSpeakers.length > 0) p.onFloorUpdate([], true);
    };
  }, [room, p.hasActiveVoiceAgent, p.onFloorUpdate]);

  useEffect(() => {
    const syncSubs = () => {
      for (const part of room.remoteParticipants.values()) {
        if (!isAgentParticipant(part)) continue;
        for (const pub of part.audioTrackPublications.values())
          if (pub.kind === Track.Kind.Audio && typeof pub.setSubscribed === "function")
            pub.setSubscribed(!p.agentVoiceMuted);
      }
    };
    const onSub = (_t: RemoteTrack, pub: RemoteTrackPublication, part: RemoteParticipant) => {
      if (
        p.agentVoiceMuted &&
        isAgentParticipant(part) &&
        pub.kind === Track.Kind.Audio &&
        typeof pub.setSubscribed === "function"
      )
        pub.setSubscribed(false);
    };
    syncSubs();
    const evs = [
      RoomEvent.TrackPublished,
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantMetadataChanged,
      RoomEvent.Connected,
      RoomEvent.Reconnected,
    ] as const;
    for (const e of evs) room.on(e, syncSubs);
    room.on(RoomEvent.TrackSubscribed, onSub);
    return () => {
      for (const e of evs) room.off(e, syncSubs);
      room.off(RoomEvent.TrackSubscribed, onSub);
    };
  }, [room, p.agentVoiceMuted]);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const detach = attachMobileAppStateRecovery(p.socket, () => {
      p.onSyncInvites();
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        void resyncLocalMedia();
      }, 350);
    });
    return () => {
      if (t) clearTimeout(t);
      detach();
    };
  }, [p.socket, resyncLocalMedia, p.onSyncInvites]);

  const toggleMic = async () => {
    const next = !isMicrophoneEnabled;
    desiredMicRef.current = next;
    p.onDesiredAudioChange(next);
    await localParticipant.setMicrophoneEnabled(
      next,
      next ? buildMobileAudioCaptureOptions(noiseModeRef.current) : undefined,
    );
  };
  const handleSelectNoiseMode = async (nextMode: MobileNoiseSuppressionMode) => {
    if (noiseApplying) return;
    setNoiseApplying(true);
    noiseModeRef.current = nextMode;
    p.onChangeNoiseMode(nextMode);
    try {
      await saveNoiseSuppressionMode(nextMode);
      await AudioSession.configureAudio({
        android: {
          preferredOutputList: speakerEnabled ? ["speaker", "earpiece"] : ["earpiece", "speaker"],
          audioTypeOptions:
            nextMode === "off"
              ? AndroidAudioTypePresets.media
              : AndroidAudioTypePresets.communication,
        },
        ios: { defaultOutput: speakerEnabled ? "speaker" : "earpiece" },
      }).catch(() => {});
      if (isMicrophoneEnabled && desiredMicRef.current) {
        await localParticipant.setMicrophoneEnabled(false).catch(() => {});
        if (desiredMicRef.current)
          await localParticipant
            .setMicrophoneEnabled(true, buildMobileAudioCaptureOptions(nextMode))
            .catch(() => {});
      }
    } finally {
      setNoiseApplying(false);
    }
  };
  const toggleCam = async () => {
    const next = !isCameraEnabled;
    desiredCamRef.current = next;
    p.onDesiredVideoChange(next);
    if (next)
      await localParticipant.setCameraEnabled(
        true,
        buildMobileVideoCaptureOptions(videoStreamRef.current),
        buildMobileVideoPublishOptions(videoStreamRef.current),
      );
    else await localParticipant.setCameraEnabled(false);
  };
  const handleSelectVideoStream = async (nextConfig: MobileVideoStreamConfig) => {
    if (videoApplying) return;
    setVideoApplying(true);
    videoStreamRef.current = nextConfig;
    p.onChangeVideoStreamConfig(nextConfig);
    try {
      await saveVideoStreamConfig(nextConfig);
      if (isCameraEnabled && desiredCamRef.current) {
        await localParticipant.setCameraEnabled(false).catch(() => {});
        if (desiredCamRef.current)
          await localParticipant
            .setCameraEnabled(
              true,
              buildMobileVideoCaptureOptions(nextConfig),
              buildMobileVideoPublishOptions(nextConfig),
            )
            .catch(() => {});
      }
    } finally {
      setVideoApplying(false);
    }
  };
  const flipCamera = () => {
    const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as
      | { mediaStreamTrack?: { _switchCamera?: () => void } }
      | undefined;
    track?.mediaStreamTrack?._switchCamera?.();
  };
  const toggleSpeaker = async () => {
    const next = !speakerEnabled;
    setSpeakerEnabled(next);
    speakerEnabledRef.current = next;
    p.onSpeakerChange(next);
    await selectOutputRoute(next).catch(() => {});
  };

  const featuredTrack = useMemo(() => {
    const valid = tracks.filter(
      (t): t is TrackReference =>
        isTrackReference(t) && !t.publication.isMuted && Boolean(t.publication.track),
    );
    return (
      valid.find((t) => t.source === Track.Source.ScreenShare) ??
      valid.find(
        (t) =>
          t.source === Track.Source.Camera && !t.participant.isLocal && t.participant.isSpeaking,
      ) ??
      valid.find((t) => t.source === Track.Source.Camera && !t.participant.isLocal) ??
      valid.find((t) => t.source === Track.Source.Camera) ??
      null
    );
  }, [tracks]);

  const handleModerateAction = useCallback(
    async (
      action:
        | "mute_participant"
        | "mute_video"
        | "mute_all"
        | "kick_participant"
        | "set_participant_mic_volume"
        | "set_all_mic_volume",
      identity?: string,
      vol?: number,
    ) => {
      const key = identity ? `${action}:${identity}` : action;
      if (moderationBusyKey) return;
      setModerationBusyKey(key);
      setModerationError(null);
      try {
        await mobileApi.moderateMeeting(p.serverUrl, p.token, p.meetingId, {
          action,
          ...(identity ? { identity } : {}),
          ...(typeof vol === "number" ? { volumePercent: clampMobileVolumePercent(vol) } : {}),
        });
      } catch (err) {
        setModerationError(
          err instanceof Error ? err.message : "Не удалось выполнить действие модерации",
        );
      } finally {
        setModerationBusyKey(null);
      }
    },
    [moderationBusyKey, p.meetingId, p.serverUrl, p.token],
  );

  const handleToggleParticipantModerator = useCallback(
    async (userId: string, role: "moderator" | "participant") => {
      if (moderationBusyKey) return;
      setModerationBusyKey(`role:${userId}`);
      setModerationError(null);
      try {
        p.onUpdateMeetingParticipants(
          (
            await mobileApi.updateMeetingParticipantRole(
              p.serverUrl,
              p.token,
              p.meetingId,
              userId,
              role,
            )
          ).participants,
        );
      } catch (err) {
        setModerationError(
          err instanceof Error ? err.message : "Не удалось обновить роль участника",
        );
      } finally {
        setModerationBusyKey(null);
      }
    },
    [moderationBusyKey, p.meetingId, p.onUpdateMeetingParticipants, p.serverUrl, p.token],
  );

  const setVolumeEntry =
    (setter: React.Dispatch<React.SetStateAction<Record<string, number>>>, min: number) =>
    (id: string, val: number) => {
      const clamped = clampMobileVolumePercent(val, MOBILE_AUDIO_VOL_DEFAULT, min);
      setter((prev) => {
        const n = { ...prev };
        if (clamped === MOBILE_AUDIO_VOL_DEFAULT) delete n[id];
        else n[id] = clamped;
        return n;
      });
    };
  const handleSetLocalParticipantVolume = useCallback(
    setVolumeEntry(setLocalParticipantVolumes, MOBILE_AUDIO_VOL_MIN),
    [],
  );
  const handleSetLocalScreenShareVolume = useCallback(
    setVolumeEntry(setLocalScreenShareVolumes, MOBILE_SCREEN_AUDIO_VOL_MIN),
    [],
  );
  const handleModerateParticipantMicVolume = useCallback(
    (id: string, v: number) => {
      const clamped = clampMobileVolumePercent(v);
      setRemoteMicVolumes((prev) => ({
        ...prev,
        [id]: { volumePercent: clamped, appliedLocally: prev[id]?.appliedLocally ?? true },
      }));
      void handleModerateAction("set_participant_mic_volume", id, clamped);
    },
    [handleModerateAction],
  );

  const availH = Math.max(320, winH - 190);
  const numColumns = participants.length <= 2 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(participants.length / numColumns));
  const tileHeight =
    participants.length === 1
      ? Math.min(availH - 24, 520)
      : participants.length === 2
        ? Math.max(210, Math.floor((availH - 36) / 2))
        : Math.max(160, Math.floor((availH - 40) / Math.min(rows, 3)));
  const isLandscape = winW > winH;
  const gridExtraData = useMemo(
    () => [trackByParticipantSid, tileHeight, isLandscape] as const,
    [trackByParticipantSid, tileHeight, isLandscape],
  );
  const renderParticipantTile = useCallback(
    ({ item: part }: { item: Participant }) => {
      const b = trackByParticipantSid.get(part.sid || part.identity);
      const scr = b?.screenPub && !b.screenPub.publication.isMuted ? b.screenPub : undefined;
      const cam = b?.camPub && !b.camPub.publication.isMuted ? b.camPub : undefined;
      const vRef = scr ?? cam;
      const dims = vRef?.publication.dimensions;
      return (
        <ParticipantTile
          serverUrl={p.serverUrl}
          avatarUrl={parseAvatarFromMetadata(part.metadata)}
          videoTrackRef={vRef}
          isScreenShare={Boolean(scr)}
          useContainFit={Boolean(scr) || Boolean(dims && dims.height > dims.width && isLandscape)}
          tileHeight={tileHeight}
          isSpeaking={part.isSpeaking}
          isMicEnabled={b?.micPub ? !b.micPub.publication.isMuted : part.isMicrophoneEnabled}
          displayName={part.name || part.identity}
          isLocal={part.isLocal}
          isAiAgent={isAgentParticipant(part)}
        />
      );
    },
    [trackByParticipantSid, p.serverUrl, isLandscape, tileHeight],
  );

  if (p.minimized) {
    const sp =
      participants.find((x) => x.isSpeaking && !x.isLocal) ??
      participants.find((x) => !x.isLocal) ??
      participants[0];
    return (
      <View testID="minimized-call-overlay" style={s.minimizedBar}>
        <Pressable
          testID="minimized-call-expand-btn"
          style={({ pressed }) => [s.minimizedMain, pressed && s.pressed]}
          onPress={p.onExpand}
        >
          <View style={s.minimizedThumb}>
            {featuredTrack ? (
              <VideoTrack
                trackRef={featuredTrack}
                style={s.full}
                objectFit={featuredTrack.source === Track.Source.ScreenShare ? "contain" : "cover"}
              />
            ) : (
              <View
                style={[
                  s.minimizedAvatar,
                  { backgroundColor: getAvatarColor(sp?.name || sp?.identity || p.title) },
                ]}
              >
                <Ionicons name="videocam" size={18} color="#fff" />
              </View>
            )}
          </View>
          <View style={s.flex1}>
            <Text style={s.minimizedTitle} numberOfLines={1}>
              {p.title}
            </Text>
            <View style={s.minimizedMetaRow}>
              <View
                style={[
                  s.dot7,
                  { backgroundColor: reconnecting ? colors.warning : colors.success },
                ]}
              />
              <CallDurationText startedAt={p.startedAt} style={s.minimizedMeta} />
              <Text style={s.minimizedMeta}>• {participants.length} уч.</Text>
            </View>
          </View>
        </Pressable>
        <Pressable
          testID="minimized-call-mic-btn"
          hitSlop={8}
          style={({ pressed }) => [
            s.miniBtn,
            !isMicrophoneEnabled && s.ctrlBtnMuted,
            pressed && s.pressed,
          ]}
          onPress={() => void toggleMic()}
        >
          <Ionicons
            name={isMicrophoneEnabled ? "mic" : "mic-off"}
            size={18}
            color={isMicrophoneEnabled ? colors.text : colors.danger}
          />
        </Pressable>
        <Pressable
          testID="minimized-call-restore-btn"
          hitSlop={8}
          style={({ pressed }) => [s.miniBtn, pressed && s.pressed]}
          onPress={p.onExpand}
        >
          <Ionicons name="expand-outline" size={18} color={colors.text} />
        </Pressable>
        <Pressable
          testID="minimized-call-hangup-btn"
          hitSlop={8}
          style={({ pressed }) => [s.miniBtn, s.hangupBtn, pressed && s.pressed]}
          onPress={p.onLeave}
        >
          <Ionicons
            name="call"
            size={18}
            color="#fff"
            style={{ transform: [{ rotate: "135deg" }] }}
          />
        </Pressable>
      </View>
    );
  }

  const boSess = p.breakoutState?.session ?? null;
  const isBoOpen = boSess?.status === "open" || boSess?.status === "closing";
  const openHelpCount = (boSess?.helpRequests ?? []).filter((h) => h.status === "open").length;
  const canReturnMain = canParticipantEnterRoom({
    canManage: p.canManageBreakouts,
    session: boSess,
    myAssignedRoomId: p.breakoutState?.myAssignedRoomId ?? null,
    targetRoomId: null,
  });
  const totalChatBadge =
    p.mainChatUnread + (p.activeBreakoutRoomId !== null ? p.breakoutChatUnread : 0);

  const controls: Array<{
    testID?: string;
    icon: IoniconName;
    label: string;
    color: string;
    muted?: boolean;
    active?: boolean;
    danger?: boolean;
    rotate?: boolean;
    onPress: () => void;
  }> = [
    {
      testID: "call-toggle-mic-btn",
      icon: isMicrophoneEnabled ? "mic" : "mic-off",
      label: "Микро",
      color: isMicrophoneEnabled ? colors.text : colors.danger,
      muted: !isMicrophoneEnabled,
      onPress: () => void toggleMic(),
    },
    {
      testID: "call-toggle-cam-btn",
      icon: isCameraEnabled ? "videocam" : "videocam-off",
      label: "Камера",
      color: isCameraEnabled ? colors.text : colors.danger,
      muted: !isCameraEnabled,
      onPress: () => void toggleCam(),
    },
    { icon: "camera-reverse-outline", label: "Поворот", color: colors.text, onPress: flipCamera },
    {
      icon: speakerEnabled ? "volume-high" : "ear-outline",
      label: speakerEnabled ? "Динамик" : "Трубка",
      color: speakerEnabled ? "#fff" : colors.text,
      active: speakerEnabled,
      onPress: () => void toggleSpeaker(),
    },
    {
      testID: "call-mic-settings-btn",
      icon: "options-outline",
      label: "Опции",
      color: p.noiseMode === "enhanced" ? "#fff" : colors.text,
      active: p.noiseMode === "enhanced",
      onPress: p.onOpenMicSettings,
    },
    {
      testID: "call-hangup-btn",
      icon: "call",
      label: "Выйти",
      color: "#fff",
      danger: true,
      rotate: true,
      onPress: p.onLeave,
    },
  ];

  return (
    <View style={s.roomContainer}>
      <View style={s.roomHeader}>
        <Pressable
          testID="call-minimize-btn"
          hitSlop={8}
          style={({ pressed }) => [s.headerIconBtn, pressed && s.pressed]}
          onPress={p.onMinimize}
        >
          <Ionicons name="chevron-down" size={20} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 72 }}>
          <Text style={s.roomTitle} numberOfLines={1}>
            {getBreakoutDisplayTitle(p.title, p.activeBreakoutRoomName)}
          </Text>
          <View style={s.roomSubRow}>
            {reconnecting ? (
              <Text style={[s.roomSub, { color: colors.warning }]}>Переподключение...</Text>
            ) : p.directCallRinging && participants.length < 2 ? (
              <Text style={s.roomSub}>Вызов... (ожидание ответа)</Text>
            ) : (
              <>
                <CallDurationText startedAt={p.startedAt} style={s.roomSub} />
                <Text style={s.roomSub}>• Участников: {participants.length}</Text>
                {p.recordingActive && (
                  <Text style={[s.roomSub, { color: colors.danger, fontWeight: "700" }]}>
                    {p.recordingMode === "audio_only"
                      ? "• REC (Аудио)"
                      : p.recordingLayout === "speaker"
                        ? "• REC (Спикер)"
                        : "• REC (Сетка)"}
                  </Text>
                )}
              </>
            )}
          </View>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, maxWidth: "68%" }}
          contentContainerStyle={s.rowGap6}
        >
          {p.isHost && (
            <Pressable
              testID="call-recording-btn"
              hitSlop={8}
              disabled={p.recordingBusy}
              style={({ pressed }) => [
                s.hdrBtn,
                p.recordingActive && s.ctrlBtnMuted,
                p.recordingBusy && { opacity: 0.45 },
                pressed && s.pressed,
              ]}
              onPress={p.onPressRecording}
              accessibilityLabel={p.recordingActive ? "Остановить запись" : "Начать запись"}
            >
              <Ionicons
                name={p.recordingActive ? "stop-circle-outline" : "radio-button-on-outline"}
                size={18}
                color={p.recordingActive ? colors.dangerText : colors.text}
              />
            </Pressable>
          )}
          {((p.canManageBreakouts && p.breakoutRoomsEnabled) || isBoOpen) && (
            <Pressable
              testID="mobile-call-breakouts-btn"
              hitSlop={8}
              style={({ pressed }) => [
                s.hdrBtn,
                (p.activeBreakoutRoomId !== null || isBoOpen) && {
                  backgroundColor: colors.infoSurface,
                  borderWidth: 1,
                  borderColor: colors.infoBorder,
                },
                pressed && s.pressed,
              ]}
              onPress={p.onOpenBreakouts}
              accessibilityLabel="Сессионные залы"
            >
              <Ionicons
                name="grid-outline"
                size={16}
                color={p.activeBreakoutRoomId !== null || isBoOpen ? colors.infoText : colors.text}
              />
              <Text
                style={[
                  s.hdrBtnTxt,
                  (p.activeBreakoutRoomId !== null || isBoOpen) && { color: colors.infoText },
                ]}
              >
                Залы
              </Text>
              {p.canManageBreakouts && openHelpCount > 0 && (
                <View style={s.helpBadge}>
                  <Text style={s.helpBadgeTxt}>{openHelpCount}</Text>
                </View>
              )}
            </Pressable>
          )}
          <Pressable
            testID="call-participants-open-btn"
            hitSlop={8}
            style={({ pressed }) => [s.hdrBtn, pressed && s.pressed]}
            onPress={() => {
              setModerationError(null);
              p.onOpenParticipants();
            }}
            accessibilityLabel="Участники"
          >
            <Ionicons name="people-outline" size={18} color={colors.text} />
            <Text style={s.hdrBtnTxt}>{participants.length}</Text>
          </Pressable>
          <Pressable
            testID="call-invite-open-btn"
            hitSlop={8}
            style={({ pressed }) => [s.hdrBtn, pressed && s.pressed]}
            onPress={p.onOpenInvite}
          >
            <Ionicons name="person-add-outline" size={18} color={colors.text} />
            {p.ringingInvites.length > 0 && (
              <View style={s.countBadge}>
                <Text style={s.countBadgeTxt}>{p.ringingInvites.length}</Text>
              </View>
            )}
          </Pressable>
          <Pressable
            testID="call-plushkin-open-btn"
            hitSlop={8}
            style={({ pressed }) => [
              s.hdrBtn,
              p.hasActiveAgent && {
                backgroundColor: colors.violetSurface,
                borderWidth: 1,
                borderColor: colors.violetBorder,
              },
              pressed && s.pressed,
            ]}
            onPress={p.onOpenPlushkin}
          >
            <Ionicons
              name="sparkles-outline"
              size={18}
              color={p.hasActiveAgent ? colors.violetText : colors.text}
            />
          </Pressable>
          <Pressable
            testID="call-chat-open-btn"
            hitSlop={8}
            style={({ pressed }) => [s.hdrBtn, pressed && s.pressed]}
            onPress={p.onOpenChat}
          >
            <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.text} />
            <Text style={s.hdrBtnTxt}>Чат</Text>
            {totalChatBadge > 0 && (
              <View style={s.countBadge}>
                <Text style={s.countBadgeTxt}>{totalChatBadge}</Text>
              </View>
            )}
          </Pressable>
        </ScrollView>
      </View>

      {moderationNotice && (
        <View style={s.noticeBar}>
          <Ionicons name="shield-checkmark-outline" size={15} color={colors.infoText} />
          <Text style={s.noticeTxt} numberOfLines={2}>
            {moderationNotice}
          </Text>
        </View>
      )}
      {p.switchingRoomLabel && (
        <View style={s.noticeBar}>
          <ActivityIndicator size="small" color={colors.infoText} />
          <Text style={s.noticeTxt} numberOfLines={1}>
            Переключение в «{p.switchingRoomLabel}»...
          </Text>
        </View>
      )}
      {p.activeBreakoutRoomId !== null && (
        <View testID="mobile-breakout-active-strip" style={s.boStrip}>
          <View style={s.flex1}>
            <View style={s.rowGap6}>
              <Ionicons name="grid-outline" size={14} color={colors.infoText} />
              <Text style={s.boTitle} numberOfLines={1}>
                {p.activeBreakoutRoomName || "Сессионный зал"}
              </Text>
            </View>
            {boSess?.status === "closing" && boSess.closingEndsAt ? (
              <BreakoutCountdownText
                targetIso={boSess.closingEndsAt}
                prefix="Закрытие через "
                style={[s.boTimer, { color: colors.warningText }]}
              />
            ) : boSess?.autoCloseAt ? (
              <BreakoutCountdownText
                targetIso={boSess.autoCloseAt}
                prefix="Осталось "
                style={s.boTimer}
              />
            ) : null}
          </View>
          {!p.canManageBreakouts && (
            <Pressable
              hitSlop={6}
              style={({ pressed }) => [s.boBtn, pressed && s.pressed]}
              onPress={p.onRequestBreakoutHelp}
            >
              <Ionicons name="hand-left-outline" size={13} color={colors.warningText} />
              <Text style={[s.boBtnTxt, { color: colors.warningText }]}>Помощь</Text>
            </Pressable>
          )}
          {canReturnMain && (
            <Pressable
              hitSlop={6}
              disabled={Boolean(p.switchingRoomLabel)}
              style={({ pressed }) => [s.boBtn, pressed && s.pressed]}
              onPress={() => p.onSwitchBreakoutRoom(null, "Общий зал")}
            >
              <Text style={s.boBtnTxt}>В общий зал</Text>
            </Pressable>
          )}
        </View>
      )}
      {p.activeBreakoutRoomId === null && boSess?.status === "closing" && boSess.closingEndsAt && (
        <View style={s.warnBanner}>
          <Ionicons name="timer-outline" size={15} color={colors.warningText} />
          <BreakoutCountdownText
            targetIso={boSess.closingEndsAt}
            prefix="Сессионные залы закроются через "
            style={[s.noticeTxt, { color: colors.warningText }]}
          />
        </View>
      )}
      {p.lastBreakoutBroadcast && (
        <View style={s.noticeBar}>
          <Ionicons name="megaphone-outline" size={15} color={colors.infoText} />
          <View style={s.flex1}>
            <Text style={s.bannerAuthor} numberOfLines={1}>
              Объявление · {p.lastBreakoutBroadcast.senderName}
            </Text>
            <Text style={s.bannerBody} numberOfLines={3}>
              {p.lastBreakoutBroadcast.message}
            </Text>
          </View>
          <Pressable hitSlop={8} onPress={p.onDismissBreakoutBroadcast}>
            <Ionicons name="close" size={16} color={colors.textMuted} />
          </Pressable>
        </View>
      )}
      {p.pendingBreakoutInvite && (
        <View style={[s.noticeBar, { backgroundColor: colors.primarySurface }]}>
          <View style={s.flex1}>
            <Text style={s.bannerAuthor} numberOfLines={1}>
              Приглашение в зал
            </Text>
            <Text style={s.bannerBody} numberOfLines={2}>
              Организатор приглашает вас в «{p.pendingBreakoutInvite.targetRoomName}»
            </Text>
          </View>
          <Pressable
            hitSlop={6}
            disabled={Boolean(p.switchingRoomLabel)}
            style={({ pressed }) => [s.goBtn, pressed && s.pressed]}
            onPress={() =>
              p.onSwitchBreakoutRoom(
                p.pendingBreakoutInvite!.targetRoomId,
                p.pendingBreakoutInvite!.targetRoomName,
              )
            }
          >
            <Text style={s.goBtnTxt}>Перейти</Text>
          </Pressable>
          <Pressable hitSlop={8} onPress={p.onDismissPendingBreakoutInvite}>
            <Ionicons name="close" size={16} color={colors.textMuted} />
          </Pressable>
        </View>
      )}
      {p.canManageBreakouts && p.incomingHelpAlert && (
        <View style={s.warnBanner}>
          <Ionicons name="hand-left" size={16} color={colors.warningText} />
          <View style={s.flex1}>
            <Text style={[s.bannerAuthor, { color: colors.warningText }]} numberOfLines={1}>
              Нужна помощь · {p.incomingHelpAlert.roomName}
            </Text>
            <Text style={s.bannerBody} numberOfLines={1}>
              {p.incomingHelpAlert.requesterName} позвал(а) ведущего
            </Text>
          </View>
          <Pressable
            hitSlop={6}
            disabled={Boolean(p.switchingRoomLabel)}
            style={({ pressed }) => [s.goBtn, pressed && s.pressed]}
            onPress={() =>
              p.onSwitchBreakoutRoom(p.incomingHelpAlert!.roomId, p.incomingHelpAlert!.roomName)
            }
          >
            <Text style={s.goBtnTxt}>Войти</Text>
          </Pressable>
          <Pressable
            hitSlop={6}
            style={({ pressed }) => [
              s.boBtn,
              { borderColor: colors.success, backgroundColor: colors.successSurface },
              pressed && s.pressed,
            ]}
            onPress={() => p.onResolveHelpAlert(p.incomingHelpAlert!.id)}
          >
            <Text style={[s.boBtnTxt, { color: colors.successText }]}>Решено</Text>
          </Pressable>
          <Pressable
            hitSlop={6}
            style={({ pressed }) => [s.boBtn, pressed && s.pressed]}
            onPress={() => p.onDismissHelpAlert(p.incomingHelpAlert!.id)}
          >
            <Text style={s.boBtnTxt}>Скрыть</Text>
          </Pressable>
        </View>
      )}
      {p.ringingInvites.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={s.ringingStrip}
          contentContainerStyle={s.ringingStripContent}
        >
          {p.ringingInvites.map((inv) => (
            <View key={inv.id} style={s.ringingChip}>
              <Ionicons name="call-outline" size={13} color="#6ee7b7" />
              <Text style={s.ringingTxt} numberOfLines={1}>
                Дозвон: {inv.inviteeName}
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => p.onCancelInvite(inv.id)}
                style={({ pressed }) => [s.ringingCancel, pressed && s.pressed]}
              >
                <Ionicons name="close" size={13} color="#fecdd3" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}

      <FlatList
        {...PERF_FLATLIST_PROPS}
        removeClippedSubviews={false}
        data={participants}
        extraData={gridExtraData}
        keyExtractor={(x) => x.identity}
        numColumns={numColumns}
        key={`cols-${numColumns}`}
        contentContainerStyle={s.gridContent}
        renderItem={renderParticipantTile}
      />

      <View style={s.controlsBar}>
        {controls.map((c) => (
          <Pressable
            key={c.label}
            testID={c.testID}
            style={({ pressed }) => [s.ctrlCol, pressed && s.pressed]}
            onPress={c.onPress}
          >
            <View
              style={[
                s.ctrlBtn,
                c.active && { backgroundColor: colors.primary },
                c.muted && s.ctrlBtnMuted,
                c.danger && s.hangupBtn,
              ]}
            >
              <Ionicons
                name={c.icon}
                size={20}
                color={c.color}
                style={c.rotate ? { transform: [{ rotate: "135deg" }] } : undefined}
              />
            </View>
            <Text
              style={[s.ctrlLabel, (c.muted || c.danger) && { color: colors.dangerText }]}
              numberOfLines={1}
            >
              {c.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {!p.minimized && p.micSettingsOpen && (
        <MicSettingsModal
          visible
          onClose={p.onCloseMicSettings}
          serverUrl={p.serverUrl}
          noiseMode={p.noiseMode}
          noiseApplying={noiseApplying}
          onSelectNoiseMode={(m) => void handleSelectNoiseMode(m)}
          selfMicVolumePercent={selfMicVolumePercent}
          onChangeSelfMicVolume={setSelfMicVolumePercent}
          speakerEnabled={speakerEnabled}
          onToggleSpeaker={() => void toggleSpeaker()}
          videoStreamConfig={p.videoStreamConfig}
          videoApplying={videoApplying}
          onSelectVideoStream={(c) => void handleSelectVideoStream(c)}
          allowMemeBackgrounds={p.allowMemeBackgrounds}
          virtualBackground={p.virtualBackground}
          onChangeVirtualBackground={p.onChangeVirtualBackground}
          canManageBreakouts={p.canManageBreakouts}
          breakoutRoomsEnabled={p.breakoutRoomsEnabled}
          togglingBreakoutsEnabled={p.togglingBreakoutsEnabled}
          isBreakoutOpenOrClosing={isBoOpen}
          onToggleBreakoutRoomsEnabled={p.onToggleBreakoutRoomsEnabled}
          onOpenBreakouts={p.onOpenBreakouts}
        />
      )}
      {!p.minimized && p.participantsModalOpen && (
        <ParticipantsModal
          visible
          onClose={p.onCloseParticipants}
          serverUrl={p.serverUrl}
          currentUserId={p.currentUserId}
          createdById={p.createdById}
          isHost={p.isHost}
          canModerateMeeting={p.canModerateMeeting}
          participants={participants}
          meetingParticipants={p.meetingParticipants}
          trackByParticipantSid={trackByParticipantSid}
          selfMicVolumePercent={selfMicVolumePercent}
          onChangeSelfMicVolume={setSelfMicVolumePercent}
          localParticipantVolumes={localParticipantVolumes}
          localScreenShareVolumes={localScreenShareVolumes}
          remoteMicVolumes={remoteMicVolumes}
          adminAllMicVolume={adminAllMicVolume}
          onChangeAdminAllMicVolume={setAdminAllMicVolume}
          moderationBusyKey={moderationBusyKey}
          moderationError={moderationError}
          onModerateAction={(a, id, v) => void handleModerateAction(a, id, v)}
          onSetLocalParticipantVolume={handleSetLocalParticipantVolume}
          onSetLocalScreenShareVolume={handleSetLocalScreenShareVolume}
          onModerateParticipantMicVolume={handleModerateParticipantMicVolume}
          onToggleParticipantModerator={(uid, role) =>
            void handleToggleParticipantModerator(uid, role)
          }
        />
      )}
    </View>
  );
});

function buildLiveKitRoomOptions(
  noiseMode: MobileNoiseSuppressionMode,
  videoStreamConfig: MobileVideoStreamConfig,
): RoomOptions {
  const camPub = buildMobileVideoPublishOptions(videoStreamConfig);
  return {
    adaptiveStream: true,
    dynacast: true,
    stopLocalTrackOnUnpublish: true,
    disconnectOnPageLeave: false,
    audioCaptureDefaults: buildMobileAudioCaptureOptions(noiseMode),
    videoCaptureDefaults: buildMobileVideoCaptureOptions(videoStreamConfig),
    publishDefaults: {
      audioPreset: AudioPresets.speech,
      dtx: true,
      red: true,
      simulcast: camPub.simulcast ?? true,
      stopMicTrackOnMute: false,
      videoCodec: camPub.videoCodec ?? "vp8",
      videoEncoding: camPub.videoEncoding,
      videoSimulcastLayers: camPub.videoSimulcastLayers,
      degradationPreference: camPub.degradationPreference,
      backupCodec: camPub.backupCodec,
      screenShareSimulcastLayers: [],
    },
    reconnectPolicy: {
      nextRetryDelayInMs: (ctx) =>
        ctx.retryCount >= 6 ? null : Math.min(10_000, 1000 * 2 ** ctx.retryCount),
    },
  };
}

export function MeetingRoomScreen(props: MeetingRoomScreenProps) {
  const {
    serverUrl,
    token,
    currentUserId,
    currentUserRole,
    callState,
    socket,
    minimized,
    onMinimize,
    onExpand,
  } = props;
  const { colors } = useAppTheme();
  const s = useStyles();
  const [permissionsReady, setPermissionsReady] = useState(false);
  const [noiseMode, setNoiseMode] = useState<MobileNoiseSuppressionMode>(
    DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  );
  const [videoStreamConfig, setVideoStreamConfig] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const allowMemeBackgrounds =
    !callState.session.participant.isExternal && currentUserRole !== "guest";
  const [virtualBackground, setVirtualBackground] = useState<MobileVirtualBackgroundSelection>(
    DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  );
  const [desiredAudio, setDesiredAudio] = useState(callState.initialAudio);
  const [desiredVideo, setDesiredVideo] = useState(callState.initialVideo);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const speakerEnabledRef = useRef(speakerEnabled);
  speakerEnabledRef.current = speakerEnabled;

  const session = useMeetingSession({
    serverUrl,
    token,
    currentUserId,
    currentUserRole,
    callState,
    socket,
    onLeave: props.onLeave,
    onCallEndedRemotely: props.onCallEndedRemotely,
    onShowToast: props.onShowToast,
  });

  useEffect(() => {
    let active = true;
    void loadMobileVirtualBackground(allowMemeBackgrounds).then((loaded) => {
      if (active) setVirtualBackground(loaded);
    });
    return () => {
      active = false;
    };
  }, [allowMemeBackgrounds]);

  const handleChangeVirtualBackground = useCallback(
    (next: MobileVirtualBackgroundSelection) => {
      setVirtualBackground(next);
      void saveMobileVirtualBackground(next, allowMemeBackgrounds);
    },
    [allowMemeBackgrounds],
  );

  useEffect(() => {
    setMobileKeepScreenOn(true);
    return () => setMobileKeepScreenOn(false);
  }, []);

  const { cleanupTimers } = session;

  useEffect(() => {
    let active = true;
    void (async () => {
      await requestMeetingMediaPermissions();
      const [savedNoise, savedVideo] = await Promise.all([
        getNoiseSuppressionMode(),
        getVideoStreamConfig(),
      ]);
      if (active) {
        setNoiseMode(savedNoise);
        setVideoStreamConfig(savedVideo);
      }
      await AudioSession.configureAudio({
        android: {
          preferredOutputList: speakerEnabledRef.current
            ? ["speaker", "earpiece"]
            : ["earpiece", "speaker"],
          audioTypeOptions:
            savedNoise === "off"
              ? AndroidAudioTypePresets.media
              : AndroidAudioTypePresets.communication,
        },
        ios: { defaultOutput: speakerEnabledRef.current ? "speaker" : "earpiece" },
      })
        .then(() => AudioSession.startAudioSession())
        .catch(() => {});
      if (active) setPermissionsReady(true);
    })();
    return () => {
      active = false;
      cleanupTimers();
      void AudioSession.stopAudioSession().catch(() => {});
    };
  }, [cleanupTimers]);

  const roomOptionsCacheRef = useRef<{
    reconnectKey: number;
    permissionsReady: boolean;
    options: RoomOptions;
  } | null>(null);
  if (
    !roomOptionsCacheRef.current ||
    roomOptionsCacheRef.current.reconnectKey !== session.lkReconnectKey ||
    roomOptionsCacheRef.current.permissionsReady !== permissionsReady
  ) {
    roomOptionsCacheRef.current = {
      reconnectKey: session.lkReconnectKey,
      permissionsReady,
      options: buildLiveKitRoomOptions(noiseMode, videoStreamConfig),
    };
  }
  const roomOptions = roomOptionsCacheRef.current.options;

  const roomConnectOptions = useMemo<RoomConnectOptions>(
    () => ({
      autoSubscribe: true,
      maxRetries: 5,
      peerConnectionTimeout: 25_000,
      websocketTimeout: 20_000,
    }),
    [],
  );

  const meetingConv = useMemo(
    () => ({
      id: callState.session.meeting.conversationId,
      type: "meeting" as const,
      title: session.meetingTitle,
      description: null,
      avatarUrl: null,
      tags: [],
      isBroadcast: false,
      isPublic: false,
      isExternalAllowed: callState.session.meeting.allowExternalGuests,
      hasExternalParticipants: false,
      hasExternalMember: false,
      myRole: (session.isHost ? "owner" : session.isMeetingModerator ? "moderator" : "member") as
        | "owner"
        | "moderator"
        | "member",
      memberCount: Math.max(1, session.meetingParticipants.length),
      unreadCount: 0,
      isPinned: false,
      pinOrder: null,
      peerUser: null,
      lastMessage: null,
      createdAt: callState.session.meeting.createdAt,
    }),
    [
      callState.session.meeting.conversationId,
      callState.session.meeting.allowExternalGuests,
      callState.session.meeting.createdAt,
      session.meetingTitle,
      session.isHost,
      session.isMeetingModerator,
      session.meetingParticipants.length,
    ],
  );

  const onPressRecording = useCallback(
    () =>
      session.recordingActive && session.recordingMode === "audio_only"
        ? void session.handleStopRecording()
        : session.openOnlyModal("recording"),
    [
      session.recordingActive,
      session.recordingMode,
      session.handleStopRecording,
      session.openOnlyModal,
    ],
  );
  const onCancelInvite = useCallback(
    (id: string) => void session.handleCancelInvite(id),
    [session.handleCancelInvite],
  );
  const onOpenInvite = useCallback(() => session.openOnlyModal("invite"), [session.openOnlyModal]);
  const onOpenChat = useCallback(() => session.openOnlyModal("chat"), [session.openOnlyModal]);
  const onOpenPlushkin = useCallback(
    () => session.openOnlyModal("plushkin"),
    [session.openOnlyModal],
  );
  const onOpenMicSettings = useCallback(
    () => session.openOnlyModal("micSettings"),
    [session.openOnlyModal],
  );
  const onOpenParticipants = useCallback(
    () => session.openOnlyModal("participants"),
    [session.openOnlyModal],
  );
  const onOpenBreakouts = useCallback(
    () => session.openOnlyModal("breakouts"),
    [session.openOnlyModal],
  );
  const onCloseModal = useCallback(() => session.openOnlyModal(null), [session.openOnlyModal]);
  const onToggleBreakoutsCb = useCallback(
    (e: boolean) => void session.handleToggleBreakoutRoomsEnabled(e),
    [session.handleToggleBreakoutRoomsEnabled],
  );
  const onDismissBroadcast = useCallback(() => {
    session.setLastBreakoutBroadcast((cur) => {
      if (cur) session.dismissedBroadcastIdRef.current = cur.id;
      return null;
    });
  }, [session.dismissedBroadcastIdRef, session.setLastBreakoutBroadcast]);
  const onDismissPendingInvite = useCallback(
    () => session.setPendingBreakoutInvite(null),
    [session.setPendingBreakoutInvite],
  );
  const onResolveHelpCb = useCallback(
    (id: string) => void session.handleResolveHelpAlert(id),
    [session.handleResolveHelpAlert],
  );
  const onSwitchBreakoutCb = useCallback(
    (id: string | null, n?: string) => void session.switchLiveKitRoom(id, n),
    [session.switchLiveKitRoom],
  );
  const onRequestHelpCb = useCallback(
    () => void session.handleRequestBreakoutHelpFromRoom(),
    [session.handleRequestBreakoutHelpFromRoom],
  );

  if (!permissionsReady) {
    return minimized ? null : (
      <View style={[s.fullscreenWrap, s.loadingBox]}>
        <Text style={s.loadingText}>Подготовка камеры и микрофона...</Text>
      </View>
    );
  }

  return (
    <View pointerEvents="box-none" style={minimized ? s.minimizedAnchor : s.fullscreenWrap}>
      <LiveKitRoom
        key={session.lkReconnectKey}
        serverUrl={session.livekitUrl}
        token={session.livekitToken}
        connect
        audio={desiredAudio}
        video={desiredVideo}
        options={roomOptions}
        connectOptions={roomConnectOptions}
        onConnected={session.handleRoomConnected}
        onDisconnected={session.handleRoomDisconnected as () => void}
      >
        {!minimized && session.lkErrorBanner && (
          <View style={[s.lkErrBar, { backgroundColor: colors.warningBannerBg }]}>
            <Text style={{ color: colors.warningBannerText, fontSize: 12, flex: 1 }}>
              {session.lkErrorBanner}
            </Text>
            <Pressable
              onPress={() => void session.triggerExternalReconnect(true)}
              disabled={session.lkReconnectingExternal}
              style={({ pressed }) => [
                s.lkRetryBtn,
                { backgroundColor: colors.warning },
                pressed && s.pressed,
              ]}
            >
              <Text style={{ color: "#111827", fontSize: 12, fontWeight: "700" }}>
                Переподключиться
              </Text>
            </Pressable>
          </View>
        )}
        <RoomContent
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          meetingId={session.callSessionId}
          createdById={callState.session.meeting.createdById}
          title={session.meetingTitle}
          isHost={session.isHost}
          isMeetingModerator={session.isMeetingModerator}
          canModerateMeeting={session.canModerateMeeting}
          meetingParticipants={session.meetingParticipants}
          onUpdateMeetingParticipants={session.setMeetingParticipants}
          recordingActive={session.recordingActive}
          recordingMode={session.recordingMode}
          recordingLayout={session.recordingLayout}
          recordingBusy={session.recordingBusy}
          onPressRecording={onPressRecording}
          directCallRinging={callState.directCallRinging}
          startedAt={session.startedAtRef.current}
          initialAudio={desiredAudio}
          initialVideo={desiredVideo}
          initialSpeakerEnabled={speakerEnabled}
          onDesiredAudioChange={setDesiredAudio}
          onDesiredVideoChange={setDesiredVideo}
          onSpeakerChange={setSpeakerEnabled}
          switchingRoomRef={session.switchingRoomRef}
          minimized={minimized}
          ringingInvites={session.ringingInvites}
          socket={socket}
          onSyncInvites={session.refreshInvites}
          onCancelInvite={onCancelInvite}
          onOpenInvite={onOpenInvite}
          onOpenChat={onOpenChat}
          onOpenPlushkin={onOpenPlushkin}
          micSettingsOpen={session.activeModal === "micSettings"}
          onOpenMicSettings={onOpenMicSettings}
          onCloseMicSettings={onCloseModal}
          participantsModalOpen={session.activeModal === "participants"}
          onOpenParticipants={onOpenParticipants}
          onCloseParticipants={onCloseModal}
          canManageBreakouts={session.canManageBreakouts}
          breakoutRoomsEnabled={session.breakoutRoomsEnabled}
          togglingBreakoutsEnabled={session.togglingBreakoutsEnabled}
          onToggleBreakoutRoomsEnabled={onToggleBreakoutsCb}
          breakoutState={session.breakoutState}
          activeBreakoutRoomId={session.activeBreakoutRoomId}
          activeBreakoutRoomName={session.activeBreakoutRoomName}
          switchingRoomLabel={session.switchingRoomLabel}
          lastBreakoutBroadcast={session.lastBreakoutBroadcast}
          onDismissBreakoutBroadcast={onDismissBroadcast}
          pendingBreakoutInvite={session.pendingBreakoutInvite}
          onDismissPendingBreakoutInvite={onDismissPendingInvite}
          incomingHelpAlert={session.incomingHelpAlert}
          onDismissHelpAlert={session.handleHideHelpAlert}
          onResolveHelpAlert={onResolveHelpCb}
          onSwitchBreakoutRoom={onSwitchBreakoutCb}
          onRequestBreakoutHelp={onRequestHelpCb}
          onOpenBreakouts={onOpenBreakouts}
          onReceiveBreakoutChat={session.handleReceiveBreakoutChat}
          sendBreakoutChatRef={session.sendBreakoutChatRef}
          breakoutChatUnread={session.breakoutChatUnread}
          mainChatUnread={session.mainChatUnread}
          myDisplayName={callState.session.participant.displayName}
          onShowToast={props.onShowToast}
          hasActiveAgent={Boolean(session.activeAgent)}
          hasActiveVoiceAgent={
            session.activeAgent?.mode === "active_voice" && session.activeBreakoutRoomId === null
          }
          agentVoiceMuted={session.agentVoiceMuted}
          onFloorUpdate={session.handleFloorUpdate}
          onMinimize={onMinimize}
          onExpand={onExpand}
          onLeave={session.handlePressHangup}
          onParticipantsChange={session.setParticipantIdentities}
          noiseMode={noiseMode}
          onChangeNoiseMode={setNoiseMode}
          videoStreamConfig={videoStreamConfig}
          onChangeVideoStreamConfig={setVideoStreamConfig}
          allowMemeBackgrounds={allowMemeBackgrounds}
          virtualBackground={virtualBackground}
          onChangeVirtualBackground={handleChangeVirtualBackground}
        />
      </LiveKitRoom>

      {!minimized && session.lastSpeechBanner && (
        <Pressable
          onPress={onOpenPlushkin}
          style={({ pressed }) => [s.speechBanner, pressed && s.pressed]}
        >
          <Text style={s.speechBannerName}>{session.lastSpeechBanner.agentName}</Text>
          <Text style={s.speechBannerTxt} numberOfLines={3}>
            {session.lastSpeechBanner.text}
          </Text>
        </Pressable>
      )}

      {!minimized && session.activeModal === "plushkin" && (
        <PlushkinModal
          visible
          onClose={onCloseModal}
          meetingTitle={session.meetingTitle}
          isHost={session.canManageAgent}
          canManageInsights={currentUserRole !== "guest"}
          agents={session.agents}
          activeAgent={session.activeAgent}
          busy={session.agentBusy}
          onInvite={(m, id) => void session.handleInviteAgent(m, id)}
          onSwitchMode={(m) => void session.handleSwitchAgentMode(m)}
          onDisconnect={() => void session.handleDisconnectAgent()}
          onStopSpeech={session.handleStopAgentSpeech}
          voiceMuted={session.agentVoiceMuted}
          onToggleVoiceMuted={() => session.setAgentVoiceMuted((v) => !v)}
          serverSttAvailable={session.serverSttAvailable && session.activeBreakoutRoomId === null}
          segments={session.transcriptSegments}
          latestHeartbeat={session.latestHeartbeat}
          toolLogs={session.toolLogs}
          toolProgress={session.toolProgress}
          insights={session.insights}
          talkTime={session.talkTime}
          insightsLoading={session.insightsLoading}
          onRefreshInsights={session.refreshInsights}
          catchUp={session.catchUp}
          catchUpLoading={session.catchUpLoading}
          catchUpError={session.catchUpError}
          onRequestCatchUp={(m) => void session.handleRequestCatchUp(m)}
          onToggleActionItem={(i) => void session.handleToggleActionItem(i)}
          onCreateJiraFromActionItem={(i) => void session.handleCreateJiraFromActionItem(i)}
          togglingActionItemId={session.togglingActionItemId}
          creatingJiraItemId={session.creatingJiraItemId}
          insightsActionError={session.insightsActionError}
          onSendUtterance={session.handleSendMobileUtterance}
          onSendAudioChunk={session.handleSendMobileAudioChunk}
          ttsEngine={session.plushkinTtsEngine}
          ttsVoice={session.plushkinTtsVoice}
          canChangeVoice={currentUserRole === "admin"}
          voiceChanging={session.plushkinVoiceChanging}
          onChangeVoice={session.handleChangePlushkinVoice}
        />
      )}

      {!minimized && session.activeModal === "breakouts" && (
        <MobileBreakoutModal
          visible
          onClose={onCloseModal}
          serverUrl={serverUrl}
          token={session.breakoutAuthToken}
          meetingId={session.callSessionId}
          meetingTitle={session.meetingTitle}
          canManage={session.canManageBreakouts}
          myIdentity={session.myBreakoutIdentity}
          breakoutState={session.breakoutState}
          activeBreakoutRoomId={session.activeBreakoutRoomId}
          liveParticipantCount={session.liveParticipantCount}
          liveNonManagerCount={session.liveNonManagerCount}
          recordingActive={session.recordingActive}
          agentActive={Boolean(session.activeAgent)}
          switchingRoom={Boolean(session.switchingRoomLabel)}
          onStateChange={(n) => {
            session.setBreakoutState(n);
            session.setBreakoutRoomsEnabled(n.breakoutRoomsEnabled);
          }}
          onSwitchRoom={session.switchLiveKitRoom}
        />
      )}

      {!minimized && session.activeModal === "invite" && (
        <InviteModal
          visible
          onClose={onCloseModal}
          serverUrl={serverUrl}
          query={session.inviteQuery}
          onChangeQuery={session.setInviteQuery}
          loading={session.inviteLoading}
          users={session.inviteUsers}
          activeParticipantSet={session.activeParticipantSet}
          latestInviteByUser={session.latestInviteByUser}
          onCall={(id) => void session.handleCallColleague(id)}
          onCancel={onCancelInvite}
        />
      )}

      {!minimized && session.activeModal === "recording" && (
        <RecordingModal
          visible
          onClose={onCloseModal}
          recordingActive={session.recordingActive}
          recordingLayout={session.recordingLayout}
          recordingBusy={session.recordingBusy}
          onStartRecording={(m, l) => void session.handleStartRecording(m, l)}
          onSwitchLayout={(l) => void session.handleSwitchRecordingLayout(l)}
          onStopRecording={() => void session.handleStopRecording()}
        />
      )}

      {!minimized && session.activeModal === "chat" && (
        <MeetingChatModal
          visible
          onClose={onCloseModal}
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          socket={socket}
          meetingConv={meetingConv}
          activeBreakoutRoomId={session.activeBreakoutRoomId}
          activeBreakoutRoomName={session.activeBreakoutRoomName}
          chatModalTab={session.chatModalTab}
          onChangeChatTab={session.setChatModalTab}
          myBreakoutIdentity={session.myBreakoutIdentity}
          breakoutRoomChatMessages={session.breakoutRoomChatMessages}
          sendBreakoutChatRef={session.sendBreakoutChatRef}
        />
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1, minWidth: 0 },
  full: { width: "100%", height: "100%" },
  pressed: { opacity: 0.72 },
  rowGap6: { flexDirection: "row", alignItems: "center", gap: 6 },
  fullscreenWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    backgroundColor: colors.cinemaBg,
  },
  minimizedAnchor: { position: "absolute", left: 10, right: 10, bottom: 66, zIndex: 45 },
  minimizedBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    padding: 8,
    elevation: 10,
  },
  minimizedMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  minimizedThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: colors.cinemaSurface,
  },
  minimizedAvatar: { flex: 1, alignItems: "center", justifyContent: "center" },
  minimizedTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  minimizedMetaRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  dot7: { width: 7, height: 7, borderRadius: 4 },
  minimizedMeta: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  miniBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  roomContainer: { flex: 1, backgroundColor: colors.cinemaBg },
  loadingBox: {
    flex: 1,
    backgroundColor: colors.cinemaBg,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: { color: "#94a3b8", fontSize: 14 },
  roomHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    gap: 8,
  },
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  roomTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  roomSubRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  roomSub: { color: colors.textMuted, fontSize: 11 },
  hdrBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  hdrBtnTxt: { color: colors.text, fontSize: 12, fontWeight: "600" },
  countBadge: {
    backgroundColor: colors.success,
    borderRadius: 999,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  countBadgeTxt: { color: "#fff", fontSize: 10, fontWeight: "800" },
  helpBadge: {
    backgroundColor: colors.warning,
    borderRadius: 999,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  helpBadgeTxt: { color: "#111827", fontSize: 10, fontWeight: "800" },
  noticeBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.infoSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.infoBorder,
  },
  noticeTxt: { flex: 1, color: colors.infoText, fontSize: 12.5, fontWeight: "600" },
  warnBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.warningSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  boStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.infoBorder,
  },
  boTitle: { color: colors.infoText, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  boTimer: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600", marginTop: 1 },
  boBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  boBtnTxt: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
  bannerAuthor: { color: colors.infoText, fontSize: 11.5, fontWeight: "700" },
  bannerBody: { color: colors.text, fontSize: 12.5, marginTop: 1 },
  goBtn: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  goBtnTxt: { color: "#fff", fontSize: 12, fontWeight: "700" },
  ringingStrip: {
    maxHeight: 42,
    backgroundColor: "rgba(16,185,129,0.14)",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(16,185,129,0.25)",
  },
  ringingStripContent: { paddingHorizontal: 12, paddingVertical: 6, gap: 8, alignItems: "center" },
  ringingChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(15,23,42,0.88)",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(110,231,183,0.35)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  ringingTxt: { color: "#d1fae5", fontSize: 12, fontWeight: "600", maxWidth: 160 },
  ringingCancel: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "rgba(244,63,94,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  gridContent: { padding: 10, gap: 10 },
  controlsBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 6,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  ctrlCol: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, minHeight: 60 },
  ctrlBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  ctrlBtnMuted: {
    backgroundColor: "rgba(244,63,94,0.22)",
    borderWidth: 1,
    borderColor: "rgba(244,63,94,0.55)",
  },
  hangupBtn: { backgroundColor: colors.danger },
  ctrlLabel: { color: colors.textMuted, fontSize: 10, fontWeight: "600", textAlign: "center" },
  lkErrBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  lkRetryBtn: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  speechBanner: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 108,
    borderRadius: 14,
    padding: 12,
    backgroundColor: "rgba(91,33,182,0.92)",
    borderWidth: 1,
    borderColor: "rgba(196,181,253,0.45)",
  },
  speechBannerName: { color: "#ede9fe", fontSize: 11, fontWeight: "700" },
  speechBannerTxt: { color: "#fff", fontSize: 13, marginTop: 2 },
}));
