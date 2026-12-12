import "@livekit/components-styles";
import {
  isTrackReference,
  RoomAudioRenderer,
  RoomContext,
  type TrackReferenceOrPlaceholder,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useStartAudio,
  useTracks,
} from "@livekit/components-react";
import {
  type AgentSessionStatus,
  AUDIO_VOLUME_DEFAULT_PERCENT,
  type CallInviteDTO,
  clampAudioVolumePercent,
  type LobbyRequestDTO,
  type MeetingParticipantDTO,
  type RecordingLayout,
  type RecordingMode,
  type ServerToClientEvents,
} from "@lsm/shared/client";
import {
  ConnectionState,
  DisconnectReason,
  type LocalAudioTrack,
  type LocalVideoTrack,
  MediaDeviceFailure,
  type Participant,
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  type TrackPublication,
} from "livekit-client";
import { DoorOpen, MessageCircle, Send, X } from "lucide-react";
import {
  type CSSProperties,
  type FormEvent,
  lazy,
  type MutableRefObject,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, api } from "../api";
import { getDesktopBridge } from "../lib/desktopBridge";
import {
  classifyDisconnectReason,
  createMobileRoomOptions,
  disableCameraResilient,
  disableMicrophoneResilient,
  enableCameraResilient,
  enableMicrophoneResilient,
  getOuterReconnectDelayMs,
  isLocalAudioTrackHealthy,
  isLocalVideoTrackHealthy,
  MOBILE_CONNECT_OPTIONS,
  withTimeout,
} from "../lib/livekitResilience";
import {
  DEFAULT_BACKGROUND_EFFECT,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_MEDIA_CONFIG,
  DEFAULT_NOISE_SUPPRESSION,
  DEFAULT_SCREEN_STREAM_CONFIG,
  type PreJoinMediaConfig,
  sanitizeBackgroundEffectForAudience,
  sanitizeNoiseSuppressionConfig,
  sanitizeVideoStreamConfig,
  saveMediaConfig,
  type VideoStreamConfig,
} from "../lib/mediaPrefs";
import { useBackgroundEffectManager } from "../lib/mediaStudio";
import { NoiseSuppressionManager } from "../lib/noiseSuppression";
import {
  clampScreenAudioVolumePercent,
  loadSavedParticipantVolumes,
  loadSavedScreenShareVolumes,
  type RemoteMicVolumeInfo,
  RemoteParticipantVolumeManager,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  ScreenShareAudioGainManager,
  saveParticipantVolumes,
  saveScreenShareVolumes,
} from "../lib/participantAudioVolume";
import { useScreenWakeLock } from "../lib/screenWakeLock";
import { acquireSharedSocket, retainSharedRoom } from "../lib/sharedSocket";
import { attachSocketLifecycleRecovery } from "../lib/socketResilience";
import { playToneProfile } from "../lib/soundEffects";
import { addBoundedSetEntry } from "../lib/uiHelpers";
import { getOpenModalCount } from "../lib/useModalA11y";
import { computeVideoGridLayout } from "../lib/videoGridLayout";
import {
  applyVideoStreamConfigToLiveTrack,
  buildScreenShareCaptureOptions,
  buildScreenSharePublishOptions,
  buildVideoStreamConfigFromPreset,
  getVideoResolutionSpec,
  getVideoStreamConfigSignature,
  getVideoStreamPreset,
  resolveVideoStreamProfile,
} from "../lib/videoStreaming";
import {
  BreakoutHelpToastStack,
  BreakoutInviteModal,
  BreakoutSwitchingOverlay,
} from "./BreakoutOverlays";
import type { BreakoutRoomChatMessage } from "./BreakoutRoomsPanel";
import {
  type CallToastItem,
  CLOWN_EMOJI,
  CLOWN_MASK_DURATION_MS,
  evaluateClownEasterEgg,
  type FloatingReactionItem,
} from "./CallReactionsLayer";
import { ChatPanel } from "./ChatPanel";
import { MeetingHeaderAndBanners, MeetingToolbar } from "./meeting/MeetingChrome";
import { MeetingRoomContext, type MeetingRoomContextValue } from "./meeting/MeetingContext";
import {
  CONTROL_DATA_TOPIC,
  formatMediaError,
  type MeetingRoomProps,
  type OpenPopover,
  type PushToastFn,
  parseParticipantMeta,
  type ReconnectPhase,
  type RightPanel,
} from "./meeting/meetingTypes";
import { ParticipantsPanel } from "./meeting/ParticipantsPanel";
import { useBreakoutSession } from "./meeting/useBreakoutSession";
import { usePlushkinSession } from "./meeting/usePlushkinSession";
import { VideoStage } from "./meeting/VideoStage";
import { useDismissible } from "./ui/Primitives";

const BreakoutRoomsPanel = lazy(() =>
  import("./BreakoutRoomsPanel").then((m) => ({ default: m.BreakoutRoomsPanel })),
);
const CallInviteModal = lazy(() =>
  import("./CallInviteModal").then((m) => ({ default: m.CallInviteModal })),
);
const MediaEffectsModal = lazy(() =>
  import("./MediaEffectsModal").then((m) => ({ default: m.MediaEffectsModal })),
);
const MinimizedCallOverlay = lazy(() =>
  import("./MinimizedCallOverlay").then((m) => ({ default: m.MinimizedCallOverlay })),
);
const PlushkinDrawer = lazy(() =>
  import("./PlushkinDrawer").then((m) => ({ default: m.PlushkinDrawer })),
);

export type { MeetingRoomProps };

interface NetworkInformationLike {
  addEventListener?: (t: string, l: () => void) => void;
  removeEventListener?: (t: string, l: () => void) => void;
}

function bindSocketMany(
  socket: { on: (ev: never, fn: never) => unknown; off: (ev: never, fn: never) => unknown },
  pairs: ReadonlyArray<readonly [string, unknown]>,
): () => void {
  for (const [ev, fn] of pairs) socket.on(ev as never, fn as never);
  return () => {
    for (const [ev, fn] of pairs) socket.off(ev as never, fn as never);
  };
}

function useLiveVideoStreamSync(opts: {
  room: Room;
  track: LocalVideoTrack | undefined;
  enabled: boolean;
  kind: "camera" | "screen";
  config: VideoStreamConfig;
  sig: string;
  lastAppliedRef: MutableRefObject<string | null>;
  lastPublishedRef?: MutableRefObject<string | null>;
  seqRef: MutableRefObject<number>;
  setBusy: (b: boolean) => void;
  setWarning: (w: string | null) => void;
  pushToast: PushToastFn;
}) {
  const {
    room,
    track,
    enabled,
    kind,
    config,
    sig,
    lastAppliedRef,
    lastPublishedRef,
    seqRef,
    setBusy,
    setWarning,
    pushToast,
  } = opts;
  useEffect(() => {
    if (!track || !enabled) {
      lastAppliedRef.current = null;
      if (lastPublishedRef) {
        lastPublishedRef.current = null;
        setBusy(false);
      }
      return;
    }
    if (lastAppliedRef.current === null) {
      lastAppliedRef.current = sig;
      if (kind === "screen" && lastPublishedRef) {
        const s = track.mediaStreamTrack?.getSettings?.();
        const tp = resolveVideoStreamProfile(config, "screen");
        const larger =
          Boolean(s?.width && s?.height) &&
          (Math.max(s!.width!, s!.height!) > Math.max(tp.width, tp.height) * 1.04 ||
            Math.min(s!.width!, s!.height!) > Math.min(tp.width, tp.height) * 1.04);
        if ((Boolean(lastPublishedRef.current) && lastPublishedRef.current !== sig) || larger)
          void applyVideoStreamConfigToLiveTrack(room, track, "screen", config).then(
            (r) => r.warning && setWarning(r.warning),
          );
        setBusy(false);
      }
      return;
    }
    if (lastAppliedRef.current === sig) {
      setBusy(false);
      return;
    }
    lastAppliedRef.current = sig;
    const seq = ++seqRef.current;
    setBusy(true);
    setWarning(null);
    void applyVideoStreamConfigToLiveTrack(room, track, kind, config)
      .then((res) => {
        if (seq !== seqRef.current) return;
        setWarning(res.warning);
        if (res.applied) {
          const p = resolveVideoStreamProfile(config, kind);
          pushToast(
            {
              message: `${kind === "camera" ? "Камера" : "Экран"}: ${p.label} (${getVideoResolutionSpec(p.resolutionId).shortLabel} · ${p.frameRate} fps · ${res.effectiveCodec.toUpperCase()})`,
              tone: "info",
            },
            kind === "camera" ? 2800 : 3000,
          );
        }
      })
      .finally(() => seq === seqRef.current && setBusy(false));
  }, [
    track,
    enabled,
    kind,
    config,
    sig,
    lastAppliedRef,
    lastPublishedRef,
    seqRef,
    setBusy,
    setWarning,
    pushToast,
    room,
  ]);
}

