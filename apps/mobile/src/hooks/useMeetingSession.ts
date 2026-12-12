import { canParticipantEnterRoom, resolveBreakoutMoveAction } from "@lsm/shared/client";
import { DisconnectReason } from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Platform } from "react-native";
import {
  MobileAgentAudioPlayer,
  MobileFloorBargeInTracker,
  type MobileFloorSpeakerSample,
} from "../agentAudio";
import { mobileApi, resolveLivekitUrlForDevice } from "../api";
import { attachMobileAppStateRecovery, classifyMobileDisconnectReason } from "../callResilience";
import type { MobileAudioChunkInput } from "../components/PlushkinModal";
import { bindMobileSocketEvents, joinMobileConversationRoom, type MobileSocket } from "../socket";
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
  MeetingAiInsightsDTO,
  MeetingCatchUpResponseDTO,
  MeetingParticipantDTO,
  RegisteredAgentDTO,
  SpeakerTalkTimeDTO,
  TranscriptUtteranceDTO,
  TtsEngine,
  UserRole,
} from "../types";

export type MeetingModalType =
  | "chat"
  | "plushkin"
  | "invite"
  | "micSettings"
  | "participants"
  | "recording"
  | "breakouts";

export type MeetingToastInput = {
  title: string;
  body?: string;
  kind?: "info" | "success" | "warning" | "error";
  actionLabel?: string;
  onAction?: () => void;
};

interface UseMeetingSessionParams {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  callState: ActiveCallState;
  socket: MobileSocket | null;
  onLeave: () => void;
  onCallEndedRemotely?: (reasonMessage?: string) => void;
  onShowToast?: (toast: MeetingToastInput) => void;
}

export function extractUserIdFromIdentity(identity: string): string | null {
  return identity.startsWith("user:") ? identity.slice(5) : null;
}

