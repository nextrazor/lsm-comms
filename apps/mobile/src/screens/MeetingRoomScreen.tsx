import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AndroidAudioTypePresets,
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
  type TrackReference,
} from "@livekit/react-native";
import {
  AudioPresets,
  DisconnectReason,
  RoomEvent,
  Track,
  type Participant,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type RoomConnectOptions,
  type RoomOptions,
} from "livekit-client";
import { Ionicons } from "@expo/vector-icons";
import type { Socket } from "socket.io-client";
import { mobileApi, resolveLivekitUrlForDevice } from "../api";
import {
  MobileAgentAudioPlayer,
  MobileFloorBargeInTracker,
  type MobileFloorSpeakerSample,
} from "../agentAudio";
import {
  attachMobileAppStateRecovery,
  classifyMobileDisconnectReason,
  setMobileKeepScreenOn,
} from "../callResilience";
import {
  buildMobileAudioCaptureOptions,
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getNoiseSuppressionMode,
  getVideoStreamConfig,
  saveNoiseSuppressionMode,
  saveVideoStreamConfig,
  type MobileNoiseSuppressionMode,
} from "../storage";
import {
  buildMobileVideoCaptureOptions,
  buildMobileVideoPublishOptions,
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
} from "../videoPresets";
import { MobileVideoStreamPicker } from "../components/MobileVideoStreamPicker";
import { MobileVirtualBackgroundPicker } from "../components/MobileVirtualBackgroundPicker";
import {
  DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  loadMobileVirtualBackground,
  saveMobileVirtualBackground,
  type MobileVirtualBackgroundSelection,
} from "../virtualBackgrounds";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { MobileBreakoutModal } from "../components/MobileBreakoutModal";
import {
  canParticipantEnterRoom,
  formatBreakoutCountdown,
  getBreakoutDisplayTitle,
  resolveBreakoutMoveAction,
} from "../breakoutRooms";
import {
  formatShortTime,
  getAvatarColor,
  getInitials,
  useAppTheme,
  type ThemePalette,
} from "../theme";
import type {
  ActiveAgentSessionDTO,
  ActiveCallState,
  AgentHeartbeatEventDTO,
  AgentMode,
  AgentSpeechEventDTO,
  AgentToolExecutionDTO,
  AgentToolProgressEventDTO,
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutRoomChatMessage,
  BreakoutSessionStateDTO,
  CallInviteDTO,
  MeetingActionItemDTO,
  MeetingActionItemStatus,
  MeetingAgentInsightsEventDTO,
  MeetingAiInsightsDTO,
  MeetingCatchUpResponseDTO,
  MeetingParticipantDTO,
  MeetingParticipantRole,
  PublicUser,
  RegisteredAgentDTO,
  SpeakerTalkTimeDTO,
  TranscriptUtteranceDTO,
  UserRole,
} from "../types";
import { joinMobileConversationRoom } from "../socket";
import { PlushkinModal, type MobileAudioChunkInput } from "../components/PlushkinModal";
import { ChatDetailScreen } from "./ChatDetailScreen";

interface MeetingRoomScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  callState: ActiveCallState;
  socket: Socket | null;
  minimized: boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onLeave: () => void;
  onCallEndedRemotely?: (reasonMessage?: string) => void;
  onShowToast?: (toast: {
    title: string;
    body?: string;
    kind?: "info" | "success" | "warning" | "error";
    actionLabel?: string;
    onAction?: () => void;
  }) => void;
}

function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/** Isolated 1s timer so ticks never re-render the video grid or LiveKitRoom tree */
function CallDurationText({ startedAt, style }: { startedAt: number; style?: object }) {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
  );

  useEffect(() => {
    const id = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => clearInterval(id);
  }, [startedAt]);

  return <Text style={style}>{formatDuration(elapsedSec)}</Text>;
}

const CONTROL_DATA_TOPIC = "lsm.room.control";
const MOBILE_AUDIO_VOL_MIN = 10;
const MOBILE_AUDIO_VOL_MAX = 150;
const MOBILE_AUDIO_VOL_DEFAULT = 100;
const MOBILE_SCREEN_AUDIO_VOL_MIN = 0;

function clampMobileVolumePercent(
  value: unknown,
  fallback = MOBILE_AUDIO_VOL_DEFAULT,
  min = MOBILE_AUDIO_VOL_MIN,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(MOBILE_AUDIO_VOL_MAX, Math.max(min, Math.round(value)));
}

function MobileVolumeControl({
  label,
  hint,
  value,
  min = MOBILE_AUDIO_VOL_MIN,
  accentColor,
  disabled = false,
  onChange,
  colors,
  styles,
}: {
  label: string;
  hint?: string;
  value: number;
  min?: number;
  accentColor: string;
  disabled?: boolean;
  onChange: (next: number) => void;
  colors: ReturnType<typeof useAppTheme>["colors"];
  styles: ReturnType<typeof createStyles>;
}) {
  const safeVal = clampMobileVolumePercent(value, MOBILE_AUDIO_VOL_DEFAULT, min);
  const fillPct = Math.max(
    0,
    Math.min(100, ((safeVal - min) / (MOBILE_AUDIO_VOL_MAX - min)) * 100),
  );
  return (
    <View style={styles.volumeRowBox}>
      <View style={styles.volumeRowHeader}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.volumeRowLabel} numberOfLines={1}>
            {label}
          </Text>
          {hint ? (
            <Text style={styles.volumeRowHint} numberOfLines={1}>
              {hint}
            </Text>
          ) : null}
        </View>
        <Pressable
          disabled={disabled}
          onPress={() => onChange(MOBILE_AUDIO_VOL_DEFAULT)}
          style={[styles.volumePctBadge, { borderColor: accentColor }]}
        >
          <Text style={[styles.volumePctText, { color: accentColor }]}>{safeVal}%</Text>
        </Pressable>
      </View>
      <View style={styles.volumeStepperRow}>
        <Pressable
          disabled={disabled || safeVal <= min}
          onPress={() => onChange(clampMobileVolumePercent(safeVal - 10, MOBILE_AUDIO_VOL_DEFAULT, min))}
          style={({ pressed }) => [
            styles.volumeStepBtn,
            (disabled || safeVal <= min) && { opacity: 0.4 },
            pressed && { opacity: 0.72 },
          ]}
          accessibilityLabel={`Уменьшить ${label}`}
        >
          <Ionicons name="remove" size={14} color={colors.text} />
        </Pressable>
        <View style={styles.volumeTrackBg}>
          <View
            style={[
              styles.volumeTrackFill,
              { width: `${fillPct}%`, backgroundColor: accentColor },
            ]}
          />
        </View>
        <Pressable
          disabled={disabled || safeVal >= MOBILE_AUDIO_VOL_MAX}
          onPress={() => onChange(clampMobileVolumePercent(safeVal + 10, MOBILE_AUDIO_VOL_DEFAULT, min))}
          style={({ pressed }) => [
            styles.volumeStepBtn,
            (disabled || safeVal >= MOBILE_AUDIO_VOL_MAX) && { opacity: 0.4 },
            pressed && { opacity: 0.72 },
          ]}
          accessibilityLabel={`Увеличить ${label}`}
        >
          <Ionicons name="add" size={14} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

function encodeUtf8(str: string): Uint8Array<ArrayBuffer> {
  if (typeof TextEncoder !== "undefined") {
    const encoded = new TextEncoder().encode(str);
    const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    copy.set(encoded);
    return copy;
  }
  const utf8 = unescape(encodeURIComponent(str));
  const out = new Uint8Array(new ArrayBuffer(utf8.length));
  for (let i = 0; i < utf8.length; i++) {
    out[i] = utf8.charCodeAt(i);
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(bytes);
    } catch {
      // Fallback below
    }
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += `%${bytes[i]!.toString(16).padStart(2, "0")}`;
  }
  return decodeURIComponent(binary);
}

/** Isolated 1s timer for breakout countdown so ticks never re-render the video grid */
function BreakoutCountdownText({
  targetIso,
  prefix = "",
  style,
}: {
  targetIso: string | null | undefined;
  prefix?: string;
  style?: object;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!targetIso) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [targetIso]);

  const formatted = formatBreakoutCountdown(targetIso, nowMs);
  if (!formatted) return null;
  return (
    <Text style={style}>
      {prefix}
      {formatted}
    </Text>
  );
}

const INVITE_STATUS_LABELS: Record<CallInviteDTO["status"], string> = {
  ringing: "Дозвон...",
  accepted: "Принял",
  declined: "Отклонил",
  missed: "Нет ответа",
  cancelled: "Отменено",
};

function isAgentParticipant(participant: { identity: string; metadata?: string | null }): boolean {
  if (participant.identity.startsWith("agent:")) return true;
  if (!participant.metadata) return false;
  try {
    const meta = JSON.parse(participant.metadata) as { isAiAgent?: boolean };
    return Boolean(meta?.isAiAgent);
  } catch {
    return false;
  }
}

interface ParticipantTrackBundle {
  camPub?: TrackReference;
  micPub?: TrackReference;
  screenPub?: TrackReference;
}

function parseAvatarFromMetadata(metadata?: string | null): string | null {
  if (!metadata) return null;
  try {
    const parsed = JSON.parse(metadata) as { avatarUrl?: unknown };
    return typeof parsed.avatarUrl === "string" && parsed.avatarUrl.trim()
      ? parsed.avatarUrl.trim()
      : null;
  } catch {
    return null;
  }
}

function isExternalFromMetadata(metadata?: string | null): boolean {
  if (!metadata) return false;
  try {
    const parsed = JSON.parse(metadata) as { isExternal?: unknown };
    return Boolean(parsed?.isExternal);
  } catch {
    return false;
  }
}

function extractUserIdFromIdentity(identity: string): string | null {
  return identity.startsWith("user:") ? identity.slice(5) : null;
}

interface ParticipantTileProps {
  serverUrl: string;
  avatarUrl?: string | null;
  videoTrackRef?: TrackReference;
  isScreenShare: boolean;
  useContainFit: boolean;
  tileHeight: number;
  isSpeaking: boolean;
  isMicEnabled: boolean;
  displayName: string;
  isLocal: boolean;
  isAiAgent: boolean;
  styles: ReturnType<typeof createStyles>;
}

const ParticipantTile = memo(function ParticipantTile({
  serverUrl,
  avatarUrl,
  videoTrackRef,
  isScreenShare,
  useContainFit,
  tileHeight,
  isSpeaking,
  isMicEnabled,
  displayName,
  isLocal,
  isAiAgent,
  styles,
}: ParticipantTileProps) {
  return (
    <View
      style={[
        styles.tile,
        { height: tileHeight },
        isSpeaking && styles.tileSpeaking,
      ]}
    >
      {videoTrackRef ? (
        <VideoTrack
          trackRef={videoTrackRef}
          style={styles.videoView}
          objectFit={useContainFit ? "contain" : "cover"}
        />
      ) : (
        <View style={styles.tilePlaceholder}>
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={displayName}
            avatarUrl={avatarUrl}
            size={64}
            fontSize={22}
          />
        </View>
      )}

      <View style={styles.tileLabel}>
        <Text style={styles.tileName} numberOfLines={1}>
          {displayName}
          {isLocal ? " (Вы)" : ""}
          {isScreenShare ? " • Экран" : ""}
        </Text>
        {isAiAgent && (
          <View style={styles.aiPill}>
            <Text style={styles.aiPillText}>ИИ</Text>
          </View>
        )}
        <Ionicons
          name={isMicEnabled ? "mic" : "mic-off"}
          size={13}
          color={isMicEnabled ? "#6ee7b7" : "#fda4af"}
        />
      </View>
    </View>
  );
});