function MeetingWorkspace({ state }: { state: ReturnType<typeof useMeetingRoomOuter> }) {
  const {
    outerProps: outer,
    isEmployee,
    isHost,
    canManageAgent,
    canModerateMeeting,
    plushkin,
    breakout,
    leavingRef: stateLeavingRef,
    suppressMediaDeviceErrorRef: stateSuppressMediaErrRef,
    suppressNextMicRestoredToastRef: stateSuppressMicToastRef,
    desiredCamRef: stateDesiredCamRef,
    switchingRoomRef: stateSwitchingRoomRef,
    setActionError: stateSetActionError,
    pushToast: statePushToast,
    onRemoteMicVolumeReceived: stateOnRemoteMicVol,
    incrementUnreadChat: stateIncUnreadChat,
    setRightPanel: stateSetRightPanel,
    wakeLock: stateWakeLock,
  } = state;
  const wakeLockReacquire = stateWakeLock.reacquire;
  const {
    session,
    userToken,
    directCallId,
    isMinimized = false,
    onExpand,
    desktopHeaderSlot = null,
    mobileHeaderSlot = null,
    onLeave,
  } = outer;
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const participants = useParticipants();
  const {
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
    isScreenShareEnabled,
    cameraTrack,
    microphoneTrack,
  } = useLocalParticipant();
  const { mergedProps: startAudioProps, canPlayAudio } = useStartAudio({ room, props: {} });

  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [callInvites, setCallInvites] = useState<CallInviteDTO[]>([]);
  const [micBusy, setMicBusy] = useState(false);
  const [camBusy, setCamBusy] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);
  const [muteAllBusy, setMuteAllBusy] = useState(false);
  const [moderatingIdentity, setModeratingIdentity] = useState<string | null>(null);
  const [micRecoveryPrompt, setMicRecoveryPrompt] = useState(false);
  const [page, setPage] = useState(0);
  const [viewMode, setViewMode] = useState<"grid" | "speaker">("grid");
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [showFullCallEmojiPicker, setShowFullCallEmojiPicker] = useState(false);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<Set<string>>(() => new Set());
  const [effectBusy, setEffectBusy] = useState(false);
  const [effectWarning, setEffectWarning] = useState<string | null>(null);
  const [noiseBusy, setNoiseBusy] = useState(false);
  const [noiseWarning, setNoiseWarning] = useState<string | null>(null);
  const [camStreamBusy, setCamStreamBusy] = useState(false);
  const [screenStreamBusy, setScreenStreamBusy] = useState(false);
  const [streamWarning, setStreamWarning] = useState<string | null>(null);
  const [processedMicTrack, setProcessedMicTrack] = useState<MediaStreamTrack | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReactionItem[]>([]);
  const [recentReactions, setRecentReactions] = useState<Record<string, string>>({});
  const [clownTarget, setClownTarget] = useState<{ identity: string; name: string } | null>(null);
  const [roomChatMessages, setRoomChatMessages] = useState<BreakoutRoomChatMessage[]>([]);
  const [chatScope, setChatScope] = useState<"room" | "main">("main");
  const [roomChatInput, setRoomChatInput] = useState("");
  const roomChatBottomRef = useRef<HTMLDivElement | null>(null);

  const rightPanelRef = useRef(state.rightPanel);
  rightPanelRef.current = state.rightPanel;
  const isMinimizedRef = useRef(isMinimized);
  isMinimizedRef.current = isMinimized;
  const initialAppliedRef = useRef(false);
  const desiredMicRef = useRef(state.mediaConfig.audioEnabled);
  const seenBreakoutChatIdsRef = useRef<Set<string>>(new Set());
  const mediaConfigRef = useRef(state.mediaConfig);
  mediaConfigRef.current = state.mediaConfig;
  const micRecoveryNeededRef = useRef(false);
  const mediaSyncInFlightRef = useRef(false);
  const micBusyRef = useRef(false);
  const camBusyRef = useRef(false);
  const effectSeqRef = useRef(0);
  const noiseSeqRef = useRef(0);
  const camStreamSeqRef = useRef(0);
  const screenStreamSeqRef = useRef(0);
  const lastAppliedCamSigRef = useRef<string | null>(null);
  const lastAppliedScreenSigRef = useRef<string | null>(null);
  const lastPublishedScreenSigRef = useRef<string | null>(null);
  const bgManager = useBackgroundEffectManager();
  const noiseManagerRef = useRef<NoiseSuppressionManager | null>(null);
  if (!noiseManagerRef.current) noiseManagerRef.current = new NoiseSuppressionManager();
  const screenAudioGainManagerRef = useRef<ScreenShareAudioGainManager | null>(null);
  if (!screenAudioGainManagerRef.current)
    screenAudioGainManagerRef.current = new ScreenShareAudioGainManager();
  const lastNonZeroScreenVolRef = useRef<Record<string, number>>({});
  const lastNonZeroSelfScreenVolRef = useRef(SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  const clownVotesRef = useRef<Map<string, number>>(new Map());
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const clownClearTimerRef = useRef<number | null>(null);
  const reactionTimersRef = useRef<Set<number>>(new Set());
  const tileReactionTimersRef = useRef<Map<string, number>>(new Map());
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const videoGridContainerRef = useRef<HTMLDivElement | null>(null);
  const [gridBounds, setGridBounds] = useState({ width: 0, height: 0 });
  const [adminAllMicVolume, setAdminAllMicVolume] = useState(AUDIO_VOLUME_DEFAULT_PERCENT);
  const [adminAllMicVolumeBusy, setAdminAllMicVolumeBusy] = useState(false);
  const micVolDebounceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const runWsAction = useCallback(
    async <T,>(setBusy: ((b: boolean) => void) | null, fn: () => Promise<T>, errMsg: string) => {
      setBusy?.(true);
      stateSetActionError(null);
      try {
        return await fn();
      } catch (err) {
        stateSetActionError(err instanceof Error ? err.message : errMsg);
        return undefined;
      } finally {
        setBusy?.(false);
      }
    },
    [stateSetActionError],
  );

  useEffect(() => {
    if (!userToken) return;
    const { socket, release } = acquireSharedSocket(userToken);
    const relRoom = retainSharedRoom(socket, "call:join", "call:leave", session.meeting.id);
    return () => {
      relRoom();
      release();
    };
  }, [userToken, session.meeting.id]);

  useEffect(() => {
    if (!isEmployee || !userToken) return;
    let active = true;
    const refreshInvites = () =>
      api
        .listCallInvites(userToken, session.meeting.id)
        .then((res) => active && setCallInvites(res.invites))
        .catch(() => {});
    void refreshInvites();
    const { socket, release } = acquireSharedSocket(userToken);
    const onInviteUpdated: ServerToClientEvents["call:invite_updated"] = (payload) => {
      if (!active || payload.callSessionId !== session.meeting.id) return;
      const u = payload.invite;
      setCallInvites((prev) =>
        prev.some((i) => i.id === u.id) ? prev.map((i) => (i.id === u.id ? u : i)) : [u, ...prev],
      );
      if (u.status === "declined")
        state.pushToast({
          message: `${u.inviteeName} отклонил(а) приглашение`,
          tone: "warning",
          icon: "leave",
        });
      else if (u.status === "missed")
        state.pushToast({
          message: `${u.inviteeName} не ответил(а) на вызов`,
          tone: "info",
          icon: "leave",
        });
      else if (u.status === "accepted")
        state.pushToast({
          message: `${u.inviteeName} подключается к созвону`,
          tone: "success",
          icon: "join",
        });
    };
    const unbind = bindSocketMany(socket, [
      ["connect", refreshInvites],
      ["call:invite_updated", onInviteUpdated],
    ]);
    const detach = attachSocketLifecycleRecovery(socket, refreshInvites);
    return () => {
      active = false;
      detach();
      unbind();
      release();
    };
  }, [isEmployee, userToken, session.meeting.id, state.pushToast]);

  const handleInvitesCreated = useCallback(
    (created: CallInviteDTO[]) => {
      setCallInvites((prev) =>
        Array.from(new Map([...prev, ...created].map((c) => [c.id, c])).values()).sort(
          (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
        ),
      );
      if (created.length === 1 && created[0])
        state.pushToast({
          message: `Дозвон до ${created[0].inviteeName}...`,
          tone: "info",
          icon: "join",
        });
      else if (created.length > 1)
        state.pushToast({
          message: `Вызываем коллег (${created.length})...`,
          tone: "info",
          icon: "join",
        });
    },
    [state.pushToast],
  );

  const handleCancelCallInvite = useCallback(
    async (inviteId: string) => {
      if (!userToken) return;
      const res = await api.cancelCallInvite(userToken, session.meeting.id, inviteId);
      setCallInvites((prev) =>
        prev.map((i) => (i.id === inviteId ? (res.invite ?? { ...i, status: "cancelled" }) : i)),
      );
    },
    [session.meeting.id, userToken],
  );

  const ringingInvites = useMemo(
    () => callInvites.filter((i) => i.status === "ringing"),
    [callInvites],
  );
  const activeParticipantIdentities = useMemo(
    () => new Set(participants.map((x) => x.identity)),
    [participants],
  );
  const remoteHumanParticipantsCount = useMemo(
    () =>
      participants.filter(
        (pt) => !pt.isLocal && !parseParticipantMeta(pt.identity, pt.metadata).isAiAgent,
      ).length,
    [participants],
  );

  useEffect(() => {
    if (openPopover !== "reactions") setShowFullCallEmojiPicker(false);
  }, [openPopover]);
  useDismissible(Boolean(openPopover), () => setOpenPopover(null), [bottomBarRef]);
  useEffect(
    () => () => {
      if (clownClearTimerRef.current !== null) window.clearTimeout(clownClearTimerRef.current);
      for (const id of reactionTimersRef.current.values()) {
        window.clearTimeout(id);
      }
      reactionTimersRef.current.clear();
      for (const id of tileReactionTimersRef.current.values()) {
        window.clearTimeout(id);
      }
      tileReactionTimersRef.current.clear();
      for (const t of micVolDebounceTimersRef.current.values()) {
        clearTimeout(t);
      }
      micVolDebounceTimersRef.current.clear();
    },
    [],
  );

  const micStreamTrack = processedMicTrack ?? microphoneTrack?.track?.mediaStreamTrack ?? null;
  const clearStaleDevice = useCallback(
    (kind: "audio" | "video") => {
      const cur = mediaConfigRef.current;
      const key = kind === "audio" ? "audioInputDeviceId" : "videoInputDeviceId";
      if (!cur[key]) return;
      const next = { ...cur, [key]: "" };
      mediaConfigRef.current = next;
      saveMediaConfig(next);
      state.setMediaConfig(next);
    },
    [state.setMediaConfig],
  );

  const syncDesiredMediaTracks = useCallback(
    async (
      reason:
        | "initial"
        | "reconnected"
        | "foreground"
        | "online"
        | "track-ended"
        | "track-muted"
        | "device-change",
    ) => {
      if (
        stateLeavingRef.current ||
        room.state !== ConnectionState.Connected ||
        mediaSyncInFlightRef.current
      )
        return;
      mediaSyncInFlightRef.current = true;
      stateSuppressMediaErrRef.current = true;
      try {
        const cfg = mediaConfigRef.current;
        if (cfg.audioOutputDeviceId)
          void room.switchActiveDevice("audiooutput", cfg.audioOutputDeviceId).catch(() => {});
        void room.startAudio().catch(() => {});
        if (desiredMicRef.current && !micBusyRef.current) {
          const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
          const rawMst = micPub?.track?.mediaStreamTrack;
          const stuckMuted =
            (reason === "foreground" || reason === "track-muted") &&
            Boolean(rawMst && rawMst.readyState === "live" && rawMst.muted);
          if (
            reason === "initial" ||
            micRecoveryNeededRef.current ||
            stuckMuted ||
            !isLocalAudioTrackHealthy(micPub)
          ) {
            micBusyRef.current = true;
            setMicBusy(true);
            try {
              const res = await enableMicrophoneResilient(room, {
                deviceId: cfg.audioInputDeviceId || undefined,
                noiseSuppression: cfg.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION,
                forceRecreate:
                  reason !== "initial" &&
                  (micRecoveryNeededRef.current ||
                    stuckMuted ||
                    Boolean(micPub && !isLocalAudioTrackHealthy(micPub))),
              });
              micRecoveryNeededRef.current = false;
              setMicRecoveryPrompt(false);
              stateSetActionError(null);
              if (res.clearedStaleDeviceId) clearStaleDevice("audio");
              if (reason !== "initial" && res.recreated && !stateSuppressMicToastRef.current)
                statePushToast({ message: "Микрофон восстановлен", tone: "success" }, 3000);
              stateSuppressMicToastRef.current = false;
            } catch (err) {
              micRecoveryNeededRef.current = true;
              setMicRecoveryPrompt(true);
              stateSetActionError(formatMediaError("mic", err));
            } finally {
              micBusyRef.current = false;
              setMicBusy(false);
            }
          }
        }
        if (stateDesiredCamRef.current && !camBusyRef.current) {
          const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
          if (reason === "initial" || !isLocalVideoTrackHealthy(camPub)) {
            camBusyRef.current = true;
            setCamBusy(true);
            try {
              const res = await enableCameraResilient(room, {
                deviceId: cfg.videoInputDeviceId || undefined,
                cameraStream: cfg.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG,
                forceRecreate:
                  reason !== "initial" && Boolean(camPub && !isLocalVideoTrackHealthy(camPub)),
              });
              if (res.clearedStaleDeviceId) clearStaleDevice("video");
            } catch (err) {
              if (reason === "initial") stateSetActionError(formatMediaError("camera", err));
            } finally {
              camBusyRef.current = false;
              setCamBusy(false);
            }
          }
        }
      } finally {
        stateSuppressMicToastRef.current = false;
        mediaSyncInFlightRef.current = false;
        stateSuppressMediaErrRef.current = false;
      }
    },
    [
      clearStaleDevice,
      room,
      stateLeavingRef,
      stateSuppressMediaErrRef,
      stateSetActionError,
      stateSuppressMicToastRef,
      statePushToast,
      stateDesiredCamRef,
    ],
  );

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) return;
    if (!initialAppliedRef.current) {
      initialAppliedRef.current = true;
      void syncDesiredMediaTracks("initial");
    } else void syncDesiredMediaTracks("reconnected");
  }, [connectionState, syncDesiredMediaTracks]);

  useEffect(() => {
    let fgTimer: number | null = null;
    const onRec = () => void syncDesiredMediaTracks("reconnected");
    const onMute = (pub: TrackPublication, part: Participant) => {
      if (!part.isLocal || stateSwitchingRoomRef.current) return;
      if (pub.source === Track.Source.Camera && room.state === ConnectionState.Connected) {
        const remoteMute =
          stateDesiredCamRef.current && !camBusyRef.current && !mediaSyncInFlightRef.current;
        stateDesiredCamRef.current = false;
        if (remoteMute)
          statePushToast({
            id: "remote-cam-mute",
            message: "Камера отключена модератором",
            tone: "warning",
            icon: "mute",
          });
        return;
      }
      if (pub.source === Track.Source.Microphone) {
        const mst = pub.track?.mediaStreamTrack;
        if (
          room.state === ConnectionState.Connected &&
          document.visibilityState === "visible" &&
          !mediaSyncInFlightRef.current &&
          mst?.readyState === "live"
        )
          desiredMicRef.current = false;
        else if (desiredMicRef.current) micRecoveryNeededRef.current = true;
      }
    };
    const onFg = () => {
      if (document.visibilityState !== "visible") return;
      void wakeLockReacquire();
      void room.startAudio().catch(() => {});
      if (room.state !== ConnectionState.Connected) return;
      if (fgTimer !== null) window.clearTimeout(fgTimer);
      fgTimer = window.setTimeout(() => {
        fgTimer = null;
        void syncDesiredMediaTracks("foreground");
      }, 300);
    };
    const onOnline = () =>
      room.state === ConnectionState.Connected && void syncDesiredMediaTracks("online");
    room.on(RoomEvent.Reconnected, onRec);
    room.on(RoomEvent.TrackMuted, onMute);
    document.addEventListener("visibilitychange", onFg);
    window.addEventListener("pageshow", onFg);
    window.addEventListener("online", onOnline);
    return () => {
      if (fgTimer !== null) window.clearTimeout(fgTimer);
      room.off(RoomEvent.Reconnected, onRec);
      room.off(RoomEvent.TrackMuted, onMute);
      document.removeEventListener("visibilitychange", onFg);
      window.removeEventListener("pageshow", onFg);
      window.removeEventListener("online", onOnline);
    };
  }, [
    room,
    stateSwitchingRoomRef,
    stateDesiredCamRef,
    statePushToast,
    wakeLockReacquire,
    syncDesiredMediaTracks,
  ]);

  useEffect(() => {
    if (!micStreamTrack) return;
    let mutedTimer: number | null = null;
    const clearT = () => {
      if (mutedTimer !== null) {
        window.clearTimeout(mutedTimer);
        mutedTimer = null;
      }
    };
    const onEnd = () => {
      clearT();
      if (!state.leavingRef.current && !state.switchingRoomRef.current && desiredMicRef.current) {
        micRecoveryNeededRef.current = true;
        if (document.visibilityState === "visible" && room.state === ConnectionState.Connected)
          void syncDesiredMediaTracks("track-ended");
      }
    };
    const onMute = () => {
      if (state.leavingRef.current || !desiredMicRef.current) return;
      clearT();
      mutedTimer = window.setTimeout(() => {
        mutedTimer = null;
        if (
          !state.leavingRef.current &&
          desiredMicRef.current &&
          room.state === ConnectionState.Connected &&
          (micStreamTrack.readyState === "ended" || micStreamTrack.muted)
        ) {
          micRecoveryNeededRef.current = true;
          if (document.visibilityState === "visible") void syncDesiredMediaTracks("track-muted");
        }
      }, 2500);
    };
    micStreamTrack.addEventListener("ended", onEnd);
    micStreamTrack.addEventListener("mute", onMute);
    micStreamTrack.addEventListener("unmute", clearT);
    return () => {
      clearT();
      micStreamTrack.removeEventListener("ended", onEnd);
      micStreamTrack.removeEventListener("mute", onMute);
      micStreamTrack.removeEventListener("unmute", clearT);
    };
  }, [micStreamTrack, room, state.leavingRef, state.switchingRoomRef, syncDesiredMediaTracks]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.addEventListener) return;
    let devTimer: number | null = null;
    const onDev = () => {
      if (
        state.leavingRef.current ||
        !desiredMicRef.current ||
        room.state !== ConnectionState.Connected
      )
        return;
      if (devTimer !== null) window.clearTimeout(devTimer);
      devTimer = window.setTimeout(() => {
        devTimer = null;
        const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
        if (!isLocalAudioTrackHealthy(pub) || pub?.track?.mediaStreamTrack?.muted) {
          micRecoveryNeededRef.current = true;
          if (document.visibilityState === "visible") void syncDesiredMediaTracks("device-change");
        }
      }, 650);
    };
    navigator.mediaDevices.addEventListener("devicechange", onDev);
    return () => {
      if (devTimer !== null) window.clearTimeout(devTimer);
      navigator.mediaDevices.removeEventListener("devicechange", onDev);
    };
  }, [room, state.leavingRef, syncDesiredMediaTracks]);

  const localCamVideoTrack =
    isCameraEnabled && cameraTrack?.track ? (cameraTrack.track as LocalVideoTrack) : undefined;
  const localScreenPub = isScreenShareEnabled
    ? localParticipant.getTrackPublication(Track.Source.ScreenShare)
    : undefined;
  const localScreenVideoTrack =
    isScreenShareEnabled && localScreenPub?.track && localScreenPub.kind === Track.Kind.Video
      ? (localScreenPub.track as LocalVideoTrack)
      : undefined;
  const activeCameraStream = state.mediaConfig.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG;
  const activeScreenStream = state.mediaConfig.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG;
  const activeCameraStreamSig = getVideoStreamConfigSignature(activeCameraStream);
  const activeScreenStreamSig = getVideoStreamConfigSignature(activeScreenStream);
  const resolvedScreenProfile = useMemo(
    () => resolveVideoStreamProfile(activeScreenStream, "screen"),
    [activeScreenStream],
  );

  useEffect(() => {
    getDesktopBridge()?.setScreenSharePreset?.(activeScreenStream.presetId);
  }, [activeScreenStream.presetId]);
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.onScreenSharePresetSelected) return;
    return desktop.onScreenSharePresetSelected((presetId) => {
      if (presetId === "custom") return;
      const preset = getVideoStreamPreset(presetId as Parameters<typeof getVideoStreamPreset>[0]);
      if (!preset) return;
      const cur = mediaConfigRef.current;
      const nextCfg = {
        ...cur,
        screenShareStream: buildVideoStreamConfigFromPreset(
          preset.id,
          cur.screenShareStream?.codec ?? "auto",
        ),
      };
      saveMediaConfig(nextCfg);
      state.setMediaConfig(nextCfg);
    });
  }, [state.setMediaConfig]);

  useLiveVideoStreamSync({
    room,
    track: localCamVideoTrack,
    enabled: isCameraEnabled,
    kind: "camera",
    config: activeCameraStream,
    sig: activeCameraStreamSig,
    lastAppliedRef: lastAppliedCamSigRef,
    seqRef: camStreamSeqRef,
    setBusy: setCamStreamBusy,
    setWarning: setStreamWarning,
    pushToast: state.pushToast,
  });
  useLiveVideoStreamSync({
    room,
    track: localScreenVideoTrack,
    enabled: isScreenShareEnabled,
    kind: "screen",
    config: activeScreenStream,
    sig: activeScreenStreamSig,
    lastAppliedRef: lastAppliedScreenSigRef,
    lastPublishedRef: lastPublishedScreenSigRef,
    seqRef: screenStreamSeqRef,
    setBusy: setScreenStreamBusy,
    setWarning: setStreamWarning,
    pushToast: state.pushToast,
  });

  useEffect(() => {
    if (!localCamVideoTrack || !isCameraEnabled) {
      setEffectBusy(false);
      void bgManager.dispose();
      return;
    }
    const seq = ++effectSeqRef.current;
    let cancelled = false;
    void (async () => {
      if (state.mediaConfig.backgroundEffect.mode !== "none") setEffectBusy(true);
      const res = await bgManager.apply(localCamVideoTrack, state.mediaConfig.backgroundEffect);
      if (cancelled || seq !== effectSeqRef.current) return;
      setEffectWarning(res.warning);
      if (res.warning) state.setActionError(res.warning);
      setEffectBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    localCamVideoTrack,
    isCameraEnabled,
    state.mediaConfig.backgroundEffect,
    bgManager,
    state.setActionError,
  ]);
  useEffect(
    () => () => {
      void bgManager.dispose();
    },
    [bgManager],
  );

  const localMicAudioTrack =
    isMicrophoneEnabled && microphoneTrack?.track
      ? (microphoneTrack.track as LocalAudioTrack)
      : undefined;
  const rawNoiseConfig = state.mediaConfig.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION;
  const activeNoiseConfig = useMemo(
    () => ({ mode: rawNoiseConfig.mode, strength: rawNoiseConfig.strength }),
    [rawNoiseConfig.mode, rawNoiseConfig.strength],
  );
  const activeMicVolumePercent = clampAudioVolumePercent(
    state.mediaConfig.micVolumePercent,
    AUDIO_VOLUME_DEFAULT_PERCENT,
  );
  const activeScreenShareAudioVolumePercent = clampScreenAudioVolumePercent(
    state.mediaConfig.screenShareAudioVolumePercent,
    SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  );
  const localScreenAudioPub = isScreenShareEnabled
    ? localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)
    : undefined;
  const localScreenAudioTrack =
    isScreenShareEnabled &&
    localScreenAudioPub?.track &&
    localScreenAudioPub.kind === Track.Kind.Audio
      ? (localScreenAudioPub.track as LocalAudioTrack)
      : undefined;

  useEffect(() => {
    const mgr = screenAudioGainManagerRef.current;
    if (!mgr) return;
    if (!localScreenAudioTrack || !isScreenShareEnabled) {
      void mgr.dispose();
      return;
    }
    if (!mgr.updateVolumeFast(localScreenAudioTrack, activeScreenShareAudioVolumePercent))
      void mgr.apply(localScreenAudioTrack, activeScreenShareAudioVolumePercent);
  }, [localScreenAudioTrack, isScreenShareEnabled, activeScreenShareAudioVolumePercent]);
  useEffect(
    () => () => {
      void screenAudioGainManagerRef.current?.dispose();
    },
    [],
  );

  useEffect(() => {
    const mgr = noiseManagerRef.current;
    if (!mgr) return;
    if (!localMicAudioTrack || !isMicrophoneEnabled) {
      setNoiseBusy(false);
      setProcessedMicTrack(null);
      void mgr.dispose();
      return;
    }
    if (
      activeNoiseConfig.mode !== "enhanced" &&
      mgr.updateVolumeFast(localMicAudioTrack, activeMicVolumePercent)
    ) {
      setProcessedMicTrack(
        localMicAudioTrack.getProcessor()?.processedTrack ?? localMicAudioTrack.mediaStreamTrack,
      );
      return;
    }
    const seq = ++noiseSeqRef.current;
    let cancelled = false;
    void (async () => {
      if (activeNoiseConfig.mode === "enhanced") setNoiseBusy(true);
      const res = await mgr.apply(localMicAudioTrack, activeNoiseConfig, activeMicVolumePercent);
      if (cancelled || seq !== noiseSeqRef.current) return;
      setNoiseWarning(res.warning);
      setProcessedMicTrack(
        localMicAudioTrack.getProcessor()?.processedTrack ?? localMicAudioTrack.mediaStreamTrack,
      );
      setNoiseBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [localMicAudioTrack, isMicrophoneEnabled, activeNoiseConfig, activeMicVolumePercent]);

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) return;
    const send = () =>
      void localParticipant
        .publishData(
          new TextEncoder().encode(
            JSON.stringify({
              type: "mic_volume",
              volumePercent: activeMicVolumePercent,
              appliedLocally: true,
            }),
          ),
          { reliable: true, topic: CONTROL_DATA_TOPIC },
        )
        .catch(() => {});
    send();
    room.on(RoomEvent.ParticipantConnected, send);
    return () => {
      room.off(RoomEvent.ParticipantConnected, send);
    };
  }, [activeMicVolumePercent, connectionState, localParticipant, room]);
  useEffect(
    () => () => {
      void noiseManagerRef.current?.dispose();
    },
    [],
  );

  const processReaction = useCallback(
    (params: { id: string; emoji: string; senderIdentity: string; senderName: string }) => {
      const { id, emoji, senderIdentity, senderName } = params;
      if (!id || !emoji || !addBoundedSetEntry(seenReactionIdsRef.current, id, 500)) return;
      const now = Date.now();
      setFloatingReactions((prev) => [
        ...prev.slice(-24),
        {
          id,
          emoji,
          senderName,
          leftPercent: 16 + Math.random() * 68,
          swayPx: Math.round((Math.random() - 0.5) * 56),
          createdAt: now,
        },
      ]);
      const ft = window.setTimeout(() => {
        reactionTimersRef.current.delete(ft);
        setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
      }, 3400);
      reactionTimersRef.current.add(ft);
      setRecentReactions((prev) => ({ ...prev, [senderIdentity]: emoji }));
      const prevT = tileReactionTimersRef.current.get(senderIdentity);
      if (prevT !== undefined) window.clearTimeout(prevT);
      const tt = window.setTimeout(() => {
        tileReactionTimersRef.current.delete(senderIdentity);
        setRecentReactions((prev) => {
          if (!(senderIdentity in prev)) return prev;
          const copy = { ...prev };
          delete copy[senderIdentity];
          return copy;
        });
      }, 3200);
      tileReactionTimersRef.current.set(senderIdentity, tt);
      if (emoji === CLOWN_EMOJI) {
        clownVotesRef.current.set(senderIdentity, now);
        const eva = evaluateClownEasterEgg({
          participantIdentities: participantsRef.current.map((x) => x.identity),
          clownVotes: clownVotesRef.current,
          now,
        });
        if (eva.triggered) {
          const chosen = participantsRef.current.find((x) => x.identity === eva.targetIdentity);
          if (chosen) {
            setClownTarget({ identity: chosen.identity, name: chosen.name || chosen.identity });
            if (clownClearTimerRef.current !== null)
              window.clearTimeout(clownClearTimerRef.current);
            clownClearTimerRef.current = window.setTimeout(() => {
              setClownTarget(null);
              clownClearTimerRef.current = null;
            }, CLOWN_MASK_DURATION_MS);
            state.pushToast(
              {
                message: `Маска дня достаётся: ${chosen.name || chosen.identity}!`,
                tone: "clown",
                icon: "clown",
              },
              5200,
            );
          }
        }
      }
    },
    [state.pushToast],
  );

  const sendControlPayload = useCallback(
    (payload: Record<string, unknown>) => {
      if (connectionState !== ConnectionState.Connected) return;
      void localParticipant
        .publishData(new TextEncoder().encode(JSON.stringify(payload)), {
          reliable: true,
          topic: CONTROL_DATA_TOPIC,
        })
        .catch(() => {});
    },
    [connectionState, localParticipant],
  );

  const sendReaction = useCallback(
    (emoji: string) => {
      const id = `${localParticipant.identity}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const senderName = session.participant.displayName || localParticipant.name || "Вы";
      processReaction({ id, emoji, senderIdentity: localParticipant.identity, senderName });
      sendControlPayload({ type: "reaction", id, emoji, senderName });
      setOpenPopover(null);
      setShowFullCallEmojiPicker(false);
    },
    [
      localParticipant.identity,
      localParticipant.name,
      processReaction,
      sendControlPayload,
      session.participant.displayName,
    ],
  );

  const sendRoomChatMessage = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const id = `${localParticipant.identity}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const senderName = session.participant.displayName || localParticipant.name || "Вы";
      const sentAt = new Date().toISOString();
      addBoundedSetEntry(seenBreakoutChatIdsRef.current, id, 500);
      setRoomChatMessages((prev) => [
        ...prev.slice(-299),
        { id, senderIdentity: localParticipant.identity, senderName, text: trimmed, sentAt },
      ]);
      sendControlPayload({ type: "breakout_chat", id, senderName, text: trimmed, sentAt });
    },
    [
      localParticipant.identity,
      localParticipant.name,
      sendControlPayload,
      session.participant.displayName,
    ],
  );

  const prevRoomSwitchSeqRef = useRef(breakout.roomSwitchSeq);
  useEffect(() => {
    if (prevRoomSwitchSeqRef.current !== breakout.roomSwitchSeq) {
      prevRoomSwitchSeqRef.current = breakout.roomSwitchSeq;
      setHandRaised(false);
      setRaisedHands(new Set());
      setFloatingReactions([]);
      setRecentReactions({});
      setClownTarget(null);
      clownVotesRef.current.clear();
      setRoomChatMessages([]);
      setRoomChatInput("");
      seenBreakoutChatIdsRef.current.clear();
      setPage(0);
    }
  }, [breakout.roomSwitchSeq]);
  useEffect(() => {
    setChatScope(breakout.activeBreakoutRoomId !== null ? "room" : "main");
    if (breakout.activeBreakoutRoomId === null) setOpenPopover((p) => (p === "leave" ? null : p));
  }, [breakout.activeBreakoutRoomId]);
  useEffect(() => {
    if (state.rightPanel === "chat" && chatScope === "room" && roomChatMessages.length > 0)
      roomChatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatScope, state.rightPanel, roomChatMessages.length]);
  useEffect(() => {
    const onData = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== CONTROL_DATA_TOPIC || !participant) return;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(payload)) as {
          type?: string;
          raised?: boolean;
          id?: string;
          emoji?: string;
          senderName?: string;
          text?: string;
          sentAt?: string;
          volumePercent?: number;
          appliedLocally?: boolean;
        };
        if (parsed.type === "mic_volume" && typeof parsed.volumePercent === "number")
          stateOnRemoteMicVol(participant.identity, {
            volumePercent: clampAudioVolumePercent(
              parsed.volumePercent,
              AUDIO_VOLUME_DEFAULT_PERCENT,
            ),
            appliedLocally: parsed.appliedLocally !== false,
          });
        else if (parsed.type === "hand" && typeof parsed.raised === "boolean") {
          setRaisedHands((prev) => {
            const n = new Set(prev);
            if (parsed.raised) n.add(participant.identity);
            else n.delete(participant.identity);
            return n;
          });
          if (parsed.raised)
            statePushToast({
              message: `${participant.name || participant.identity} поднял(а) руку`,
              tone: "warning",
              icon: "hand",
            });
        } else if (
          parsed.type === "reaction" &&
          typeof parsed.emoji === "string" &&
          typeof parsed.id === "string"
        ) {
          processReaction({
            id: parsed.id,
            emoji: parsed.emoji,
            senderIdentity: participant.identity,
            senderName: parsed.senderName || participant.name || participant.identity,
          });
        } else if (
          parsed.type === "breakout_chat" &&
          typeof parsed.id === "string" &&
          typeof parsed.text === "string" &&
          addBoundedSetEntry(seenBreakoutChatIdsRef.current, parsed.id, 500)
        ) {
          const msg = {
            id: parsed.id,
            senderIdentity: participant.identity,
            senderName: parsed.senderName || participant.name || participant.identity,
            text: parsed.text,
            sentAt: typeof parsed.sentAt === "string" ? parsed.sentAt : new Date().toISOString(),
          };
          setRoomChatMessages((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-299), msg],
          );
          if (rightPanelRef.current !== "chat" || isMinimizedRef.current) {
            stateIncUnreadChat();
            statePushToast({
              id: "meeting-chat-unread",
              message: "Новое сообщение в чате встречи",
              tone: "info",
              icon: "chat",
              onClick: () => stateSetRightPanel("chat"),
            });
          }
        }
      } catch {
        /* ignore */
      }
    };
    const onJoin = (rp: RemoteParticipant) =>
      statePushToast({
        message: `${rp.name || rp.identity} присоединился(лась) к звонку`,
        tone: "success",
        icon: "join",
      });
    const onLeave = (rp: RemoteParticipant) => {
      setRaisedHands((prev) => {
        if (!prev.has(rp.identity)) return prev;
        const n = new Set(prev);
        n.delete(rp.identity);
        return n;
      });
      clownVotesRef.current.delete(rp.identity);
      setClownTarget((prev) => (prev?.identity === rp.identity ? null : prev));
      statePushToast({
        message: `${rp.name || rp.identity} покинул(а) звонок`,
        tone: "info",
        icon: "leave",
      });
    };
    const onTrackPub = (pub: RemoteTrackPublication, rp: RemoteParticipant) => {
      if (pub.source === Track.Source.ScreenShare && pub.kind === Track.Kind.Video)
        statePushToast({
          message: `${rp.name || rp.identity} начал(а) показ экрана`,
          tone: "info",
          icon: "screen",
        });
    };
    return bindSocketMany(room as never, [
      [RoomEvent.DataReceived, onData],
      [RoomEvent.ParticipantConnected, onJoin],
      [RoomEvent.ParticipantDisconnected, onLeave],
      [RoomEvent.TrackPublished, onTrackPub],
    ]);
  }, [
    statePushToast,
    stateOnRemoteMicVol,
    stateIncUnreadChat,
    stateSetRightPanel,
    processReaction,
    room,
  ]);

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const screenTracks = useMemo(
    () =>
      tracks.filter(
        (t): t is Extract<TrackReferenceOrPlaceholder, { publication: NonNullable<unknown> }> =>
          isTrackReference(t) &&
          t.source === Track.Source.ScreenShare &&
          t.publication.kind === Track.Kind.Video,
      ),
    [tracks],
  );
  const cameraTracks = useMemo(
    () => tracks.filter((t) => t.source === Track.Source.Camera),
    [tracks],
  );
  const activeScreenTrack = screenTracks[0] ?? null;
  const totalPages = Math.max(1, Math.ceil(cameraTracks.length / 12));
  const safePage = Math.min(page, totalPages - 1);
  const visibleCameraTracks = cameraTracks.slice(safePage * 12, (safePage + 1) * 12);
  const speakerParticipant = useMemo(
    () => participants.find((x) => x.isSpeaking) ?? participants[0] ?? null,
    [participants],
  );
  const speakerTrack = useMemo(
    () =>
      cameraTracks.find((t) => t.participant.identity === speakerParticipant?.identity) ??
      cameraTracks[0] ??
      null,
    [cameraTracks, speakerParticipant],
  );
  const otherCameraTracks = useMemo(
    () => (speakerTrack ? cameraTracks.filter((t) => t !== speakerTrack) : []),
    [cameraTracks, speakerTrack],
  );

  const handleModalConfigChange = useCallback(
    (next: PreJoinMediaConfig) => {
      if (next.audioInputDeviceId !== state.mediaConfig.audioInputDeviceId) {
        void room
          .switchActiveDevice("audioinput", next.audioInputDeviceId || "default")
          .catch(async (err) => {
            if (desiredMicRef.current && room.state === ConnectionState.Connected) {
              try {
                await enableMicrophoneResilient(room, {
                  deviceId: next.audioInputDeviceId || undefined,
                  noiseSuppression: next.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION,
                  forceRecreate: true,
                });
                return;
              } catch (fb) {
                state.setActionError(formatMediaError("mic", fb));
                return;
              }
            }
            state.setActionError(formatMediaError("mic", err));
          });
      }
      if (next.videoInputDeviceId !== state.mediaConfig.videoInputDeviceId) {
        if (next.videoInputDeviceId)
          void room
            .switchActiveDevice("videoinput", next.videoInputDeviceId)
            .catch((e) => state.setActionError(formatMediaError("camera", e)));
        else if (isCameraEnabled)
          void enableCameraResilient(room, {
            cameraStream: next.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG,
            forceRecreate: true,
          }).catch((e) => state.setActionError(formatMediaError("camera", e)));
      }
      if (next.audioOutputDeviceId !== state.mediaConfig.audioOutputDeviceId)
        void room
          .switchActiveDevice("audiooutput", next.audioOutputDeviceId || "default")
          .catch(() => {});
      setEffectWarning(null);
      state.setMediaConfig(next);
    },
    [isCameraEnabled, room, state],
  );

  const runMediaToggle = useCallback(
    async (opts: {
      kind: "mic" | "camera";
      busyRef: MutableRefObject<boolean>;
      setBusy: (b: boolean) => void;
      suppressErr?: boolean;
      guardConnected?: boolean;
      fn: () => Promise<void>;
      onError?: () => void;
    }) => {
      if (opts.busyRef.current || (opts.guardConnected && room.state !== ConnectionState.Connected))
        return;
      opts.busyRef.current = true;
      if (opts.suppressErr) state.suppressMediaDeviceErrorRef.current = true;
      opts.setBusy(true);
      state.setActionError(null);
      void state.wakeLock.reacquire();
      void room.startAudio().catch(() => {});
      try {
        await opts.fn();
      } catch (err) {
        opts.onError?.();
        state.setActionError(formatMediaError(opts.kind, err));
      } finally {
        opts.busyRef.current = false;
        if (opts.suppressErr) state.suppressMediaDeviceErrorRef.current = false;
        opts.setBusy(false);
      }
    },
    [room, state],
  );

  const toggleMic = useCallback(
    () =>
      runMediaToggle({
        kind: "mic",
        busyRef: micBusyRef,
        setBusy: setMicBusy,
        suppressErr: true,
        onError: () => setMicRecoveryPrompt(true),
        fn: async () => {
          const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
          const next = !(isMicrophoneEnabled && isLocalAudioTrackHealthy(pub));
          desiredMicRef.current = next;
          micRecoveryNeededRef.current = false;
          setMicRecoveryPrompt(false);
          if (next) {
            const res = await enableMicrophoneResilient(room, {
              deviceId: mediaConfigRef.current.audioInputDeviceId || undefined,
              noiseSuppression:
                mediaConfigRef.current.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION,
              forceRecreate: Boolean(pub && !isLocalAudioTrackHealthy(pub)),
            });
            if (res.clearedStaleDeviceId) clearStaleDevice("audio");
          } else await disableMicrophoneResilient(room);
        },
      }),
    [clearStaleDevice, isMicrophoneEnabled, room, runMediaToggle],
  );

  const handleRestartMic = useCallback(
    () =>
      runMediaToggle({
        kind: "mic",
        busyRef: micBusyRef,
        setBusy: setMicBusy,
        suppressErr: true,
        guardConnected: true,
        onError: () => setMicRecoveryPrompt(true),
        fn: async () => {
          desiredMicRef.current = true;
          const res = await enableMicrophoneResilient(room, {
            deviceId: mediaConfigRef.current.audioInputDeviceId || undefined,
            noiseSuppression: mediaConfigRef.current.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION,
            forceRecreate: true,
          });
          micRecoveryNeededRef.current = false;
          setMicRecoveryPrompt(false);
          if (res.clearedStaleDeviceId) clearStaleDevice("audio");
          state.pushToast({ message: "Микрофон перезапущен", tone: "success" }, 2800);
        },
      }),
    [clearStaleDevice, room, runMediaToggle, state],
  );

  const toggleCamera = useCallback(
    () =>
      runMediaToggle({
        kind: "camera",
        busyRef: camBusyRef,
        setBusy: setCamBusy,
        fn: async () => {
          const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
          const next = !(isCameraEnabled && isLocalVideoTrackHealthy(pub));
          state.desiredCamRef.current = next;
          if (next) {
            const res = await enableCameraResilient(room, {
              deviceId: mediaConfigRef.current.videoInputDeviceId || undefined,
              cameraStream: mediaConfigRef.current.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG,
              forceRecreate: Boolean(pub && !isLocalVideoTrackHealthy(pub)),
            });
            if (res.clearedStaleDeviceId) clearStaleDevice("video");
          } else await disableCameraResilient(room);
        },
      }),
    [clearStaleDevice, isCameraEnabled, room, runMediaToggle, state.desiredCamRef],
  );

  const toggleScreenShare = useCallback(async () => {
    if (screenBusy) return;
    setScreenBusy(true);
    state.setActionError(null);
    setStreamWarning(null);
    try {
      if (isScreenShareEnabled)
        await withTimeout(localParticipant.setScreenShareEnabled(false), 10_000, "screen-stop");
      else {
        const cfg = mediaConfigRef.current.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG;
        lastPublishedScreenSigRef.current = getVideoStreamConfigSignature(cfg);
        const pubOpts = buildScreenSharePublishOptions(cfg);
        try {
          await localParticipant.setScreenShareEnabled(
            true,
            buildScreenShareCaptureOptions(cfg, true),
            pubOpts,
          );
        } catch (err) {
          if (err instanceof Error && err.name === "NotAllowedError") throw err;
          await localParticipant.setScreenShareEnabled(
            true,
            buildScreenShareCaptureOptions(cfg, false),
            pubOpts,
          );
        }
      }
    } catch (err) {
      state.setActionError(formatMediaError("screen", err));
    } finally {
      setScreenBusy(false);
    }
  }, [isScreenShareEnabled, localParticipant, state, screenBusy]);

  const toggleRaiseHand = useCallback(() => {
    const next = !handRaised;
    setHandRaised(next);
    setRaisedHands((prev) => {
      const c = new Set(prev);
      if (next) c.add(localParticipant.identity);
      else c.delete(localParticipant.identity);
      return c;
    });
    sendControlPayload({ type: "hand", raised: next });
  }, [handRaised, localParticipant.identity, sendControlPayload]);

  const handleMuteAll = useCallback(() => {
    if (userToken && canModerateMeeting && !muteAllBusy)
      void runWsAction(
        setMuteAllBusy,
        async () => {
          await api.moderateMeeting(userToken, session.meeting.id, { action: "mute_all" });
          state.pushToast({
            message: "Микрофоны участников выключены",
            tone: "info",
            icon: "mute",
          });
        },
        "Не удалось выключить звук участникам",
      );
  }, [canModerateMeeting, muteAllBusy, runWsAction, session.meeting.id, state, userToken]);

  const handleModerateParticipantMicVolume = useCallback(
    (identity: string, volumePercent: number, immediate = false) => {
      if (!userToken || !canModerateMeeting) return;
      const clamped = clampAudioVolumePercent(volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
      state.onRemoteMicVolumeReceived(identity, {
        volumePercent: clamped,
        appliedLocally: state.remoteMicVolumes[identity]?.appliedLocally ?? true,
      });
      const sendReq = () =>
        runWsAction(
          null,
          () =>
            api.moderateMeeting(userToken, session.meeting.id, {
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
    [canModerateMeeting, runWsAction, session.meeting.id, state, userToken],
  );

  const handleModerateAllMicVolume = useCallback(
    (volumePercent: number) => {
      if (!userToken || !canModerateMeeting || adminAllMicVolumeBusy) return;
      const clamped = clampAudioVolumePercent(volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
      void runWsAction(
        setAdminAllMicVolumeBusy,
        async () => {
          await api.moderateMeeting(userToken, session.meeting.id, {
            action: "set_all_mic_volume",
            volumePercent: clamped,
          });
          state.pushToast({
            message: `Громкость микрофона для всех установлена: ${clamped}%`,
            tone: "info",
            icon: "join",
          });
        },
        "Не удалось изменить громкость микрофона всем",
      );
    },
    [adminAllMicVolumeBusy, canModerateMeeting, runWsAction, session.meeting.id, state, userToken],
  );

  const canModerateVolumeForParticipant = useCallback(
    (part: Participant): boolean => {
      if (
        remoteHumanParticipantsCount < 2 ||
        part.isLocal ||
        !canModerateMeeting ||
        !userToken ||
        parseParticipantMeta(part.identity, part.metadata).isAiAgent
      )
        return false;
      if (isHost) return true;
      const uid = part.identity.startsWith("user:") ? part.identity.slice(5) : null;
      const dto = uid ? state.meetingParticipants.find((mp) => mp.userId === uid) : undefined;
      return !(
        uid &&
        ((session.meeting.createdById && uid === session.meeting.createdById) ||
          dto?.role === "organizer")
      );
    },
    [
      canModerateMeeting,
      isHost,
      state.meetingParticipants,
      remoteHumanParticipantsCount,
      session.meeting.createdById,
      userToken,
    ],
  );

  const updateAudioVolConfig = useCallback(
    (field: "micVolumePercent" | "screenShareAudioVolumePercent", val: number) => {
      const clamped =
        field === "micVolumePercent"
          ? clampAudioVolumePercent(val, AUDIO_VOLUME_DEFAULT_PERCENT)
          : clampScreenAudioVolumePercent(val, SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
      if (field === "screenShareAudioVolumePercent" && clamped > 0)
        lastNonZeroSelfScreenVolRef.current = clamped;
      const nextCfg = { ...mediaConfigRef.current, [field]: clamped };
      saveMediaConfig(nextCfg);
      state.setMediaConfig(nextCfg);
    },
    [state.setMediaConfig],
  );

  const participantHasScreenAudio = useCallback(
    (part: Participant) =>
      Boolean(
        part.getTrackPublication(Track.Source.ScreenShareAudio)?.track ||
          part.getTrackPublication(Track.Source.ScreenShare)?.track,
      ),
    [],
  );

  const handleModerateParticipant = useCallback(
    (
      identity: string,
      displayName: string,
      action: "mute_participant" | "mute_video" | "kick_participant",
    ) => {
      if (!userToken || !canModerateMeeting || moderatingIdentity) return;
      void runWsAction(
        (b) => setModeratingIdentity(b ? identity : null),
        async () => {
          await api.moderateMeeting(userToken, session.meeting.id, { action, identity });
          state.pushToast({
            message:
              action === "mute_participant"
                ? `Микрофон отключён у ${displayName}`
                : action === "mute_video"
                  ? `Камера отключена у ${displayName}`
                  : `${displayName} удалён(а) из встречи`,
            tone: "info",
            icon: action === "kick_participant" ? "leave" : "mute",
          });
        },
        "Не удалось применить действие модерации",
      );
    },
    [canModerateMeeting, moderatingIdentity, runWsAction, session.meeting.id, state, userToken],
  );

  const handleToggleParticipantRole = useCallback(
    (uid: string, displayName: string, nextRole: "moderator" | "participant") => {
      if (!userToken || !isHost || moderatingIdentity) return;
      void runWsAction(
        (b) => setModeratingIdentity(b ? `user:${uid}` : null),
        async () => {
          const res = await api.updateMeetingParticipantRole(
            userToken,
            session.meeting.id,
            uid,
            nextRole,
          );
          if (Array.isArray(res.participants)) state.setMeetingParticipants(res.participants);
          state.pushToast({
            message:
              nextRole === "moderator"
                ? `${displayName} назначен(а) модератором`
                : `${displayName} больше не модератор`,
            tone: "success",
            icon: nextRole === "moderator" ? "join" : "mute",
          });
        },
        "Не удалось обновить роль участника",
      );
    },
    [isHost, moderatingIdentity, runWsAction, session.meeting.id, state, userToken],
  );

  const handleLeaveClick = useCallback(async () => {
    if (state.leavingRef.current) return;
    state.leavingRef.current = true;
    try {
      await bgManager.dispose();
    } catch {
      /* ignore */
    }
    try {
      await room.disconnect();
    } catch {
      /* ignore */
    }
    if (directCallId && userToken) await api.endCall(userToken, directCallId).catch(() => {});
    onLeave();
  }, [bgManager, directCallId, onLeave, state.leavingRef, room, userToken]);

  const hasActiveScreenShare = Boolean(activeScreenTrack);
  useEffect(() => {
    if (hasActiveScreenShare || viewMode !== "grid") return;
    const el = videoGridContainerRef.current;
    if (!el) return;
    const setRect = (nw: number, nh: number) =>
      setGridBounds((p) => (p.width === nw && p.height === nh ? p : { width: nw, height: nh }));
    const update = () => {
      const r = el.getBoundingClientRect();
      setRect(Math.floor(r.width), Math.floor(r.height));
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const obs = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setRect(Math.floor(r.width), Math.floor(r.height));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasActiveScreenShare, viewMode]);

  useEffect(() => {
    if (isMinimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        mediaModalOpen ||
        inviteModalOpen ||
        breakout.pendingBreakoutInvite ||
        breakout.switchingRoomLabel ||
        getOpenModalCount() > 0
      )
        return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          Boolean(t.closest?.("input, textarea, select, [contenteditable='true']")))
      )
        return;
      const k = e.key.toLowerCase();
      const conn = connectionState === ConnectionState.Connected;
      if ((e.code === "KeyM" || k === "m") && !micBusy && conn) {
        e.preventDefault();
        void toggleMic();
      } else if ((e.code === "KeyV" || k === "v") && !camBusy && conn) {
        e.preventDefault();
        void toggleCamera();
      } else if ((e.code === "KeyH" || k === "h") && conn) {
        e.preventDefault();
        toggleRaiseHand();
      } else if ((e.code === "KeyC" || k === "c") && true) {
        e.preventDefault();
        stateSetRightPanel((p) => (p === "chat" ? null : "chat"));
      } else if (e.code === "KeyP" || k === "p") {
        e.preventDefault();
        stateSetRightPanel((p) => (p === "participants" ? null : "participants"));
      } else if (e.code === "KeyA" || k === "a") {
        e.preventDefault();
        stateSetRightPanel((p) => (p === "plushkin" ? null : "plushkin"));
      } else if ((e.code === "KeyS" || k === "s") && !screenBusy && conn) {
        e.preventDefault();
        void toggleScreenShare();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isMinimized,
    mediaModalOpen,
    inviteModalOpen,
    breakout.pendingBreakoutInvite,
    breakout.switchingRoomLabel,
    micBusy,
    camBusy,
    screenBusy,
    connectionState,
    toggleMic,
    toggleCamera,
    toggleRaiseHand,
    toggleScreenShare,
    stateSetRightPanel,
  ]);

  const gridLayout = useMemo(
    () =>
      computeVideoGridLayout(gridBounds.width, gridBounds.height, visibleCameraTracks.length, 12),
    [gridBounds.height, gridBounds.width, visibleCameraTracks.length],
  );
  const gridTileStyle = useMemo<CSSProperties | undefined>(
    () =>
      gridLayout
        ? { width: `${gridLayout.tileWidth}px`, height: `${gridLayout.tileHeight}px` }
        : undefined,
    [gridLayout],
  );
  const isCompactGridTile = gridLayout
    ? gridLayout.tileWidth < 300 || gridLayout.tileHeight < 180
    : visibleCameraTracks.length > 4;
  const aiActive = Boolean(plushkin.activeAgent && plushkin.activeAgent.status !== "disconnected");
  const isBreakoutActive = Boolean(
    breakout.breakoutSession &&
      (breakout.breakoutSession.status === "open" || breakout.breakoutSession.status === "closing"),
  );
  const showBreakoutButton =
    (canModerateMeeting && breakout.breakoutRoomsEnabled) || isBreakoutActive;
  const openHelpRequests = useMemo(
    () => (breakout.breakoutSession?.helpRequests ?? []).filter((r) => r.status === "open"),
    [breakout.breakoutSession?.helpRequests],
  );
  const visibleHelpRequests = useMemo(
    () =>
      canModerateMeeting
        ? openHelpRequests.filter((r) => !breakout.dismissedHelpIds.has(r.id))
        : [],
    [canModerateMeeting, breakout.dismissedHelpIds, openHelpRequests],
  );
  const myAssignedRoomId = useMemo(
    () =>
      breakout.breakoutSession?.participants.find(
        (x) => x.identity === session.participant.identity,
      )?.assignedRoomId ?? null,
    [breakout.breakoutSession?.participants, session.participant.identity],
  );
  const activeRoomHasOpenHelp = Boolean(
    breakout.activeBreakoutRoomId &&
      openHelpRequests.some((r) => r.roomId === breakout.activeBreakoutRoomId),
  );

  const ctxValue: MeetingRoomContextValue = {
    ...state,
    connectionState,
    participants,
    remoteHumanParticipantsCount,
    canPlayAudio,
    startAudioProps,
    isMicrophoneEnabled,
    isCameraEnabled,
    isScreenShareEnabled,
    localCamVideoTrack,
    localScreenVideoTrack,
    localScreenAudioTrack,
    micStreamTrack,
    onModalConfigChange: handleModalConfigChange,
    micBusy,
    camBusy,
    screenBusy,
    effectBusy,
    noiseBusy,
    noiseWarning,
    camStreamBusy,
    screenStreamBusy,
    streamWarning,
    resolvedScreenProfile,
    micRecoveryPrompt,
    clearActionError: () => {
      setMicRecoveryPrompt(false);
      state.setActionError(null);
    },
    openPopover,
    setOpenPopover,
    showFullCallEmojiPicker,
    setShowFullCallEmojiPicker,
    bottomBarRef,
    handRaised,
    raisedHands,
    toggleMic: () => void toggleMic(),
    handleRestartMic: () => void handleRestartMic(),
    toggleCamera: () => void toggleCamera(),
    toggleScreenShare: () => void toggleScreenShare(),
    toggleRaiseHand,
    sendReaction,
    handleLeaveClick: () => void handleLeaveClick(),
    viewMode,
    setViewMode,
    mediaModalOpen,
    setMediaModalOpen,
    inviteModalOpen,
    setInviteModalOpen,
    ringingInvites,
    handleCancelCallInvite: (id) => void handleCancelCallInvite(id),
    floatingReactions,
    recentReactions,
    clownTarget,
    activeScreenTrack,
    speakerTrack,
    otherCameraTracks,
    cameraTracks,
    visibleCameraTracks,
    videoGridContainerRef,
    gridLayout,
    gridTileStyle,
    isCompactGridTile,
    totalPages,
    safePage,
    setPage,
    activeRoomHasOpenHelp,
    showBreakoutButton,
    isBreakoutActive,
    openHelpRequests,
    aiActive,
    activeMicVolumePercent,
    activeScreenShareAudioVolumePercent,
    updateAudioVolConfig,
    lastNonZeroSelfScreenVolRef,
    lastNonZeroScreenVolRef,
    participantHasScreenAudio,
    canModerateVolumeForParticipant,
    handleModerateParticipantMicVolume,
    adminAllMicVolume,
    setAdminAllMicVolume,
    adminAllMicVolumeBusy,
    handleModerateAllMicVolume,
    moderatingIdentity,
    muteAllBusy,
    handleMuteAll,
    handleModerateParticipant,
    handleToggleParticipantRole,
  };

  return (
    <MeetingRoomContext.Provider value={ctxValue}>
      <RoomAudioRenderer />
      {isMinimized && onExpand && (
        <Suspense fallback={null}>
          <MinimizedCallOverlay
            title={state.meetingTitle}
            callStartedAt={state.callStartedAt}
            connectionState={connectionState}
            reconnectPhase={state.reconnectPhase}
            participantCount={participants.length}
            recordingActive={state.recordingActive}
            isMicrophoneEnabled={isMicrophoneEnabled}
            isCameraEnabled={isCameraEnabled}
            micBusy={micBusy}
            camBusy={camBusy}
            screenTracks={screenTracks}
            cameraTracks={cameraTracks}
            desktopHeaderSlot={desktopHeaderSlot}
            mobileHeaderSlot={mobileHeaderSlot}
            activeBreakoutRoomName={breakout.activeBreakoutRoomName}
            onToggleMicrophone={() => void toggleMic()}
            onToggleCamera={() => void toggleCamera()}
            onExpand={onExpand}
            onLeave={() => void handleLeaveClick()}
          />
        </Suspense>
      )}
      <div
        style={isMinimized ? undefined : { backgroundColor: "#18191B" }}
        className={
          isMinimized
            ? "hidden"
            : "flex h-[100dvh] pt-safe pb-safe flex-col bg-canvas text-zinc-100 select-none"
        }
      >
        <MeetingHeaderAndBanners />
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <VideoStage />
          {state.rightPanel === "chat" && (
            <aside className="fixed inset-0 z-40 pt-safe pb-safe sm:pt-0 sm:pb-0 sm:static sm:z-auto animate-lsm-slide-in-right flex w-full sm:max-w-sm shrink-0 flex-col border-l border-white/[0.08] bg-surface">
              {breakout.activeBreakoutRoomId !== null && (
                <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.08] bg-surface-subtle px-3 py-2">
                  {(["room", "main"] as const).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      data-testid={`breakout-chat-tab-${sc}`}
                      onClick={() => setChatScope(sc)}
                      className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${chatScope === sc ? (sc === "room" ? "border border-sky-400/35 bg-sky-500/20 text-sky-200" : "border border-white/15 bg-white/12 text-white") : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"}`}
                    >
                      {sc === "room" ? "Чат зала" : "Общий чат"}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => state.setRightPanel(null)}
                    aria-label="Закрыть чат"
                    className="ml-1 rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              {breakout.activeBreakoutRoomId !== null && chatScope === "room" ? (
                <div className="flex flex-1 min-h-0 flex-col">
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <DoorOpen className="h-4 w-4 shrink-0 text-sky-400" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white">
                          {breakout.activeBreakoutRoomName || "Сессионный зал"}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          Сообщения видны только участникам этого зала
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="lsm-scroll flex-1 overflow-y-auto p-3 space-y-2.5">
                    {roomChatMessages.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center px-4 py-8 text-center text-xs text-zinc-400">
                        <MessageCircle className="mb-2 h-6 w-6 text-zinc-500" />
                        <div>В этом зале пока нет сообщений</div>
                        <div className="mt-1 text-[11px] text-zinc-500">
                          Переписка очистится после выхода из зала
                        </div>
                      </div>
                    ) : (
                      roomChatMessages.map((msg) => {
                        const isMine = msg.senderIdentity === localParticipant.identity;
                        const d = new Date(msg.sentAt);
                        const ts = Number.isNaN(d.getTime())
                          ? ""
                          : d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
                        return (
                          <div
                            key={msg.id}
                            data-testid="breakout-room-chat-message"
                            className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                          >
                            <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[10px] text-zinc-400">
                              <span className="font-medium text-zinc-300">
                                {isMine ? "Вы" : msg.senderName}
                              </span>
                              {ts && <span>{ts}</span>}
                            </div>
                            <div
                              className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs whitespace-pre-wrap break-words ${isMine ? "rounded-br-sm bg-sky-600 text-white" : "rounded-bl-sm bg-white/[0.08] text-zinc-100"}`}
                            >
                              {msg.text}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={roomChatBottomRef} />
                  </div>
                  <form
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (!roomChatInput.trim() || connectionState !== ConnectionState.Connected)
                        return;
                      sendRoomChatMessage(roomChatInput);
                      setRoomChatInput("");
                    }}
                    className="flex items-center gap-2 border-t border-white/[0.08] p-3"
                  >
                    <input
                      type="text"
                      data-testid="breakout-room-chat-input"
                      value={roomChatInput}
                      onChange={(e) => setRoomChatInput(e.target.value)}
                      placeholder="Написать в зал..."
                      disabled={connectionState !== ConnectionState.Connected}
                      className="flex-1 rounded-xl border border-white/12 bg-surface-subtle px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-sky-500/60 focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      data-testid="breakout-room-chat-send-btn"
                      disabled={
                        !roomChatInput.trim() || connectionState !== ConnectionState.Connected
                      }
                      aria-label="Отправить в чат зала"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-40 transition cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </form>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-hidden">
                  <ChatPanel
                    conversationId={session.meeting.conversationId}
                    token={session.chatToken}
                    conversationType="meeting"
                    isEmployee={isEmployee}
                    canModerate={canModerateMeeting}
                    currentUserId={state.currentUserId}
                    currentUserName={session.participant.displayName}
                    onMobileBack={() => state.setRightPanel(null)}
                    onRecordingEvent={(ev) =>
                      ev.meetingId === session.meeting.id &&
                      state.onRecordingStateChange(
                        ev.status === "active",
                        ev.mode ?? null,
                        ev.layout ?? null,
                      )
                    }
                    onAgentStatusEvent={(ev) => {
                      if (ev.meetingId !== session.meeting.id) return;
                      if (ev.status === "disconnected" || ev.status === "error")
                        plushkin.setActiveAgent(null);
                      else
                        plushkin.setActiveAgent({
                          sessionId: ev.sessionId,
                          agentId: ev.agentId,
                          displayName: ev.displayName,
                          mode: ev.mode,
                          status: ev.status as AgentSessionStatus,
                          detail: ev.detail ?? null,
                        });
                    }}
                  />
                </div>
              )}
            </aside>
          )}
          {state.rightPanel === "plushkin" && (
            <Suspense fallback={null}>
              <PlushkinDrawer
                open={true}
                onClose={() => state.setRightPanel(null)}
                meetingId={session.meeting.id}
                meetingTitle={state.meetingTitle}
                authToken={session.chatToken}
                mutationToken={userToken}
                canManageInsights={canManageAgent}
                isHost={isHost}
                canManageAgent={canManageAgent}
                agents={plushkin.agents}
                agentsLoaded={plushkin.agentsLoaded}
                activeAgent={plushkin.activeAgent}
                agentBusy={plushkin.agentBusy}
                agentError={plushkin.agentError}
                onClearAgentError={() => plushkin.setAgentError(null)}
                onInviteAgent={(mode, agentId) => void plushkin.inviteAgentWithMode(mode, agentId)}
                onSwitchMode={(mode) => void plushkin.switchAgentMode(mode)}
                onDisconnectAgent={() => void plushkin.disconnectAgent()}
                onStopSpeech={plushkin.stopAgentSpeech}
                agentVoiceMuted={plushkin.agentVoiceMuted}
                onToggleAgentVoiceMuted={() => plushkin.setAgentVoiceMuted((m) => !m)}
                isAgentPlayingAudio={plushkin.isAgentPlayingAudio}
                sttMode={plushkin.sttMode}
                onChangeSttMode={plushkin.setSttMode}
                liveStore={plushkin.liveStore}
                onInsightsChange={plushkin.mergeInsightsIfNewer}
                onRefreshInsights={plushkin.refreshInsights}
                onSendManualUtterance={plushkin.sendManualUtterance}
                ttsEngine={plushkin.plushkinTtsEngine}
                ttsVoice={plushkin.plushkinTtsVoice}
                canChangeVoice={outer.userRole === "admin"}
                voiceChanging={plushkin.plushkinVoiceChanging}
                onChangeVoice={plushkin.handleChangePlushkinVoice}
              />
            </Suspense>
          )}
          {state.rightPanel === "breakouts" && (
            <Suspense fallback={null}>
              <BreakoutRoomsPanel
                session={breakout.breakoutSession}
                breakoutRoomsEnabled={breakout.breakoutRoomsEnabled}
                canManage={canModerateMeeting}
                myIdentity={session.participant.identity}
                myAssignedRoomId={myAssignedRoomId}
                activeBreakoutRoomId={breakout.activeBreakoutRoomId}
                switchingRoom={Boolean(breakout.switchingRoomLabel)}
                busyAction={breakout.breakoutBusyAction}
                recordingActive={state.recordingActive}
                agentActive={aiActive}
                mainParticipantCount={participants.length}
                onClose={() => state.setRightPanel(null)}
                onCreateSession={breakout.createBreakoutSession}
                onUpdateOptions={breakout.updateBreakoutOptions}
                onAddRoom={breakout.addBreakoutRoom}
                onRenameRoom={breakout.renameBreakoutRoom}
                onDeleteRoom={breakout.deleteBreakoutRoom}
                onAssignParticipant={breakout.assignBreakoutParticipant}
                onAutoAssign={breakout.autoAssignBreakout}
                onOpenAllRooms={breakout.openBreakoutSession}
                onCloseAllRooms={breakout.closeBreakoutSession}
                onJoinRoom={breakout.joinBreakoutRoom}
                onBroadcast={breakout.broadcastBreakout}
                onRequestHelp={breakout.requestBreakoutHelp}
                onResolveHelp={breakout.resolveBreakoutHelp}
                onDisableBreakouts={canModerateMeeting ? breakout.disableBreakoutRooms : undefined}
              />
            </Suspense>
          )}
          {state.rightPanel === "participants" && <ParticipantsPanel />}
        </div>
        <MeetingToolbar />
        {isEmployee && userToken && inviteModalOpen && (
          <Suspense fallback={null}>
            <CallInviteModal
              open
              onClose={() => setInviteModalOpen(false)}
              userToken={userToken}
              callSessionId={session.meeting.id}
              callTitle={state.meetingTitle}
              currentUserId={state.currentUserId ?? null}
              activeParticipantIdentities={activeParticipantIdentities}
              invites={callInvites}
              onInviteCreated={handleInvitesCreated}
              onCancelInvite={handleCancelCallInvite}
            />
          </Suspense>
        )}
        {mediaModalOpen && (
          <Suspense fallback={null}>
            <MediaEffectsModal
              open
              onClose={() => setMediaModalOpen(false)}
              config={state.mediaConfig}
              onChangeConfig={handleModalConfigChange}
              micStreamTrack={micStreamTrack}
              micEnabled={isMicrophoneEnabled}
              cameraEnabled={isCameraEnabled}
              screenShareEnabled={isScreenShareEnabled}
              cameraVideoTrack={localCamVideoTrack ?? null}
              screenVideoTrack={localScreenVideoTrack ?? null}
              effectWarning={effectWarning}
              effectBusy={effectBusy}
              noiseWarning={noiseWarning}
              noiseBusy={noiseBusy}
              streamWarning={streamWarning}
              cameraStreamBusy={camStreamBusy}
              screenStreamBusy={screenStreamBusy}
              showLobbyControl={isHost && !directCallId}
              lobbyEnabled={state.lobbyEnabled}
              lobbyBusy={state.lobbyBusy}
              onToggleLobby={state.onToggleLobby}
              showBreakoutControl={canModerateMeeting}
              breakoutRoomsEnabled={breakout.breakoutRoomsEnabled}
              breakoutBusy={breakout.breakoutBusyAction === "toggle-enabled"}
              onToggleBreakoutRooms={() => void breakout.toggleBreakoutRooms()}
              onOpenBreakoutPanel={() => {
                setMediaModalOpen(false);
                state.setRightPanel("breakouts");
              }}
              allowMemeBackgrounds={isEmployee}
            />
          </Suspense>
        )}
      </div>
      <BreakoutSwitchingOverlay switchingRoomLabel={breakout.switchingRoomLabel} />
      <BreakoutInviteModal
        open={Boolean(breakout.pendingBreakoutInvite)}
        roomName={breakout.pendingBreakoutInvite?.roomName ?? ""}
        busy={Boolean(breakout.switchingRoomLabel)}
        onAccept={() =>
          breakout.pendingBreakoutInvite &&
          void breakout.joinBreakoutRoom(breakout.pendingBreakoutInvite.roomId).catch(() => {})
        }
        onLater={breakout.dismissBreakoutInvite}
      />
      {canModerateMeeting && (
        <BreakoutHelpToastStack
          requests={visibleHelpRequests}
          joiningRoomId={breakout.joiningBreakoutRoomId}
          onJoinRoom={(id) => void breakout.joinBreakoutRoom(id).catch(() => {})}
          onDismiss={breakout.dismissHelpRequest}
        />
      )}
    </MeetingRoomContext.Provider>
  );
}

function useMeetingRoomOuter(props: MeetingRoomProps) {
  const {
    session,
    userToken,
    userRole,
    initialMediaConfig,
    directCallId,
    isMinimized = false,
  } = props;
  const [callStartedAt] = useState(() => Date.now());
  const leavingRef = useRef(false);
  const unmountedRef = useRef(false);
  const suppressMediaDeviceErrorRef = useRef(false);
  const forcingManualReconnectRef = useRef(false);
  const switchingRoomRef = useRef(false);
  const suppressNextMicRestoredToastRef = useRef(false);
  const activeLivekitCredentialsRef = useRef<{ url: string; token: string } | null>(null);
  const [room] = useState<Room>(
    () =>
      new Room(
        createMobileRoomOptions(
          sanitizeNoiseSuppressionConfig(initialMediaConfig?.noiseSuppression),
          sanitizeVideoStreamConfig(initialMediaConfig?.cameraStream, DEFAULT_CAMERA_STREAM_CONFIG),
          sanitizeVideoStreamConfig(
            initialMediaConfig?.screenShareStream,
            DEFAULT_SCREEN_STREAM_CONFIG,
          ),
        ),
      ),
  );
  const wakeLock = useScreenWakeLock(true);

  const [copied, setCopied] = useState(false);
  const [recordingActive, setRecordingActive] = useState(
    Boolean(session.meeting.activeRecordingId),
  );
  const recordingActiveRef = useRef(recordingActive);
  recordingActiveRef.current = recordingActive;
  const [recordingMode, setRecordingMode] = useState<RecordingMode | null>(
    session.meeting.activeRecordingMode ?? null,
  );
  const [recordingLayout, setRecordingLayout] = useState<RecordingLayout | null>(
    session.meeting.activeRecordingLayout ?? null,
  );
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [localParticipantVolumes, setLocalParticipantVolumes] = useState<Record<string, number>>(
    () => loadSavedParticipantVolumes(),
  );
  const [localScreenShareVolumes, setLocalScreenShareVolumes] = useState<Record<string, number>>(
    () => loadSavedScreenShareVolumes(),
  );
  const [remoteMicVolumes, setRemoteMicVolumes] = useState<Record<string, RemoteMicVolumeInfo>>({});
  const volumeManagerRef = useRef<RemoteParticipantVolumeManager | null>(null);
  if (!volumeManagerRef.current) volumeManagerRef.current = new RemoteParticipantVolumeManager();

  const onChangeLocalParticipantVolume = useCallback((id: string, v: number) => {
    if (!id) return;
    const cl = clampAudioVolumePercent(v, AUDIO_VOLUME_DEFAULT_PERCENT);
    setLocalParticipantVolumes((p) => {
      if ((p[id] ?? AUDIO_VOLUME_DEFAULT_PERCENT) === cl) return p;
      const n = { ...p };
      if (cl === AUDIO_VOLUME_DEFAULT_PERCENT) delete n[id];
      else n[id] = cl;
      saveParticipantVolumes(n);
      return n;
    });
  }, []);
  const onChangeLocalScreenShareVolume = useCallback((id: string, v: number) => {
    if (!id) return;
    const cl = clampScreenAudioVolumePercent(v, SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
    setLocalScreenShareVolumes((p) => {
      if ((p[id] ?? SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) === cl) return p;
      const n = { ...p };
      if (cl === SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) delete n[id];
      else n[id] = cl;
      saveScreenShareVolumes(n);
      return n;
    });
  }, []);
  const onRemoteMicVolumeReceived = useCallback((id: string, info: RemoteMicVolumeInfo) => {
    if (!id) return;
    const cl = clampAudioVolumePercent(info.volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
    setRemoteMicVolumes((p) =>
      p[id]?.volumePercent === cl && p[id]?.appliedLocally === info.appliedLocally
        ? p
        : { ...p, [id]: { volumePercent: cl, appliedLocally: info.appliedLocally } },
    );
  }, []);

  const [meetingTitle, setMeetingTitle] = useState(session.meeting.title);
  useEffect(() => setMeetingTitle(session.meeting.title), [session.meeting.title]);
  const [lobbyEnabled, setLobbyEnabled] = useState(session.meeting.lobbyEnabled);
  const [lobbyBusy, setLobbyBusy] = useState(false);
  const [lobbyRequests, setLobbyRequests] = useState<LobbyRequestDTO[]>([]);
  const lobbyRequestsRef = useRef(lobbyRequests);
  lobbyRequestsRef.current = lobbyRequests;
  const [resolvingLobbyId, setResolvingLobbyId] = useState<string | null>(null);
  const [reconnectPhase, setReconnectPhase] = useState<ReconnectPhase>("connecting");
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [reconnectMessage, setReconnectMessage] = useState<string | null>(null);
  const [reconnectBusy, setReconnectBusy] = useState(false);
  const [toasts, setToasts] = useState<CallToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const dismissToast = useCallback((id: string) => {
    const t = toastTimersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      toastTimersRef.current.delete(id);
    }
    setToasts((p) => p.filter((i) => i.id !== id));
  }, []);
  const pushToast: PushToastFn = useCallback((toast, durationMs = 4200) => {
    const id = toast.id ?? `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const prev = toastTimersRef.current.get(id);
    if (prev !== undefined) window.clearTimeout(prev);
    setToasts((p) => [...p.filter((i) => i.id !== id).slice(-3), { ...toast, id }]);
    toastTimersRef.current.set(
      id,
      window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((p) => p.filter((i) => i.id !== id));
      }, durationMs),
    );
  }, []);
  useEffect(
    () => () => {
      for (const t of toastTimersRef.current.values()) {
        window.clearTimeout(t);
      }
      toastTimersRef.current.clear();
    },
    [],
  );

  const isEmployee = Boolean(userToken) && !session.participant.isExternal && userRole !== "guest";
  const [rightPanel, setRightPanel] = useState<RightPanel>(null);
  const rightPanelRef = useRef(rightPanel);
  rightPanelRef.current = rightPanel;
  const isMinimizedRef = useRef(isMinimized);
  isMinimizedRef.current = isMinimized;
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const seenChatMessageIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (rightPanel === "chat" && !isMinimized) setUnreadChatCount(0);
  }, [rightPanel, isMinimized]);

  const [mediaConfig, setMediaConfig] = useState<PreJoinMediaConfig>(() =>
    initialMediaConfig
      ? {
          ...initialMediaConfig,
          backgroundEffect: sanitizeBackgroundEffectForAudience(
            { ...initialMediaConfig.backgroundEffect },
            isEmployee,
          ),
          noiseSuppression: sanitizeNoiseSuppressionConfig(initialMediaConfig.noiseSuppression),
          cameraStream: sanitizeVideoStreamConfig(
            initialMediaConfig.cameraStream,
            DEFAULT_CAMERA_STREAM_CONFIG,
          ),
          screenShareStream: sanitizeVideoStreamConfig(
            initialMediaConfig.screenShareStream,
            DEFAULT_SCREEN_STREAM_CONFIG,
          ),
        }
      : {
          ...DEFAULT_MEDIA_CONFIG,
          backgroundEffect: { ...DEFAULT_BACKGROUND_EFFECT },
          noiseSuppression: { ...DEFAULT_NOISE_SUPPRESSION },
          cameraStream: { ...DEFAULT_CAMERA_STREAM_CONFIG },
          screenShareStream: { ...DEFAULT_SCREEN_STREAM_CONFIG },
        },
  );
  const desiredCamRef = useRef(mediaConfig.videoEnabled);
  const [meetingParticipants, setMeetingParticipants] = useState<MeetingParticipantDTO[]>(
    () => session.meeting.participants ?? [],
  );
  const meetingParticipantsRef = useRef(meetingParticipants);
  meetingParticipantsRef.current = meetingParticipants;
  useEffect(
    () => setMeetingParticipants(session.meeting.participants ?? []),
    [session.meeting.participants],
  );

  const currentUserId = session.participant.identity.startsWith("user:")
    ? session.participant.identity.slice(5)
    : undefined;
  const isHost =
    isEmployee &&
    (session.meeting.isOrganizer ||
      userRole === "admin" ||
      !session.meeting.createdById ||
      session.participant.identity === `user:${session.meeting.createdById}`);
  const canManageAgent = isHost || (isEmployee && Boolean(directCallId));
  const myMp = currentUserId
    ? meetingParticipants.find((mp) => mp.userId === currentUserId)
    : undefined;
  const canModerateMeeting =
    isHost ||
    (isEmployee && (myMp ? myMp.role === "moderator" : Boolean(session.meeting.isModerator))) ||
    Boolean(isEmployee && !myMp && session.meeting.canModerate);
  const canModerateMeetingRef = useRef(canModerateMeeting);
  canModerateMeetingRef.current = canModerateMeeting;

  const liveSessionRef = useRef(session);
  const userTokenRef = useRef(userToken);
  const directCallIdRef = useRef(directCallId);
  userTokenRef.current = userToken;
  directCallIdRef.current = directCallId;
  const onSessionRefreshedRef = useRef(props.onSessionRefreshed);
  const onCallEndedRemotelyRef = useRef(props.onCallEndedRemotely);
  const onLeaveRef = useRef(props.onLeave);
  onSessionRefreshedRef.current = props.onSessionRefreshed;
  onCallEndedRemotelyRef.current = props.onCallEndedRemotely;
  onLeaveRef.current = props.onLeave;

  const hasConnectedOnceRef = useRef(false);
  const outerAttemptRef = useRef(0);
  const outerReconnectTimerRef = useRef<number | null>(null);
  const connectInFlightRef = useRef(false);
  const fatalDisconnectRef = useRef(false);
  const duplicateIdentityRef = useRef(false);
  const connectAttemptIdRef = useRef(0);
  const clearOuterReconnectTimer = useCallback(() => {
    if (outerReconnectTimerRef.current !== null) {
      window.clearTimeout(outerReconnectTimerRef.current);
      outerReconnectTimerRef.current = null;
    }
  }, []);
  const scheduleOuterReconnectRef = useRef<(d?: number) => void>(() => {});
  const audioPlayerRefProxy =
    useRef<ReturnType<typeof usePlushkinSession>["audioPlayerRef"]["current"]>(null);

  const enterEnded = useCallback(
    (message: string | undefined) => {
      fatalDisconnectRef.current = true;
      clearOuterReconnectTimer();
      setReconnectPhase("ended");
      setReconnectMessage(message ?? null);
      if (onCallEndedRemotelyRef.current) onCallEndedRemotelyRef.current(message);
      else onLeaveRef.current();
    },
    [clearOuterReconnectTimer],
  );

  const breakout = useBreakoutSession({
    session,
    liveSessionRef,
    userToken,
    canModerateMeeting,
    canModerateMeetingRef,
    room,
    unmountedRef,
    leavingRef,
    switchingRoomRef,
    suppressNextMicRestoredToastRef,
    fatalDisconnectRef,
    duplicateIdentityRef,
    outerAttemptRef,
    activeLivekitCredentialsRef,
    audioPlayerRef: audioPlayerRefProxy,
    clearOuterReconnectTimer,
    scheduleOuterReconnect: (d) => scheduleOuterReconnectRef.current(d),
    setReconnectPhase,
    setReconnectAttempt,
    setReconnectMessage,
    setActionError,
    pushToast,
    onBreakoutRoomChange: props.onBreakoutRoomChange,
    meetingTitle,
  });
  const {
    activeBreakoutRoomIdRef,
    setActiveBreakoutRoomId,
    setActiveBreakoutRoomName,
    refreshBreakouts,
    handleBreakoutHelpRequested,
    handleBreakoutHelpResolved,
  } = breakout;
  const isPlushkinDrawerOpenRef = useRef(false);
  isPlushkinDrawerOpenRef.current = rightPanel === "plushkin";
  const plushkin = usePlushkinSession({
    session,
    userToken,
    userRole,
    isEmployee,
    canManageAgent,
    room,
    activeBreakoutRoomId: breakout.activeBreakoutRoomId,
    activeBreakoutRoomIdRef: breakout.activeBreakoutRoomIdRef,
    isDrawerOpenRef: isPlushkinDrawerOpenRef,
    unmountedRef,
    setActionError,
    pushToast,
  });
  audioPlayerRefProxy.current = plushkin.audioPlayerRef.current;
  const sessionDelegatesRef = useRef({
    activeBreakoutRoomIdRef: breakout.activeBreakoutRoomIdRef,
    switchLiveKitRoomRef: breakout.switchLiveKitRoomRef,
    refreshBreakouts: breakout.refreshBreakouts,
    setBreakoutRoomsEnabled: breakout.setBreakoutRoomsEnabled,
    handleBreakoutState: breakout.handleBreakoutState,
    handleBreakoutMove: breakout.handleBreakoutMove,
    handleBreakoutBroadcast: breakout.handleBreakoutBroadcast,
    initPlayerAndFetchSettings: plushkin.initPlayerAndFetchSettings,
    socketHandlers: plushkin.socketHandlers,
    audioPlayerRef: plushkin.audioPlayerRef,
  });
  sessionDelegatesRef.current = {
    activeBreakoutRoomIdRef: breakout.activeBreakoutRoomIdRef,
    switchLiveKitRoomRef: breakout.switchLiveKitRoomRef,
    refreshBreakouts: breakout.refreshBreakouts,
    setBreakoutRoomsEnabled: breakout.setBreakoutRoomsEnabled,
    handleBreakoutState: breakout.handleBreakoutState,
    handleBreakoutMove: breakout.handleBreakoutMove,
    handleBreakoutBroadcast: breakout.handleBreakoutBroadcast,
    initPlayerAndFetchSettings: plushkin.initPlayerAndFetchSettings,
    socketHandlers: plushkin.socketHandlers,
    audioPlayerRef: plushkin.audioPlayerRef,
  };

  const refreshLiveKitCredentials = useCallback(async (): Promise<
    { status: "ok" | "fallback"; url: string; token: string } | { status: "ended"; message: string }
  > => {
    const cur = liveSessionRef.current;
    const auth = userTokenRef.current;
    const callId = directCallIdRef.current;
    try {
      if (activeBreakoutRoomIdRef.current !== null) {
        try {
          const joined = await api.joinBreakoutRoom(
            cur.chatToken,
            cur.meeting.id,
            activeBreakoutRoomIdRef.current,
          );
          activeLivekitCredentialsRef.current = {
            url: joined.livekit.url,
            token: joined.livekit.token,
          };
          setActiveBreakoutRoomName(joined.isMainRoom ? null : joined.roomName);
          return { status: "ok", url: joined.livekit.url, token: joined.livekit.token };
        } catch (err) {
          if (err instanceof ApiError && [403, 404, 409].includes(err.status)) {
            activeBreakoutRoomIdRef.current = null;
            setActiveBreakoutRoomId(null);
            setActiveBreakoutRoomName(null);
            activeLivekitCredentialsRef.current = null;
          } else throw err;
        }
      }
      if (callId && auth) {
        const r = await api.rejoinDirectCall(auth, callId, { timeoutMs: 10_000 });
        liveSessionRef.current = r.session;
        activeLivekitCredentialsRef.current = null;
        onSessionRefreshedRef.current?.(r.session, r.status);
        return { status: "ok", url: r.session.livekit.url, token: r.session.livekit.token };
      }
      if (!cur.participant.isExternal && auth) {
        const f = await api.joinMeeting(auth, cur.meeting.id, { timeoutMs: 10_000 });
        liveSessionRef.current = f;
        activeLivekitCredentialsRef.current = null;
        onSessionRefreshedRef.current?.(f);
        return { status: "ok", url: f.livekit.url, token: f.livekit.token };
      }
      if (cur.participant.isExternal && cur.chatToken) {
        const f = await api.rejoinMeetingAsGuest(cur.chatToken, cur.meeting.id, {
          timeoutMs: 10_000,
        });
        liveSessionRef.current = f;
        activeLivekitCredentialsRef.current = null;
        onSessionRefreshedRef.current?.(f);
        return { status: "ok", url: f.livekit.url, token: f.livekit.token };
      }
    } catch (err) {
      if (err instanceof ApiError && [403, 404, 409].includes(err.status))
        return { status: "ended", message: err.message || "Звонок уже завершён" };
    }
    return {
      status: "fallback",
      url: activeLivekitCredentialsRef.current?.url ?? cur.livekit.url,
      token: activeLivekitCredentialsRef.current?.token ?? cur.livekit.token,
    };
  }, [activeBreakoutRoomIdRef, setActiveBreakoutRoomId, setActiveBreakoutRoomName]);

  const runReconnectAttemptRef = useRef<
    ((opts: { refreshToken: boolean; manual?: boolean }) => Promise<void>) | null
  >(null);
  const scheduleOuterReconnect = useCallback(
    (delayMs?: number) => {
      if (
        unmountedRef.current ||
        leavingRef.current ||
        fatalDisconnectRef.current ||
        duplicateIdentityRef.current
      )
        return;
      clearOuterReconnectTimer();
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setReconnectPhase("offline");
        setReconnectMessage(
          "Нет подключения к интернету — переподключимся автоматически при появлении сети.",
        );
        return;
      }
      const attempt = outerAttemptRef.current;
      setReconnectPhase("reconnecting");
      setReconnectAttempt(attempt + 1);
      setReconnectMessage(null);
      outerReconnectTimerRef.current = window.setTimeout(() => {
        outerReconnectTimerRef.current = null;
        void runReconnectAttemptRef.current?.({ refreshToken: true });
      }, delayMs ?? getOuterReconnectDelayMs(attempt));
    },
    [clearOuterReconnectTimer],
  );
  scheduleOuterReconnectRef.current = scheduleOuterReconnect;

  const runReconnectAttempt = useCallback(
    async ({ refreshToken, manual = false }: { refreshToken: boolean; manual?: boolean }) => {
      if (unmountedRef.current || leavingRef.current || (connectInFlightRef.current && !manual))
        return;
      if (room.state === ConnectionState.Connected) {
        clearOuterReconnectTimer();
        outerAttemptRef.current = 0;
        setReconnectAttempt(0);
        setReconnectPhase("connected");
        setReconnectMessage(null);
        return;
      }
      if (manual) {
        fatalDisconnectRef.current = false;
        duplicateIdentityRef.current = false;
        outerAttemptRef.current = 0;
        clearOuterReconnectTimer();
      } else if (fatalDisconnectRef.current || duplicateIdentityRef.current) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false && !manual) {
        setReconnectPhase("offline");
        setReconnectMessage(
          "Нет подключения к интернету — переподключимся автоматически при появлении сети.",
        );
        return;
      }
      const attemptId = ++connectAttemptIdRef.current;
      connectInFlightRef.current = true;
      if (manual) {
        setReconnectBusy(true);
        setActionError(null);
      }
      try {
        if (hasConnectedOnceRef.current || manual) {
          setReconnectPhase("reconnecting");
          setReconnectAttempt(outerAttemptRef.current + 1);
        } else setReconnectPhase("connecting");
        let url = activeLivekitCredentialsRef.current?.url ?? liveSessionRef.current.livekit.url;
        let tk = activeLivekitCredentialsRef.current?.token ?? liveSessionRef.current.livekit.token;
        if (refreshToken) {
          const creds = await refreshLiveKitCredentials();
          if (
            unmountedRef.current ||
            leavingRef.current ||
            attemptId !== connectAttemptIdRef.current
          )
            return;
          if (creds.status === "ended") {
            enterEnded(creds.message);
            return;
          }
          url = creds.url;
          tk = creds.token;
        }
        if (unmountedRef.current || leavingRef.current || attemptId !== connectAttemptIdRef.current)
          return;
        if (room.state !== ConnectionState.Disconnected) {
          if (manual) {
            forcingManualReconnectRef.current = true;
            try {
              await withTimeout(room.disconnect(false), 5_000, "manual-reset");
            } catch {
              /* ignore */
            } finally {
              forcingManualReconnectRef.current = false;
            }
          } else if (
            room.state === ConnectionState.Reconnecting ||
            room.state === ConnectionState.Connecting
          )
            return;
        }
        if (unmountedRef.current || leavingRef.current || attemptId !== connectAttemptIdRef.current)
          return;
        await withTimeout(room.connect(url, tk, MOBILE_CONNECT_OPTIONS), 25_000, "room-connect");
        if (unmountedRef.current || leavingRef.current || attemptId !== connectAttemptIdRef.current)
          return;
        outerAttemptRef.current = 0;
        setReconnectAttempt(0);
        setReconnectPhase("connected");
        setReconnectMessage(null);
        setActionError(null);
      } catch (err) {
        if (unmountedRef.current || leavingRef.current || attemptId !== connectAttemptIdRef.current)
          return;
        outerAttemptRef.current += 1;
        if (manual)
          setActionError(
            `Не удалось переподключиться к ВКС: ${err instanceof Error ? err.message : String(err)}`,
          );
        scheduleOuterReconnect();
      } finally {
        if (attemptId === connectAttemptIdRef.current) {
          connectInFlightRef.current = false;
          if (manual && !unmountedRef.current) setReconnectBusy(false);
        }
      }
    },
    [clearOuterReconnectTimer, enterEnded, refreshLiveKitCredentials, room, scheduleOuterReconnect],
  );
  runReconnectAttemptRef.current = runReconnectAttempt;

  useEffect(() => {
    unmountedRef.current = false;
    leavingRef.current = false;
    fatalDisconnectRef.current = false;
    duplicateIdentityRef.current = false;
    let offlineSettleTimer: number | null = null;
    let wasOffline = false;
    const clearSettle = () => {
      if (offlineSettleTimer !== null) {
        window.clearTimeout(offlineSettleTimer);
        offlineSettleTimer = null;
      }
    };
    const verifyAlive = async () => {
      if (unmountedRef.current || leavingRef.current || fatalDisconnectRef.current) return;
      const creds = await refreshLiveKitCredentials();
      if (unmountedRef.current || leavingRef.current || creds.status !== "ended") return;
      void room.disconnect().catch(() => {});
      enterEnded(creds.message);
    };
    const onConnected = () => {
      if (unmountedRef.current) return;
      clearSettle();
      wasOffline = false;
      clearOuterReconnectTimer();
      outerAttemptRef.current = 0;
      setReconnectAttempt(0);
      setReconnectPhase("connected");
      setReconnectMessage(null);
      setActionError(null);
      if (hasConnectedOnceRef.current && !switchingRoomRef.current)
        pushToast({ message: "Связь восстановлена", tone: "success" }, 3000);
      hasConnectedOnceRef.current = true;
    };
    const onReconnecting = () => {
      if (!unmountedRef.current && !leavingRef.current) {
        clearSettle();
        setReconnectPhase(
          typeof navigator !== "undefined" && navigator.onLine === false
            ? "offline"
            : "reconnecting",
        );
        setReconnectMessage(null);
      }
    };
    const onReconnected = () => {
      onConnected();
      pushToast({ message: "Связь восстановлена", tone: "success" }, 3000);
      void verifyAlive();
    };
    const onDisconnected = (reason?: DisconnectReason) => {
      if (
        unmountedRef.current ||
        leavingRef.current ||
        forcingManualReconnectRef.current ||
        switchingRoomRef.current
      )
        return;
      clearSettle();
      if (
        sessionDelegatesRef.current.activeBreakoutRoomIdRef.current !== null &&
        (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED)
      ) {
        void sessionDelegatesRef.current.switchLiveKitRoomRef.current(null, {
          label: "Общий зал",
          toastMessage: "Зал закрыт — вы возвращены в общий зал",
        });
        return;
      }
      const cls = classifyDisconnectReason(reason, leavingRef.current);
      if (cls.duplicateIdentity) {
        duplicateIdentityRef.current = true;
        clearOuterReconnectTimer();
        setReconnectPhase("duplicate");
        setReconnectMessage(cls.message);
        return;
      }
      if (cls.fatal) {
        enterEnded(cls.message ?? undefined);
        return;
      }
      scheduleOuterReconnect(600);
    };
    const onMediaErr = (err: Error) => {
      if (!unmountedRef.current && !suppressMediaDeviceErrorRef.current)
        setActionError(
          `Не удалось получить доступ к медиаустройству (${MediaDeviceFailure.getFailure(err) ?? err.name ?? "unknown"})`,
        );
    };
    const onOffline = () => {
      if (!unmountedRef.current && !leavingRef.current) {
        wasOffline = true;
        clearOuterReconnectTimer();
        setReconnectPhase("offline");
        setReconnectMessage(
          "Нет подключения к интернету — переподключимся автоматически при появлении сети.",
        );
      }
    };
    const triggerRecovery = () => {
      if (
        unmountedRef.current ||
        leavingRef.current ||
        fatalDisconnectRef.current ||
        duplicateIdentityRef.current ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      )
        return;
      if (room.state === ConnectionState.Disconnected && !connectInFlightRef.current) {
        outerAttemptRef.current = 0;
        clearOuterReconnectTimer();
        void runReconnectAttemptRef.current?.({ refreshToken: true });
      } else if (wasOffline) {
        wasOffline = false;
        void verifyAlive();
        if (room.state === ConnectionState.Connected) {
          setReconnectPhase("reconnecting");
          setReconnectMessage("Проверяем соединение после восстановления сети…");
          clearSettle();
          offlineSettleTimer = window.setTimeout(() => {
            offlineSettleTimer = null;
            if (!unmountedRef.current && room.state === ConnectionState.Connected) {
              setReconnectPhase("connected");
              setReconnectMessage(null);
            }
          }, 1800);
        }
      }
    };
    const onVis = () => document.visibilityState === "visible" && triggerRecovery();
    const netConn =
      typeof navigator !== "undefined"
        ? ((navigator as Navigator & { connection?: NetworkInformationLike }).connection ?? null)
        : null;
    const unbindRoom = bindSocketMany(room as never, [
      [RoomEvent.Connected, onConnected],
      [RoomEvent.Reconnecting, onReconnecting],
      [RoomEvent.SignalReconnecting, onReconnecting],
      [RoomEvent.Reconnected, onReconnected],
      [RoomEvent.Disconnected, onDisconnected],
      [RoomEvent.MediaDevicesError, onMediaErr],
    ]);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", triggerRecovery);
    window.addEventListener("pageshow", triggerRecovery);
    document.addEventListener("visibilitychange", onVis);
    netConn?.addEventListener?.("change", triggerRecovery);
    void runReconnectAttemptRef.current?.({ refreshToken: false });
    return () => {
      unmountedRef.current = true;
      connectAttemptIdRef.current++;
      connectInFlightRef.current = false;
      clearSettle();
      clearOuterReconnectTimer();
      unbindRoom();
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", triggerRecovery);
      window.removeEventListener("pageshow", triggerRecovery);
      document.removeEventListener("visibilitychange", onVis);
      netConn?.removeEventListener?.("change", triggerRecovery);
      void room.disconnect().catch(() => {});
    };
  }, [
    clearOuterReconnectTimer,
    enterEnded,
    pushToast,
    refreshLiveKitCredentials,
    room,
    scheduleOuterReconnect,
  ]);

  useEffect(() => {
    if (!canModerateMeeting || !userToken) return;
    let active = true;
    const canManageLobby = Boolean(isHost && !directCallId);
    const refreshLobby = () => {
      if (canManageLobby)
        api
          .listLobbyRequests(userToken, session.meeting.id)
          .then((r) => active && setLobbyRequests(r.requests))
          .catch(() => {});
    };
    refreshLobby();
    void refreshBreakouts();
    const { socket, release } = acquireSharedSocket(userToken);
    const releaseRoom = retainSharedRoom(
      socket,
      "meeting:join_host",
      "meeting:leave_host",
      session.meeting.id,
    );
    const onConnect = () => {
      refreshLobby();
      if (active) void refreshBreakouts();
    };
    const onLobbyReq: ServerToClientEvents["meeting:lobby_request"] = (req) => {
      if (!active || !canManageLobby || req.meetingId !== session.meeting.id) return;
      const isNew = !lobbyRequestsRef.current.some((i) => i.id === req.id);
      setLobbyRequests((p) => (p.some((i) => i.id === req.id) ? p : [...p, req]));
      if (isNew) playToneProfile("lobby");
      pushToast(
        {
          id: `lobby-req-${req.id}`,
          message: `Гость ${req.displayName} ожидает допуска во встречу`,
          tone: "warning",
          icon: "lobby",
        },
        6500,
      );
    };
    const onLobbyRes: ServerToClientEvents["meeting:lobby_resolved"] = (ev) => {
      if (active && canManageLobby && ev.meetingId === session.meeting.id)
        setLobbyRequests((p) => p.filter((i) => i.id !== ev.requestId));
    };
    const unbind = bindSocketMany(socket, [
      ["connect", onConnect],
      ["meeting:lobby_request", onLobbyReq],
      ["meeting:lobby_resolved", onLobbyRes],
      [
        "meeting:breakout_help_requested",
        (ev: Parameters<typeof handleBreakoutHelpRequested>[0]) =>
          active && handleBreakoutHelpRequested(ev),
      ],
      [
        "meeting:breakout_help_resolved",
        (ev: Parameters<typeof handleBreakoutHelpResolved>[0]) =>
          active && handleBreakoutHelpResolved(ev),
      ],
    ]);
    const detach = attachSocketLifecycleRecovery(socket, onConnect);
    return () => {
      active = false;
      detach();
      unbind();
      releaseRoom();
      release();
    };
  }, [
    canModerateMeeting,
    directCallId,
    isHost,
    pushToast,
    refreshBreakouts,
    handleBreakoutHelpRequested,
    handleBreakoutHelpResolved,
    session.meeting.id,
    userToken,
  ]);

  useEffect(() => {
    let active = true;
    const plushkinInit = sessionDelegatesRef.current.initPlayerAndFetchSettings();
    void sessionDelegatesRef.current.refreshBreakouts();
    const { socket, release } = acquireSharedSocket(session.chatToken);
    const releaseRoom = retainSharedRoom(
      socket,
      "conversation:join",
      "conversation:leave",
      session.meeting.conversationId,
    );
    const onConnect = () => {
      if (active) {
        plushkinInit.reload();
        void sessionDelegatesRef.current.refreshBreakouts();
      }
    };
    const detach = attachSocketLifecycleRecovery(socket, onConnect);
    const onChatNew: ServerToClientEvents["message:new"] = (msg) => {
      if (
        !active ||
        msg.conversationId !== session.meeting.conversationId ||
        msg.threadRootId ||
        msg.type === "system" ||
        seenChatMessageIdsRef.current.has(msg.id)
      )
        return;
      seenChatMessageIdsRef.current.add(msg.id);
      if (seenChatMessageIdsRef.current.size > 400) {
        const first = seenChatMessageIdsRef.current.values().next().value;
        if (first) seenChatMessageIdsRef.current.delete(first);
      }
      const isSelf = Boolean(
        (currentUserId && msg.senderId === currentUserId) ||
          (!currentUserId &&
            msg.senderId === null &&
            msg.senderRole === "guest" &&
            msg.senderName === session.participant.displayName),
      );
      if (!isSelf && (rightPanelRef.current !== "chat" || isMinimizedRef.current)) {
        setUnreadChatCount((c) => c + 1);
        pushToast({
          id: "meeting-chat-unread",
          message: "Новое сообщение в чате встречи",
          tone: "info",
          icon: "chat",
          onClick: () => {
            setRightPanel("chat");
            setUnreadChatCount(0);
          },
        });
      }
    };
    const onRec: ServerToClientEvents["meeting:recording"] = (ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      const was = recordingActiveRef.current;
      const isRec = ev.status === "active";
      recordingActiveRef.current = isRec;
      setRecordingActive(isRec);
      setRecordingMode(isRec ? (ev.mode ?? "audio_video") : null);
      setRecordingLayout(
        isRec && (ev.mode ?? "audio_video") === "audio_video" ? (ev.layout ?? "smart") : null,
      );
      if (!was && isRec) {
        playToneProfile("recording");
        pushToast({
          id: "meeting-recording-state",
          message:
            ev.mode === "audio_only" ? "Включена аудиозапись встречи" : "Включена запись встречи",
          tone: "warning",
          icon: "record",
        });
      } else if (was && !isRec) {
        playToneProfile("recording_stop");
        pushToast({
          id: "meeting-recording-state",
          message: "Запись встречи остановлена",
          tone: "info",
          icon: "record",
        });
      }
    };
    const onRoomUpdated: ServerToClientEvents["meeting:room_updated"] = (ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      setMeetingTitle(ev.title);
      setLobbyEnabled(ev.lobbyEnabled);
      if (typeof ev.breakoutRoomsEnabled === "boolean")
        sessionDelegatesRef.current.setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
      if (ev.status === "ended") onCallEndedRemotelyRef.current?.("Встреча завершена");
    };
    const onParticipantsUpdated: ServerToClientEvents["meeting:participants_updated"] = (ev) => {
      if (ev.meetingId === session.meeting.id) setMeetingParticipants(ev.participants);
    };
    const onModerated: ServerToClientEvents["meeting:moderated"] = (ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      const isSelf =
        (ev.targetIdentity && ev.targetIdentity === session.participant.identity) ||
        (ev.targetUserId && currentUserId && ev.targetUserId === currentUserId);
      if (ev.action === "mute_all")
        pushToast({
          message: `${ev.actorName} выключил(а) звук всем участникам`,
          tone: "info",
          icon: "mute",
        });
      else if (ev.action === "mute_participant" && isSelf)
        pushToast({
          message: `${ev.actorName} выключил(а) ваш микрофон`,
          tone: "warning",
          icon: "mute",
        });
      else if (ev.action === "mute_video" && isSelf) {
        desiredCamRef.current = false;
        setMediaConfig((p) => (p.videoEnabled ? { ...p, videoEnabled: false } : p));
        void room.localParticipant.setCameraEnabled(false).catch(() => {});
        pushToast({
          id: "remote-cam-mute",
          message: "Организатор выключил вашу камеру",
          tone: "warning",
          icon: "mute",
        });
      } else if (ev.action === "kick_participant")
        pushToast({
          message: isSelf
            ? `${ev.actorName} удалил(а) вас из встречи`
            : `${ev.actorName} удалил(а) участника из встречи`,
          tone: "warning",
          icon: "leave",
        });
      else if (ev.action === "set_participant_mic_volume" && typeof ev.volumePercent === "number") {
        const nv = clampAudioVolumePercent(ev.volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
        if (isSelf) {
          setMediaConfig((p) => {
            const n = { ...p, micVolumePercent: nv };
            saveMediaConfig(n);
            return n;
          });
          pushToast({
            id: "remote-mic-volume",
            message: `${ev.actorName} установил(а) громкость вашего микрофона: ${nv}%`,
            tone: "info",
            icon: "join",
          });
        }
        if (ev.targetIdentity)
          setRemoteMicVolumes((p) => ({
            ...p,
            [ev.targetIdentity!]: {
              volumePercent: nv,
              appliedLocally: p[ev.targetIdentity!]?.appliedLocally ?? true,
            },
          }));
      } else if (ev.action === "set_all_mic_volume" && typeof ev.volumePercent === "number") {
        const nv = clampAudioVolumePercent(ev.volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
        const excl = new Set(ev.excludeIdentities ?? []);
        if (
          !(
            (ev.actorIdentity && ev.actorIdentity === session.participant.identity) ||
            excl.has(session.participant.identity)
          )
        ) {
          setMediaConfig((p) => {
            const n = { ...p, micVolumePercent: nv };
            saveMediaConfig(n);
            return n;
          });
          pushToast({
            id: "remote-mic-volume-all",
            message: `${ev.actorName} установил(а) громкость микрофона всем: ${nv}%`,
            tone: "info",
            icon: "join",
          });
        }
        setRemoteMicVolumes((p) => {
          const n = { ...p };
          for (const rp of room.remoteParticipants.values())
            if (
              !rp.identity.startsWith("agent:") &&
              rp.identity !== ev.actorIdentity &&
              !excl.has(rp.identity)
            )
              n[rp.identity] = {
                volumePercent: nv,
                appliedLocally: p[rp.identity]?.appliedLocally ?? true,
              };
          return n;
        });
      } else if (ev.action === "role_changed") {
        const label = isSelf
          ? "Вам"
          : (meetingParticipantsRef.current.find((m) => m.userId === ev.targetUserId)
              ?.displayName ?? "Участнику");
        if (ev.newRole === "moderator")
          pushToast({
            message: isSelf
              ? `${ev.actorName} назначил(а) вас модератором встречи`
              : `${ev.actorName} назначил(а) ${label} модератором`,
            tone: "info",
            icon: "join",
          });
        else if (ev.newRole === "participant")
          pushToast({
            message: isSelf
              ? `${ev.actorName} снял(а) с вас права модератора`
              : `${ev.actorName} снял(а) права модератора у ${label}`,
            tone: "info",
            icon: "mute",
          });
      }
    };
    const unbind = bindSocketMany(socket, [
      ["connect", onConnect],
      ["message:new", onChatNew],
      [
        "meeting:agent_status",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentStatus>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentStatus(ev),
      ],
      [
        "meeting:transcript_segment",
        (ev: Parameters<typeof plushkin.socketHandlers.onTranscriptSegment>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onTranscriptSegment(ev),
      ],
      [
        "meeting:agent_speech",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentSpeech>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentSpeech(ev),
      ],
      [
        "meeting:agent_speech_cancel",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentSpeechCancel>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentSpeechCancel(ev),
      ],
      [
        "meeting:agent_heartbeat",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentHeartbeat>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentHeartbeat(ev),
      ],
      [
        "meeting:agent_tool_log",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentToolLog>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentToolLog(ev),
      ],
      [
        "meeting:agent_tool_progress",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentToolProgress>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentToolProgress(ev),
      ],
      [
        "meeting:agent_insights",
        (ev: Parameters<typeof plushkin.socketHandlers.onAgentInsights>[0]) =>
          sessionDelegatesRef.current.socketHandlers.onAgentInsights(ev),
      ],
      ["meeting:recording", onRec],
      ["meeting:room_updated", onRoomUpdated],
      [
        "meeting:breakout_state",
        (ev: Parameters<typeof breakout.handleBreakoutState>[0]) =>
          active && sessionDelegatesRef.current.handleBreakoutState(ev),
      ],
      [
        "meeting:breakout_move",
        (ev: Parameters<typeof breakout.handleBreakoutMove>[0]) =>
          active && sessionDelegatesRef.current.handleBreakoutMove(ev),
      ],
      [
        "meeting:breakout_broadcast",
        (ev: Parameters<typeof breakout.handleBreakoutBroadcast>[0]) =>
          active && sessionDelegatesRef.current.handleBreakoutBroadcast(ev),
      ],
      ["meeting:participants_updated", onParticipantsUpdated],
      ["meeting:moderated", onModerated],
    ]);
    return () => {
      active = false;
      detach();
      unbind();
      plushkinInit.cleanup();
      releaseRoom();
      release();
    };
  }, [
    currentUserId,
    pushToast,
    room,
    session.chatToken,
    session.meeting.conversationId,
    session.meeting.id,
    session.participant.displayName,
    session.participant.identity,
  ]);

  useEffect(() => {
    sessionDelegatesRef.current.audioPlayerRef.current?.setMuted(plushkin.agentVoiceMuted);
    const mgr = volumeManagerRef.current;
    if (!mgr) return;
    const sync = () =>
      mgr.syncRoom(room, {
        localParticipantVolumes,
        localScreenShareVolumes,
        remoteMicVolumes,
        agentVoiceMuted: plushkin.agentVoiceMuted,
      });
    sync();
    const events = [
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnmuted,
      RoomEvent.ParticipantConnected,
      RoomEvent.Connected,
      RoomEvent.Reconnected,
      RoomEvent.AudioPlaybackStatusChanged,
    ];
    for (const e of events) {
      room.on(e, sync);
    }
    return () => {
      for (const e of events) {
        room.off(e, sync);
      }
    };
  }, [
    room,
    plushkin.agentVoiceMuted,
    localParticipantVolumes,
    localScreenShareVolumes,
    remoteMicVolumes,
  ]);
  useEffect(() => () => volumeManagerRef.current?.dispose(), []);
  useEffect(() => {
    sessionDelegatesRef.current.audioPlayerRef.current?.setSinkId(
      mediaConfig.audioOutputDeviceId || "",
    );
    volumeManagerRef.current?.setSinkId(mediaConfig.audioOutputDeviceId || "");
  }, [mediaConfig.audioOutputDeviceId]);

  const runOuterAction = useCallback(
    async (
      setBusy: ((b: boolean) => void) | null,
      fn: () => Promise<void>,
      fallbackErr: string,
    ) => {
      setBusy?.(true);
      setActionError(null);
      try {
        await fn();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : fallbackErr);
      } finally {
        setBusy?.(false);
      }
    },
    [],
  );
  const copyInviteLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/m/${session.meeting.inviteSlug}`,
      );
      setCopied(true);
      pushToast({ message: "Ссылка для гостей скопирована", tone: "success", icon: "copy" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError("Не удалось скопировать ссылку в буфер обмена");
    }
  }, [pushToast, session.meeting.inviteSlug]);
  const toggleLobby = useCallback(() => {
    if (userToken && !lobbyBusy)
      void runOuterAction(
        setLobbyBusy,
        async () => {
          const res = await api.updateMeeting(userToken, session.meeting.id, {
            lobbyEnabled: !lobbyEnabled,
          });
          setLobbyEnabled(res.meeting.lobbyEnabled);
          pushToast({
            message: res.meeting.lobbyEnabled
              ? "Комната ожидания включена"
              : "Комната ожидания выключена",
            tone: "info",
            icon: "lobby",
          });
        },
        "Не удалось обновить настройку лобби",
      );
  }, [lobbyBusy, lobbyEnabled, pushToast, runOuterAction, session.meeting.id, userToken]);
  const resolveLobby = useCallback(
    (id: string, admit: boolean) => {
      if (userToken && !resolvingLobbyId)
        void runOuterAction(
          (b) => setResolvingLobbyId(b ? id : null),
          async () => {
            if (admit) await api.admitLobbyRequest(userToken, session.meeting.id, id);
            else await api.rejectLobbyRequest(userToken, session.meeting.id, id);
            setLobbyRequests((p) => p.filter((i) => i.id !== id));
          },
          admit ? "Не удалось допустить гостя" : "Не удалось отклонить запрос",
        );
    },
    [resolvingLobbyId, runOuterAction, session.meeting.id, userToken],
  );
  const startRecording = useCallback(
    (mode: RecordingMode, layout?: RecordingLayout) => {
      if (!userToken || recordingBusy) return;
      const effLayout: RecordingLayout = layout ?? session.meeting.recordingLayout ?? "smart";
      void runOuterAction(
        setRecordingBusy,
        async () => {
          await api.startRecording(
            userToken,
            session.meeting.id,
            mode,
            mode === "audio_video" ? effLayout : undefined,
          );
          recordingActiveRef.current = true;
          setRecordingActive(true);
          setRecordingMode(mode);
          setRecordingLayout(mode === "audio_video" ? effLayout : null);
          playToneProfile("recording");
          pushToast({
            id: "meeting-recording-state",
            message:
              mode === "audio_only"
                ? "Запись встречи (только звук) запущена"
                : effLayout === "speaker"
                  ? "Запись запущена (Активный докладчик + экран)"
                  : "Запись запущена (Сетка + экран)",
            tone: "warning",
            icon: "record",
          });
        },
        "Ошибка записи",
      );
    },
    [
      pushToast,
      recordingBusy,
      runOuterAction,
      session.meeting.id,
      session.meeting.recordingLayout,
      userToken,
    ],
  );
  const changeRecordingLayout = useCallback(
    (layout: RecordingLayout) => {
      if (userToken && !recordingBusy)
        void runOuterAction(
          setRecordingBusy,
          async () => {
            await api.updateRecordingLayout(userToken, session.meeting.id, layout);
            setRecordingLayout(layout);
            pushToast({
              message:
                layout === "speaker"
                  ? "Раскладка записи: Активный докладчик"
                  : "Раскладка записи: Сетка + экран",
              tone: "info",
              icon: "record",
            });
          },
          "Не удалось сменить раскладку записи",
        );
    },
    [pushToast, recordingBusy, runOuterAction, session.meeting.id, userToken],
  );
  const stopRecording = useCallback(() => {
    if (userToken && !recordingBusy)
      void runOuterAction(
        setRecordingBusy,
        async () => {
          await api.stopRecording(userToken, session.meeting.id);
          recordingActiveRef.current = false;
          setRecordingActive(false);
          setRecordingMode(null);
          setRecordingLayout(null);
          playToneProfile("recording_stop");
          pushToast({
            id: "meeting-recording-state",
            message: "Запись остановлена",
            tone: "info",
            icon: "record",
          });
        },
        "Ошибка записи",
      );
  }, [pushToast, recordingBusy, runOuterAction, session.meeting.id, userToken]);

  const incrementUnreadChat = useCallback(() => setUnreadChatCount((c) => c + 1), []);

  return {
    room,
    outerProps: props,
    meetingTitle,
    isEmployee,
    isHost,
    canManageAgent,
    canModerateMeeting,
    meetingParticipants,
    setMeetingParticipants,
    currentUserId,
    userToken,
    mediaConfig,
    setMediaConfig,
    desiredCamRef,
    rightPanel,
    setRightPanel,
    unreadChatCount,
    incrementUnreadChat,
    leavingRef,
    suppressMediaDeviceErrorRef,
    switchingRoomRef,
    suppressNextMicRestoredToastRef,
    wakeLock,
    reconnectPhase,
    reconnectAttempt,
    reconnectMessage,
    reconnectBusy,
    onManualReconnect: () => {
      void wakeLock.reacquire();
      void room.startAudio().catch(() => {});
      void runReconnectAttempt({ refreshToken: true, manual: true });
    },
    toasts,
    pushToast,
    dismissToast,
    actionError,
    setActionError,
    copied,
    onCopyInviteLink: () => void copyInviteLink(),
    recordingActive,
    recordingMode,
    recordingLayout,
    recordingBusy,
    onStartRecording: startRecording,
    onChangeRecordingLayout: changeRecordingLayout,
    onStopRecording: stopRecording,
    onRecordingStateChange: (a: boolean, m?: RecordingMode | null, l?: RecordingLayout | null) => {
      setRecordingActive(a);
      setRecordingMode(a ? (m ?? "audio_video") : null);
      setRecordingLayout(a && (m ?? "audio_video") === "audio_video" ? (l ?? "smart") : null);
    },
    plushkin,
    lobbyEnabled,
    lobbyBusy,
    onToggleLobby: toggleLobby,
    lobbyRequests,
    resolvingLobbyId,
    onAdmitGuest: (id: string) => resolveLobby(id, true),
    onRejectGuest: (id: string) => resolveLobby(id, false),
    callStartedAt,
    breakout,
    localParticipantVolumes,
    onChangeLocalParticipantVolume,
    localScreenShareVolumes,
    onChangeLocalScreenShareVolume,
    remoteMicVolumes,
    onRemoteMicVolumeReceived,
  };
}

export function MeetingRoom(props: MeetingRoomProps) {
  const outerState = useMeetingRoomOuter(props);
  return (
    <RoomContext.Provider value={outerState.room}>
      <div
        data-lk-theme="default"
        className={
          props.isMinimized
            ? "contents"
            : props.canMinimize
              ? "fixed inset-0 z-50 h-[100dvh] w-full overflow-hidden"
              : "h-[100dvh] w-full overflow-hidden"
        }
      >
        <MeetingWorkspace state={outerState} />
      </div>
    </RoomContext.Provider>
  );
}