export function useMeetingSession(p: UseMeetingSessionParams) {
  const {
    serverUrl,
    token,
    currentUserId,
    currentUserRole,
    callState,
    socket,
    onLeave,
    onCallEndedRemotely,
    onShowToast,
  } = p;
  const callSessionId = callState.session.meeting.id;
  const conversationId = callState.session.meeting.conversationId;
  const breakoutAuthToken = callState.session.chatToken || token;

  const [livekitUrl, setLivekitUrl] = useState(() =>
    resolveLivekitUrlForDevice(serverUrl, callState.session.livekit.url),
  );
  const [livekitToken, setLivekitToken] = useState(callState.session.livekit.token);
  const [lkReconnectKey, setLkReconnectKey] = useState(0);
  const [lkReconnectingExternal, setLkReconnectingExternal] = useState(false);
  const [lkErrorBanner, setLkErrorBanner] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<MeetingModalType | null>(null);
  const activeModalRef = useRef<MeetingModalType | null>(null);
  activeModalRef.current = activeModal;
  const modalSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [meetingTitle, setMeetingTitle] = useState(callState.session.meeting.title);
  const [meetingParticipants, setMeetingParticipants] = useState<MeetingParticipantDTO[]>(
    callState.session.meeting.participants ?? [],
  );
  const [participantIdentities, setParticipantIdentities] = useState<string[]>([]);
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

  const [inviteQuery, setInviteQuery] = useState("");
  const [inviteUsers, setInviteUsers] = useState<import("../types").PublicUser[]>([]);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [callInvites, setCallInvites] = useState<CallInviteDTO[]>([]);
  const wasInviteOpenRef = useRef(false);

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
  const [agentVoiceMuted, setAgentVoiceMuted] = useState(false);
  const [serverSttAvailable, setServerSttAvailable] = useState(true);
  const [plushkinTtsEngine, setPlushkinTtsEngine] = useState("auto");
  const [plushkinTtsVoice, setPlushkinTtsVoice] = useState("ru_m5");
  const [plushkinVoiceChanging, setPlushkinVoiceChanging] = useState(false);

  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(
    Boolean(callState.session.meeting.breakoutRoomsEnabled),
  );
  const [togglingBreakoutsEnabled, setTogglingBreakoutsEnabled] = useState(false);
  const [breakoutState, setBreakoutState] = useState<BreakoutSessionStateDTO | null>(null);
  const [activeBreakoutRoomId, setActiveBreakoutRoomId] = useState<string | null>(null);
  const [activeBreakoutRoomName, setActiveBreakoutRoomName] = useState<string | null>(null);
  const [switchingRoomLabel, setSwitchingRoomLabel] = useState<string | null>(null);
  const [lastBreakoutBroadcast, setLastBreakoutBroadcast] = useState<BreakoutBroadcastDTO | null>(
    null,
  );
  const [pendingBreakoutInvite, setPendingBreakoutInvite] = useState<{
    targetRoomId: string;
    targetRoomName: string;
  } | null>(null);
  const [incomingHelpAlert, setIncomingHelpAlert] = useState<BreakoutHelpRequestDTO | null>(null);
  const [dismissedHelpIds, setDismissedHelpIds] = useState<string[]>([]);
  const [breakoutRoomChatMessages, setBreakoutRoomChatMessages] = useState<
    BreakoutRoomChatMessage[]
  >([]);
  const [chatModalTab, setChatModalTab] = useState<"room" | "main">("room");
  const [breakoutChatUnread, setBreakoutChatUnread] = useState(0);
  const [mainChatUnread, setMainChatUnread] = useState(0);

  const leavingRef = useRef(false);
  const externalReconnectAttemptRef = useRef(0);
  const externalReconnectInFlightRef = useRef(false);
  const activeLkKeyRef = useRef(0);
  const externalReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const switchingRoomRef = useRef(false);
  const switchingRoomFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const roomSwitchPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const breakoutStateRef = useRef(breakoutState);
  breakoutStateRef.current = breakoutState;
  const activeBreakoutRoomIdRef = useRef<string | null>(null);
  const dismissedBroadcastIdRef = useRef<string | null>(null);
  const dismissedHelpIdsRef = useRef<string[]>([]);
  dismissedHelpIdsRef.current = dismissedHelpIds;
  const sendBreakoutChatRef = useRef<((text: string) => Promise<void>) | null>(null);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = activeModal === "chat";
  const chatModalTabRef = useRef(chatModalTab);
  chatModalTabRef.current = chatModalTab;
  const recordingActiveRef = useRef(recordingActive);
  recordingActiveRef.current = recordingActive;
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;
  const agentVoiceMutedRef = useRef(agentVoiceMuted);
  agentVoiceMutedRef.current = agentVoiceMuted;
  const mobileAudioPlayerRef = useRef<MobileAgentAudioPlayer | null>(null);
  const mobileBargeInTrackerRef = useRef(new MobileFloorBargeInTracker());
  const lastMobileFloorKeyRef = useRef("");
  const bargeInSentDuringSpeechRef = useRef(false);
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const onCallEndedRemotelyRef = useRef(onCallEndedRemotely);
  onCallEndedRemotelyRef.current = onCallEndedRemotely;
  const startedAtRef = useRef(Date.now());
  const activeAgentRef = useRef(activeAgent);
  activeAgentRef.current = activeAgent;

  const isHost = Boolean(callState.session.meeting.isOrganizer || currentUserRole === "admin");
  const canManageAgent = isHost || (currentUserRole !== "guest" && Boolean(callState.directCallId));
  const myMeetingParticipant = useMemo(
    () => meetingParticipants.find((m) => m.userId === currentUserId),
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

  useEffect(() => {
    setMeetingTitle(callState.session.meeting.title);
    setRecordingActive(Boolean(callState.session.meeting.activeRecordingId));
    setRecordingMode(callState.session.meeting.activeRecordingMode ?? null);
    setRecordingLayout(callState.session.meeting.activeRecordingLayout ?? null);
    if (callState.session.meeting.participants)
      setMeetingParticipants(callState.session.meeting.participants);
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

  const finishCallRemotely = useCallback((msg = "Встреча завершена.") => {
    leavingRef.current = true;
    if (externalReconnectTimerRef.current) {
      clearTimeout(externalReconnectTimerRef.current);
      externalReconnectTimerRef.current = null;
    }
    setLkReconnectingExternal(false);
    if (onCallEndedRemotelyRef.current) onCallEndedRemotelyRef.current(msg);
    else onLeaveRef.current();
  }, []);

  const switchLiveKitRoom = useCallback(
    async (targetRoomId: string | null, targetRoomName?: string) => {
      if (leavingRef.current) return;
      const run = async () => {
        if (leavingRef.current || activeBreakoutRoomIdRef.current === targetRoomId) return;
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
          if (switchingRoomFallbackTimerRef.current)
            clearTimeout(switchingRoomFallbackTimerRef.current);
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
      const curId = activeBreakoutRoomIdRef.current;
      if (curId !== null) {
        if (!sess || (sess.status !== "open" && sess.status !== "closing")) {
          if (!switchingRoomRef.current) void switchLiveKitRoom(null, "Общий зал");
        } else {
          const curRoom = sess.rooms.find((r) => r.id === curId);
          if (!curRoom && !switchingRoomRef.current) void switchLiveKitRoom(null, "Общий зал");
          else if (curRoom) setActiveBreakoutRoomName(curRoom.name);
        }
      }
      if (!sess || (sess.status !== "open" && sess.status !== "closing")) {
        setPendingBreakoutInvite(null);
        setIncomingHelpAlert(null);
      } else if (sess.lastBroadcast && dismissedBroadcastIdRef.current !== sess.lastBroadcast.id) {
        setLastBreakoutBroadcast((prev) =>
          prev?.id === sess.lastBroadcast?.id ? prev : sess.lastBroadcast,
        );
      }
    } catch {
      /* transient */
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
    setBreakoutRoomChatMessages((prev) =>
      prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-199), msg],
    );
    if (!(chatOpenRef.current && chatModalTabRef.current === "room"))
      setBreakoutChatUnread((c) => c + 1);
  }, []);

  useEffect(() => {
    if (activeBreakoutRoomId !== null) setChatModalTab("room");
    else {
      setChatModalTab("main");
      setBreakoutChatUnread(0);
    }
  }, [activeBreakoutRoomId]);

  useEffect(() => {
    if (activeModal === "chat" && chatModalTab === "room") setBreakoutChatUnread(0);
    if (activeModal === "chat" && (activeBreakoutRoomId === null || chatModalTab === "main"))
      setMainChatUnread(0);
  }, [activeModal, chatModalTab, activeBreakoutRoomId]);

  const handleStartRecording = useCallback(
    async (mode: "audio_video" | "audio_only", layout?: "smart" | "speaker") => {
      if (recordingBusy) return;
      setRecordingBusy(true);
      openOnlyModal(null);
      try {
        const effectiveLayout = layout ?? callState.session.meeting.recordingLayout ?? "smart";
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
    [
      callSessionId,
      callState.session.meeting.recordingLayout,
      openOnlyModal,
      recordingBusy,
      serverUrl,
      token,
    ],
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
    [callSessionId, openOnlyModal, recordingBusy, serverUrl, token],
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
  }, [callSessionId, openOnlyModal, recordingBusy, serverUrl, token]);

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
      const pMs = Date.parse(prev.updatedAt);
      const nMs = Date.parse(next.updatedAt);
      return Number.isFinite(pMs) && Number.isFinite(nMs) && nMs < pMs ? prev : next;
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
      .finally(() => setInsightsLoading(false));
  }, [callSessionId, currentUserRole, mergeInsightsIfNewer, serverUrl, token]);

  const refreshInvites = useCallback(() => {
    void mobileApi
      .listCallInvites(serverUrl, token, callSessionId)
      .then((res) => setCallInvites(res.invites))
      .catch(() => {});
  }, [callSessionId, serverUrl, token]);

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
    refreshInvites();
  }, [refreshBreakouts, refreshInsights, refreshInvites, refreshTranscript, serverUrl, token]);

  useEffect(() => {
    if (!socket) return;
    return attachMobileAppStateRecovery(socket, () => {
      void refreshBreakouts();
    });
  }, [socket, refreshBreakouts]);

  useEffect(() => {
    if (!socket || !canManageBreakouts) return;
    const joinHost = () => {
      socket.emit("meeting:join_host", callSessionId);
    };
    if (socket.connected) joinHost();
    socket.on("connect", joinHost);
    return () => {
      socket.off("connect", joinHost);
      socket.emit("meeting:leave_host", callSessionId);
    };
  }, [socket, callSessionId, canManageBreakouts]);

  useEffect(() => {
    if (activeModal === "plushkin") refreshInsights();
  }, [activeModal, refreshInsights]);
  useEffect(() => {
    if (activeModal === "breakouts") void refreshBreakouts();
  }, [activeModal, refreshBreakouts]);

  useEffect(() => {
    if (!socket) return;
    let speechBannerTimer: ReturnType<typeof setTimeout> | null = null;
    let toolProgressClearTimer: ReturnType<typeof setTimeout> | null = null;
    let needsResync = false;
    const player = new MobileAgentAudioPlayer();
    player.setMuted(agentVoiceMutedRef.current);
    mobileAudioPlayerRef.current = player;
    const leaveRoom = joinMobileConversationRoom(socket, conversationId);

    const onDisconnect = () => {
      needsResync = true;
    };
    const onConnect = () => {
      socket.emit("call:join", callSessionId);
      if (needsResync) {
        needsResync = false;
        refreshTranscript();
        refreshInsights();
        refreshInvites();
      }
      void refreshBreakouts();
    };
    if (socket.connected) socket.emit("call:join", callSessionId);

    const unbindSocket = bindMobileSocketEvents(socket, {
      disconnect: onDisconnect,
      connect: onConnect,
      "meeting:agent_status": (ev) => {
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
          } else if (ev.status !== "speaking") bargeInSentDuringSpeechRef.current = false;
          setActiveAgent({
            sessionId: ev.sessionId,
            agentId: ev.agentId,
            displayName: ev.displayName,
            mode: ev.mode,
            status: ev.status,
            detail: ev.detail ?? null,
          });
        }
      },
      "meeting:transcript_segment": (seg) => {
        if (seg.meetingId === callSessionId)
          setTranscriptSegments((prev) =>
            prev.some((s) => s.id === seg.id) ? prev : [...prev.slice(-149), seg],
          );
      },
      "meeting:agent_heartbeat": (hb) => {
        if (hb.meetingId === callSessionId) setLatestHeartbeat(hb);
      },
      "meeting:agent_tool_log": (log) => {
        if (log.meetingId === callSessionId)
          setToolLogs((prev) => [log, ...prev.filter((l) => l.id !== log.id)].slice(0, 30));
      },
      "meeting:agent_insights": (ev) => {
        if (ev.meetingId === callSessionId) mergeInsightsIfNewer(ev.insights);
      },
      "meeting:agent_tool_progress": (ev) => {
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
      },
      "meeting:agent_speech": (sp) => {
        if (sp.meetingId !== callSessionId || activeBreakoutRoomIdRef.current !== null) return;
        bargeInSentDuringSpeechRef.current = false;
        player.play(sp);
        setLastSpeechBanner(sp);
        if (speechBannerTimer) clearTimeout(speechBannerTimer);
        speechBannerTimer = setTimeout(() => {
          speechBannerTimer = null;
          setLastSpeechBanner((cur) => (cur?.speechId === sp.speechId ? null : cur));
        }, 7000);
      },
      "meeting:agent_speech_cancel": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        bargeInSentDuringSpeechRef.current = false;
        player.stop();
        if (speechBannerTimer) {
          clearTimeout(speechBannerTimer);
          speechBannerTimer = null;
        }
        setLastSpeechBanner(null);
      },
      "meeting:recording": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        const wasActive = recordingActiveRef.current;
        const active = ev.status === "active";
        setRecordingActive(active);
        setRecordingMode(active ? (ev.mode ?? "audio_video") : null);
        setRecordingLayout(
          active && (ev.mode ?? "audio_video") === "audio_video" ? (ev.layout ?? "smart") : null,
        );
        if (active && !wasActive)
          onShowToastRef.current?.({
            title: ev.mode === "audio_only" ? "Запись аудио начата" : "Запись встречи начата",
            kind: "info",
          });
        else if (!active && wasActive)
          onShowToastRef.current?.({ title: "Запись встречи остановлена", kind: "info" });
        if (active && activeModalRef.current === "recording") openOnlyModal(null);
      },
      "meeting:room_updated": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        if (ev.title) setMeetingTitle(ev.title);
        if (typeof ev.breakoutRoomsEnabled === "boolean")
          setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
        if (ev.status === "ended") finishCallRemotely("Встреча завершена.");
      },
      "meeting:participants_updated": (ev) => {
        if (ev.meetingId === callSessionId) setMeetingParticipants(ev.participants);
      },
      "meeting:breakout_state": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
        const myId = myBreakoutIdentityRef.current;
        const myPart = ev.session?.participants.find((part) => part.identity === myId);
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
          if (activeBreakoutRoomIdRef.current !== null && !switchingRoomRef.current)
            void switchLiveKitRoom(null, "Общий зал");
        } else if (activeBreakoutRoomIdRef.current !== null) {
          const curRoom = ev.session.rooms.find((r) => r.id === activeBreakoutRoomIdRef.current);
          if (!curRoom && !switchingRoomRef.current) void switchLiveKitRoom(null, "Общий зал");
          else if (curRoom) setActiveBreakoutRoomName(curRoom.name);
        }
      },
      "meeting:breakout_move": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        const d = resolveBreakoutMoveAction({
          moves: ev.moves,
          autoMove: ev.autoMove,
          reason: ev.reason,
          myIdentity: myBreakoutIdentityRef.current,
          activeBreakoutRoomId: activeBreakoutRoomIdRef.current,
        });
        if (d.action === "switch") void switchLiveKitRoom(d.targetRoomId, d.targetRoomName);
        else if (d.action === "prompt")
          setPendingBreakoutInvite({
            targetRoomId: d.targetRoomId,
            targetRoomName: d.targetRoomName,
          });
      },
      "meeting:breakout_broadcast": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        if (dismissedBroadcastIdRef.current !== ev.broadcast.id)
          setLastBreakoutBroadcast(ev.broadcast);
        setBreakoutState((prev) =>
          prev?.session
            ? { ...prev, session: { ...prev.session, lastBroadcast: ev.broadcast } }
            : prev,
        );
      },
      "meeting:breakout_help_requested": (ev) => {
        if (
          ev.meetingId === callSessionId &&
          canManageBreakoutsRef.current &&
          !dismissedHelpIdsRef.current.includes(ev.request.id)
        ) {
          setIncomingHelpAlert(ev.request);
        }
      },
      "meeting:breakout_help_resolved": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        setIncomingHelpAlert((prev) =>
          prev && (prev.id === ev.requestId || prev.roomId === ev.roomId) ? null : prev,
        );
        setBreakoutState((prev) =>
          prev?.session
            ? {
                ...prev,
                session: {
                  ...prev.session,
                  helpRequests: prev.session.helpRequests.filter((h) => h.id !== ev.requestId),
                },
              }
            : prev,
        );
      },
      "meeting:lobby_request": (req) => {
        if (req.meetingId === callSessionId && canManageBreakoutsRef.current) {
          onShowToastRef.current?.({
            title: "Запрос на вход в лобби",
            body: `${req.displayName} ожидает допуска во встречу`,
            kind: "warning",
          });
        }
      },
      "message:new": (msg) => {
        if (
          msg.conversationId !== conversationId ||
          (msg.senderId && msg.senderId === currentUserId) ||
          msg.threadRootId != null
        )
          return;
        if (
          !(
            chatOpenRef.current &&
            (activeBreakoutRoomIdRef.current === null || chatModalTabRef.current === "main")
          )
        )
          setMainChatUnread((c) => c + 1);
      },
      "call:invite_updated": (payload) => {
        if (payload.callSessionId !== callSessionId) return;
        const u = payload.invite;
        let statusChanged = false;
        setCallInvites((prev) => {
          const existing = prev.find((i) => i.id === u.id);
          if (!existing || existing.status !== u.status) statusChanged = true;
          return existing ? prev.map((i) => (i.id === u.id ? u : i)) : [u, ...prev];
        });
        if (statusChanged && u.inviterId === currentUserId) {
          if (u.status === "accepted")
            onShowToastRef.current?.({
              title: "Приглашение принято",
              body: `${u.inviteeName} подключается к созвону`,
              kind: "success",
            });
          else if (u.status === "declined")
            onShowToastRef.current?.({
              title: "Приглашение отклонено",
              body: `${u.inviteeName} отклонил(а) вызов`,
              kind: "warning",
            });
          else if (u.status === "missed")
            onShowToastRef.current?.({
              title: "Нет ответа",
              body: `${u.inviteeName} не ответил(а) на приглашение`,
              kind: "warning",
            });
        }
      },
    });
    return () => {
      if (speechBannerTimer) clearTimeout(speechBannerTimer);
      if (toolProgressClearTimer) clearTimeout(toolProgressClearTimer);
      player.stop();
      mobileAudioPlayerRef.current = null;
      leaveRoom();
      unbindSocket();
      socket.emit("call:leave", callSessionId);
    };
  }, [
    callSessionId,
    conversationId,
    currentUserId,
    finishCallRemotely,
    mergeInsightsIfNewer,
    openOnlyModal,
    refreshBreakouts,
    refreshInsights,
    refreshInvites,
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
      if (res.utterance)
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === res.utterance!.id)
            ? prev
            : [...prev.slice(-149), res.utterance!],
        );
    },
    [callSessionId, serverUrl, token],
  );

  const handleRequestCatchUp = useCallback(
    async (sinceMinutes?: number) => {
      if (catchUpLoading) return;
      setCatchUpError(null);
      setCatchUpLoading(true);
      try {
        setCatchUp(
          await mobileApi.requestPlushkinCatchUp(serverUrl, token, callSessionId, sinceMinutes),
        );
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
        mergeInsightsIfNewer(
          (
            await mobileApi.toggleMeetingActionItem(
              serverUrl,
              token,
              callSessionId,
              item.id,
              nextStatus,
            )
          ).insights,
        );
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
        mergeInsightsIfNewer(
          (await mobileApi.createJiraFromActionItem(serverUrl, token, callSessionId, item.id))
            .insights,
        );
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
      if (res.utterance)
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === res.utterance!.id)
            ? prev
            : [...prev.slice(-149), res.utterance!],
        );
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
          ttsEngine: engine as TtsEngine,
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

  useEffect(() => {
    if (activeModal !== "invite") {
      wasInviteOpenRef.current = false;
      return;
    }
    const isInitial = !wasInviteOpenRef.current;
    wasInviteOpenRef.current = true;
    if (isInitial) refreshInvites();
    let active = true;
    setInviteLoading(true);
    const allowGuests = Boolean(callState.session.meeting.allowExternalGuests);
    const timer = setTimeout(
      () => {
        mobileApi
          .listUsers(serverUrl, token, inviteQuery.trim() || undefined)
          .then((res) => {
            if (active)
              setInviteUsers(
                res.users.filter(
                  (u) =>
                    u.id !== currentUserId &&
                    u.role !== "ai_agent" &&
                    (allowGuests || u.role !== "guest"),
                ),
              );
          })
          .catch(() => {})
          .finally(() => {
            if (active) setInviteLoading(false);
          });
      },
      isInitial ? 0 : 300,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    activeModal,
    inviteQuery,
    serverUrl,
    token,
    currentUserId,
    refreshInvites,
    callState.session.meeting.allowExternalGuests,
  ]);

  const handleCallColleague = useCallback(
    async (targetUserId: string) => {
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
            for (const inv of res.invites) byId.set(inv.id, inv);
            return Array.from(byId.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          });
        }
      } catch (err) {
        Alert.alert(
          "Приглашение в созвон",
          err instanceof Error ? err.message : "Не удалось позвонить участнику",
        );
      }
    },
    [callSessionId, serverUrl, token],
  );

  const handleCancelInvite = useCallback(
    async (inviteId: string) => {
      try {
        const res = await mobileApi.cancelCallInvite(serverUrl, token, callSessionId, inviteId);
        setCallInvites((prev) =>
          prev.map((i) => (i.id === inviteId ? (res.invite ?? { ...i, status: "cancelled" }) : i)),
        );
      } catch (err) {
        Alert.alert(
          "Приглашение в созвон",
          err instanceof Error ? err.message : "Не удалось отменить вызов",
        );
      }
    },
    [callSessionId, serverUrl, token],
  );

  const triggerExternalReconnect = useCallback(
    async (manual = false) => {
      if (leavingRef.current || (externalReconnectInFlightRef.current && !manual)) return;
      if (externalReconnectTimerRef.current) {
        clearTimeout(externalReconnectTimerRef.current);
        externalReconnectTimerRef.current = null;
      }
      if (manual) externalReconnectAttemptRef.current = 0;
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
              const n = k + 1;
              activeLkKeyRef.current = n;
              return n;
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
            } else throw boErr;
          }
        }
        if (callState.directCallId) {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, callState.directCallId);
          if (leavingRef.current) return;
          if (res.status === "ended") {
            setLkErrorBanner(null);
            finishCallRemotely("Встреча завершена.");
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
          const n = k + 1;
          activeLkKeyRef.current = n;
          return n;
        });
      } catch (err) {
        if (leavingRef.current) return;
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 409 || status === 410) {
          setLkErrorBanner(null);
          finishCallRemotely("Встреча завершена.");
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
    [
      breakoutAuthToken,
      callSessionId,
      callState.directCallId,
      finishCallRemotely,
      serverUrl,
      token,
    ],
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
      if (
        leavingRef.current ||
        lkReconnectKey !== activeLkKeyRef.current ||
        switchingRoomRef.current
      )
        return;
      if (
        activeBreakoutRoomIdRef.current !== null &&
        (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED)
      ) {
        void switchLiveKitRoom(null, "Общий зал");
        return;
      }
      const c = classifyMobileDisconnectReason(reason, leavingRef.current);
      if (c.fatal) {
        setLkErrorBanner(c.message);
        finishCallRemotely(c.message ?? undefined);
        return;
      }
      void triggerExternalReconnect(false);
    },
    [finishCallRemotely, lkReconnectKey, switchLiveKitRoom, triggerExternalReconnect],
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
    if (activeBreakoutRoomIdRef.current === null) {
      handleLeaveExplicit();
      return;
    }
    const canReturn = canParticipantEnterRoom({
      canManage: canManageBreakoutsRef.current,
      session: breakoutStateRef.current?.session ?? null,
      myAssignedRoomId: breakoutStateRef.current?.myAssignedRoomId ?? null,
      targetRoomId: null,
    });
    Alert.alert(
      "Выход из зала",
      canReturn
        ? "Вы находитесь в сессионном зале. Вернуться в общий зал или покинуть встречу?"
        : "Организатор отключил возврат в общий зал. Вы можете покинуть встречу.",
      [
        ...(canReturn
          ? [
              {
                text: "Вернуться в общий зал",
                onPress: () => void switchLiveKitRoom(null, "Общий зал"),
              },
            ]
          : []),
        { text: "Покинуть встречу", style: "destructive" as const, onPress: handleLeaveExplicit },
        { text: "Отмена", style: "cancel" as const },
      ],
    );
  }, [handleLeaveExplicit, switchLiveKitRoom]);

  const ringingInvites = useMemo(
    () => callInvites.filter((i) => i.status === "ringing"),
    [callInvites],
  );
  const latestInviteByUser = useMemo(() => {
    const map = new Map<string, CallInviteDTO>();
    for (const inv of callInvites) {
      const existing = map.get(inv.inviteeId);
      if (!existing || inv.createdAt > existing.createdAt) map.set(inv.inviteeId, inv);
    }
    return map;
  }, [callInvites]);
  const activeParticipantSet = useMemo(
    () => new Set(participantIdentities),
    [participantIdentities],
  );
  const nonAgentIdentities = useMemo(
    () => participantIdentities.filter((id) => !id.startsWith("agent:")),
    [participantIdentities],
  );
  const liveParticipantCount = Math.max(1, nonAgentIdentities.length);
  const liveNonManagerCount = useMemo(() => {
    if (nonAgentIdentities.length === 0) return canManageBreakouts ? 0 : 1;
    return nonAgentIdentities.filter((id) => {
      if (id === myBreakoutIdentity && canManageBreakouts) return false;
      const uid = extractUserIdFromIdentity(id);
      if (!uid) return true;
      if (callState.session.meeting.createdById && uid === callState.session.meeting.createdById)
        return false;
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

  const cleanupTimers = useCallback(() => {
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
  }, []);

  return {
    callSessionId,
    breakoutAuthToken,
    isHost,
    canManageAgent,
    isMeetingModerator,
    canModerateMeeting,
    canManageBreakouts,
    myBreakoutIdentity,
    livekitUrl,
    livekitToken,
    lkReconnectKey,
    lkReconnectingExternal,
    lkErrorBanner,
    startedAtRef,
    switchingRoomRef,
    activeModal,
    openOnlyModal,
    meetingTitle,
    meetingParticipants,
    setMeetingParticipants,
    setParticipantIdentities,
    recordingActive,
    recordingMode,
    recordingLayout,
    recordingBusy,
    inviteQuery,
    setInviteQuery,
    inviteUsers,
    inviteLoading,
    ringingInvites,
    latestInviteByUser,
    activeParticipantSet,
    agents,
    activeAgent,
    agentBusy,
    transcriptSegments,
    latestHeartbeat,
    toolLogs,
    insights,
    talkTime,
    insightsLoading,
    toolProgress,
    catchUp,
    catchUpLoading,
    catchUpError,
    togglingActionItemId,
    creatingJiraItemId,
    insightsActionError,
    lastSpeechBanner,
    agentVoiceMuted,
    setAgentVoiceMuted,
    serverSttAvailable,
    plushkinTtsEngine,
    plushkinTtsVoice,
    plushkinVoiceChanging,
    breakoutRoomsEnabled,
    setBreakoutRoomsEnabled,
    togglingBreakoutsEnabled,
    breakoutState,
    setBreakoutState,
    activeBreakoutRoomId,
    activeBreakoutRoomName,
    switchingRoomLabel,
    lastBreakoutBroadcast,
    setLastBreakoutBroadcast,
    dismissedBroadcastIdRef,
    pendingBreakoutInvite,
    setPendingBreakoutInvite,
    incomingHelpAlert,
    breakoutRoomChatMessages,
    chatModalTab,
    setChatModalTab,
    breakoutChatUnread,
    mainChatUnread,
    sendBreakoutChatRef,
    liveParticipantCount,
    liveNonManagerCount,
    switchLiveKitRoom,
    refreshBreakouts,
    handleToggleBreakoutRoomsEnabled,
    handleRequestBreakoutHelpFromRoom,
    handleHideHelpAlert,
    handleResolveHelpAlert,
    handleReceiveBreakoutChat,
    handleStartRecording,
    handleSwitchRecordingLayout,
    handleStopRecording,
    refreshInsights,
    refreshInvites,
    handleFloorUpdate,
    handleInviteAgent,
    handleSwitchAgentMode,
    handleDisconnectAgent,
    handleStopAgentSpeech,
    handleSendMobileUtterance,
    handleRequestCatchUp,
    handleToggleActionItem,
    handleCreateJiraFromActionItem,
    handleSendMobileAudioChunk,
    handleChangePlushkinVoice,
    handleCallColleague,
    handleCancelInvite,
    triggerExternalReconnect,
    handleRoomConnected,
    handleRoomDisconnected,
    handlePressHangup,
    cleanupTimers,
  };
}