function RoomContent({
  serverUrl,
  token,
  currentUserId,
  meetingId,
  createdById,
  title,
  isHost = false,
  isMeetingModerator = false,
  canModerateMeeting = false,
  meetingParticipants,
  onUpdateMeetingParticipants,
  recordingActive = false,
  recordingMode = null,
  recordingLayout = null,
  recordingBusy = false,
  onPressRecording,
  directCallRinging,
  startedAt,
  initialAudio,
  initialVideo,
  initialSpeakerEnabled = true,
  onDesiredAudioChange,
  onDesiredVideoChange,
  onSpeakerChange,
  switchingRoomRef,
  minimized,
  ringingInvites,
  socket,
  onSyncInvites,
  onCancelInvite,
  onOpenInvite,
  onOpenChat,
  onOpenPlushkin,
  micSettingsOpen,
  onOpenMicSettings,
  onCloseMicSettings,
  participantsModalOpen,
  onOpenParticipants,
  onCloseParticipants,
  canManageBreakouts = false,
  breakoutRoomsEnabled = false,
  togglingBreakoutsEnabled = false,
  onToggleBreakoutRoomsEnabled,
  breakoutState = null,
  activeBreakoutRoomId = null,
  activeBreakoutRoomName = null,
  switchingRoomLabel = null,
  lastBreakoutBroadcast = null,
  onDismissBreakoutBroadcast,
  pendingBreakoutInvite = null,
  onDismissPendingBreakoutInvite,
  incomingHelpAlert = null,
  onDismissHelpAlert,
  onResolveHelpAlert,
  onSwitchBreakoutRoom,
  onRequestBreakoutHelp,
  onOpenBreakouts,
  onReceiveBreakoutChat,
  sendBreakoutChatRef,
  breakoutChatUnread = 0,
  mainChatUnread = 0,
  myDisplayName,
  onShowToast,
  hasActiveAgent,
  hasActiveVoiceAgent,
  agentVoiceMuted,
  onFloorUpdate,
  onMinimize,
  onExpand,
  onLeave,
  onParticipantsChange,
  noiseMode,
  onChangeNoiseMode,
  videoStreamConfig,
  onChangeVideoStreamConfig,
  allowMemeBackgrounds,
  virtualBackground,
  onChangeVirtualBackground,
}: {
  serverUrl: string;
  token: string;
  currentUserId: string;
  meetingId: string;
  createdById?: string | null;
  title: string;
  isHost?: boolean;
  isMeetingModerator?: boolean;
  canModerateMeeting?: boolean;
  meetingParticipants: MeetingParticipantDTO[];
  onUpdateMeetingParticipants: (next: MeetingParticipantDTO[]) => void;
  recordingActive?: boolean;
  recordingMode?: "audio_video" | "audio_only" | null;
  recordingLayout?: "smart" | "speaker" | null;
  recordingBusy?: boolean;
  onPressRecording?: () => void;
  directCallRinging: boolean;
  startedAt: number;
  initialAudio: boolean;
  initialVideo: boolean;
  initialSpeakerEnabled?: boolean;
  onDesiredAudioChange: (next: boolean) => void;
  onDesiredVideoChange: (next: boolean) => void;
  onSpeakerChange: (next: boolean) => void;
  switchingRoomRef: { current: boolean };
  minimized: boolean;
  ringingInvites: CallInviteDTO[];
  socket: Socket | null;
  onSyncInvites: () => void;
  onCancelInvite: (inviteId: string) => void;
  onOpenInvite: () => void;
  onOpenChat: () => void;
  onOpenPlushkin: () => void;
  micSettingsOpen: boolean;
  onOpenMicSettings: () => void;
  onCloseMicSettings: () => void;
  participantsModalOpen: boolean;
  onOpenParticipants: () => void;
  onCloseParticipants: () => void;
  canManageBreakouts?: boolean;
  breakoutRoomsEnabled?: boolean;
  togglingBreakoutsEnabled?: boolean;
  onToggleBreakoutRoomsEnabled?: (enabled: boolean) => void;
  breakoutState?: BreakoutSessionStateDTO | null;
  activeBreakoutRoomId?: string | null;
  activeBreakoutRoomName?: string | null;
  switchingRoomLabel?: string | null;
  lastBreakoutBroadcast?: BreakoutBroadcastDTO | null;
  onDismissBreakoutBroadcast?: () => void;
  pendingBreakoutInvite?: { targetRoomId: string; targetRoomName: string } | null;
  onDismissPendingBreakoutInvite?: () => void;
  incomingHelpAlert?: BreakoutHelpRequestDTO | null;
  onDismissHelpAlert?: (requestId: string) => void;
  onResolveHelpAlert?: (requestId: string) => void;
  onSwitchBreakoutRoom?: (targetRoomId: string | null, targetRoomName?: string) => void;
  onRequestBreakoutHelp?: () => void;
  onOpenBreakouts?: () => void;
  onReceiveBreakoutChat?: (msg: BreakoutRoomChatMessage) => void;
  sendBreakoutChatRef?: { current: ((text: string) => Promise<void>) | null };
  breakoutChatUnread?: number;
  mainChatUnread?: number;
  myDisplayName?: string;
  onShowToast?: (toast: {
    title: string;
    body?: string;
    kind?: "info" | "success" | "warning" | "error";
    actionLabel?: string;
    onAction?: () => void;
  }) => void;
  hasActiveAgent: boolean;
  hasActiveVoiceAgent: boolean;
  agentVoiceMuted: boolean;
  onFloorUpdate: (samples: MobileFloorSpeakerSample[], forceSend?: boolean) => boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onLeave: () => void;
  onParticipantsChange: (identities: string[]) => void;
  noiseMode: MobileNoiseSuppressionMode;
  onChangeNoiseMode: (mode: MobileNoiseSuppressionMode) => void;
  videoStreamConfig: MobileVideoStreamConfig;
  onChangeVideoStreamConfig: (next: MobileVideoStreamConfig) => void;
  allowMemeBackgrounds: boolean;
  virtualBackground: MobileVirtualBackgroundSelection;
  onChangeVirtualBackground: (next: MobileVirtualBackgroundSelection) => void;
}) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const room = useRoomContext();
  const participants = useParticipants();
  const tracks = useTracks(
    [Track.Source.Camera, Track.Source.Microphone, Track.Source.ScreenShare],
    {
      onlySubscribed: false,
    },
  );
  const trackByParticipantSid = useMemo(() => {
    const map = new Map<string, ParticipantTrackBundle>();
    for (const t of tracks) {
      if (!isTrackReference(t)) continue;
      const sid = t.participant.sid || t.participant.identity;
      let bundle = map.get(sid);
      if (!bundle) {
        bundle = {};
        map.set(sid, bundle);
      }
      if (t.source === Track.Source.Camera) {
        if (!bundle.camPub || (!t.publication.isMuted && bundle.camPub.publication.isMuted)) {
          bundle.camPub = t;
        }
      } else if (t.source === Track.Source.Microphone) {
        if (!bundle.micPub || (!t.publication.isMuted && bundle.micPub.publication.isMuted)) {
          bundle.micPub = t;
        }
      } else if (t.source === Track.Source.ScreenShare && t.publication.kind === Track.Kind.Video) {
        if (
          !bundle.screenPub ||
          (!t.publication.isMuted && bundle.screenPub.publication.isMuted)
        ) {
          bundle.screenPub = t;
        }
      }
    }
    return map;
  }, [tracks]);
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const [speakerEnabled, setSpeakerEnabled] = useState(initialSpeakerEnabled);
  const [specialMeetingOpen, setSpecialMeetingOpen] = useState(false);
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
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();

  const desiredMicRef = useRef(initialAudio);
  desiredMicRef.current = initialAudio;
  const desiredCamRef = useRef(initialVideo);
  desiredCamRef.current = initialVideo;
  const speakerEnabledRef = useRef(speakerEnabled);
  speakerEnabledRef.current = speakerEnabled;
  const noiseModeRef = useRef<MobileNoiseSuppressionMode>(noiseMode);
  noiseModeRef.current = noiseMode;
  const videoStreamRef = useRef<MobileVideoStreamConfig>(videoStreamConfig);
  videoStreamRef.current = videoStreamConfig;
  const syncInFlightRef = useRef(false);

  useEffect(() => {
    setSpeakerEnabled(initialSpeakerEnabled);
    speakerEnabledRef.current = initialSpeakerEnabled;
  }, [initialSpeakerEnabled]);

  useEffect(() => {
    onParticipantsChange(participants.map((p) => p.identity));
  }, [participants, onParticipantsChange]);

  const resyncLocalMedia = useCallback(async () => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    try {
      try {
        await AudioSession.startAudioSession();
      } catch {
        // Ignore if already started
      }
      if (desiredMicRef.current) {
        const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
        const mst = micPub?.track?.mediaStreamTrack;
        if (!micPub || micPub.isMuted || !mst || mst.readyState !== "live") {
          await localParticipant
            .setMicrophoneEnabled(true, buildMobileAudioCaptureOptions(noiseModeRef.current))
            .catch(() => {});
        }
      }
      if (desiredCamRef.current) {
        const camPub = localParticipant.getTrackPublication(Track.Source.Camera);
        const mst = camPub?.track?.mediaStreamTrack;
        if (!camPub || camPub.isMuted || !mst || mst.readyState !== "live") {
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
    let reconnectedTimer: ReturnType<typeof setTimeout> | null = null;
    const handleReconnecting = () => setReconnecting(true);
    const handleReconnected = () => {
      setReconnecting(false);
      onSyncInvites();
      if (reconnectedTimer) clearTimeout(reconnectedTimer);
      reconnectedTimer = setTimeout(() => {
        reconnectedTimer = null;
        void resyncLocalMedia();
      }, 300);
    };
    const handleConnected = () => {
      setReconnecting(false);
      void AudioSession.selectAudioOutput(
        Platform.OS === "ios"
          ? speakerEnabledRef.current
            ? "force_speaker"
            : "default"
          : speakerEnabledRef.current
            ? "speaker"
            : "earpiece",
      ).catch(() => {});
    };
    const handleTrackMuted = (pub: { source?: Track.Source }, participant: Participant) => {
      if (!participant.isLocal) return;
      if (switchingRoomRef.current || room.state === "disconnected") return;
      if (pub.source === Track.Source.Microphone) {
        desiredMicRef.current = false;
        onDesiredAudioChange(false);
      } else if (pub.source === Track.Source.Camera) {
        desiredCamRef.current = false;
        onDesiredVideoChange(false);
      }
    };

    room.on(RoomEvent.Reconnecting, handleReconnecting);
    room.on(RoomEvent.Reconnected, handleReconnected);
    room.on(RoomEvent.Connected, handleConnected);
    room.on(RoomEvent.TrackMuted, handleTrackMuted);
    return () => {
      if (reconnectedTimer) clearTimeout(reconnectedTimer);
      room.off(RoomEvent.Reconnecting, handleReconnecting);
      room.off(RoomEvent.Reconnected, handleReconnected);
      room.off(RoomEvent.Connected, handleConnected);
      room.off(RoomEvent.TrackMuted, handleTrackMuted);
    };
  }, [room, resyncLocalMedia, onSyncInvites, onDesiredAudioChange, onDesiredVideoChange, switchingRoomRef]);

  useEffect(() => {
    const sendFn = async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;
      const msg: BreakoutRoomChatMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        senderIdentity: localParticipant.identity,
        senderName: localParticipant.name || myDisplayName || localParticipant.identity,
        text: trimmed,
        sentAt: new Date().toISOString(),
      };
      const encoded = encodeUtf8(
        JSON.stringify({
          type: "breakout_chat",
          ...msg,
        }),
      );
      await localParticipant.publishData(encoded, {
        reliable: true,
        topic: CONTROL_DATA_TOPIC,
      });
      onReceiveBreakoutChat?.(msg);
    };
    if (sendBreakoutChatRef) {
      sendBreakoutChatRef.current = sendFn;
    }
    return () => {
      if (sendBreakoutChatRef && sendBreakoutChatRef.current === sendFn) {
        sendBreakoutChatRef.current = null;
      }
    };
  }, [localParticipant, myDisplayName, onReceiveBreakoutChat, sendBreakoutChatRef]);

  useEffect(() => {
    const handleDataReceived = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: unknown,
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
          const nextVol = clampMobileVolumePercent(parsed.volumePercent);
          const appliedLocally = parsed.appliedLocally !== false;
          setRemoteMicVolumes((prev) => ({
            ...prev,
            [participant.identity]: { volumePercent: nextVol, appliedLocally },
          }));
        } else if (
          parsed.type === "breakout_chat" &&
          typeof parsed.id === "string" &&
          typeof parsed.text === "string" &&
          parsed.text.trim().length > 0
        ) {
          onReceiveBreakoutChat?.({
            id: parsed.id,
            senderIdentity: parsed.senderIdentity || participant?.identity || "unknown",
            senderName:
              parsed.senderName || participant?.name || participant?.identity || "Участник",
            text: parsed.text,
            sentAt: parsed.sentAt || new Date().toISOString(),
          });
        }
      } catch {
        // Ignore malformed DataChannel packet
      }
    };

    room.on(RoomEvent.DataReceived, handleDataReceived);
    return () => {
      room.off(RoomEvent.DataReceived, handleDataReceived);
    };
  }, [room, onReceiveBreakoutChat]);

  // Синхронизируем громкость своего микрофона по DataChannel (для Mobile используем согласованный receiver-gain)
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
    broadcastMicVolume();
    room.on(RoomEvent.ParticipantConnected, broadcastMicVolume);
    room.on(RoomEvent.Connected, broadcastMicVolume);
    room.on(RoomEvent.Reconnected, broadcastMicVolume);
    return () => {
      room.off(RoomEvent.ParticipantConnected, broadcastMicVolume);
      room.off(RoomEvent.Connected, broadcastMicVolume);
      room.off(RoomEvent.Reconnected, broadcastMicVolume);
    };
  }, [localParticipant, room, selfMicVolumePercent]);

  // Применяем локальную громкость собеседников (10-150%) на нативных RemoteAudioTrack
  useEffect(() => {
    const syncRemoteVolumes = () => {
      for (const remote of room.remoteParticipants.values()) {
        const localPct = clampMobileVolumePercent(
          localParticipantVolumes[remote.identity],
          MOBILE_AUDIO_VOL_DEFAULT,
        );
        const remoteMic = remoteMicVolumes[remote.identity];
        let gain = localPct / 100;
        if (remoteMic && remoteMic.appliedLocally === false) {
          gain *= clampMobileVolumePercent(remoteMic.volumePercent) / 100;
        }
        const safeGain = Math.min(2.25, Math.max(0.05, Number(gain.toFixed(4))));
        const screenVolPct = clampMobileVolumePercent(
          localScreenShareVolumes[remote.identity],
          MOBILE_AUDIO_VOL_DEFAULT,
          MOBILE_SCREEN_AUDIO_VOL_MIN,
        );
        const screenGain = Number((screenVolPct / 100).toFixed(4));
        for (const pub of remote.audioTrackPublications.values()) {
          const track = pub.track as RemoteAudioTrack | undefined;
          if (track && typeof track.setVolume === "function") {
            try {
              track.setVolume(
                pub.source === Track.Source.ScreenShareAudio ? screenGain : safeGain,
              );
            } catch {
              // ignore platform track errors
            }
          }
        }
      }
    };
    syncRemoteVolumes();
    room.on(RoomEvent.TrackSubscribed, syncRemoteVolumes);
    room.on(RoomEvent.TrackUnmuted, syncRemoteVolumes);
    room.on(RoomEvent.ParticipantConnected, syncRemoteVolumes);
    room.on(RoomEvent.Connected, syncRemoteVolumes);
    room.on(RoomEvent.Reconnected, syncRemoteVolumes);
    return () => {
      room.off(RoomEvent.TrackSubscribed, syncRemoteVolumes);
      room.off(RoomEvent.TrackUnmuted, syncRemoteVolumes);
      room.off(RoomEvent.ParticipantConnected, syncRemoteVolumes);
      room.off(RoomEvent.Connected, syncRemoteVolumes);
      room.off(RoomEvent.Reconnected, syncRemoteVolumes);
    };
  }, [room, localParticipantVolumes, localScreenShareVolumes, remoteMicVolumes]);

  useEffect(() => {
    if (!socket) return;
    let noticeTimer: ReturnType<typeof setTimeout> | null = null;
    const showNotice = (msg: string) => {
      setModerationNotice(msg);
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        noticeTimer = null;
        setModerationNotice(null);
      }, 4500);
    };

    const onModerated = (ev: {
      meetingId: string;
      action:
        | "mute_participant"
        | "mute_video"
        | "mute_all"
        | "kick_participant"
        | "role_changed"
        | "set_participant_mic_volume"
        | "set_all_mic_volume";
      actorName: string;
      actorIdentity?: string | null;
      targetIdentity?: string | null;
      targetUserId?: string | null;
      newRole?: MeetingParticipantRole | null;
      volumePercent?: number | null;
      excludeIdentities?: string[];
    }) => {
      if (ev.meetingId !== meetingId) return;
      const myIdentity = localParticipant.identity;
      const targetsMeByIdentity = Boolean(ev.targetIdentity && ev.targetIdentity === myIdentity);
      const targetsMeByUser = Boolean(ev.targetUserId && ev.targetUserId === currentUserId);

      if (ev.action === "set_participant_mic_volume" && typeof ev.volumePercent === "number") {
        const nextVol = clampMobileVolumePercent(ev.volumePercent);
        if (targetsMeByIdentity || targetsMeByUser) {
          setSelfMicVolumePercent(nextVol);
          const msg = `Громкость вашего микрофона: ${nextVol}% (${ev.actorName})`;
          showNotice(msg);
          onShowToast?.({ title: "Модерация", body: msg, kind: "info" });
        }
        if (ev.targetIdentity) {
          setRemoteMicVolumes((prev) => ({
            ...prev,
            [ev.targetIdentity!]: {
              volumePercent: nextVol,
              appliedLocally: prev[ev.targetIdentity!]?.appliedLocally ?? true,
            },
          }));
        }
      } else if (ev.action === "set_all_mic_volume" && typeof ev.volumePercent === "number") {
        const nextVol = clampMobileVolumePercent(ev.volumePercent);
        const excludedSet = new Set(ev.excludeIdentities ?? []);
        const isActorSelf = Boolean(ev.actorIdentity && ev.actorIdentity === myIdentity);
        const isSelfExcluded = isActorSelf || excludedSet.has(myIdentity);
        if (!isSelfExcluded) {
          setSelfMicVolumePercent(nextVol);
          const msg = `Громкость микрофона всем: ${nextVol}% (${ev.actorName})`;
          showNotice(msg);
          onShowToast?.({ title: "Модерация", body: msg, kind: "info" });
        }
        setRemoteMicVolumes((prev) => {
          const next = { ...prev };
          for (const rp of room.remoteParticipants.values()) {
            if (rp.identity.startsWith("agent:")) continue;
            if ((ev.actorIdentity && rp.identity === ev.actorIdentity) || excludedSet.has(rp.identity)) {
              continue;
            }
            next[rp.identity] = {
              volumePercent: nextVol,
              appliedLocally: prev[rp.identity]?.appliedLocally ?? true,
            };
          }
          return next;
        });
      } else if (ev.action === "mute_video" && targetsMeByIdentity) {
        desiredCamRef.current = false;
        onDesiredVideoChange(false);
        void localParticipant.setCameraEnabled(false).catch(() => {});
        const msg = `Камера выключена (${ev.actorName})`;
        showNotice(msg);
        onShowToast?.({ title: "Модерация", body: msg, kind: "warning" });
      } else if (ev.action === "mute_participant" && targetsMeByIdentity) {
        desiredMicRef.current = false;
        onDesiredAudioChange(false);
        void localParticipant.setMicrophoneEnabled(false).catch(() => {});
        const msg = `Микрофон выключен (${ev.actorName})`;
        showNotice(msg);
        onShowToast?.({ title: "Модерация", body: msg, kind: "warning" });
      } else if (ev.action === "mute_all" && !isHost && !isMeetingModerator) {
        desiredMicRef.current = false;
        onDesiredAudioChange(false);
        void localParticipant.setMicrophoneEnabled(false).catch(() => {});
        const msg = `Микрофоны выключены (${ev.actorName})`;
        showNotice(msg);
        onShowToast?.({ title: "Модерация", body: msg, kind: "warning" });
      } else if (ev.action === "role_changed" && targetsMeByUser) {
        const msg =
          ev.newRole === "moderator"
            ? `${ev.actorName} назначил(а) вас модератором`
            : `${ev.actorName} снял(а) с вас роль модератора`;
        showNotice(msg);
        onShowToast?.({
          title: ev.newRole === "moderator" ? "Назначены права" : "Права обновлены",
          body: msg,
          kind: "info",
        });
      }
    };

    socket.on("meeting:moderated", onModerated);
    return () => {
      if (noticeTimer) clearTimeout(noticeTimer);
      socket.off("meeting:moderated", onModerated);
    };
  }, [
    socket,
    meetingId,
    localParticipant,
    currentUserId,
    isHost,
    isMeetingModerator,
    onDesiredAudioChange,
    onDesiredVideoChange,
    onShowToast,
  ]);

  // Only run the 1.8s floor heartbeat and speaker tracking when an active_voice AI agent is in the room
  useEffect(() => {
    if (!hasActiveVoiceAgent) return;
    let lastSentSpeakers: string[] = [];
    let bargeInPollTimer: ReturnType<typeof setTimeout> | null = null;

    const clearBargeInPoll = () => {
      if (bargeInPollTimer !== null) {
        clearTimeout(bargeInPollTimer);
        bargeInPollTimer = null;
      }
    };

    const readHumanSpeakerSamples = (speakers?: Participant[]): MobileFloorSpeakerSample[] => {
      const list = speakers ?? room.activeSpeakers ?? [];
      const localId = room.localParticipant.identity;
      const localMicOn = room.localParticipant.isMicrophoneEnabled;
      return list
        .filter((s) => !isAgentParticipant(s) && (localMicOn || s.identity !== localId))
        .map((s) => ({
          identity: s.identity,
          audioLevel: typeof s.audioLevel === "number" ? s.audioLevel : undefined,
        }));
    };

    const reportFloor = (samples: MobileFloorSpeakerSample[], forceSend = false) => {
      lastSentSpeakers = samples.map((s) => s.identity);
      const shouldPoll = onFloorUpdate(samples, forceSend);
      if (shouldPoll) {
        if (bargeInPollTimer === null) {
          bargeInPollTimer = setTimeout(() => {
            bargeInPollTimer = null;
            reportFloor(readHumanSpeakerSamples(), false);
          }, 200);
        }
      } else {
        clearBargeInPoll();
      }
    };

    const handleActiveSpeakers = (speakers: Participant[]) => {
      reportFloor(readHumanSpeakerSamples(speakers), false);
    };
    const handleLocalTrackMuted = () => {
      const localId = room.localParticipant.identity;
      if (lastSentSpeakers.includes(localId)) {
        reportFloor(readHumanSpeakerSamples(), true);
      }
    };
    const floorHeartbeat = setInterval(() => {
      const current = readHumanSpeakerSamples();
      if (current.length > 0 || lastSentSpeakers.length > 0) {
        reportFloor(current, current.length > 0);
      }
    }, 1800);
    room.on(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
    room.on(RoomEvent.TrackMuted, handleLocalTrackMuted);
    room.on(RoomEvent.LocalTrackUnpublished, handleLocalTrackMuted);
    return () => {
      clearBargeInPoll();
      clearInterval(floorHeartbeat);
      room.off(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
      room.off(RoomEvent.TrackMuted, handleLocalTrackMuted);
      room.off(RoomEvent.LocalTrackUnpublished, handleLocalTrackMuted);
      if (lastSentSpeakers.length > 0) {
        onFloorUpdate([], true);
      }
    };
  }, [room, hasActiveVoiceAgent, onFloorUpdate]);

  useEffect(() => {
    const syncAgentSubscriptions = () => {
      for (const participant of room.remoteParticipants.values()) {
        if (!isAgentParticipant(participant)) continue;
        for (const pub of participant.audioTrackPublications.values()) {
          if (pub.kind === Track.Kind.Audio && typeof pub.setSubscribed === "function") {
            pub.setSubscribed(!agentVoiceMuted);
          }
        }
      }
    };

    const handleTrackSubscribed = (
      _track: RemoteTrack,
      pub: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (!agentVoiceMuted) return;
      if (!isAgentParticipant(participant)) return;
      if (pub.kind === Track.Kind.Audio && typeof pub.setSubscribed === "function") {
        pub.setSubscribed(false);
      }
    };

    syncAgentSubscriptions();
    room.on(RoomEvent.TrackPublished, syncAgentSubscriptions);
    room.on(RoomEvent.TrackSubscribed, handleTrackSubscribed);
    room.on(RoomEvent.ParticipantConnected, syncAgentSubscriptions);
    room.on(RoomEvent.ParticipantMetadataChanged, syncAgentSubscriptions);
    room.on(RoomEvent.Connected, syncAgentSubscriptions);
    room.on(RoomEvent.Reconnected, syncAgentSubscriptions);
    return () => {
      room.off(RoomEvent.TrackPublished, syncAgentSubscriptions);
      room.off(RoomEvent.TrackSubscribed, handleTrackSubscribed);
      room.off(RoomEvent.ParticipantConnected, syncAgentSubscriptions);
      room.off(RoomEvent.ParticipantMetadataChanged, syncAgentSubscriptions);
      room.off(RoomEvent.Connected, syncAgentSubscriptions);
      room.off(RoomEvent.Reconnected, syncAgentSubscriptions);
    };
  }, [room, agentVoiceMuted]);

  useEffect(() => {
    let appStateTimer: ReturnType<typeof setTimeout> | null = null;
    const detach = attachMobileAppStateRecovery(socket, () => {
      onSyncInvites();
      if (appStateTimer) clearTimeout(appStateTimer);
      appStateTimer = setTimeout(() => {
        appStateTimer = null;
        void resyncLocalMedia();
      }, 350);
    });
    return () => {
      if (appStateTimer) clearTimeout(appStateTimer);
      detach();
    };
  }, [socket, resyncLocalMedia, onSyncInvites]);

  const toggleMic = async () => {
    const next = !isMicrophoneEnabled;
    desiredMicRef.current = next;
    onDesiredAudioChange(next);
    if (next) {
      await localParticipant.setMicrophoneEnabled(
        true,
        buildMobileAudioCaptureOptions(noiseModeRef.current),
      );
    } else {
      await localParticipant.setMicrophoneEnabled(false);
    }
  };

  const handleSelectNoiseMode = async (nextMode: MobileNoiseSuppressionMode) => {
    if (noiseApplying) return;
    setNoiseApplying(true);
    noiseModeRef.current = nextMode;
    onChangeNoiseMode(nextMode);
    try {
      await saveNoiseSuppressionMode(nextMode);
      try {
        await AudioSession.configureAudio({
          android: {
            preferredOutputList: speakerEnabled ? ["speaker", "earpiece"] : ["earpiece", "speaker"],
            audioTypeOptions:
              nextMode === "off"
                ? AndroidAudioTypePresets.media
                : AndroidAudioTypePresets.communication,
          },
          ios: {
            defaultOutput: speakerEnabled ? "speaker" : "earpiece",
          },
        });
      } catch {
        // Ignore on unsupported devices
      }
      if (isMicrophoneEnabled && desiredMicRef.current) {
        await localParticipant.setMicrophoneEnabled(false).catch(() => {});
        if (desiredMicRef.current) {
          await localParticipant
            .setMicrophoneEnabled(true, buildMobileAudioCaptureOptions(nextMode))
            .catch(() => {});
        }
      }
    } finally {
      setNoiseApplying(false);
    }
  };

  const toggleCam = async () => {
    const next = !isCameraEnabled;
    desiredCamRef.current = next;
    onDesiredVideoChange(next);
    if (next) {
      await localParticipant.setCameraEnabled(
        true,
        buildMobileVideoCaptureOptions(videoStreamRef.current),
        buildMobileVideoPublishOptions(videoStreamRef.current),
      );
    } else {
      await localParticipant.setCameraEnabled(false);
    }
  };

  const handleSelectVideoStream = async (nextConfig: MobileVideoStreamConfig) => {
    if (videoApplying) return;
    setVideoApplying(true);
    videoStreamRef.current = nextConfig;
    onChangeVideoStreamConfig(nextConfig);
    try {
      await saveVideoStreamConfig(nextConfig);
      if (isCameraEnabled && desiredCamRef.current) {
        await localParticipant.setCameraEnabled(false).catch(() => {});
        if (desiredCamRef.current) {
          await localParticipant
            .setCameraEnabled(
              true,
              buildMobileVideoCaptureOptions(nextConfig),
              buildMobileVideoPublishOptions(nextConfig),
            )
            .catch(() => {});
        }
      }
    } finally {
      setVideoApplying(false);
    }
  };

  const flipCamera = () => {
    const camPub = localParticipant.getTrackPublication(Track.Source.Camera);
    const track = camPub?.track as
      | { mediaStreamTrack?: { _switchCamera?: () => void } }
      | undefined;
    track?.mediaStreamTrack?._switchCamera?.();
  };

  const toggleSpeaker = async () => {
    const next = !speakerEnabled;
    setSpeakerEnabled(next);
    speakerEnabledRef.current = next;
    onSpeakerChange(next);
    try {
      await AudioSession.selectAudioOutput(
        Platform.OS === "ios"
          ? next
            ? "force_speaker"
            : "default"
          : next
            ? "speaker"
            : "earpiece",
      );
    } catch {
      // Ignore on unsupported devices
    }
  };

  // Pick a featured video track for minimized PiP preview (ScreenShare > active speaker > remote camera > local camera)
  const featuredTrack = useMemo(() => {
    const screen = tracks.find(
      (t) => isTrackReference(t) && t.source === Track.Source.ScreenShare && !t.publication.isMuted,
    );
    if (screen && isTrackReference(screen)) return screen;

    const speakingRemote = tracks.find(
      (t) =>
        isTrackReference(t) &&
        t.source === Track.Source.Camera &&
        !t.publication.isMuted &&
        !t.participant.isLocal &&
        t.participant.isSpeaking,
    );
    if (speakingRemote && isTrackReference(speakingRemote)) return speakingRemote;

    const anyRemote = tracks.find(
      (t) =>
        isTrackReference(t) &&
        t.source === Track.Source.Camera &&
        !t.publication.isMuted &&
        !t.participant.isLocal,
    );
    if (anyRemote && isTrackReference(anyRemote)) return anyRemote;

    const localCam = tracks.find(
      (t) => isTrackReference(t) && t.source === Track.Source.Camera && !t.publication.isMuted,
    );
    return localCam && isTrackReference(localCam) ? localCam : null;
  }, [tracks]);

  if (minimized) {
    const speakingParticipant =
      participants.find((p) => p.isSpeaking && !p.isLocal) ??
      participants.find((p) => !p.isLocal) ??
      participants[0];

    return (
      <View testID="minimized-call-overlay" style={styles.minimizedBar}>
        <Pressable
          testID="minimized-call-expand-btn"
          style={({ pressed }) => [styles.minimizedMain, pressed && { opacity: 0.72 }]}
          onPress={onExpand}
        >
          <View style={styles.minimizedThumb}>
            {featuredTrack ? (
              <VideoTrack
                trackRef={featuredTrack}
                style={styles.minimizedThumbVideo}
                objectFit={featuredTrack.source === Track.Source.ScreenShare ? "contain" : "cover"}
              />
            ) : (
              <View
                style={[
                  styles.minimizedThumbAvatar,
                  {
                    backgroundColor: getAvatarColor(
                      speakingParticipant?.name || speakingParticipant?.identity || title,
                    ),
                  },
                ]}
              >
                <Ionicons name="videocam" size={18} color="#fff" />
              </View>
            )}
          </View>

          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.minimizedTitle} numberOfLines={1}>
              {title}
            </Text>
            <View style={styles.minimizedMetaRow}>
              <View
                style={[
                  styles.minimizedDot,
                  { backgroundColor: reconnecting ? colors.warning : colors.success },
                ]}
              />
              <CallDurationText startedAt={startedAt} style={styles.minimizedMeta} />
              <Text style={styles.minimizedMeta}>• {participants.length} уч.</Text>
            </View>
          </View>
        </Pressable>

        <Pressable
          testID="minimized-call-mic-btn"
          hitSlop={8}
          style={({ pressed }) => [
            styles.miniBtn,
            !isMicrophoneEnabled && styles.ctrlBtnMuted,
            pressed && { opacity: 0.72 },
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
          style={({ pressed }) => [styles.miniBtn, pressed && { opacity: 0.72 }]}
          onPress={onExpand}
        >
          <Ionicons name="expand-outline" size={18} color={colors.text} />
        </Pressable>

        <Pressable
          testID="minimized-call-hangup-btn"
          hitSlop={8}
          style={({ pressed }) => [styles.miniBtn, styles.hangupBtn, pressed && { opacity: 0.72 }]}
          onPress={onLeave}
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

  // Adaptive tile height based on available viewport & participant count
  const availableGridHeight = Math.max(320, windowHeight - 190);
  const numColumns = participants.length <= 2 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(participants.length / numColumns));
  const computedTileHeight =
    participants.length === 1
      ? Math.min(availableGridHeight - 24, 520)
      : participants.length === 2
        ? Math.max(210, Math.floor((availableGridHeight - 36) / 2))
        : Math.max(160, Math.floor((availableGridHeight - 40) / Math.min(rows, 3)));
  const isLandscape = windowWidth > windowHeight;

  const renderParticipantTile = useCallback(
    ({ item: participant }: { item: Participant }) => {
      const bundle = trackByParticipantSid.get(participant.sid || participant.identity);
      const screenTrackRef =
        bundle?.screenPub && !bundle.screenPub.publication.isMuted ? bundle.screenPub : undefined;
      const camTrackRef =
        bundle?.camPub && !bundle.camPub.publication.isMuted ? bundle.camPub : undefined;
      const videoTrackRef = screenTrackRef ?? camTrackRef;
      const isScreenShare = Boolean(screenTrackRef);
      const dims = videoTrackRef?.publication.dimensions;
      const isPortraitTrack = Boolean(dims && dims.height > dims.width);
      const useContainFit = isScreenShare || (isPortraitTrack && isLandscape);

      const displayName = participant.name || participant.identity;
      const isAiAgent = isAgentParticipant(participant);
      const avatarUrl = parseAvatarFromMetadata(participant.metadata);
      const isMicEnabled = bundle?.micPub
        ? !bundle.micPub.publication.isMuted
        : participant.isMicrophoneEnabled;

      return (
        <ParticipantTile
          serverUrl={serverUrl}
          avatarUrl={avatarUrl}
          videoTrackRef={videoTrackRef}
          isScreenShare={isScreenShare}
          useContainFit={useContainFit}
          tileHeight={computedTileHeight}
          isSpeaking={participant.isSpeaking}
          isMicEnabled={isMicEnabled}
          displayName={displayName}
          isLocal={participant.isLocal}
          isAiAgent={isAiAgent}
          styles={styles}
        />
      );
    },
    [serverUrl, trackByParticipantSid, computedTileHeight, isLandscape, styles],
  );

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
      volumePercent?: number,
    ) => {
      const busyKey = identity ? `${action}:${identity}` : action;
      if (moderationBusyKey) return;
      setModerationBusyKey(busyKey);
      setModerationError(null);
      try {
        await mobileApi.moderateMeeting(serverUrl, token, meetingId, {
          action,
          ...(identity ? { identity } : {}),
          ...(typeof volumePercent === "number"
            ? { volumePercent: clampMobileVolumePercent(volumePercent) }
            : {}),
        });
      } catch (err) {
        setModerationError(
          err instanceof Error ? err.message : "Не удалось выполнить действие модерации",
        );
      } finally {
        setModerationBusyKey(null);
      }
    },
    [meetingId, moderationBusyKey, serverUrl, token],
  );

  const handleSetLocalParticipantVolume = useCallback(
    (identity: string, nextVolumePercent: number) => {
      const clamped = clampMobileVolumePercent(nextVolumePercent);
      setLocalParticipantVolumes((prev) => {
        const next = { ...prev };
        if (clamped === MOBILE_AUDIO_VOL_DEFAULT) {
          delete next[identity];
        } else {
          next[identity] = clamped;
        }
        return next;
      });
    },
    [],
  );

  const handleSetLocalScreenShareVolume = useCallback(
    (identity: string, nextVolumePercent: number) => {
      const clamped = clampMobileVolumePercent(
        nextVolumePercent,
        MOBILE_AUDIO_VOL_DEFAULT,
        MOBILE_SCREEN_AUDIO_VOL_MIN,
      );
      setLocalScreenShareVolumes((prev) => {
        const next = { ...prev };
        if (clamped === MOBILE_AUDIO_VOL_DEFAULT) {
          delete next[identity];
        } else {
          next[identity] = clamped;
        }
        return next;
      });
    },
    [],
  );

  const handleModerateParticipantMicVolume = useCallback(
    (identity: string, nextVolumePercent: number) => {
      const clamped = clampMobileVolumePercent(nextVolumePercent);
      setRemoteMicVolumes((prev) => ({
        ...prev,
        [identity]: {
          volumePercent: clamped,
          appliedLocally: prev[identity]?.appliedLocally ?? true,
        },
      }));
      void handleModerateAction("set_participant_mic_volume", identity, clamped);
    },
    [handleModerateAction],
  );

  const handleToggleParticipantModerator = useCallback(
    async (userId: string, nextRole: "moderator" | "participant") => {
      const busyKey = `role:${userId}`;
      if (moderationBusyKey) return;
      setModerationBusyKey(busyKey);
      setModerationError(null);
      try {
        const res = await mobileApi.updateMeetingParticipantRole(
          serverUrl,
          token,
          meetingId,
          userId,
          nextRole,
        );
        onUpdateMeetingParticipants(res.participants);
      } catch (err) {
        setModerationError(
          err instanceof Error ? err.message : "Не удалось обновить роль участника",
        );
      } finally {
        setModerationBusyKey(null);
      }
    },
    [meetingId, moderationBusyKey, onUpdateMeetingParticipants, serverUrl, token],
  );

  const offlineInvitedParticipants = useMemo(() => {
    const activeIds = new Set(participants.map((p) => p.identity));
    return meetingParticipants.filter((mp) => !activeIds.has(`user:${mp.userId}`));
  }, [meetingParticipants, participants]);

  const breakoutSession = breakoutState?.session ?? null;
  const isBreakoutOpenOrClosing =
    breakoutSession?.status === "open" || breakoutSession?.status === "closing";
  const showBreakoutsHeaderButton =
    (canManageBreakouts && breakoutRoomsEnabled) || isBreakoutOpenOrClosing;
  const openHelpCount = useMemo(
    () => (breakoutSession?.helpRequests ?? []).filter((h) => h.status === "open").length,
    [breakoutSession?.helpRequests],
  );
  const canReturnToMain = useMemo(
    () =>
      canParticipantEnterRoom({
        canManage: canManageBreakouts,
        session: breakoutSession,
        myAssignedRoomId: breakoutState?.myAssignedRoomId ?? null,
        targetRoomId: null,
      }),
    [canManageBreakouts, breakoutSession, breakoutState?.myAssignedRoomId],
  );
  const displayRoomTitle = getBreakoutDisplayTitle(title, activeBreakoutRoomName);

  return (
    <View style={styles.roomContainer}>
      <View style={styles.roomHeader}>
        <Pressable
          testID="call-minimize-btn"
          hitSlop={8}
          style={({ pressed }) => [styles.headerIconBtn, pressed && { opacity: 0.72 }]}
          onPress={onMinimize}
        >
          <Ionicons name="chevron-down" size={20} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 72 }}>
          <Text style={styles.roomTitle} numberOfLines={1}>
            {displayRoomTitle}
          </Text>
          <View style={styles.roomSubtitleRow}>
            {reconnecting ? (
              <Text style={[styles.roomSubtitle, { color: colors.warning }]}>
                Переподключение...
              </Text>
            ) : directCallRinging && participants.length < 2 ? (
              <Text style={styles.roomSubtitle}>Вызов... (ожидание ответа)</Text>
            ) : (
              <>
                <CallDurationText startedAt={startedAt} style={styles.roomSubtitle} />
                <Text style={styles.roomSubtitle}>• Участников: {participants.length}</Text>
                {recordingActive && (
                  <Text style={[styles.roomSubtitle, { color: colors.danger, fontWeight: "700" }]}>
                    {recordingMode === "audio_only"
                      ? "• REC (Аудио)"
                      : recordingLayout === "speaker"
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
          contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          {isHost && onPressRecording && (
            <Pressable
              testID="call-recording-btn"
              hitSlop={8}
              disabled={recordingBusy}
              style={({ pressed }) => [
                styles.headerChatBtn,
                recordingActive && {
                  backgroundColor: "rgba(244,63,94,0.22)",
                  borderWidth: 1,
                  borderColor: "rgba(244,63,94,0.55)",
                },
                recordingBusy && { opacity: 0.45 },
                pressed && { opacity: 0.72 },
              ]}
              onPress={onPressRecording}
              accessibilityLabel={recordingActive ? "Остановить запись" : "Начать запись"}
            >
              <Ionicons
                name={recordingActive ? "stop-circle-outline" : "radio-button-on-outline"}
                size={18}
                color={recordingActive ? colors.dangerText : colors.text}
              />
            </Pressable>
          )}
          {showBreakoutsHeaderButton && onOpenBreakouts && (
            <Pressable
              testID="mobile-call-breakouts-btn"
              hitSlop={8}
              style={({ pressed }) => [
                styles.headerChatBtn,
                (activeBreakoutRoomId !== null || isBreakoutOpenOrClosing) && {
                  backgroundColor: colors.infoSurface,
                  borderWidth: 1,
                  borderColor: colors.infoBorder,
                },
                pressed && { opacity: 0.72 },
              ]}
              onPress={onOpenBreakouts}
              accessibilityLabel="Сессионные залы"
            >
              <Ionicons
                name="grid-outline"
                size={16}
                color={
                  activeBreakoutRoomId !== null || isBreakoutOpenOrClosing
                    ? colors.infoText
                    : colors.text
                }
              />
              <Text
                style={[
                  styles.headerChatText,
                  (activeBreakoutRoomId !== null || isBreakoutOpenOrClosing) && {
                    color: colors.infoText,
                  },
                ]}
              >
                Залы
              </Text>
              {canManageBreakouts && openHelpCount > 0 && (
                <View style={styles.helpHeaderBadge}>
                  <Text style={styles.helpHeaderBadgeText}>{openHelpCount}</Text>
                </View>
              )}
            </Pressable>
          )}
          <Pressable
            testID="call-participants-open-btn"
            hitSlop={8}
            style={({ pressed }) => [styles.headerChatBtn, pressed && { opacity: 0.72 }]}
            onPress={() => {
              setModerationError(null);
              onOpenParticipants();
            }}
            accessibilityLabel="Участники"
          >
            <Ionicons name="people-outline" size={18} color={colors.text} />
            <Text style={styles.headerChatText}>{participants.length}</Text>
          </Pressable>
          <Pressable
            testID="call-invite-open-btn"
            hitSlop={8}
            style={({ pressed }) => [styles.headerChatBtn, pressed && { opacity: 0.72 }]}
            onPress={onOpenInvite}
          >
            <Ionicons name="person-add-outline" size={18} color={colors.text} />
            {ringingInvites.length > 0 && (
              <View style={styles.ringingCountBadge}>
                <Text style={styles.ringingCountText}>{ringingInvites.length}</Text>
              </View>
            )}
          </Pressable>
          <Pressable
            testID="call-plushkin-open-btn"
            hitSlop={8}
            style={({ pressed }) => [
              styles.headerChatBtn,
              hasActiveAgent && {
                backgroundColor: colors.violetSurface,
                borderWidth: 1,
                borderColor: colors.violetBorder,
              },
              pressed && { opacity: 0.72 },
            ]}
            onPress={onOpenPlushkin}
          >
            <Ionicons
              name="sparkles-outline"
              size={18}
              color={hasActiveAgent ? colors.violetText : colors.text}
            />
          </Pressable>
          <Pressable
            testID="call-chat-open-btn"
            hitSlop={8}
            style={({ pressed }) => [styles.headerChatBtn, pressed && { opacity: 0.72 }]}
            onPress={onOpenChat}
          >
            <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.text} />
            <Text style={styles.headerChatText}>Чат</Text>
            {(mainChatUnread + (activeBreakoutRoomId !== null ? breakoutChatUnread : 0)) > 0 && (
              <View style={styles.ringingCountBadge}>
                <Text style={styles.ringingCountText}>
                  {mainChatUnread + (activeBreakoutRoomId !== null ? breakoutChatUnread : 0)}
                </Text>
              </View>
            )}
          </Pressable>
        </ScrollView>
      </View>

      {moderationNotice && (
        <View style={styles.moderationNoticeBar}>
          <Ionicons name="shield-checkmark-outline" size={15} color={colors.infoText} />
          <Text style={styles.moderationNoticeText} numberOfLines={2}>
            {moderationNotice}
          </Text>
        </View>
      )}

      {switchingRoomLabel && (
        <View style={styles.breakoutSwitchBanner}>
          <ActivityIndicator size="small" color={colors.infoText} />
          <Text style={styles.breakoutSwitchText} numberOfLines={1}>
            Переключение в «{switchingRoomLabel}»...
          </Text>
        </View>
      )}

      {activeBreakoutRoomId !== null && (
        <View testID="mobile-breakout-active-strip" style={styles.breakoutActiveStrip}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Ionicons name="grid-outline" size={14} color={colors.infoText} />
              <Text style={styles.breakoutActiveTitle} numberOfLines={1}>
                {activeBreakoutRoomName || "Сессионный зал"}
              </Text>
            </View>
            {breakoutSession?.status === "closing" && breakoutSession.closingEndsAt ? (
              <BreakoutCountdownText
                targetIso={breakoutSession.closingEndsAt}
                prefix="Закрытие через "
                style={[styles.breakoutActiveTimer, { color: colors.warningText }]}
              />
            ) : breakoutSession?.autoCloseAt ? (
              <BreakoutCountdownText
                targetIso={breakoutSession.autoCloseAt}
                prefix="Осталось "
                style={styles.breakoutActiveTimer}
              />
            ) : null}
          </View>
          {!canManageBreakouts && onRequestBreakoutHelp && (
            <Pressable
              hitSlop={6}
              style={({ pressed }) => [styles.breakoutStripBtn, pressed && { opacity: 0.72 }]}
              onPress={onRequestBreakoutHelp}
            >
              <Ionicons name="hand-left-outline" size={13} color={colors.warningText} />
              <Text style={[styles.breakoutStripBtnText, { color: colors.warningText }]}>
                Помощь
              </Text>
            </Pressable>
          )}
          {canReturnToMain && onSwitchBreakoutRoom && (
            <Pressable
              hitSlop={6}
              disabled={Boolean(switchingRoomLabel)}
              style={({ pressed }) => [styles.breakoutStripBtn, pressed && { opacity: 0.72 }]}
              onPress={() => onSwitchBreakoutRoom(null, "Общий зал")}
            >
              <Text style={styles.breakoutStripBtnText}>В общий зал</Text>
            </Pressable>
          )}
        </View>
      )}

      {activeBreakoutRoomId === null &&
        breakoutSession?.status === "closing" &&
        breakoutSession.closingEndsAt && (
          <View style={styles.breakoutClosingBanner}>
            <Ionicons name="timer-outline" size={15} color={colors.warningText} />
            <BreakoutCountdownText
              targetIso={breakoutSession.closingEndsAt}
              prefix="Сессионные залы закроются через "
              style={styles.breakoutClosingText}
            />
          </View>
        )}

      {lastBreakoutBroadcast && (
        <View style={styles.breakoutBroadcastBanner}>
          <Ionicons name="megaphone-outline" size={15} color={colors.infoText} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.breakoutBannerAuthor} numberOfLines={1}>
              Объявление · {lastBreakoutBroadcast.senderName}
            </Text>
            <Text style={styles.breakoutBannerBody} numberOfLines={3}>
              {lastBreakoutBroadcast.message}
            </Text>
          </View>
          {onDismissBreakoutBroadcast && (
            <Pressable hitSlop={8} onPress={onDismissBreakoutBroadcast}>
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
      )}

      {pendingBreakoutInvite && (
        <View style={styles.breakoutInviteBanner}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.breakoutBannerAuthor} numberOfLines={1}>
              Приглашение в зал
            </Text>
            <Text style={styles.breakoutBannerBody} numberOfLines={2}>
              Организатор приглашает вас в «{pendingBreakoutInvite.targetRoomName}»
            </Text>
          </View>
          {onSwitchBreakoutRoom && (
            <Pressable
              hitSlop={6}
              disabled={Boolean(switchingRoomLabel)}
              style={({ pressed }) => [styles.breakoutInviteGoBtn, pressed && { opacity: 0.75 }]}
              onPress={() =>
                onSwitchBreakoutRoom(
                  pendingBreakoutInvite.targetRoomId,
                  pendingBreakoutInvite.targetRoomName,
                )
              }
            >
              <Text style={styles.breakoutInviteGoText}>Перейти</Text>
            </Pressable>
          )}
          {onDismissPendingBreakoutInvite && (
            <Pressable hitSlop={8} onPress={onDismissPendingBreakoutInvite}>
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
      )}

      {canManageBreakouts && incomingHelpAlert && (
        <View style={styles.breakoutHelpBanner}>
          <Ionicons name="hand-left" size={16} color={colors.warningText} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.breakoutBannerAuthor, { color: colors.warningText }]} numberOfLines={1}>
              Нужна помощь · {incomingHelpAlert.roomName}
            </Text>
            <Text style={styles.breakoutBannerBody} numberOfLines={1}>
              {incomingHelpAlert.requesterName} позвал(а) ведущего
            </Text>
          </View>
          {onSwitchBreakoutRoom && (
            <Pressable
              hitSlop={6}
              disabled={Boolean(switchingRoomLabel)}
              style={({ pressed }) => [styles.breakoutInviteGoBtn, pressed && { opacity: 0.75 }]}
              onPress={() =>
                onSwitchBreakoutRoom(incomingHelpAlert.roomId, incomingHelpAlert.roomName)
              }
            >
              <Text style={styles.breakoutInviteGoText}>Войти</Text>
            </Pressable>
          )}
          {onResolveHelpAlert && (
            <Pressable
              hitSlop={6}
              style={({ pressed }) => [
                styles.breakoutStripBtn,
                { borderColor: colors.success, backgroundColor: colors.successSurface },
                pressed && { opacity: 0.72 },
              ]}
              onPress={() => onResolveHelpAlert(incomingHelpAlert.id)}
            >
              <Text style={[styles.breakoutStripBtnText, { color: colors.successText }]}>
                Решено
              </Text>
            </Pressable>
          )}
          {onDismissHelpAlert && (
            <Pressable
              hitSlop={6}
              style={({ pressed }) => [styles.breakoutStripBtn, pressed && { opacity: 0.72 }]}
              onPress={() => onDismissHelpAlert(incomingHelpAlert.id)}
            >
              <Text style={styles.breakoutStripBtnText}>Скрыть</Text>
            </Pressable>
          )}
        </View>
      )}

      {ringingInvites.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.ringingStrip}
          contentContainerStyle={styles.ringingStripContent}
        >
          {ringingInvites.map((inv) => (
            <View key={inv.id} style={styles.ringingChip}>
              <Ionicons name="call-outline" size={13} color="#6ee7b7" />
              <Text style={styles.ringingChipText} numberOfLines={1}>
                Дозвон: {inv.inviteeName}
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => onCancelInvite(inv.id)}
                style={({ pressed }) => [styles.ringingChipCancel, pressed && { opacity: 0.72 }]}
              >
                <Ionicons name="close" size={13} color="#fecdd3" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}

      <FlatList
        data={participants}
        extraData={participants}
        keyExtractor={(p) => p.identity}
        numColumns={numColumns}
        key={`cols-${numColumns}`}
        contentContainerStyle={styles.gridContent}
        renderItem={renderParticipantTile}
      />

      <View style={styles.controlsBar}>
        <Pressable
          testID="call-toggle-mic-btn"
          style={({ pressed }) => [styles.ctrlCol, pressed && { opacity: 0.72 }]}
          onPress={() => void toggleMic()}
        >
          <View style={[styles.ctrlBtn, !isMicrophoneEnabled && styles.ctrlBtnMuted]}>
            <Ionicons
              name={isMicrophoneEnabled ? "mic" : "mic-off"}
              size={20}
              color={isMicrophoneEnabled ? colors.text : colors.danger}
            />
          </View>
          <Text
            style={[styles.ctrlLabel, !isMicrophoneEnabled && styles.ctrlLabelMuted]}
            numberOfLines={1}
          >
            Микро
          </Text>
        </Pressable>

        <Pressable
          testID="call-toggle-cam-btn"
          style={({ pressed }) => [styles.ctrlCol, pressed && { opacity: 0.72 }]}
          onPress={() => void toggleCam()}
        >
          <View style={[styles.ctrlBtn, !isCameraEnabled && styles.ctrlBtnMuted]}>
            <Ionicons
              name={isCameraEnabled ? "videocam" : "videocam-off"}
              size={20}
              color={isCameraEnabled ? colors.text : colors.danger}
            />
          </View>
          <Text
            style={[styles.ctrlLabel, !isCameraEnabled && styles.ctrlLabelMuted]}
            numberOfLines={1}
          >
            Камера
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.ctrlCol, pressed && { opacity: 0.72 }]}
          onPress={flipCamera}
        >
          <View style={styles.ctrlBtn}>
            <Ionicons name="camera-reverse-outline" size={20} color={colors.text} />
          </View>
          <Text style={styles.ctrlLabel} numberOfLines={1}>
            Поворот
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.ctrlCol, pressed && { opacity: 0.72 }]}
          onPress={() => void toggleSpeaker()}
        >
          <View style={[styles.ctrlBtn, speakerEnabled && styles.ctrlBtnActive]}>
            <Ionicons
              name={speakerEnabled ? "volume-high" : "ear-outline"}
              size={20}
              color={speakerEnabled ? "#fff" : colors.text}
            />
          </View>
          <Text style={styles.ctrlLabel} numberOfLines={1}>
            {speakerEnabled ? "Динамик" : "Трубка"}
          </Text>
        </Pressable>

        <Pressable
          testID="call-mic-settings-btn"
          style={({ pressed }) => [styles.ctrlCol, pressed && { opacity: 0.72 }]}
          onPress={onOpenMicSettings}
        >
          <View style={[styles.ctrlBtn, noiseMode === "enhanced" && styles.ctrlBtnActive]}>
            <Ionicons
              name="options-outline"
              size={20}
              color={noiseMode === "enhanced" ? "#fff" : colors.text}
            />
          </View>
          <Text style={styles.ctrlLabel} numberOfLines={1}>
            Опции
          </Text>
        </Pressable>

        <Pressable
          testID="call-hangup-btn"
          style={({ pressed }) => [styles.ctrlCol, pressed && { opacity: 0.72 }]}
          onPress={onLeave}
        >
          <View style={[styles.ctrlBtn, styles.hangupBtn]}>
            <Ionicons
              name="call"
              size={20}
              color="#fff"
              style={{ transform: [{ rotate: "135deg" }] }}
            />
          </View>
          <Text style={[styles.ctrlLabel, styles.ctrlLabelMuted]} numberOfLines={1}>
            Выйти
          </Text>
        </Pressable>
      </View>

      <Modal
        visible={!minimized && micSettingsOpen}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={onCloseMicSettings}
      >
        <Pressable
          style={{
            flex: 1,
            backgroundColor: colors.backdrop,
            justifyContent: "flex-end",
          }}
          onPress={onCloseMicSettings}
        >
          <Pressable
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              padding: 18,
              paddingBottom: Math.max(insets.bottom, 16) + 6,
              borderTopWidth: 1,
              borderColor: colors.surfaceBorder,
              gap: 14,
            }}
            onPress={() => {}}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Ionicons name="options-outline" size={18} color={colors.primary} />
                <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>
                  Настройки аудио и видео
                </Text>
              </View>
              <Pressable
                onPress={onCloseMicSettings}
                hitSlop={8}
                style={({ pressed }) => [pressed && { opacity: 0.72 }]}
              >
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: Math.min(540, Math.round(windowHeight * 0.68)) }}
              contentContainerStyle={{ gap: 16, paddingBottom: 6 }}
            >
            <View style={{ gap: 8 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: "600" }}>
                  Шумоподавление
                </Text>
                {noiseApplying ? (
                  <ActivityIndicator size="small" color={colors.successText} />
                ) : (
                  <Text style={{ color: colors.successText, fontSize: 12, fontWeight: "600" }}>
                    {noiseMode === "off"
                      ? "Выкл"
                      : noiseMode === "standard"
                        ? "Стандарт"
                        : "Усиленный"}
                  </Text>
                )}
              </View>

              <View style={{ flexDirection: "row", gap: 8 }}>
                {(
                  [
                    { id: "off", label: "Выкл" },
                    { id: "standard", label: "Стандарт" },
                    { id: "enhanced", label: "Усиленный" },
                  ] as const
                ).map((item) => {
                  const selected = noiseMode === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      testID={`call-ns-${item.id}`}
                      disabled={noiseApplying}
                      onPress={() => void handleSelectNoiseMode(item.id)}
                      style={({ pressed }) => [
                        {
                          flex: 1,
                          paddingVertical: 10,
                          borderRadius: 12,
                          alignItems: "center",
                          backgroundColor: selected ? colors.successSurface : colors.bg,
                          borderWidth: 1,
                          borderColor: selected ? colors.success : colors.surfaceBorder,
                        },
                        pressed && { opacity: 0.72 },
                      ]}
                    >
                      <Text
                        style={{
                          color: selected ? colors.successText : colors.text,
                          fontSize: 13,
                          fontWeight: "600",
                        }}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
                {noiseMode === "off"
                  ? "Без фильтрации — подходит для музыки и тихих помещений."
                  : noiseMode === "standard"
                    ? "Встроенное шумоподавление WebRTC с минимальной нагрузкой."
                    : "Аппаратная изоляция голоса ОС (Voice Isolation + режим голосовой связи)."}
              </Text>
            </View>

            <MobileVolumeControl
              label="Громкость микрофона (для всех)"
              hint="10–150% • Нажмите на % для сброса на 100%"
              value={selfMicVolumePercent}
              accentColor={selfMicVolumePercent > 100 ? colors.warning : colors.primary}
              onChange={(next) => setSelfMicVolumePercent(next)}
              colors={colors}
              styles={styles}
            />

            <Pressable
              onPress={() => void toggleSpeaker()}
              style={({ pressed }) => [
                {
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: colors.bg,
                  borderWidth: 1,
                  borderColor: colors.surfaceBorder,
                },
                pressed && { opacity: 0.72 },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Ionicons
                  name={speakerEnabled ? "volume-high" : "ear-outline"}
                  size={18}
                  color={colors.text}
                />
                <Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>
                  Вывод звука: {speakerEnabled ? "Громкая связь" : "Разговорный динамик"}
                </Text>
              </View>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: "600" }}>
                Переключить
              </Text>
            </Pressable>

            <View
              style={{
                height: 1,
                backgroundColor: colors.surfaceBorder,
              }}
            />

            <MobileVideoStreamPicker
              config={videoStreamConfig}
              onChange={(next) => void handleSelectVideoStream(next)}
              applying={videoApplying}
              testIDPrefix="call-video"
            />

            <View
              style={{
                height: 1,
                backgroundColor: colors.surfaceBorder,
              }}
            />

            <MobileVirtualBackgroundPicker
              serverUrl={serverUrl}
              selection={virtualBackground}
              allowMemeBackgrounds={allowMemeBackgrounds}
              onChange={onChangeVirtualBackground}
              testIDPrefix="call-bg"
            />

            {canManageBreakouts && (
              <>
                <View
                  style={{
                    height: 1,
                    backgroundColor: colors.surfaceBorder,
                  }}
                />
                <View style={{ gap: 10 }}>
                  <Pressable
                    testID="mobile-call-special-settings-toggle"
                    onPress={() => setSpecialMeetingOpen((prev) => !prev)}
                    style={({ pressed }) => [
                      {
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: 12,
                        borderRadius: 12,
                        backgroundColor: colors.bg,
                        borderWidth: 1,
                        borderColor: colors.surfaceBorder,
                      },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Ionicons name="grid-outline" size={17} color={colors.primary} />
                      <Text style={{ color: colors.text, fontSize: 13.5, fontWeight: "600" }}>
                        Особые настройки встречи
                      </Text>
                    </View>
                    <Ionicons
                      name={specialMeetingOpen ? "chevron-up" : "chevron-down"}
                      size={17}
                      color={colors.textMuted}
                    />
                  </Pressable>

                  {specialMeetingOpen && (
                    <View
                      style={{
                        backgroundColor: colors.bg,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: colors.surfaceBorder,
                        padding: 12,
                        gap: 12,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: colors.text, fontSize: 13.5, fontWeight: "600" }}>
                            Сессионные залы
                          </Text>
                          <Text style={{ color: colors.textMuted, fontSize: 11.5, marginTop: 1 }}>
                            Показать кнопку управления залами в шапке встречи
                          </Text>
                        </View>
                        <Switch
                          testID="mobile-call-breakout-enabled-switch"
                          value={breakoutRoomsEnabled}
                          disabled={togglingBreakoutsEnabled || isBreakoutOpenOrClosing}
                          onValueChange={(next) => onToggleBreakoutRoomsEnabled?.(next)}
                        />
                      </View>
                      {onOpenBreakouts && (
                        <Pressable
                          testID="mobile-call-open-breakouts-from-options-btn"
                          style={({ pressed }) => [
                            {
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 8,
                              paddingVertical: 10,
                              borderRadius: 10,
                              backgroundColor: colors.primarySurface,
                              borderWidth: 1,
                              borderColor: colors.infoBorder,
                            },
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={onOpenBreakouts}
                        >
                          <Ionicons name="grid-outline" size={16} color={colors.primary} />
                          <Text style={{ color: colors.primary, fontSize: 13, fontWeight: "700" }}>
                            Открыть управление залами
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              </>
            )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={!minimized && participantsModalOpen}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={onCloseParticipants}
      >
        <View style={styles.inviteModal}>
          <View style={[styles.roomHeader, { paddingTop: Math.max(insets.top, 10) + 6 }]}>
            <Text style={[styles.roomTitle, { flex: 1 }]}>
              Участники ({participants.length})
            </Text>
            <Pressable
              hitSlop={8}
              style={({ pressed }) => [styles.headerChatBtn, pressed && { opacity: 0.72 }]}
              onPress={onCloseParticipants}
            >
              <Ionicons name="close" size={18} color={colors.text} />
              <Text style={styles.headerChatText}>Закрыть</Text>
            </Pressable>
          </View>

          {canModerateMeeting && (
            <View style={styles.moderationTopBar}>
              <Pressable
                testID="call-mute-all-btn"
                disabled={Boolean(moderationBusyKey)}
                style={({ pressed }) => [
                  styles.muteAllBtn,
                  Boolean(moderationBusyKey) && { opacity: 0.5 },
                  pressed && { opacity: 0.72 },
                ]}
                onPress={() => void handleModerateAction("mute_all")}
              >
                <Ionicons name="mic-off-outline" size={16} color="#fff" />
                <Text style={styles.muteAllBtnText}>
                  {moderationBusyKey === "mute_all" ? "Отключение..." : "Выключить звук всем"}
                </Text>
              </Pressable>

              {participants.filter((p) => !p.isLocal && !isAgentParticipant(p)).length >= 2 && (
                <View style={{ marginTop: 10, gap: 6 }}>
                  <MobileVolumeControl
                    label="Микрофон всем участникам"
                    hint="Меняет исходящую громкость у всех (10–150%)"
                    value={adminAllMicVolume}
                    accentColor={colors.warning}
                    disabled={Boolean(moderationBusyKey)}
                    onChange={(next) => setAdminAllMicVolume(next)}
                    colors={colors}
                    styles={styles}
                  />
                  <Pressable
                    disabled={Boolean(moderationBusyKey)}
                    style={({ pressed }) => [
                      styles.muteAllBtn,
                      { backgroundColor: colors.warning },
                      pressed && { opacity: 0.78 },
                      Boolean(moderationBusyKey) && { opacity: 0.5 },
                    ]}
                    onPress={() =>
                      void handleModerateAction("set_all_mic_volume", undefined, adminAllMicVolume)
                    }
                  >
                    <Ionicons name="volume-high-outline" size={16} color="#111" />
                    <Text style={[styles.muteAllBtnText, { color: "#111" }]}>
                      {moderationBusyKey === "set_all_mic_volume"
                        ? "Применение..."
                        : `Применить всем (${adminAllMicVolume}%)`}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}

          {moderationError && (
            <View style={styles.moderationErrBanner}>
              <Text style={styles.moderationErrText}>{moderationError}</Text>
            </View>
          )}

          <ScrollView
            contentContainerStyle={{
              padding: 14,
              paddingBottom: Math.max(insets.bottom, 14) + 12,
              gap: 8,
            }}
          >
            {participants.map((p) => {
              const userId = extractUserIdFromIdentity(p.identity);
              const mp = userId
                ? meetingParticipants.find((item) => item.userId === userId)
                : undefined;
              const bundle = trackByParticipantSid.get(p.sid || p.identity);
              const isAiAgent = isAgentParticipant(p);
              const isGuest =
                p.identity.startsWith("guest:") || isExternalFromMetadata(p.metadata);
              const isOrg =
                mp?.role === "organizer" || Boolean(createdById && userId === createdById);
              const isMod = mp?.role === "moderator";
              const displayName = p.name || p.identity;
              const avatarUrl = parseAvatarFromMetadata(p.metadata) ?? mp?.avatarUrl ?? null;
              const isMicOn = bundle?.micPub
                ? !bundle.micPub.publication.isMuted
                : p.isMicrophoneEnabled;
              const isCamOn = bundle?.camPub
                ? !bundle.camPub.publication.isMuted
                : p.isCameraEnabled;

              const canModerateTarget =
                canModerateMeeting && !p.isLocal && !isAiAgent && !isOrg && (isHost || !isMod);
              const canToggleRole =
                isHost && !p.isLocal && !isAiAgent && !isGuest && !isOrg && Boolean(userId);

              return (
                <View key={p.identity} style={styles.participantMgmtCard}>
                  <View style={styles.participantMgmtTop}>
                    <MobileUserAvatar
                      serverUrl={serverUrl}
                      displayName={displayName}
                      avatarUrl={avatarUrl}
                      size={38}
                      fontSize={13}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.participantBadgeLine}>
                        <Text style={styles.inviteName} numberOfLines={1}>
                          {displayName}
                          {p.isLocal ? " (Вы)" : ""}
                        </Text>
                        {isAiAgent && (
                          <View style={[styles.roleBadge, { backgroundColor: colors.violetSurface }]}>
                            <Text style={[styles.roleBadgeText, { color: colors.violetText }]}>
                              ИИ
                            </Text>
                          </View>
                        )}
                        {isOrg && (
                          <View style={[styles.roleBadge, { backgroundColor: colors.warningSurface }]}>
                            <Text style={[styles.roleBadgeText, { color: colors.warningText }]}>
                              Организатор
                            </Text>
                          </View>
                        )}
                        {!isOrg && isMod && (
                          <View style={[styles.roleBadge, { backgroundColor: colors.infoSurface }]}>
                            <Text style={[styles.roleBadgeText, { color: colors.infoText }]}>
                              Модератор
                            </Text>
                          </View>
                        )}
                        {isGuest && (
                          <View style={[styles.roleBadge, { backgroundColor: colors.chipBg }]}>
                            <Text style={[styles.roleBadgeText, { color: colors.textMuted }]}>
                              Гость
                            </Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.participantStatusIcons}>
                        <Ionicons
                          name={isMicOn ? "mic-outline" : "mic-off-outline"}
                          size={13}
                          color={isMicOn ? colors.successText : colors.dangerText}
                        />
                        <Ionicons
                          name={isCamOn ? "videocam-outline" : "videocam-off-outline"}
                          size={13}
                          color={isCamOn ? colors.successText : colors.textMuted}
                        />
                      </View>
                    </View>
                  </View>

                  {p.isLocal ? (
                    <MobileVolumeControl
                      label="Мой микрофон (для всех)"
                      value={selfMicVolumePercent}
                      accentColor={selfMicVolumePercent > 100 ? colors.warning : colors.primary}
                      onChange={(next) => setSelfMicVolumePercent(next)}
                      colors={colors}
                      styles={styles}
                    />
                  ) : (
                    <View style={{ gap: 6 }}>
                      <MobileVolumeControl
                        label="Микрофон (для меня)"
                        value={
                          localParticipantVolumes[p.identity] ?? MOBILE_AUDIO_VOL_DEFAULT
                        }
                        accentColor={
                          (localParticipantVolumes[p.identity] ?? MOBILE_AUDIO_VOL_DEFAULT) > 100
                            ? colors.warning
                            : colors.primary
                        }
                        onChange={(next) => handleSetLocalParticipantVolume(p.identity, next)}
                        colors={colors}
                        styles={styles}
                      />
                      {(Boolean(bundle?.screenPub) ||
                        Boolean(p.getTrackPublication(Track.Source.ScreenShareAudio)?.track)) && (
                        <MobileVolumeControl
                          label="Звук стрима (для меня)"
                          min={MOBILE_SCREEN_AUDIO_VOL_MIN}
                          value={
                            localScreenShareVolumes[p.identity] ?? MOBILE_AUDIO_VOL_DEFAULT
                          }
                          accentColor={
                            (localScreenShareVolumes[p.identity] ?? MOBILE_AUDIO_VOL_DEFAULT) === 0
                              ? colors.dangerText
                              : (localScreenShareVolumes[p.identity] ?? MOBILE_AUDIO_VOL_DEFAULT) >
                                  100
                                ? colors.warning
                                : colors.infoText
                          }
                          onChange={(next) => handleSetLocalScreenShareVolume(p.identity, next)}
                          colors={colors}
                          styles={styles}
                        />
                      )}
                      {canModerateTarget &&
                        participants.filter((item) => !item.isLocal && !isAgentParticipant(item))
                          .length >= 2 && (
                        <MobileVolumeControl
                          label="Микрофон для всех"
                          value={
                            remoteMicVolumes[p.identity]?.volumePercent ??
                            MOBILE_AUDIO_VOL_DEFAULT
                          }
                          accentColor={colors.warning}
                          disabled={Boolean(moderationBusyKey)}
                          onChange={(next) =>
                            handleModerateParticipantMicVolume(p.identity, next)
                          }
                          colors={colors}
                          styles={styles}
                        />
                      )}
                    </View>
                  )}

                  {(canModerateTarget || canToggleRole) && (
                    <View style={styles.participantActionRow}>
                      {canModerateTarget && (
                        <>
                          <Pressable
                            hitSlop={6}
                            disabled={Boolean(moderationBusyKey)}
                            style={({ pressed }) => [
                              styles.modIconChip,
                              pressed && { opacity: 0.72 },
                            ]}
                            onPress={() =>
                              void handleModerateAction("mute_participant", p.identity)
                            }
                            accessibilityLabel={`Выключить микрофон ${displayName}`}
                          >
                            <Ionicons name="mic-off-outline" size={14} color={colors.text} />
                            <Text style={styles.modChipText}>Микр.</Text>
                          </Pressable>
                          <Pressable
                            hitSlop={6}
                            disabled={Boolean(moderationBusyKey)}
                            style={({ pressed }) => [
                              styles.modIconChip,
                              pressed && { opacity: 0.72 },
                            ]}
                            onPress={() => void handleModerateAction("mute_video", p.identity)}
                            accessibilityLabel={`Выключить камеру ${displayName}`}
                          >
                            <Ionicons name="videocam-off-outline" size={14} color={colors.text} />
                            <Text style={styles.modChipText}>Камера</Text>
                          </Pressable>
                          <Pressable
                            hitSlop={6}
                            disabled={Boolean(moderationBusyKey)}
                            style={({ pressed }) => [
                              styles.modIconChip,
                              styles.modIconChipDanger,
                              pressed && { opacity: 0.72 },
                            ]}
                            onPress={() => {
                              Alert.alert(
                                "Удалить участника?",
                                `Исключить ${displayName} из встречи?`,
                                [
                                  { text: "Отмена", style: "cancel" },
                                  {
                                    text: "Удалить",
                                    style: "destructive",
                                    onPress: () =>
                                      void handleModerateAction("kick_participant", p.identity),
                                  },
                                ],
                              );
                            }}
                            accessibilityLabel={`Удалить ${displayName}`}
                          >
                            <Ionicons
                              name="person-remove-outline"
                              size={14}
                              color={colors.dangerText}
                            />
                            <Text style={[styles.modChipText, { color: colors.dangerText }]}>
                              Удалить
                            </Text>
                          </Pressable>
                        </>
                      )}
                      {canToggleRole && userId && (
                        <Pressable
                          hitSlop={6}
                          disabled={Boolean(moderationBusyKey)}
                          style={({ pressed }) => [
                            styles.modIconChip,
                            isMod && styles.modIconChipActive,
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={() =>
                            void handleToggleParticipantModerator(
                              userId,
                              isMod ? "participant" : "moderator",
                            )
                          }
                        >
                          <Ionicons
                            name="shield-outline"
                            size={14}
                            color={isMod ? colors.infoText : colors.primary}
                          />
                          <Text
                            style={[
                              styles.modChipText,
                              { color: isMod ? colors.infoText : colors.primary },
                            ]}
                          >
                            {isMod ? "Снять модератора" : "Назначить модератором"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              );
            })}

            {offlineInvitedParticipants.length > 0 && (
              <View style={styles.offlineInvitedSection}>
                <Text style={styles.offlineInvitedHeading}>
                  Приглашённые ({offlineInvitedParticipants.length})
                </Text>
                {offlineInvitedParticipants.map((mp) => {
                  const isOrg = mp.role === "organizer";
                  const isMod = mp.role === "moderator";
                  const canToggleRole = isHost && mp.userId !== currentUserId && !isOrg;
                  return (
                    <View key={mp.userId} style={styles.inviteRow}>
                      <MobileUserAvatar
                        serverUrl={serverUrl}
                        displayName={mp.displayName}
                        avatarUrl={mp.avatarUrl}
                        size={34}
                        fontSize={12}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View style={styles.participantBadgeLine}>
                          <Text style={styles.inviteName} numberOfLines={1}>
                            {mp.displayName}
                          </Text>
                          {isOrg ? (
                            <View style={[styles.roleBadge, { backgroundColor: colors.warningSurface }]}>
                              <Text style={[styles.roleBadgeText, { color: colors.warningText }]}>
                                Организатор
                              </Text>
                            </View>
                          ) : isMod ? (
                            <View style={[styles.roleBadge, { backgroundColor: colors.infoSurface }]}>
                              <Text style={[styles.roleBadgeText, { color: colors.infoText }]}>
                                Модератор
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        {mp.email ? (
                          <Text style={styles.inviteEmail} numberOfLines={1}>
                            {mp.email}
                          </Text>
                        ) : null}
                      </View>
                      {canToggleRole && (
                        <Pressable
                          hitSlop={6}
                          disabled={Boolean(moderationBusyKey)}
                          style={({ pressed }) => [
                            styles.modIconChip,
                            isMod && styles.modIconChipActive,
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={() =>
                            void handleToggleParticipantModerator(
                              mp.userId,
                              isMod ? "participant" : "moderator",
                            )
                          }
                        >
                          <Text
                            style={[
                              styles.modChipText,
                              { color: isMod ? colors.infoText : colors.primary },
                            ]}
                          >
                            {isMod ? "Снять модератора" : "Модератор"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

export function MeetingRoomScreen({
  serverUrl,
  token,
  currentUserId,
  currentUserRole,
  callState,
  socket,
  minimized,
  onMinimize,
  onExpand,
  onLeave,
  onCallEndedRemotely,
  onShowToast,
}: MeetingRoomScreenProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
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
      void saveMobileVirtualBackground(next);
    },
    [],
  );
  const [livekitUrl, setLivekitUrl] = useState(() =>
    resolveLivekitUrlForDevice(serverUrl, callState.session.livekit.url),
  );
  const [livekitToken, setLivekitToken] = useState(callState.session.livekit.token);
  const [lkReconnectKey, setLkReconnectKey] = useState(0);
  const [lkReconnectingExternal, setLkReconnectingExternal] = useState(false);
  const [lkErrorBanner, setLkErrorBanner] = useState<string | null>(null);
  const leavingRef = useRef(false);
  const externalReconnectAttemptRef = useRef(0);
  const externalReconnectInFlightRef = useRef(false);
  const activeLkKeyRef = useRef(0);
  const externalReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  type MeetingModalType =
    | "chat"
    | "plushkin"
    | "invite"
    | "micSettings"
    | "participants"
    | "recording"
    | "breakouts";
  const [activeModal, setActiveModal] = useState<MeetingModalType | null>(null);
  const activeModalRef = useRef<MeetingModalType | null>(null);
  activeModalRef.current = activeModal;
  const modalSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openOnlyModal = useCallback((next: MeetingModalType | null) => {
    if (modalSwitchTimerRef.current) {
      clearTimeout(modalSwitchTimerRef.current);
      modalSwitchTimerRef.current = null;
    }
    if (next === null) {
      setActiveModal(null);
      return;
    }
    if (activeModalRef.current !== null && activeModalRef.current !== next) {
      setActiveModal(null);
      modalSwitchTimerRef.current = setTimeout(
        () => {
          modalSwitchTimerRef.current = null;
          setActiveModal(next);
        },
        Platform.OS === "ios" ? 260 : 50,
      );
      return;
    }
    setActiveModal(next);
  }, []);

  const chatOpen = activeModal === "chat";
  const plushkinOpen = activeModal === "plushkin";
  const inviteOpen = activeModal === "invite";
  const micSettingsOpen = activeModal === "micSettings";
  const participantsModalOpen = activeModal === "participants";
  const recordingModalOpen = activeModal === "recording";
  const breakoutsOpen = activeModal === "breakouts";

  const [desiredAudio, setDesiredAudio] = useState(callState.initialAudio);
  const desiredAudioRef = useRef(desiredAudio);
  desiredAudioRef.current = desiredAudio;
  const [desiredVideo, setDesiredVideo] = useState(callState.initialVideo);
  const desiredVideoRef = useRef(desiredVideo);
  desiredVideoRef.current = desiredVideo;
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const speakerEnabledRef = useRef(speakerEnabled);
  speakerEnabledRef.current = speakerEnabled;

  const handleDesiredAudioChange = useCallback((next: boolean) => {
    desiredAudioRef.current = next;
    setDesiredAudio(next);
  }, []);
  const handleDesiredVideoChange = useCallback((next: boolean) => {
    desiredVideoRef.current = next;
    setDesiredVideo(next);
  }, []);
  const handleSpeakerChange = useCallback((next: boolean) => {
    speakerEnabledRef.current = next;
    setSpeakerEnabled(next);
  }, []);

  const [inviteQuery, setInviteQuery] = useState("");
  const [inviteUsers, setInviteUsers] = useState<PublicUser[]>([]);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [callInvites, setCallInvites] = useState<CallInviteDTO[]>([]);
  const [participantIdentities, setParticipantIdentities] = useState<string[]>([]);
  const [meetingParticipants, setMeetingParticipants] = useState<MeetingParticipantDTO[]>(
    callState.session.meeting.participants ?? [],
  );
  const [agents, setAgents] = useState<RegisteredAgentDTO[]>([]);
  const [activeAgent, setActiveAgent] = useState<ActiveAgentSessionDTO | null>(
    callState.session.meeting.activeAgentSession ?? null,
  );
  const [agentBusy, setAgentBusy] = useState(false);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptUtteranceDTO[]>([]);
  const [latestHeartbeat, setLatestHeartbeat] = useState<AgentHeartbeatEventDTO | null>(null);
  const [toolLogs, setToolLogs] = useState<AgentToolExecutionDTO[]>([]);
  const [insights, setInsights] = useState<MeetingAiInsightsDTO | null>(null);
  const [talkTime, setTalkTime] = useState<SpeakerTalkTimeDTO[]>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [toolProgress, setToolProgress] = useState<AgentToolProgressEventDTO | null>(null);
  const [catchUp, setCatchUp] = useState<MeetingCatchUpResponseDTO | null>(null);
  const [catchUpLoading, setCatchUpLoading] = useState(false);
  const [catchUpError, setCatchUpError] = useState<string | null>(null);
  const [togglingActionItemId, setTogglingActionItemId] = useState<string | null>(null);
  const [creatingJiraItemId, setCreatingJiraItemId] = useState<string | null>(null);
  const [insightsActionError, setInsightsActionError] = useState<string | null>(null);
  const [lastSpeechBanner, setLastSpeechBanner] = useState<AgentSpeechEventDTO | null>(null);
  const [meetingTitle, setMeetingTitle] = useState(callState.session.meeting.title);
  const [recordingActive, setRecordingActive] = useState(
    Boolean(callState.session.meeting.activeRecordingId),
  );
  const [recordingMode, setRecordingMode] = useState<"audio_video" | "audio_only" | null>(
    callState.session.meeting.activeRecordingMode ?? null,
  );
  const [recordingLayout, setRecordingLayout] = useState<"smart" | "speaker" | null>(
    callState.session.meeting.activeRecordingLayout ?? null,
  );
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [agentVoiceMuted, setAgentVoiceMuted] = useState(false);

  // Breakout Rooms state
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(
    Boolean(callState.session.meeting.breakoutRoomsEnabled),
  );
  const [togglingBreakoutsEnabled, setTogglingBreakoutsEnabled] = useState(false);
  const [breakoutState, setBreakoutState] = useState<BreakoutSessionStateDTO | null>(null);
  const breakoutStateRef = useRef<BreakoutSessionStateDTO | null>(null);
  breakoutStateRef.current = breakoutState;
  const [activeBreakoutRoomId, setActiveBreakoutRoomId] = useState<string | null>(null);
  const activeBreakoutRoomIdRef = useRef<string | null>(null);
  const [activeBreakoutRoomName, setActiveBreakoutRoomName] = useState<string | null>(null);
  const [switchingRoomLabel, setSwitchingRoomLabel] = useState<string | null>(null);
  const switchingRoomRef = useRef(false);
  const switchingRoomFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const roomSwitchPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const [lastBreakoutBroadcast, setLastBreakoutBroadcast] = useState<BreakoutBroadcastDTO | null>(
    null,
  );
  const dismissedBroadcastIdRef = useRef<string | null>(null);
  const [pendingBreakoutInvite, setPendingBreakoutInvite] = useState<{
    targetRoomId: string;
    targetRoomName: string;
  } | null>(null);
  const [incomingHelpAlert, setIncomingHelpAlert] = useState<BreakoutHelpRequestDTO | null>(null);
  const [dismissedHelpIds, setDismissedHelpIds] = useState<string[]>([]);
  const dismissedHelpIdsRef = useRef<string[]>([]);
  dismissedHelpIdsRef.current = dismissedHelpIds;
  const [breakoutRoomChatMessages, setBreakoutRoomChatMessages] = useState<
    BreakoutRoomChatMessage[]
  >([]);
  const [chatModalTab, setChatModalTab] = useState<"room" | "main">("room");
  const [roomChatDraft, setRoomChatDraft] = useState("");
  const [sendingRoomChat, setSendingRoomChat] = useState(false);
  const [breakoutChatUnread, setBreakoutChatUnread] = useState(0);
  const [mainChatUnread, setMainChatUnread] = useState(0);
  const sendBreakoutChatRef = useRef<((text: string) => Promise<void>) | null>(null);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = chatOpen;
  const chatModalTabRef = useRef<"room" | "main">(chatModalTab);
  chatModalTabRef.current = chatModalTab;
  const recordingActiveRef = useRef(recordingActive);
  recordingActiveRef.current = recordingActive;
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;
  const [serverSttAvailable, setServerSttAvailable] = useState(true);
  const [plushkinTtsEngine, setPlushkinTtsEngine] = useState("auto");
  const [plushkinTtsVoice, setPlushkinTtsVoice] = useState("ru_m5");
  const [plushkinVoiceChanging, setPlushkinVoiceChanging] = useState(false);
  const agentVoiceMutedRef = useRef(agentVoiceMuted);
  agentVoiceMutedRef.current = agentVoiceMuted;
  const mobileAudioPlayerRef = useRef<MobileAgentAudioPlayer | null>(null);
  const mobileBargeInTrackerRef = useRef<MobileFloorBargeInTracker>(new MobileFloorBargeInTracker());
  const lastMobileFloorKeyRef = useRef("");
  const bargeInSentDuringSpeechRef = useRef(false);
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const onCallEndedRemotelyRef = useRef(onCallEndedRemotely);
  onCallEndedRemotelyRef.current = onCallEndedRemotely;
  const startedAtRef = useRef(Date.now());
  const activeAgentRef = useRef(activeAgent);
  activeAgentRef.current = activeAgent;
  const noiseModeRef = useRef(noiseMode);
  noiseModeRef.current = noiseMode;
  const videoStreamConfigRef = useRef(videoStreamConfig);
  videoStreamConfigRef.current = videoStreamConfig;
  const wasInviteOpenRef = useRef(false);

  useEffect(() => {
    setMeetingTitle(callState.session.meeting.title);
    setRecordingActive(Boolean(callState.session.meeting.activeRecordingId));
    setRecordingMode(callState.session.meeting.activeRecordingMode ?? null);
    setRecordingLayout(callState.session.meeting.activeRecordingLayout ?? null);
    if (callState.session.meeting.participants) {
      setMeetingParticipants(callState.session.meeting.participants);
    }
  }, [
    callState.session.meeting.activeRecordingId,
    callState.session.meeting.activeRecordingMode,
    callState.session.meeting.activeRecordingLayout,
    callState.session.meeting.participants,
    callState.session.meeting.title,
  ]);

  useEffect(() => {
    mobileAudioPlayerRef.current?.setMuted(agentVoiceMuted);
  }, [agentVoiceMuted]);

  const callSessionId = callState.session.meeting.id;
  const conversationId = callState.session.meeting.conversationId;
  const breakoutAuthToken = callState.session.chatToken || token;
  const isHost = Boolean(callState.session.meeting.isOrganizer || currentUserRole === "admin");
  const canManageAgent = isHost || (currentUserRole !== "guest" && Boolean(callState.directCallId));
  const myMeetingParticipant = useMemo(
    () => meetingParticipants.find((p) => p.userId === currentUserId),
    [meetingParticipants, currentUserId],
  );
  const isMeetingModerator = myMeetingParticipant
    ? myMeetingParticipant.role === "moderator"
    : Boolean(callState.session.meeting.isModerator);
  const canModerateMeeting = myMeetingParticipant
    ? Boolean(
        isHost ||
          myMeetingParticipant.role === "organizer" ||
          myMeetingParticipant.role === "moderator",
      )
    : Boolean(isHost || isMeetingModerator || callState.session.meeting.canModerate);
  const canManageBreakouts = myMeetingParticipant
    ? Boolean(
        isHost ||
          myMeetingParticipant.role === "organizer" ||
          myMeetingParticipant.role === "moderator",
      )
    : Boolean(
        callState.session.meeting.isOrganizer ||
          callState.session.meeting.canModerate ||
          callState.session.meeting.isModerator ||
          currentUserRole === "admin",
      );
  const canManageBreakoutsRef = useRef(canManageBreakouts);
  canManageBreakoutsRef.current = canManageBreakouts;
  const myBreakoutIdentity = breakoutState?.myIdentity || callState.session.participant.identity;
  const myBreakoutIdentityRef = useRef(myBreakoutIdentity);
  myBreakoutIdentityRef.current = myBreakoutIdentity;

  const switchLiveKitRoom = useCallback(
    async (targetRoomId: string | null, targetRoomName?: string) => {
      if (leavingRef.current) return;
      const run = async () => {
        if (leavingRef.current) return;
        if (activeBreakoutRoomIdRef.current === targetRoomId) {
          return;
        }
        switchingRoomRef.current = true;
        setSwitchingRoomLabel(
          targetRoomId === null ? "Общий зал" : (targetRoomName ?? "Сессионный зал"),
        );
        setPendingBreakoutInvite(null);
        try {
          const res = await mobileApi.joinBreakoutRoom(
            serverUrl,
            breakoutAuthToken,
            callSessionId,
            targetRoomId,
          );
          if (leavingRef.current) {
            switchingRoomRef.current = false;
            setSwitchingRoomLabel(null);
            return;
          }
          if (res.roomId !== activeBreakoutRoomIdRef.current) {
            setBreakoutRoomChatMessages([]);
            setBreakoutChatUnread(0);
          }
          activeBreakoutRoomIdRef.current = res.roomId;
          setActiveBreakoutRoomId(res.roomId);
          setActiveBreakoutRoomName(res.isMainRoom ? null : res.roomName);
          setLivekitUrl(resolveLivekitUrlForDevice(serverUrl, res.livekit.url));
          setLivekitToken(res.livekit.token);
          setLkReconnectingExternal(false);
          setLkErrorBanner(null);
          externalReconnectAttemptRef.current = 0;
          if (externalReconnectTimerRef.current) {
            clearTimeout(externalReconnectTimerRef.current);
            externalReconnectTimerRef.current = null;
          }
          if (switchingRoomFallbackTimerRef.current) {
            clearTimeout(switchingRoomFallbackTimerRef.current);
          }
          switchingRoomFallbackTimerRef.current = setTimeout(() => {
            switchingRoomFallbackTimerRef.current = null;
            switchingRoomRef.current = false;
            setSwitchingRoomLabel(null);
          }, 12_000);

          const nextKey = activeLkKeyRef.current + 1;
          activeLkKeyRef.current = nextKey;
          setLkReconnectKey(nextKey);
        } catch (err) {
          switchingRoomRef.current = false;
          setSwitchingRoomLabel(null);
          Alert.alert(
            "Сессионные залы",
            err instanceof Error ? err.message : "Не удалось переключить зал",
          );
        }
      };

      const nextPromise = roomSwitchPromiseRef.current.then(run, run);
      roomSwitchPromiseRef.current = nextPromise;
      await nextPromise;
    },
    [breakoutAuthToken, callSessionId, serverUrl],
  );

  const refreshBreakouts = useCallback(async () => {
    try {
      const state = await mobileApi.getBreakouts(serverUrl, breakoutAuthToken, callSessionId);
      setBreakoutState(state);
      setBreakoutRoomsEnabled(state.breakoutRoomsEnabled);
      const sess = state.session;
      if (activeBreakoutRoomIdRef.current !== null) {
        if (!sess || (sess.status !== "open" && sess.status !== "closing")) {
          if (!switchingRoomRef.current) {
            void switchLiveKitRoom(null, "Общий зал");
          }
        } else {
          const curRoom = sess.rooms.find((r) => r.id === activeBreakoutRoomIdRef.current);
          if (!curRoom && !switchingRoomRef.current) {
            void switchLiveKitRoom(null, "Общий зал");
          } else if (curRoom) {
            setActiveBreakoutRoomName(curRoom.name);
          }
        }
      }
      if (!sess || (sess.status !== "open" && sess.status !== "closing")) {
        setPendingBreakoutInvite(null);
        setIncomingHelpAlert(null);
      } else if (
        sess.lastBroadcast &&
        dismissedBroadcastIdRef.current !== sess.lastBroadcast.id
      ) {
        setLastBreakoutBroadcast((prev) =>
          prev?.id === sess.lastBroadcast?.id ? prev : sess.lastBroadcast,
        );
      }
    } catch {
      // Ignore transient breakout fetch errors
    }
  }, [breakoutAuthToken, callSessionId, serverUrl, switchLiveKitRoom]);

  const handleToggleBreakoutRoomsEnabled = useCallback(
    async (enabled: boolean) => {
      if (togglingBreakoutsEnabled) return;
      setTogglingBreakoutsEnabled(true);
      try {
        const res = await mobileApi.setBreakoutRoomsEnabled(
          serverUrl,
          breakoutAuthToken,
          callSessionId,
          enabled,
        );
        setBreakoutRoomsEnabled(res.breakoutRoomsEnabled);
        setBreakoutState(res.state);
      } catch (err) {
        Alert.alert(
          "Сессионные залы",
          err instanceof Error ? err.message : "Не удалось изменить настройку залов",
        );
      } finally {
        setTogglingBreakoutsEnabled(false);
      }
    },
    [breakoutAuthToken, callSessionId, serverUrl, togglingBreakoutsEnabled],
  );

  const handleRequestBreakoutHelpFromRoom = useCallback(async () => {
    const roomId = activeBreakoutRoomIdRef.current;
    if (!roomId) return;
    try {
      await mobileApi.requestBreakoutHelp(serverUrl, breakoutAuthToken, callSessionId, roomId);
      Alert.alert("Запрос отправлен", "Организатор и модераторы получили ваш вызов.");
    } catch (err) {
      Alert.alert(
        "Сессионные залы",
        err instanceof Error ? err.message : "Не удалось позвать ведущего",
      );
    }
  }, [breakoutAuthToken, callSessionId, serverUrl]);

  const handleHideHelpAlert = useCallback((requestId: string) => {
    setDismissedHelpIds((prev) => (prev.includes(requestId) ? prev : [...prev, requestId]));
    setIncomingHelpAlert((prev) => (prev?.id === requestId ? null : prev));
  }, []);

  const handleResolveHelpAlert = useCallback(
    async (requestId: string) => {
      setIncomingHelpAlert((prev) => (prev?.id === requestId ? null : prev));
      try {
        await mobileApi.resolveBreakoutHelp(serverUrl, breakoutAuthToken, callSessionId, requestId);
        void refreshBreakouts();
      } catch (err) {
        Alert.alert(
          "Сессионные залы",
          err instanceof Error ? err.message : "Не удалось отметить запрос решённым",
        );
      }
    },
    [breakoutAuthToken, callSessionId, refreshBreakouts, serverUrl],
  );

  const handleReceiveBreakoutChat = useCallback((msg: BreakoutRoomChatMessage) => {
    setBreakoutRoomChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev.slice(-199), msg];
    });
    if (!(chatOpenRef.current && chatModalTabRef.current === "room")) {
      setBreakoutChatUnread((c) => c + 1);
    }
  }, []);

  useEffect(() => {
    if (activeBreakoutRoomId !== null) {
      setChatModalTab("room");
    } else {
      setChatModalTab("main");
      setBreakoutChatUnread(0);
    }
  }, [activeBreakoutRoomId]);

  useEffect(() => {
    if (chatOpen && chatModalTab === "room") {
      setBreakoutChatUnread(0);
    }
    if (chatOpen && (activeBreakoutRoomId === null || chatModalTab === "main")) {
      setMainChatUnread(0);
    }
  }, [chatOpen, chatModalTab, activeBreakoutRoomId]);

  const handleStartRecording = useCallback(
    async (mode: "audio_video" | "audio_only", layout?: "smart" | "speaker") => {
      if (recordingBusy) return;
      setRecordingBusy(true);
      openOnlyModal(null);
      try {
        const effectiveLayout: "smart" | "speaker" =
          layout ?? callState.session.meeting.recordingLayout ?? "smart";
        await mobileApi.startRecording(
          serverUrl,
          token,
          callSessionId,
          mode,
          mode === "audio_video" ? effectiveLayout : undefined,
        );
        setRecordingActive(true);
        setRecordingMode(mode);
        setRecordingLayout(mode === "audio_video" ? effectiveLayout : null);
      } catch (err) {
        Alert.alert(
          "Запись встречи",
          err instanceof Error ? err.message : "Не удалось запустить запись встречи",
        );
      } finally {
        setRecordingBusy(false);
      }
    },
    [callSessionId, callState.session.meeting.recordingLayout, recordingBusy, serverUrl, token],
  );

  const handleSwitchRecordingLayout = useCallback(
    async (layout: "smart" | "speaker") => {
      if (recordingBusy) return;
      setRecordingBusy(true);
      openOnlyModal(null);
      try {
        await mobileApi.updateRecordingLayout(serverUrl, token, callSessionId, layout);
        setRecordingLayout(layout);
      } catch (err) {
        Alert.alert(
          "Раскладка записи",
          err instanceof Error ? err.message : "Не удалось переключить раскладку записи",
        );
      } finally {
        setRecordingBusy(false);
      }
    },
    [callSessionId, recordingBusy, serverUrl, token],
  );

  const handleStopRecording = useCallback(async () => {
    if (recordingBusy) return;
    setRecordingBusy(true);
    openOnlyModal(null);
    try {
      await mobileApi.stopRecording(serverUrl, token, callSessionId);
      setRecordingActive(false);
      setRecordingMode(null);
      setRecordingLayout(null);
    } catch (err) {
      Alert.alert(
        "Запись встречи",
        err instanceof Error ? err.message : "Не удалось остановить запись встречи",
      );
    } finally {
      setRecordingBusy(false);
    }
  }, [callSessionId, recordingBusy, serverUrl, token]);

  const refreshTranscript = useCallback(() => {
    void mobileApi
      .getMeetingTranscript(serverUrl, token, callSessionId)
      .then((res) => {
        setTranscriptSegments(res.segments);
        if (res.latestHeartbeat) setLatestHeartbeat(res.latestHeartbeat);
        setToolLogs(res.toolLogs);
      })
      .catch(() => {});
  }, [callSessionId, serverUrl, token]);

  const mergeInsightsIfNewer = useCallback((next: MeetingAiInsightsDTO | null) => {
    setInsights((prev) => {
      if (!next) return prev ?? null;
      if (!prev) return next;
      const prevMs = Date.parse(prev.updatedAt);
      const nextMs = Date.parse(next.updatedAt);
      if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) {
        return prev;
      }
      return next;
    });
  }, []);

  const refreshInsights = useCallback(() => {
    if (currentUserRole === "guest") return;
    setInsightsLoading(true);
    void mobileApi
      .getMeetingInsights(serverUrl, token, callSessionId)
      .then((res) => {
        mergeInsightsIfNewer(res.insights ?? null);
        setTalkTime(res.talkTime);
      })
      .catch(() => {})
      .finally(() => {
        setInsightsLoading(false);
      });
  }, [callSessionId, currentUserRole, mergeInsightsIfNewer, serverUrl, token]);

  useEffect(() => {
    void mobileApi
      .getAiClientSettings(serverUrl)
      .then((s) => {
        setServerSttAvailable(s.serverSttAvailable ?? s.serverSttEngine !== "none");
        if (s.ttsEngine) setPlushkinTtsEngine(s.ttsEngine);
        if (s.ttsVoice) setPlushkinTtsVoice(s.ttsVoice);
      })
      .catch(() => {});
    void mobileApi
      .listAgents(serverUrl, token)
      .then((res) => setAgents(res.agents))
      .catch(() => {});
    refreshTranscript();
    refreshInsights();
    void refreshBreakouts();
  }, [refreshBreakouts, refreshInsights, refreshTranscript, serverUrl, token]);

  useEffect(() => {
    if (!socket) return;
    const detach = attachMobileAppStateRecovery(socket, () => {
      void refreshBreakouts();
    });
    return detach;
  }, [socket, refreshBreakouts]);

  useEffect(() => {
    if (!socket || !canManageBreakouts) return;
    const joinHostRoom = () => {
      socket.emit("meeting:join_host", callSessionId);
    };
    if (socket.connected) {
      joinHostRoom();
    }
    socket.on("connect", joinHostRoom);
    return () => {
      socket.off("connect", joinHostRoom);
      socket.emit("meeting:leave_host", callSessionId);
    };
  }, [socket, callSessionId, canManageBreakouts]);

  useEffect(() => {
    if (plushkinOpen) {
      refreshInsights();
    }
  }, [plushkinOpen, refreshInsights]);

  useEffect(() => {
    if (breakoutsOpen) {
      void refreshBreakouts();
    }
  }, [breakoutsOpen, refreshBreakouts]);

  useEffect(() => {
    if (!socket) return;
    let speechBannerTimer: ReturnType<typeof setTimeout> | null = null;
    let toolProgressClearTimer: ReturnType<typeof setTimeout> | null = null;
    let needsTranscriptResync = false;
    const player = new MobileAgentAudioPlayer();
    player.setMuted(agentVoiceMutedRef.current);
    mobileAudioPlayerRef.current = player;
    const leaveRoom = joinMobileConversationRoom(socket, conversationId);

    const onDisconnect = () => {
      needsTranscriptResync = true;
    };
    const onConnect = () => {
      if (needsTranscriptResync) {
        needsTranscriptResync = false;
        refreshTranscript();
        refreshInsights();
      }
      void refreshBreakouts();
    };

    const onAgentStatus = (ev: {
      meetingId: string;
      sessionId: string;
      agentId: string;
      displayName: string;
      mode: AgentMode;
      status: ActiveAgentSessionDTO["status"];
      detail?: string | null;
    }) => {
      if (ev.meetingId !== callSessionId) return;
      if (ev.status === "disconnected" || ev.status === "error") {
        bargeInSentDuringSpeechRef.current = false;
        setActiveAgent(null);
        setToolProgress(null);
        player.stop();
      } else {
        if (ev.status === "listening") {
          bargeInSentDuringSpeechRef.current = false;
          player.stopSpeakingTimer();
        } else if (ev.status !== "speaking") {
          bargeInSentDuringSpeechRef.current = false;
        }
        setActiveAgent({
          sessionId: ev.sessionId,
          agentId: ev.agentId,
          displayName: ev.displayName,
          mode: ev.mode,
          status: ev.status,
          detail: ev.detail ?? null,
        });
      }
    };
    const onSegment = (seg: TranscriptUtteranceDTO) => {
      if (seg.meetingId !== callSessionId) return;
      setTranscriptSegments((prev) =>
        prev.some((s) => s.id === seg.id) ? prev : [...prev.slice(-149), seg],
      );
    };
    const onHeartbeat = (hb: AgentHeartbeatEventDTO) => {
      if (hb.meetingId !== callSessionId) return;
      setLatestHeartbeat(hb);
    };
    const onToolLog = (log: AgentToolExecutionDTO) => {
      if (log.meetingId !== callSessionId) return;
      setToolLogs((prev) => [log, ...prev.filter((l) => l.id !== log.id)].slice(0, 30));
    };
    const onAgentInsights = (ev: MeetingAgentInsightsEventDTO) => {
      if (ev.meetingId !== callSessionId) return;
      mergeInsightsIfNewer(ev.insights);
    };
    const onAgentToolProgress = (ev: AgentToolProgressEventDTO) => {
      if (ev.callSessionId !== callSessionId) return;
      setToolProgress(ev);
      if (toolProgressClearTimer) {
        clearTimeout(toolProgressClearTimer);
        toolProgressClearTimer = null;
      }
      if (ev.status !== "running") {
        toolProgressClearTimer = setTimeout(() => {
          toolProgressClearTimer = null;
          setToolProgress((cur) =>
            cur && cur.toolName === ev.toolName && cur.status === ev.status ? null : cur,
          );
        }, 4500);
      }
    };
    const onSpeech = (sp: AgentSpeechEventDTO) => {
      if (sp.meetingId !== callSessionId) return;
      if (activeBreakoutRoomIdRef.current !== null) return;
      bargeInSentDuringSpeechRef.current = false;
      player.play(sp);
      setLastSpeechBanner(sp);
      if (speechBannerTimer) clearTimeout(speechBannerTimer);
      speechBannerTimer = setTimeout(() => {
        speechBannerTimer = null;
        setLastSpeechBanner((cur) => (cur?.speechId === sp.speechId ? null : cur));
      }, 7000);
    };
    const onSpeechCancel = (ev: { meetingId: string }) => {
      if (ev.meetingId !== callSessionId) return;
      bargeInSentDuringSpeechRef.current = false;
      player.stop();
      if (speechBannerTimer) {
        clearTimeout(speechBannerTimer);
        speechBannerTimer = null;
      }
      setLastSpeechBanner(null);
    };
    const onRecording = (ev: {
      meetingId: string;
      recordingId: string | null;
      status: string;
      mode?: "audio_video" | "audio_only" | null;
      layout?: "smart" | "speaker" | null;
    }) => {
      if (ev.meetingId !== callSessionId) return;
      const wasActive = recordingActiveRef.current;
      const active = ev.status === "active";
      setRecordingActive(active);
      setRecordingMode(active ? (ev.mode ?? "audio_video") : null);
      setRecordingLayout(
        active && (ev.mode ?? "audio_video") === "audio_video" ? (ev.layout ?? "smart") : null,
      );
      if (active && !wasActive) {
        onShowToastRef.current?.({
          title: ev.mode === "audio_only" ? "Запись аудио начата" : "Запись встречи начата",
          kind: "info",
        });
      } else if (!active && wasActive) {
        onShowToastRef.current?.({
          title: "Запись встречи остановлена",
          kind: "info",
        });
      }
      if (active && activeModalRef.current === "recording") {
        openOnlyModal(null);
      }
    };
    const onRoomUpdated = (ev: {
      meetingId: string;
      title: string;
      breakoutRoomsEnabled?: boolean;
      status: "ringing" | "active" | "ended";
    }) => {
      if (ev.meetingId !== callSessionId) return;
      if (ev.title) setMeetingTitle(ev.title);
      if (typeof ev.breakoutRoomsEnabled === "boolean") {
        setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
      }
      if (ev.status === "ended") {
        leavingRef.current = true;
        if (externalReconnectTimerRef.current) {
          clearTimeout(externalReconnectTimerRef.current);
          externalReconnectTimerRef.current = null;
        }
        if (onCallEndedRemotelyRef.current) {
          onCallEndedRemotelyRef.current("Встреча завершена.");
        } else {
          onLeaveRef.current();
        }
      }
    };

    const onParticipantsUpdated = (ev: {
      meetingId: string;
      participants: MeetingParticipantDTO[];
    }) => {
      if (ev.meetingId !== callSessionId) return;
      setMeetingParticipants(ev.participants);
    };

    const onBreakoutState = (ev: {
      meetingId: string;
      breakoutRoomsEnabled: boolean;
      session: BreakoutSessionStateDTO["session"];
    }) => {
      if (ev.meetingId !== callSessionId) return;
      setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
      const myId = myBreakoutIdentityRef.current;
      const myPart = ev.session?.participants.find((p) => p.identity === myId);
      setBreakoutState((prev) => ({
        meetingId: ev.meetingId,
        breakoutRoomsEnabled: ev.breakoutRoomsEnabled,
        canManage: canManageBreakoutsRef.current,
        myIdentity: prev?.myIdentity || myId,
        myAssignedRoomId: myPart?.assignedRoomId ?? null,
        myCurrentRoomId: myPart?.currentRoomId ?? null,
        session: ev.session,
      }));

      if (!ev.session || (ev.session.status !== "open" && ev.session.status !== "closing")) {
        setPendingBreakoutInvite(null);
        setIncomingHelpAlert(null);
        if (activeBreakoutRoomIdRef.current !== null && !switchingRoomRef.current) {
          void switchLiveKitRoom(null, "Общий зал");
        }
      } else if (activeBreakoutRoomIdRef.current !== null) {
        const curRoom = ev.session.rooms.find((r) => r.id === activeBreakoutRoomIdRef.current);
        if (!curRoom && !switchingRoomRef.current) {
          void switchLiveKitRoom(null, "Общий зал");
        } else if (curRoom) {
          setActiveBreakoutRoomName(curRoom.name);
        }
      }
    };

    const onBreakoutMove = (ev: {
      meetingId: string;
      moves: Array<{ targetIdentity: string; targetRoomId: string | null; targetRoomName: string }>;
      autoMove: boolean;
      reason: "opened" | "reassigned" | "room_deleted" | "closed";
    }) => {
      if (ev.meetingId !== callSessionId) return;
      const decision = resolveBreakoutMoveAction({
        moves: ev.moves,
        autoMove: ev.autoMove,
        reason: ev.reason,
        myIdentity: myBreakoutIdentityRef.current,
        activeBreakoutRoomId: activeBreakoutRoomIdRef.current,
      });
      if (decision.action === "switch") {
        void switchLiveKitRoom(decision.targetRoomId, decision.targetRoomName);
      } else if (decision.action === "prompt") {
        setPendingBreakoutInvite({
          targetRoomId: decision.targetRoomId,
          targetRoomName: decision.targetRoomName,
        });
      }
    };

    const onBreakoutBroadcast = (ev: {
      meetingId: string;
      broadcast: BreakoutBroadcastDTO;
    }) => {
      if (ev.meetingId !== callSessionId) return;
      if (dismissedBroadcastIdRef.current !== ev.broadcast.id) {
        setLastBreakoutBroadcast(ev.broadcast);
      }
      setBreakoutState((prev) =>
        prev && prev.session
          ? { ...prev, session: { ...prev.session, lastBroadcast: ev.broadcast } }
          : prev,
      );
    };

    const onBreakoutHelpRequested = (ev: {
      meetingId: string;
      request: BreakoutHelpRequestDTO;
    }) => {
      if (ev.meetingId !== callSessionId) return;
      if (canManageBreakoutsRef.current && !dismissedHelpIdsRef.current.includes(ev.request.id)) {
        setIncomingHelpAlert(ev.request);
      }
    };

    const onBreakoutHelpResolved = (ev: {
      meetingId: string;
      requestId: string;
      roomId: string;
      resolvedByName: string;
    }) => {
      if (ev.meetingId !== callSessionId) return;
      setIncomingHelpAlert((prev) =>
        prev && (prev.id === ev.requestId || prev.roomId === ev.roomId) ? null : prev,
      );
      setBreakoutState((prev) => {
        if (!prev?.session) return prev;
        return {
          ...prev,
          session: {
            ...prev.session,
            helpRequests: prev.session.helpRequests.filter((h) => h.id !== ev.requestId),
          },
        };
      });
    };

    const onLobbyRequest = (req: {
      id: string;
      meetingId: string;
      displayName: string;
      status: string;
    }) => {
      if (req.meetingId !== callSessionId) return;
      if (!canManageBreakoutsRef.current) return;
      onShowToastRef.current?.({
        title: "Запрос на вход в лобби",
        body: `${req.displayName} ожидает допуска во встречу`,
        kind: "warning",
      });
    };

    const onMeetingChatMessage = (msg: {
      conversationId: string;
      senderId?: string | null;
      threadRootId?: string | null;
    }) => {
      if (msg.conversationId !== conversationId) return;
      if (msg.senderId && msg.senderId === currentUserId) return;
      if (msg.threadRootId != null) return;
      const viewingMain =
        chatOpenRef.current &&
        (activeBreakoutRoomIdRef.current === null || chatModalTabRef.current === "main");
      if (!viewingMain) {
        setMainChatUnread((c) => c + 1);
      }
    };

    socket.on("disconnect", onDisconnect);
    socket.on("connect", onConnect);
    socket.on("meeting:agent_status", onAgentStatus);
    socket.on("meeting:transcript_segment", onSegment);
    socket.on("meeting:agent_heartbeat", onHeartbeat);
    socket.on("meeting:agent_tool_log", onToolLog);
    socket.on("meeting:agent_insights", onAgentInsights);
    socket.on("meeting:agent_tool_progress", onAgentToolProgress);
    socket.on("meeting:agent_speech", onSpeech);
    socket.on("meeting:agent_speech_cancel", onSpeechCancel);
    socket.on("meeting:recording", onRecording);
    socket.on("meeting:room_updated", onRoomUpdated);
    socket.on("meeting:participants_updated", onParticipantsUpdated);
    socket.on("meeting:breakout_state", onBreakoutState);
    socket.on("meeting:breakout_move", onBreakoutMove);
    socket.on("meeting:breakout_broadcast", onBreakoutBroadcast);
    socket.on("meeting:breakout_help_requested", onBreakoutHelpRequested);
    socket.on("meeting:breakout_help_resolved", onBreakoutHelpResolved);
    socket.on("meeting:lobby_request", onLobbyRequest);
    socket.on("message:new", onMeetingChatMessage);

    return () => {
      if (speechBannerTimer) clearTimeout(speechBannerTimer);
      if (toolProgressClearTimer) clearTimeout(toolProgressClearTimer);
      player.stop();
      mobileAudioPlayerRef.current = null;
      leaveRoom();
      socket.off("disconnect", onDisconnect);
      socket.off("connect", onConnect);
      socket.off("meeting:agent_status", onAgentStatus);
      socket.off("meeting:transcript_segment", onSegment);
      socket.off("meeting:agent_heartbeat", onHeartbeat);
      socket.off("meeting:agent_tool_log", onToolLog);
      socket.off("meeting:agent_insights", onAgentInsights);
      socket.off("meeting:agent_tool_progress", onAgentToolProgress);
      socket.off("meeting:agent_speech", onSpeech);
      socket.off("meeting:agent_speech_cancel", onSpeechCancel);
      socket.off("meeting:recording", onRecording);
      socket.off("meeting:room_updated", onRoomUpdated);
      socket.off("meeting:participants_updated", onParticipantsUpdated);
      socket.off("meeting:breakout_state", onBreakoutState);
      socket.off("meeting:breakout_move", onBreakoutMove);
      socket.off("meeting:breakout_broadcast", onBreakoutBroadcast);
      socket.off("meeting:breakout_help_requested", onBreakoutHelpRequested);
      socket.off("meeting:breakout_help_resolved", onBreakoutHelpResolved);
      socket.off("meeting:lobby_request", onLobbyRequest);
      socket.off("message:new", onMeetingChatMessage);
    };
  }, [
    callSessionId,
    conversationId,
    currentUserId,
    refreshBreakouts,
    refreshInsights,
    refreshTranscript,
    socket,
    switchLiveKitRoom,
  ]);

  const handleFloorUpdate = useCallback(
    (samples: MobileFloorSpeakerSample[], forceSend = false): boolean => {
      if (
        activeBreakoutRoomIdRef.current !== null ||
        !activeAgentRef.current ||
        activeAgentRef.current.mode !== "active_voice"
      ) {
        mobileBargeInTrackerRef.current.reset();
        lastMobileFloorKeyRef.current = "";
        return false;
      }

      const playerState = mobileAudioPlayerRef.current?.getPlaybackState() ?? {
        isPlaying: false,
        priority: null,
        startedAtMs: 0,
      };
      const evalRes = mobileBargeInTrackerRef.current.evaluate(samples, playerState, Date.now());
      const bargeIn = evalRes.shouldBargeIn && !bargeInSentDuringSpeechRef.current;

      if (bargeIn) {
        bargeInSentDuringSpeechRef.current = true;
        mobileAudioPlayerRef.current?.stop();
      }

      const sorted = samples.map((s) => s.identity).sort();
      const key = `${sorted.join(",")}|${bargeIn ? "1" : "0"}`;
      if (forceSend || key !== lastMobileFloorKeyRef.current || bargeIn) {
        lastMobileFloorKeyRef.current = key;
        void mobileApi
          .updateAgentFloor(serverUrl, token, callSessionId, {
            speakingIdentities: sorted,
            bargeIn,
          })
          .catch(() => {});
      }

      return !bargeIn && playerState.isPlaying && evalRes.eligibleSpeakers.length > 0;
    },
    [callSessionId, serverUrl, token],
  );

  const handleInviteAgent = useCallback(
    async (mode: AgentMode, agentId?: string) => {
      if (agentBusy) return;
      const target =
        (agentId ? agents.find((a) => a.id === agentId) : undefined) ??
        agents.find((a) => a.slug === "plushkin") ??
        agents[0];
      if (!target) {
        Alert.alert("Плюшкин", "Агент пока недоступен в пуле сервера.");
        return;
      }
      setAgentBusy(true);
      try {
        const res = await mobileApi.inviteAgent(serverUrl, token, callSessionId, target.id, mode);
        setActiveAgent({
          sessionId: res.session.id,
          agentId: target.id,
          displayName: target.displayName,
          mode,
          status: "requested",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Не удалось подключить ИИ-агента";
        Alert.alert("Плюшкин", msg);
        onShowToastRef.current?.({ title: "Ошибка Плюшкина", body: msg, kind: "error" });
      } finally {
        setAgentBusy(false);
      }
    },
    [agentBusy, agents, callSessionId, serverUrl, token],
  );

  const handleSwitchAgentMode = useCallback(
    async (mode: AgentMode) => {
      if (agentBusy || !activeAgent || activeAgent.mode === mode) return;
      setAgentBusy(true);
      try {
        await mobileApi.switchAgentMode(serverUrl, token, callSessionId, mode);
        setActiveAgent((prev) => (prev ? { ...prev, mode } : prev));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Не удалось переключить режим Плюшкина";
        Alert.alert("Плюшкин", msg);
        onShowToastRef.current?.({ title: "Ошибка Плюшкина", body: msg, kind: "error" });
      } finally {
        setAgentBusy(false);
      }
    },
    [activeAgent, agentBusy, callSessionId, serverUrl, token],
  );

  const handleDisconnectAgent = useCallback(async () => {
    if (agentBusy || !activeAgent) return;
    setAgentBusy(true);
    try {
      await mobileApi.disconnectAgent(serverUrl, token, callSessionId, activeAgent.sessionId);
      bargeInSentDuringSpeechRef.current = false;
      setActiveAgent(null);
      setToolProgress(null);
      mobileAudioPlayerRef.current?.stop();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось отключить ИИ-агента";
      Alert.alert("Плюшкин", msg);
      onShowToastRef.current?.({ title: "Ошибка Плюшкина", body: msg, kind: "error" });
    } finally {
      setAgentBusy(false);
    }
  }, [activeAgent, agentBusy, callSessionId, serverUrl, token]);

  const handleStopAgentSpeech = useCallback(() => {
    bargeInSentDuringSpeechRef.current = false;
    mobileAudioPlayerRef.current?.stop();
    setLastSpeechBanner(null);
    void mobileApi.stopAgentSpeech(serverUrl, token, callSessionId).catch(() => {});
  }, [callSessionId, serverUrl, token]);

  const handleSendMobileUtterance = useCallback(
    async (text: string) => {
      const res = await mobileApi.submitTranscriptUtterance(serverUrl, token, callSessionId, {
        text,
        source: "manual",
        forceDirect: true,
      });
      if (res.utterance) {
        const seg = res.utterance;
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === seg.id) ? prev : [...prev.slice(-149), seg],
        );
      }
    },
    [callSessionId, serverUrl, token],
  );

  const handleRequestCatchUp = useCallback(
    async (sinceMinutes?: number) => {
      if (catchUpLoading) return;
      setCatchUpError(null);
      setCatchUpLoading(true);
      try {
        const res = await mobileApi.requestPlushkinCatchUp(
          serverUrl,
          token,
          callSessionId,
          sinceMinutes,
        );
        setCatchUp(res);
      } catch (err) {
        setCatchUpError(
          err instanceof Error ? err.message : "Не удалось получить сводку «Что я пропустил?»",
        );
      } finally {
        setCatchUpLoading(false);
      }
    },
    [callSessionId, catchUpLoading, serverUrl, token],
  );

  const handleToggleActionItem = useCallback(
    async (item: MeetingActionItemDTO) => {
      if (togglingActionItemId) return;
      const nextStatus: MeetingActionItemStatus = item.status === "done" ? "open" : "done";
      setInsightsActionError(null);
      setTogglingActionItemId(item.id);
      try {
        const res = await mobileApi.toggleMeetingActionItem(
          serverUrl,
          token,
          callSessionId,
          item.id,
          nextStatus,
        );
        mergeInsightsIfNewer(res.insights);
      } catch (err) {
        setInsightsActionError(
          err instanceof Error ? err.message : "Не удалось обновить статус задачи",
        );
      } finally {
        setTogglingActionItemId(null);
      }
    },
    [callSessionId, mergeInsightsIfNewer, serverUrl, togglingActionItemId, token],
  );

  const handleCreateJiraFromActionItem = useCallback(
    async (item: MeetingActionItemDTO) => {
      if (creatingJiraItemId || item.jiraKey) return;
      setInsightsActionError(null);
      setCreatingJiraItemId(item.id);
      try {
        const res = await mobileApi.createJiraFromActionItem(
          serverUrl,
          token,
          callSessionId,
          item.id,
        );
        mergeInsightsIfNewer(res.insights);
      } catch (err) {
        setInsightsActionError(
          err instanceof Error ? err.message : "Не удалось создать задачу в Jira",
        );
      } finally {
        setCreatingJiraItemId(null);
      }
    },
    [callSessionId, creatingJiraItemId, mergeInsightsIfNewer, serverUrl, token],
  );

  const handleSendMobileAudioChunk = useCallback(
    async (chunk: MobileAudioChunkInput) => {
      const res = await mobileApi.submitTranscriptAudioChunk(serverUrl, token, callSessionId, {
        audioBase64: chunk.audioBase64,
        mimeType: chunk.mimeType,
        startedAt: chunk.startedAt,
        endedAt: chunk.endedAt,
        source: "server_stt",
      });
      if (res.utterance) {
        const seg = res.utterance;
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === seg.id) ? prev : [...prev.slice(-149), seg],
        );
      }
      return {
        utterance: res.utterance,
        ignored: res.ignored,
        engine: res.engine,
        latencyMs: res.latencyMs,
      };
    },
    [callSessionId, serverUrl, token],
  );

  const handleChangePlushkinVoice = useCallback(
    async (engine: string, voice: string) => {
      if (currentUserRole !== "admin") return;
      setPlushkinVoiceChanging(true);
      try {
        const res = await mobileApi.updateAdminAiConfig(serverUrl, token, {
          ttsEngine: engine,
          ttsVoice: voice,
        });
        setPlushkinTtsEngine(res.config.ttsEngine);
        setPlushkinTtsVoice(res.config.ttsVoice);
      } finally {
        setPlushkinVoiceChanging(false);
      }
    },
    [currentUserRole, serverUrl, token],
  );

  const refreshInvites = useCallback(() => {
    void mobileApi
      .listCallInvites(serverUrl, token, callSessionId)
      .then((res) => setCallInvites(res.invites))
      .catch(() => {});
  }, [serverUrl, token, callSessionId]);

  // Keep screen awake during active call/meeting
  useEffect(() => {
    setMobileKeepScreenOn(true);
    return () => {
      setMobileKeepScreenOn(false);
    };
  }, []);

  // Subscribe to live call:invite_updated events via socket (without duplicate mount fetch)
  useEffect(() => {
    refreshInvites();
    if (!socket) return;

    let needsInvitesResync = false;
    const handleSocketDisconnect = () => {
      needsInvitesResync = true;
    };
    const joinCallRoom = () => {
      socket.emit("call:join", callSessionId);
      if (needsInvitesResync) {
        needsInvitesResync = false;
        refreshInvites();
      }
    };

    const handleInviteUpdated = (payload: { callSessionId: string; invite: CallInviteDTO }) => {
      if (payload.callSessionId !== callSessionId) return;
      const updated = payload.invite;
      let statusChanged = false;
      setCallInvites((prev) => {
        const existing = prev.find((i) => i.id === updated.id);
        if (!existing || existing.status !== updated.status) {
          statusChanged = true;
        }
        return existing
          ? prev.map((i) => (i.id === updated.id ? updated : i))
          : [updated, ...prev];
      });
      if (statusChanged && updated.inviterId === currentUserId) {
        if (updated.status === "accepted") {
          onShowToastRef.current?.({
            title: "Приглашение принято",
            body: `${updated.inviteeName} подключается к созвону`,
            kind: "success",
          });
        } else if (updated.status === "declined") {
          onShowToastRef.current?.({
            title: "Приглашение отклонено",
            body: `${updated.inviteeName} отклонил(а) вызов`,
            kind: "warning",
          });
        } else if (updated.status === "missed") {
          onShowToastRef.current?.({
            title: "Нет ответа",
            body: `${updated.inviteeName} не ответил(а) на приглашение`,
            kind: "warning",
          });
        }
      }
    };

    if (socket.connected) {
      socket.emit("call:join", callSessionId);
    }
    socket.on("disconnect", handleSocketDisconnect);
    socket.on("connect", joinCallRoom);
    socket.on("call:invite_updated", handleInviteUpdated);

    return () => {
      socket.off("disconnect", handleSocketDisconnect);
      socket.off("connect", joinCallRoom);
      socket.off("call:invite_updated", handleInviteUpdated);
      socket.emit("call:leave", callSessionId);
    };
  }, [socket, callSessionId, currentUserId, refreshInvites]);

  useEffect(() => {
    if (!inviteOpen) {
      wasInviteOpenRef.current = false;
      return;
    }
    const isInitialOpen = !wasInviteOpenRef.current;
    wasInviteOpenRef.current = true;
    if (isInitialOpen) {
      refreshInvites();
    }

    let active = true;
    setInviteLoading(true);
    const delayMs = isInitialOpen ? 0 : 300;
    const allowGuests = Boolean(callState.session.meeting.allowExternalGuests);
    const timer = setTimeout(() => {
      mobileApi
        .listUsers(serverUrl, token, inviteQuery.trim() || undefined)
        .then((res) => {
          if (active) {
            setInviteUsers(
              res.users.filter(
                (u) =>
                  u.id !== currentUserId &&
                  u.role !== "ai_agent" &&
                  (allowGuests || u.role !== "guest"),
              ),
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setInviteLoading(false);
        });
    }, delayMs);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    inviteOpen,
    inviteQuery,
    serverUrl,
    token,
    currentUserId,
    refreshInvites,
    callState.session.meeting.allowExternalGuests,
  ]);

  const ringingInvites = useMemo(
    () => callInvites.filter((i) => i.status === "ringing"),
    [callInvites],
  );

  const latestInviteByUser = useMemo(() => {
    const map = new Map<string, CallInviteDTO>();
    for (const inv of callInvites) {
      const existing = map.get(inv.inviteeId);
      if (!existing || inv.createdAt > existing.createdAt) {
        map.set(inv.inviteeId, inv);
      }
    }
    return map;
  }, [callInvites]);

  const activeParticipantSet = useMemo(
    () => new Set(participantIdentities),
    [participantIdentities],
  );

  const handleCallColleague = async (targetUserId: string) => {
    try {
      const res = await mobileApi.inviteToCall(
        serverUrl,
        token,
        callSessionId,
        [targetUserId],
        true,
      );
      if (res.invites.length > 0) {
        setCallInvites((prev) => {
          const byId = new Map(prev.map((i) => [i.id, i]));
          for (const inv of res.invites) {
            byId.set(inv.id, inv);
          }
          return Array.from(byId.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        });
      }
    } catch (err) {
      Alert.alert(
        "Приглашение в созвон",
        err instanceof Error ? err.message : "Не удалось позвонить участнику",
      );
    }
  };

  const handleCancelInvite = useCallback(
    async (inviteId: string) => {
      try {
        const res = await mobileApi.cancelCallInvite(serverUrl, token, callSessionId, inviteId);
        if (res.invite) {
          const cancelled = res.invite;
          setCallInvites((prev) => prev.map((i) => (i.id === cancelled.id ? cancelled : i)));
        } else {
          setCallInvites((prev) =>
            prev.map((i) => (i.id === inviteId ? { ...i, status: "cancelled" } : i)),
          );
        }
      } catch (err) {
        Alert.alert(
          "Приглашение в созвон",
          err instanceof Error ? err.message : "Не удалось отменить вызов",
        );
      }
    },
    [serverUrl, token, callSessionId],
  );

  useEffect(() => {
    let active = true;
    async function initMedia() {
      if (Platform.OS === "android") {
        try {
          await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.CAMERA,
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          ]);
        } catch {
          // Proceed even if permissions denied so user can at least listen/leave
        }
      }
      const [savedNoiseMode, savedVideoStream] = await Promise.all([
        getNoiseSuppressionMode(),
        getVideoStreamConfig(),
      ]);
      if (active) {
        setNoiseMode(savedNoiseMode);
        setVideoStreamConfig(savedVideoStream);
      }
      try {
        await AudioSession.configureAudio({
          android: {
            preferredOutputList: speakerEnabledRef.current
              ? ["speaker", "earpiece"]
              : ["earpiece", "speaker"],
            audioTypeOptions:
              savedNoiseMode === "off"
                ? AndroidAudioTypePresets.media
                : AndroidAudioTypePresets.communication,
          },
          ios: {
            defaultOutput: speakerEnabledRef.current ? "speaker" : "earpiece",
          },
        });
        await AudioSession.startAudioSession();
      } catch {
        // Ignore audio session startup error on emulator
      }
      if (active) setPermissionsReady(true);
    }
    void initMedia();

    return () => {
      active = false;
      leavingRef.current = true;
      if (externalReconnectTimerRef.current) {
        clearTimeout(externalReconnectTimerRef.current);
        externalReconnectTimerRef.current = null;
      }
      if (modalSwitchTimerRef.current) {
        clearTimeout(modalSwitchTimerRef.current);
        modalSwitchTimerRef.current = null;
      }
      if (switchingRoomFallbackTimerRef.current) {
        clearTimeout(switchingRoomFallbackTimerRef.current);
        switchingRoomFallbackTimerRef.current = null;
      }
      void AudioSession.stopAudioSession().catch(() => {});
    };
  }, []);

  const triggerExternalReconnect = useCallback(
    async (manual = false) => {
      if (leavingRef.current) return;
      if (externalReconnectInFlightRef.current && !manual) return;
      if (externalReconnectTimerRef.current) {
        clearTimeout(externalReconnectTimerRef.current);
        externalReconnectTimerRef.current = null;
      }
      if (manual) {
        externalReconnectAttemptRef.current = 0;
      }
      externalReconnectInFlightRef.current = true;
      setLkReconnectingExternal(true);
      setLkErrorBanner("Восстановление соединения со звонком...");
      try {
        if (activeBreakoutRoomIdRef.current !== null) {
          try {
            const res = await mobileApi.joinBreakoutRoom(
              serverUrl,
              breakoutAuthToken,
              callSessionId,
              activeBreakoutRoomIdRef.current,
            );
            if (leavingRef.current) return;
            activeBreakoutRoomIdRef.current = res.roomId;
            setActiveBreakoutRoomId(res.roomId);
            setActiveBreakoutRoomName(res.isMainRoom ? null : res.roomName);
            setLivekitUrl(resolveLivekitUrlForDevice(serverUrl, res.livekit.url));
            setLivekitToken(res.livekit.token);
            externalReconnectAttemptRef.current = 0;
            setLkReconnectingExternal(false);
            setLkErrorBanner(null);
            setLkReconnectKey((k) => {
              const next = k + 1;
              activeLkKeyRef.current = next;
              return next;
            });
            return;
          } catch (boErr) {
            const boStatus = (boErr as { status?: number })?.status;
            if (boStatus === 404 || boStatus === 409 || boStatus === 403) {
              activeBreakoutRoomIdRef.current = null;
              setActiveBreakoutRoomId(null);
              setActiveBreakoutRoomName(null);
              setBreakoutRoomChatMessages([]);
              setBreakoutChatUnread(0);
            } else {
              throw boErr;
            }
          }
        }

        if (callState.directCallId) {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, callState.directCallId);
          if (leavingRef.current) return;
          if (res.status === "ended") {
            setLkReconnectingExternal(false);
            setLkErrorBanner(null);
            leavingRef.current = true;
            if (onCallEndedRemotelyRef.current) {
              onCallEndedRemotelyRef.current("Встреча завершена.");
            } else {
              onLeaveRef.current();
            }
            return;
          }
          setLivekitUrl(resolveLivekitUrlForDevice(serverUrl, res.session.livekit.url));
          setLivekitToken(res.session.livekit.token);
        } else {
          const res = token
            ? await mobileApi.joinMeeting(serverUrl, token, callSessionId)
            : await mobileApi.joinBreakoutRoom(serverUrl, breakoutAuthToken, callSessionId, null);
          if (leavingRef.current) return;
          setLivekitUrl(resolveLivekitUrlForDevice(serverUrl, res.livekit.url));
          setLivekitToken(res.livekit.token);
        }
        externalReconnectAttemptRef.current = 0;
        setLkReconnectingExternal(false);
        setLkErrorBanner(null);
        setLkReconnectKey((k) => {
          const next = k + 1;
          activeLkKeyRef.current = next;
          return next;
        });
      } catch (err) {
        if (leavingRef.current) return;
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 409 || status === 410) {
          setLkReconnectingExternal(false);
          setLkErrorBanner(null);
          leavingRef.current = true;
          if (onCallEndedRemotelyRef.current) {
            onCallEndedRemotelyRef.current("Встреча завершена.");
          } else {
            onLeaveRef.current();
          }
          return;
        }
        setLkReconnectingExternal(false);
        const attempt = ++externalReconnectAttemptRef.current;
        const delayMs =
          Math.min(15_000, 1500 * 2 ** Math.min(attempt - 1, 4)) + Math.floor(Math.random() * 500);
        setLkErrorBanner(`Нет связи со звонком. Повтор через ${Math.round(delayMs / 1000)}с...`);
        externalReconnectTimerRef.current = setTimeout(() => {
          externalReconnectTimerRef.current = null;
          void triggerExternalReconnect(false);
        }, delayMs);
      } finally {
        externalReconnectInFlightRef.current = false;
      }
    },
    [breakoutAuthToken, callSessionId, callState.directCallId, serverUrl, token],
  );

  const handleLeaveExplicit = useCallback(() => {
    leavingRef.current = true;
    if (externalReconnectTimerRef.current) {
      clearTimeout(externalReconnectTimerRef.current);
      externalReconnectTimerRef.current = null;
    }
    onLeaveRef.current();
  }, []);

  const handlePressHangup = useCallback(() => {
    if (activeBreakoutRoomIdRef.current !== null) {
      const canReturn = canParticipantEnterRoom({
        canManage: canManageBreakoutsRef.current,
        session: breakoutStateRef.current?.session ?? null,
        myAssignedRoomId: breakoutStateRef.current?.myAssignedRoomId ?? null,
        targetRoomId: null,
      });
      const buttons: Array<{
        text: string;
        style?: "default" | "cancel" | "destructive";
        onPress?: () => void;
      }> = [];
      if (canReturn) {
        buttons.push({
          text: "Вернуться в общий зал",
          onPress: () => {
            void switchLiveKitRoom(null, "Общий зал");
          },
        });
      }
      buttons.push({
        text: "Покинуть встречу",
        style: "destructive",
        onPress: handleLeaveExplicit,
      });
      buttons.push({
        text: "Отмена",
        style: "cancel",
      });
      Alert.alert(
        "Выход из зала",
        canReturn
          ? "Вы находитесь в сессионном зале. Вернуться в общий зал или покинуть встречу?"
          : "Организатор отключил возврат в общий зал. Вы можете покинуть встречу.",
        buttons,
      );
      return;
    }
    handleLeaveExplicit();
  }, [handleLeaveExplicit, switchLiveKitRoom]);

  const roomOptions = useMemo<RoomOptions>(() => {
    const camPub = buildMobileVideoPublishOptions(videoStreamConfigRef.current);
    return {
      adaptiveStream: true,
      dynacast: true,
      stopLocalTrackOnUnpublish: true,
      disconnectOnPageLeave: false,
      audioCaptureDefaults: buildMobileAudioCaptureOptions(noiseModeRef.current),
      videoCaptureDefaults: buildMobileVideoCaptureOptions(videoStreamConfigRef.current),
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
        nextRetryDelayInMs: (ctx) => {
          if (ctx.retryCount >= 6) return null;
          return Math.min(10_000, 1000 * 2 ** ctx.retryCount);
        },
      },
    };
  }, [lkReconnectKey, permissionsReady]);

  const roomConnectOptions = useMemo<RoomConnectOptions>(
    () => ({
      autoSubscribe: true,
      maxRetries: 5,
      peerConnectionTimeout: 25_000,
      websocketTimeout: 20_000,
    }),
    [],
  );

  const handleRoomConnected = useCallback(() => {
    if (switchingRoomFallbackTimerRef.current) {
      clearTimeout(switchingRoomFallbackTimerRef.current);
      switchingRoomFallbackTimerRef.current = null;
    }
    switchingRoomRef.current = false;
    setSwitchingRoomLabel(null);
    externalReconnectAttemptRef.current = 0;
    setLkReconnectingExternal(false);
    setLkErrorBanner(null);
  }, []);

  const handleRoomDisconnected = useCallback(
    (reason?: DisconnectReason) => {
      if (leavingRef.current || lkReconnectKey !== activeLkKeyRef.current) return;
      if (switchingRoomRef.current) return;
      if (
        activeBreakoutRoomIdRef.current !== null &&
        (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED)
      ) {
        void switchLiveKitRoom(null, "Общий зал");
        return;
      }
      const classification = classifyMobileDisconnectReason(reason, leavingRef.current);
      if (classification.fatal) {
        leavingRef.current = true;
        if (externalReconnectTimerRef.current) {
          clearTimeout(externalReconnectTimerRef.current);
          externalReconnectTimerRef.current = null;
        }
        setLkReconnectingExternal(false);
        setLkErrorBanner(classification.message);
        if (onCallEndedRemotelyRef.current) {
          onCallEndedRemotelyRef.current(classification.message ?? undefined);
        } else {
          onLeaveRef.current();
        }
        return;
      }
      void triggerExternalReconnect(false);
    },
    [lkReconnectKey, switchLiveKitRoom, triggerExternalReconnect],
  );

  const nonAgentIdentities = useMemo(
    () => participantIdentities.filter((id) => !id.startsWith("agent:")),
    [participantIdentities],
  );
  const liveParticipantCount = Math.max(1, nonAgentIdentities.length);
  const liveNonManagerCount = useMemo(() => {
    if (nonAgentIdentities.length === 0) {
      return canManageBreakouts ? 0 : 1;
    }
    return nonAgentIdentities.filter((id) => {
      if (id === myBreakoutIdentity && canManageBreakouts) return false;
      const uid = extractUserIdFromIdentity(id);
      if (!uid) return true;
      if (callState.session.meeting.createdById && uid === callState.session.meeting.createdById) {
        return false;
      }
      const mp = meetingParticipants.find((m) => m.userId === uid);
      return mp?.role !== "organizer" && mp?.role !== "moderator";
    }).length;
  }, [
    nonAgentIdentities,
    myBreakoutIdentity,
    canManageBreakouts,
    callState.session.meeting.createdById,
    meetingParticipants,
  ]);

  if (!permissionsReady) {
    if (minimized) return null;
    return (
      <View style={[styles.fullscreenWrap, styles.loadingBox]}>
        <Text style={styles.loadingText}>Подготовка камеры и микрофона...</Text>
      </View>
    );
  }

  const meetingConv = {
    id: callState.session.meeting.conversationId,
    type: "meeting" as const,
    title: meetingTitle,
    description: null,
    isBroadcast: false,
    isPublic: false,
    isExternalAllowed: callState.session.meeting.allowExternalGuests,
    hasExternalParticipants: false,
    myRole: isHost
      ? ("owner" as const)
      : isMeetingModerator
        ? ("moderator" as const)
        : ("member" as const),
    memberCount: Math.max(1, meetingParticipants.length),
    unreadCount: 0,
    isPinned: false,
    pinOrder: null,
    peerUser: null,
    lastMessage: null,
    createdAt: callState.session.meeting.createdAt,
  };

  return (
    <View
      pointerEvents="box-none"
      style={minimized ? styles.minimizedAnchor : styles.fullscreenWrap}
    >
      <LiveKitRoom
        key={lkReconnectKey}
        serverUrl={livekitUrl}
        token={livekitToken}
        connect={true}
        audio={desiredAudio}
        video={desiredVideo}
        options={roomOptions}
        connectOptions={roomConnectOptions}
        onConnected={handleRoomConnected}
        onDisconnected={handleRoomDisconnected as () => void}
      >
        {!minimized && lkErrorBanner && (
          <View
            style={{
              backgroundColor: colors.warningBannerBg,
              paddingHorizontal: 14,
              paddingVertical: 8,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Text style={{ color: colors.warningBannerText, fontSize: 12, flex: 1 }}>
              {lkErrorBanner}
            </Text>
            <Pressable
              onPress={() => void triggerExternalReconnect(true)}
              disabled={lkReconnectingExternal}
              style={({ pressed }) => [
                {
                  backgroundColor: colors.warning,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                },
                pressed && { opacity: 0.72 },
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
          meetingId={callSessionId}
          createdById={callState.session.meeting.createdById}
          title={meetingTitle}
          isHost={isHost}
          isMeetingModerator={isMeetingModerator}
          canModerateMeeting={canModerateMeeting}
          meetingParticipants={meetingParticipants}
          onUpdateMeetingParticipants={setMeetingParticipants}
          recordingActive={recordingActive}
          recordingMode={recordingMode}
          recordingLayout={recordingLayout}
          recordingBusy={recordingBusy}
          onPressRecording={() => {
            if (recordingActive && recordingMode === "audio_only") {
              void handleStopRecording();
            } else {
              openOnlyModal("recording");
            }
          }}
          directCallRinging={callState.directCallRinging}
          startedAt={startedAtRef.current}
          initialAudio={desiredAudio}
          initialVideo={desiredVideo}
          initialSpeakerEnabled={speakerEnabled}
          onDesiredAudioChange={handleDesiredAudioChange}
          onDesiredVideoChange={handleDesiredVideoChange}
          onSpeakerChange={handleSpeakerChange}
          switchingRoomRef={switchingRoomRef}
          minimized={minimized}
          ringingInvites={ringingInvites}
          socket={socket}
          onSyncInvites={refreshInvites}
          onCancelInvite={(id) => void handleCancelInvite(id)}
          onOpenInvite={() => openOnlyModal("invite")}
          onOpenChat={() => openOnlyModal("chat")}
          onOpenPlushkin={() => openOnlyModal("plushkin")}
          micSettingsOpen={micSettingsOpen}
          onOpenMicSettings={() => openOnlyModal("micSettings")}
          onCloseMicSettings={() => openOnlyModal(null)}
          participantsModalOpen={participantsModalOpen}
          onOpenParticipants={() => openOnlyModal("participants")}
          onCloseParticipants={() => openOnlyModal(null)}
          canManageBreakouts={canManageBreakouts}
          breakoutRoomsEnabled={breakoutRoomsEnabled}
          togglingBreakoutsEnabled={togglingBreakoutsEnabled}
          onToggleBreakoutRoomsEnabled={(enabled) => void handleToggleBreakoutRoomsEnabled(enabled)}
          breakoutState={breakoutState}
          activeBreakoutRoomId={activeBreakoutRoomId}
          activeBreakoutRoomName={activeBreakoutRoomName}
          switchingRoomLabel={switchingRoomLabel}
          lastBreakoutBroadcast={lastBreakoutBroadcast}
          onDismissBreakoutBroadcast={() => {
            if (lastBreakoutBroadcast) {
              dismissedBroadcastIdRef.current = lastBreakoutBroadcast.id;
            }
            setLastBreakoutBroadcast(null);
          }}
          pendingBreakoutInvite={pendingBreakoutInvite}
          onDismissPendingBreakoutInvite={() => setPendingBreakoutInvite(null)}
          incomingHelpAlert={incomingHelpAlert}
          onDismissHelpAlert={handleHideHelpAlert}
          onResolveHelpAlert={(requestId) => void handleResolveHelpAlert(requestId)}
          onSwitchBreakoutRoom={(targetRoomId, targetRoomName) =>
            void switchLiveKitRoom(targetRoomId, targetRoomName)
          }
          onRequestBreakoutHelp={() => void handleRequestBreakoutHelpFromRoom()}
          onOpenBreakouts={() => openOnlyModal("breakouts")}
          onReceiveBreakoutChat={handleReceiveBreakoutChat}
          sendBreakoutChatRef={sendBreakoutChatRef}
          breakoutChatUnread={breakoutChatUnread}
          mainChatUnread={mainChatUnread}
          myDisplayName={callState.session.participant.displayName}
          onShowToast={onShowToast}
          hasActiveAgent={Boolean(activeAgent)}
          hasActiveVoiceAgent={activeAgent?.mode === "active_voice" && activeBreakoutRoomId === null}
          agentVoiceMuted={agentVoiceMuted}
          onFloorUpdate={handleFloorUpdate}
          onMinimize={onMinimize}
          onExpand={onExpand}
          onLeave={handlePressHangup}
          onParticipantsChange={setParticipantIdentities}
          noiseMode={noiseMode}
          onChangeNoiseMode={setNoiseMode}
          videoStreamConfig={videoStreamConfig}
          onChangeVideoStreamConfig={setVideoStreamConfig}
          allowMemeBackgrounds={allowMemeBackgrounds}
          virtualBackground={virtualBackground}
          onChangeVirtualBackground={handleChangeVirtualBackground}
        />
      </LiveKitRoom>

      {!minimized && lastSpeechBanner && (
        <Pressable
          onPress={() => openOnlyModal("plushkin")}
          style={({ pressed }) => [
            {
              position: "absolute",
              left: 14,
              right: 14,
              bottom: 108,
              borderRadius: 14,
              padding: 12,
              backgroundColor: "rgba(91, 33, 182, 0.92)",
              borderWidth: 1,
              borderColor: "rgba(196, 181, 253, 0.45)",
            },
            pressed && { opacity: 0.72 },
          ]}
        >
          <Text style={{ color: "#ede9fe", fontSize: 11, fontWeight: "700" }}>
            {lastSpeechBanner.agentName}
          </Text>
          <Text style={{ color: "#fff", fontSize: 13, marginTop: 2 }} numberOfLines={3}>
            {lastSpeechBanner.text}
          </Text>
        </Pressable>
      )}

      <PlushkinModal
        visible={!minimized && plushkinOpen}
        onClose={() => openOnlyModal(null)}
        meetingTitle={meetingTitle}
        isHost={canManageAgent}
        canManageInsights={currentUserRole !== "guest"}
        agents={agents}
        activeAgent={activeAgent}
        busy={agentBusy}
        onInvite={(mode, agentId) => void handleInviteAgent(mode, agentId)}
        onSwitchMode={(mode) => void handleSwitchAgentMode(mode)}
        onDisconnect={() => void handleDisconnectAgent()}
        onStopSpeech={handleStopAgentSpeech}
        voiceMuted={agentVoiceMuted}
        onToggleVoiceMuted={() => setAgentVoiceMuted((prev) => !prev)}
        serverSttAvailable={serverSttAvailable && activeBreakoutRoomId === null}
        segments={transcriptSegments}
        latestHeartbeat={latestHeartbeat}
        toolLogs={toolLogs}
        toolProgress={toolProgress}
        insights={insights}
        talkTime={talkTime}
        insightsLoading={insightsLoading}
        onRefreshInsights={refreshInsights}
        catchUp={catchUp}
        catchUpLoading={catchUpLoading}
        catchUpError={catchUpError}
        onRequestCatchUp={(sinceMinutes) => void handleRequestCatchUp(sinceMinutes)}
        onToggleActionItem={(item) => void handleToggleActionItem(item)}
        onCreateJiraFromActionItem={(item) => void handleCreateJiraFromActionItem(item)}
        togglingActionItemId={togglingActionItemId}
        creatingJiraItemId={creatingJiraItemId}
        insightsActionError={insightsActionError}
        onSendUtterance={handleSendMobileUtterance}
        onSendAudioChunk={handleSendMobileAudioChunk}
        ttsEngine={plushkinTtsEngine}
        ttsVoice={plushkinTtsVoice}
        canChangeVoice={currentUserRole === "admin"}
        voiceChanging={plushkinVoiceChanging}
        onChangeVoice={handleChangePlushkinVoice}
      />

      <MobileBreakoutModal
        visible={!minimized && breakoutsOpen}
        onClose={() => openOnlyModal(null)}
        serverUrl={serverUrl}
        token={breakoutAuthToken}
        meetingId={callSessionId}
        meetingTitle={meetingTitle}
        canManage={canManageBreakouts}
        myIdentity={myBreakoutIdentity}
        breakoutState={breakoutState}
        activeBreakoutRoomId={activeBreakoutRoomId}
        liveParticipantCount={liveParticipantCount}
        liveNonManagerCount={liveNonManagerCount}
        recordingActive={recordingActive}
        agentActive={Boolean(activeAgent)}
        switchingRoom={Boolean(switchingRoomLabel)}
        onStateChange={(nextState) => {
          setBreakoutState(nextState);
          setBreakoutRoomsEnabled(nextState.breakoutRoomsEnabled);
        }}
        onSwitchRoom={switchLiveKitRoom}
      />

      <Modal
        visible={!minimized && inviteOpen}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => openOnlyModal(null)}
      >
        <View style={styles.inviteModal}>
          <View style={[styles.roomHeader, { paddingTop: Math.max(insets.top, 10) + 6 }]}>
            <Text style={[styles.roomTitle, { flex: 1 }]}>Позвонить коллеге в созвон</Text>
            <Pressable
              hitSlop={8}
              style={({ pressed }) => [styles.headerChatBtn, pressed && { opacity: 0.72 }]}
              onPress={() => openOnlyModal(null)}
            >
              <Ionicons name="close" size={18} color={colors.text} />
              <Text style={styles.headerChatText}>Закрыть</Text>
            </Pressable>
          </View>
          <View style={styles.inviteSearchWrap}>
            <TextInput
              value={inviteQuery}
              onChangeText={setInviteQuery}
              placeholder="Поиск коллеги..."
              placeholderTextColor={colors.textMuted}
              style={styles.inviteSearchInput}
            />
          </View>
          {inviteLoading ? (
            <View style={[styles.loadingBox, { backgroundColor: colors.bg }]}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <FlatList
              data={inviteUsers}
              keyExtractor={(u) => u.id}
              contentContainerStyle={{
                padding: 14,
                paddingBottom: Math.max(insets.bottom, 14) + 12,
                gap: 8,
              }}
              renderItem={({ item }) => {
                const isInCall = activeParticipantSet.has(`user:${item.id}`);
                const latestInvite = latestInviteByUser.get(item.id);
                const isRinging = latestInvite?.status === "ringing";

                return (
                  <View style={styles.inviteRow}>
                    <View
                      style={[
                        styles.inviteAvatar,
                        { backgroundColor: getAvatarColor(item.displayName) },
                      ]}
                    >
                      <Text style={styles.inviteAvatarText}>{getInitials(item.displayName)}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={[styles.inviteName, { flexShrink: 1 }]} numberOfLines={1}>
                          {item.displayName}
                        </Text>
                        {item.role === "guest" && (
                          <View style={[styles.roleBadge, { backgroundColor: colors.chipBg }]}>
                            <Text style={[styles.roleBadgeText, { color: colors.textMuted }]}>
                              Гость
                            </Text>
                          </View>
                        )}
                      </View>
                      {item.email ? (
                        <Text style={styles.inviteEmail} numberOfLines={1}>
                          {item.email}
                        </Text>
                      ) : null}
                      {!isInCall && latestInvite && latestInvite.status !== "cancelled" && (
                        <Text
                          style={[
                            styles.inviteStatusText,
                            latestInvite.status === "ringing" && { color: colors.successText },
                            latestInvite.status === "declined" && { color: colors.dangerText },
                            latestInvite.status === "missed" && { color: colors.warningText },
                          ]}
                        >
                          {INVITE_STATUS_LABELS[latestInvite.status]}
                        </Text>
                      )}
                    </View>
                    {isInCall ? (
                      <View style={[styles.inviteActionBtn, { backgroundColor: colors.surfaceAlt }]}>
                        <Text style={[styles.inviteActionText, { color: colors.textMuted }]}>
                          В созвоне
                        </Text>
                      </View>
                    ) : isRinging && latestInvite ? (
                      <Pressable
                        hitSlop={8}
                        style={({ pressed }) => [
                          styles.inviteActionBtn,
                          { backgroundColor: colors.danger },
                          pressed && { opacity: 0.72 },
                        ]}
                        onPress={() => void handleCancelInvite(latestInvite.id)}
                      >
                        <Text style={styles.inviteActionText}>Отменить</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        hitSlop={8}
                        style={({ pressed }) => [
                          styles.inviteActionBtn,
                          { backgroundColor: colors.success },
                          pressed && { opacity: 0.72 },
                        ]}
                        onPress={() => void handleCallColleague(item.id)}
                      >
                        <Ionicons name="call" size={14} color="#fff" />
                        <Text style={styles.inviteActionText}>Позвонить</Text>
                      </Pressable>
                    )}
                  </View>
                );
              }}
            />
          )}
        </View>
      </Modal>

      <Modal
        visible={!minimized && recordingModalOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => openOnlyModal(null)}
      >
        <Pressable
          style={styles.recordingBackdrop}
          onPress={() => openOnlyModal(null)}
        >
          <Pressable style={styles.recordingCard} onPress={() => {}}>
            <View style={styles.recordingHeader}>
              <Text style={styles.recordingTitle}>
                {recordingActive ? "Управление видеозаписью" : "Серверная запись встречи"}
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => openOnlyModal(null)}
                style={({ pressed }) => [pressed && { opacity: 0.72 }]}
              >
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </Pressable>
            </View>
            {recordingActive ? (
              <>
                <Pressable
                  testID="mobile-switch-recording-layout-smart-btn"
                  disabled={recordingBusy || (recordingLayout ?? "smart") === "smart"}
                  onPress={() => void handleSwitchRecordingLayout("smart")}
                  style={({ pressed }) => [
                    styles.recordingOptionBtn,
                    (recordingLayout ?? "smart") === "smart" && {
                      borderColor: "#38bdf8",
                      backgroundColor: "rgba(56,189,248,0.14)",
                    },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Ionicons name="grid-outline" size={20} color="#38bdf8" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordingOptionTitle}>Сетка + экран</Text>
                    <Text style={styles.recordingOptionDesc}>
                      Плитки участников, при показе экрана — фокус 80% + колонка
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  testID="mobile-switch-recording-layout-speaker-btn"
                  disabled={recordingBusy || recordingLayout === "speaker"}
                  onPress={() => void handleSwitchRecordingLayout("speaker")}
                  style={({ pressed }) => [
                    styles.recordingOptionBtn,
                    recordingLayout === "speaker" && {
                      borderColor: "#34d399",
                      backgroundColor: "rgba(52,211,153,0.14)",
                    },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Ionicons name="person-outline" size={20} color="#34d399" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordingOptionTitle}>Активный докладчик</Text>
                    <Text style={styles.recordingOptionDesc}>
                      Крупно говорящий, при показе экрана — экран + спикер
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  testID="mobile-stop-recording-modal-btn"
                  disabled={recordingBusy}
                  onPress={() => void handleStopRecording()}
                  style={({ pressed }) => [
                    styles.recordingOptionBtn,
                    {
                      borderColor: "rgba(244,63,94,0.45)",
                      backgroundColor: "rgba(244,63,94,0.16)",
                    },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Ionicons name="stop-circle-outline" size={20} color="#fb7185" />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.recordingOptionTitle, { color: "#fda4af" }]}>
                      Остановить запись
                    </Text>
                    <Text style={styles.recordingOptionDesc}>
                      Завершить запись и сохранить MP4 в хранилище
                    </Text>
                  </View>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  testID="mobile-start-recording-audio-video-btn"
                  disabled={recordingBusy}
                  onPress={() => void handleStartRecording("audio_video", "smart")}
                  style={({ pressed }) => [
                    styles.recordingOptionBtn,
                    pressed && { opacity: 0.78 },
                    recordingBusy && { opacity: 0.5 },
                  ]}
                >
                  <Ionicons name="grid-outline" size={20} color="#38bdf8" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordingOptionTitle}>Видео • Сетка + экран</Text>
                    <Text style={styles.recordingOptionDesc}>
                      MP4 • плитки участников, при шаре — фокус на экране (как в Zoom)
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  testID="mobile-start-recording-speaker-btn"
                  disabled={recordingBusy}
                  onPress={() => void handleStartRecording("audio_video", "speaker")}
                  style={({ pressed }) => [
                    styles.recordingOptionBtn,
                    pressed && { opacity: 0.78 },
                    recordingBusy && { opacity: 0.5 },
                  ]}
                >
                  <Ionicons name="videocam-outline" size={20} color="#818cf8" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordingOptionTitle}>Видео • Активный докладчик</Text>
                    <Text style={styles.recordingOptionDesc}>
                      MP4 • крупно говорящий + лента, при шаре — экран + спикер
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  testID="mobile-start-recording-audio-only-btn"
                  disabled={recordingBusy}
                  onPress={() => void handleStartRecording("audio_only")}
                  style={({ pressed }) => [
                    styles.recordingOptionBtn,
                    pressed && { opacity: 0.78 },
                    recordingBusy && { opacity: 0.5 },
                  ]}
                >
                  <Ionicons name="mic-outline" size={20} color="#34d399" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordingOptionTitle}>Только звук</Text>
                    <Text style={styles.recordingOptionDesc}>
                      MP3 • только аудиодорожка на сервере
                    </Text>
                  </View>
                </Pressable>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={!minimized && chatOpen}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => openOnlyModal(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: colors.bg,
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          }}
        >
          {activeBreakoutRoomId !== null && (
            <View style={styles.chatTabBar}>
              <Pressable
                testID="mobile-chat-tab-room"
                style={({ pressed }) => [
                  styles.chatTabBtn,
                  chatModalTab === "room" && styles.chatTabBtnActive,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => setChatModalTab("room")}
              >
                <Text
                  style={[
                    styles.chatTabText,
                    chatModalTab === "room" && styles.chatTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  Чат зала
                </Text>
              </Pressable>
              <Pressable
                testID="mobile-chat-tab-main"
                style={({ pressed }) => [
                  styles.chatTabBtn,
                  chatModalTab === "main" && styles.chatTabBtnActive,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => setChatModalTab("main")}
              >
                <Text
                  style={[
                    styles.chatTabText,
                    chatModalTab === "main" && styles.chatTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  Общий чат
                </Text>
              </Pressable>
              <Pressable
                hitSlop={8}
                style={({ pressed }) => [styles.headerIconBtn, pressed && { opacity: 0.72 }]}
                onPress={() => openOnlyModal(null)}
              >
                <Ionicons name="close" size={18} color={colors.text} />
              </Pressable>
            </View>
          )}

          {activeBreakoutRoomId !== null && chatModalTab === "room" ? (
            <KeyboardAvoidingView
              style={{ flex: 1 }}
              behavior={Platform.OS === "ios" ? "padding" : "height"}
            >
              <View style={[styles.roomHeader, { backgroundColor: colors.surface }]}>
                <Ionicons name="grid-outline" size={16} color={colors.primary} />
                <Text style={[styles.roomTitle, { flex: 1 }]} numberOfLines={1}>
                  {activeBreakoutRoomName || "Сессионный зал"}
                </Text>
              </View>
              <FlatList
                data={breakoutRoomChatMessages}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: 14, gap: 8, flexGrow: 1 }}
                ListEmptyComponent={
                  <View style={[styles.loadingBox, { backgroundColor: colors.bg }]}>
                    <Text style={{ color: colors.textMuted, fontSize: 13, textAlign: "center" }}>
                      Чат зала виден только участникам этого зала и очищается при выходе.
                    </Text>
                  </View>
                }
                renderItem={({ item }) => {
                  const isOwn = item.senderIdentity === myBreakoutIdentity;
                  return (
                    <View
                      style={[
                        styles.roomChatBubble,
                        isOwn && styles.roomChatBubbleOwn,
                      ]}
                    >
                      <Text style={styles.roomChatSender}>
                        {isOwn ? "Вы" : item.senderName} · {formatShortTime(item.sentAt)}
                      </Text>
                      <Text style={styles.roomChatText}>{item.text}</Text>
                    </View>
                  );
                }}
              />
              <View style={styles.roomChatInputBar}>
                <TextInput
                  testID="mobile-breakout-room-chat-input"
                  value={roomChatDraft}
                  onChangeText={setRoomChatDraft}
                  placeholder="Сообщение участникам зала..."
                  placeholderTextColor={colors.textDim}
                  style={styles.roomChatInput}
                  multiline
                  maxLength={2000}
                />
                <Pressable
                  testID="mobile-breakout-room-chat-send"
                  disabled={sendingRoomChat || !roomChatDraft.trim()}
                  style={({ pressed }) => [
                    styles.roomChatSendBtn,
                    (sendingRoomChat || !roomChatDraft.trim()) && { opacity: 0.45 },
                    pressed && { opacity: 0.75 },
                  ]}
                  onPress={() => {
                    const text = roomChatDraft.trim();
                    if (!text || sendingRoomChat || !sendBreakoutChatRef.current) return;
                    setSendingRoomChat(true);
                    void sendBreakoutChatRef
                      .current(text)
                      .then(() => setRoomChatDraft(""))
                      .catch(() => {})
                      .finally(() => setSendingRoomChat(false));
                  }}
                >
                  {sendingRoomChat ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Ionicons name="send" size={16} color="#fff" />
                  )}
                </Pressable>
              </View>
            </KeyboardAvoidingView>
          ) : (
            <ChatDetailScreen
              serverUrl={serverUrl}
              token={token}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              conversation={meetingConv}
              socket={socket}
              onBack={() => openOnlyModal(null)}
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    fullscreenWrap: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 40,
      backgroundColor: colors.cinemaBg,
    },
    minimizedAnchor: {
      position: "absolute",
      left: 10,
      right: 10,
      bottom: 66,
      zIndex: 45,
    },
    minimizedBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.infoBorder,
      padding: 8,
      shadowColor: "#000",
      shadowOpacity: 0.28,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 10,
    },
    minimizedMain: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minWidth: 0,
    },
    minimizedThumb: {
      width: 44,
      height: 44,
      borderRadius: 10,
      overflow: "hidden",
      backgroundColor: colors.cinemaSurface,
    },
    minimizedThumbVideo: {
      width: "100%",
      height: "100%",
    },
    minimizedThumbAvatar: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    minimizedTitle: {
      color: colors.text,
      fontSize: 13,
      fontWeight: "700",
    },
    minimizedMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      marginTop: 2,
    },
    minimizedDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    minimizedMeta: {
      color: colors.textMuted,
      fontSize: 11,
      fontWeight: "600",
    },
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
    roomSubtitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 2,
    },
    roomSubtitle: { color: colors.textMuted, fontSize: 11 },
    headerChatBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    headerChatText: { color: colors.text, fontSize: 12, fontWeight: "600" },
    ringingCountBadge: {
      backgroundColor: colors.success,
      borderRadius: 999,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 4,
      alignItems: "center",
      justifyContent: "center",
    },
    ringingCountText: { color: "#fff", fontSize: 10, fontWeight: "800" },
    ringingStrip: {
      maxHeight: 42,
      backgroundColor: "rgba(16, 185, 129, 0.14)",
      borderBottomWidth: 1,
      borderBottomColor: "rgba(16, 185, 129, 0.25)",
    },
    ringingStripContent: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      gap: 8,
      alignItems: "center",
    },
    ringingChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "rgba(15, 23, 42, 0.88)",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(110, 231, 183, 0.35)",
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    ringingChipText: { color: "#d1fae5", fontSize: 12, fontWeight: "600", maxWidth: 160 },
    ringingChipCancel: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: "rgba(244, 63, 94, 0.35)",
      alignItems: "center",
      justifyContent: "center",
    },
    gridContent: { padding: 10, gap: 10 },
    tile: {
      flex: 1,
      margin: 4,
      borderRadius: 16,
      overflow: "hidden",
      backgroundColor: colors.cinemaSurface,
      borderWidth: 2,
      borderColor: colors.cinemaBorder,
    },
    tileSpeaking: { borderColor: colors.success },
    videoView: { flex: 1, width: "100%", height: "100%", backgroundColor: "#050910" },
    tilePlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
    tileAvatar: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    tileAvatarText: { color: "#fff", fontSize: 22, fontWeight: "700" },
    tileLabel: {
      position: "absolute",
      bottom: 8,
      left: 8,
      right: 8,
      backgroundColor: "rgba(0,0,0,0.68)",
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 4,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    tileName: { flex: 1, color: "#fff", fontSize: 12, fontWeight: "600" },
    aiPill: {
      backgroundColor: colors.violet,
      borderRadius: 5,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    aiPillText: { color: "#fff", fontSize: 9, fontWeight: "700" },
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
    ctrlCol: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      minHeight: 60,
    },
    ctrlBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    ctrlBtnActive: { backgroundColor: colors.primary },
    ctrlBtnMuted: {
      backgroundColor: "rgba(244,63,94,0.22)",
      borderWidth: 1,
      borderColor: "rgba(244,63,94,0.55)",
    },
    hangupBtn: { backgroundColor: colors.danger },
    ctrlLabel: {
      color: colors.textMuted,
      fontSize: 10,
      fontWeight: "600",
      textAlign: "center",
    },
    ctrlLabelMuted: {
      color: colors.dangerText,
    },
    inviteModal: { flex: 1, backgroundColor: colors.bg },
    inviteSearchWrap: { padding: 14, paddingBottom: 6 },
    inviteSearchInput: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.text,
      fontSize: 14,
    },
    inviteRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    inviteAvatar: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
    },
    inviteAvatarText: { color: "#fff", fontSize: 14, fontWeight: "700" },
    inviteName: { color: colors.text, fontSize: 14, fontWeight: "600" },
    inviteEmail: { color: colors.textMuted, fontSize: 11, marginTop: 1 },
    inviteStatusText: { color: colors.textMuted, fontSize: 11, fontWeight: "600", marginTop: 2 },
    inviteActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
    },
    inviteActionText: { color: "#fff", fontSize: 12, fontWeight: "700" },
    recordingBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0, 0, 0, 0.55)",
      justifyContent: "center",
      paddingHorizontal: 20,
    },
    recordingCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 16,
      gap: 10,
    },
    recordingHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 4,
    },
    recordingTitle: {
      color: colors.text,
      fontSize: 15,
      fontWeight: "700",
    },
    recordingOptionBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    recordingOptionTitle: {
      color: colors.text,
      fontSize: 14,
      fontWeight: "600",
    },
    recordingOptionDesc: {
      color: colors.textMuted,
      fontSize: 12,
      marginTop: 2,
    },
    moderationNoticeBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: colors.infoSurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.infoBorder,
    },
    moderationNoticeText: {
      flex: 1,
      color: colors.infoText,
      fontSize: 12.5,
      fontWeight: "600",
    },
    moderationTopBar: {
      paddingHorizontal: 14,
      paddingTop: 12,
    },
    muteAllBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.danger,
      borderRadius: 12,
      paddingVertical: 11,
      paddingHorizontal: 14,
    },
    muteAllBtnText: {
      color: "#fff",
      fontSize: 13.5,
      fontWeight: "700",
    },
    moderationErrBanner: {
      marginHorizontal: 14,
      marginTop: 10,
      backgroundColor: colors.dangerSurface,
      borderRadius: 10,
      padding: 10,
    },
    moderationErrText: {
      color: colors.dangerText,
      fontSize: 12.5,
    },
    participantMgmtCard: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      gap: 8,
    },
    participantMgmtTop: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    participantBadgeLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexWrap: "wrap",
    },
    roleBadge: {
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    roleBadgeText: {
      fontSize: 10,
      fontWeight: "700",
    },
    participantStatusIcons: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 3,
    },
    participantActionRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 6,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
    },
    modIconChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    modIconChipActive: {
      backgroundColor: colors.infoSurface,
    },
    modIconChipDanger: {
      backgroundColor: colors.dangerSurface,
    },
    modChipText: {
      color: colors.text,
      fontSize: 11.5,
      fontWeight: "600",
    },
    offlineInvitedSection: {
      marginTop: 10,
      gap: 8,
    },
    offlineInvitedHeading: {
      color: colors.textMuted,
      fontSize: 12,
      fontWeight: "700",
    },
    helpHeaderBadge: {
      backgroundColor: colors.warning,
      borderRadius: 999,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 4,
      alignItems: "center",
      justifyContent: "center",
    },
    helpHeaderBadgeText: { color: "#111827", fontSize: 10, fontWeight: "800" },
    breakoutSwitchBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: colors.infoSurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.infoBorder,
    },
    breakoutSwitchText: { color: colors.infoText, fontSize: 12.5, fontWeight: "600", flex: 1 },
    breakoutActiveStrip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.infoBorder,
    },
    breakoutActiveTitle: { color: colors.infoText, fontSize: 13, fontWeight: "700", flexShrink: 1 },
    breakoutActiveTimer: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600", marginTop: 1 },
    breakoutStripBtn: {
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
    breakoutStripBtnText: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
    breakoutClosingBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: colors.warningSurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    breakoutClosingText: { color: colors.warningText, fontSize: 12.5, fontWeight: "700", flex: 1 },
    breakoutBroadcastBanner: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 9,
      backgroundColor: colors.infoSurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.infoBorder,
    },
    breakoutInviteBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 9,
      backgroundColor: colors.primarySurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.infoBorder,
    },
    breakoutHelpBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 9,
      backgroundColor: colors.warningSurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    breakoutBannerAuthor: { color: colors.infoText, fontSize: 11.5, fontWeight: "700" },
    breakoutBannerBody: { color: colors.text, fontSize: 12.5, marginTop: 1 },
    breakoutInviteGoBtn: {
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    breakoutInviteGoText: { color: "#fff", fontSize: 12, fontWeight: "700" },
    chatTabBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    chatTabBtn: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: colors.surfaceAlt,
    },
    chatTabBtnActive: {
      backgroundColor: colors.primary,
    },
    chatTabText: { color: colors.textMuted, fontSize: 13, fontWeight: "600" },
    chatTabTextActive: { color: "#fff", fontWeight: "700" },
    roomChatBubble: {
      alignSelf: "flex-start",
      maxWidth: "84%",
      backgroundColor: colors.incomingBubble,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 3,
    },
    roomChatBubbleOwn: {
      alignSelf: "flex-end",
      backgroundColor: colors.outgoingBubble,
    },
    roomChatSender: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    roomChatText: { color: colors.text, fontSize: 13.5, lineHeight: 18 },
    roomChatInputBar: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      padding: 10,
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
    },
    roomChatInput: {
      flex: 1,
      backgroundColor: colors.bg,
      color: colors.text,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 14,
      maxHeight: 100,
    },
    roomChatSendBtn: {
      width: 40,
      height: 40,
      borderRadius: 12,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    volumeRowBox: {
      marginTop: 6,
      paddingTop: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.surfaceBorder,
      gap: 6,
    },
    volumeRowHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    volumeRowLabel: {
      color: colors.textMuted,
      fontSize: 11.5,
      fontWeight: "600",
    },
    volumeRowHint: {
      color: colors.textMuted,
      fontSize: 10,
      opacity: 0.8,
      marginTop: 1,
    },
    volumePctBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
    },
    volumePctText: {
      fontSize: 11,
      fontWeight: "700",
    },
    volumeStepperRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    volumeStepBtn: {
      width: 28,
      height: 26,
      borderRadius: 8,
      backgroundColor: colors.chipBg,
      alignItems: "center",
      justifyContent: "center",
    },
    volumeTrackBg: {
      flex: 1,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.chipBg,
      overflow: "hidden",
    },
    volumeTrackFill: {
      height: "100%",
      borderRadius: 3,
    },
  });
