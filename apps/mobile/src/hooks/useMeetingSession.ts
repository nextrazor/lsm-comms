import { DEFAULT_MIC_HOTKEYS, type MicHotkeysConfig } from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import {
  addBoundedSetEntry,
  CLOWN_EMOJI,
  CLOWN_MASK_DURATION_MS,
  evaluateClownEasterEgg,
} from "../components/MeetingSubModals";
import {
  bindMobileSocketEvents,
  joinMobileConversationRoom,
  type MobileSocket,
  retainMobileRoom,
} from "../socket";
import { getMicHotkeysConfig } from "../storage";
import type { ActiveCallState, MeetingParticipantDTO, UserRole } from "../types";
import { useMeetingBreakouts } from "./useMeetingBreakouts";
import { useMeetingModeration } from "./useMeetingModeration";
import { useMeetingPlushkin } from "./useMeetingPlushkin";
import { useMeetingReconnect } from "./useMeetingReconnect";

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

export interface FloatingReactionItem {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
  createdAt: number;
}

function extractUserIdFromIdentity(identity: string): string | null {
  return identity.startsWith("user:") ? identity.slice(5) : null;
}

export function useMeetingSession(p: {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  callState: ActiveCallState;
  socket: MobileSocket | null;
  onLeave: () => void;
  onCallEndedRemotely?: (reasonMessage?: string) => void;
  onShowToast?: (toast: MeetingToastInput) => void;
}) {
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

  const [activeModal, setActiveModal] = useState<MeetingModalType | null>(null);
  const activeModalRef = useRef<MeetingModalType | null>(null);
  activeModalRef.current = activeModal;
  const modalSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [meetingTitle, setMeetingTitle] = useState(callState.session.meeting.title);
  const [meetingParticipants, setMeetingParticipants] = useState<MeetingParticipantDTO[]>(
    callState.session.meeting.participants ?? [],
  );
  const [participantIdentities, setParticipantIdentities] = useState<string[]>([]);
  const [hotkeysConfig, setHotkeysConfig] = useState<MicHotkeysConfig>({ ...DEFAULT_MIC_HOTKEYS });
  const [chatModalTab, setChatModalTab] = useState<"main" | "room">("main");
  const [mainChatUnread, setMainChatUnread] = useState(0);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = activeModal === "chat";
  const chatModalTabRef = useRef(chatModalTab);
  chatModalTabRef.current = chatModalTab;
  const sendBreakoutChatRef = useRef<((text: string) => Promise<void>) | null>(null);

  const [floatingReactions, setFloatingReactions] = useState<FloatingReactionItem[]>([]);
  const [recentReactions, setRecentReactions] = useState<Record<string, string>>({});
  const [raisedHands, setRaisedHands] = useState<Record<string, boolean>>({});
  const [clownTarget, setClownTarget] = useState<{ identity: string; name: string } | null>(null);
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const clownVotesRef = useRef<Map<string, number>>(new Map());
  const reactionTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const tileReactionTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const clownClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startedAtRef = useRef(Date.now());
  const leavingRef = useRef(false);
  const switchingRoomRef = useRef(false);
  const activeLkKeyRef = useRef(0);
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const onCallEndedRemotelyRef = useRef(onCallEndedRemotely);
  onCallEndedRemotelyRef.current = onCallEndedRemotely;
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const isHost = Boolean(callState.session.meeting.isOrganizer || currentUserRole === "admin");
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
  const canManageBreakouts = Boolean(
    canModerateMeeting || callState.session.meeting.isOrganizer || currentUserRole === "admin",
  );
  const canManageBreakoutsRef = useRef(canManageBreakouts);
  canManageBreakoutsRef.current = canManageBreakouts;
  const canModerateRef = useRef(canModerateMeeting);
  canModerateRef.current = canModerateMeeting;
  const canManageAgent = isHost || isMeetingModerator || canModerateMeeting;
  const myIdentityFallback = callState.session.participant.identity;
  const myBreakoutIdentityRef = useRef(myIdentityFallback);

  const openOnlyModal = useCallback((next: MeetingModalType | null) => {
    if (modalSwitchTimerRef.current) clearTimeout(modalSwitchTimerRef.current);
    modalSwitchTimerRef.current = null;
    if (next === null) return setActiveModal(null);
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

  const credsCallbackRef = useRef<
    (next: { url: string; token: string; reconnectKey: number; clearError?: boolean }) => void
  >(() => {});

  const handleRoomCredentialsReady = useCallback(
    (next: { url: string; token: string; reconnectKey: number; clearError?: boolean }) => {
      credsCallbackRef.current(next);
    },
    [],
  );

  const breakouts = useMeetingBreakouts({
    serverUrl,
    breakoutAuthToken,
    callSessionId,
    initialBreakoutsEnabled: callState.session.meeting.breakoutRoomsEnabled !== false,
    canManageBreakoutsRef,
    myBreakoutIdentityRef,
    leavingRef,
    activeLkKeyRef,
    switchingRoomRef,
    chatOpenRef,
    chatModalTabRef,
    onRoomCredentialsReady: handleRoomCredentialsReady,
  });

  const {
    activeBreakoutRoomIdRef,
    clearBreakoutTimers,
    setActiveBreakoutRoomId,
    setActiveBreakoutRoomName,
    setBreakoutChatUnread,
    setBreakoutRoomChatMessages,
  } = breakouts;

  const handleClearBreakoutsToMain = useCallback(() => {
    activeBreakoutRoomIdRef.current = null;
    setActiveBreakoutRoomId(null);
    setActiveBreakoutRoomName(null);
    setBreakoutRoomChatMessages([]);
    setBreakoutChatUnread(0);
  }, [
    activeBreakoutRoomIdRef,
    setActiveBreakoutRoomId,
    setActiveBreakoutRoomName,
    setBreakoutChatUnread,
    setBreakoutRoomChatMessages,
  ]);

  const handleBreakoutRoomSynced = useCallback(
    (roomId: string | null, roomName: string | null) => {
      activeBreakoutRoomIdRef.current = roomId;
      setActiveBreakoutRoomId(roomId);
      setActiveBreakoutRoomName(roomName);
    },
    [activeBreakoutRoomIdRef, setActiveBreakoutRoomId, setActiveBreakoutRoomName],
  );

  const finishCallRemotely = useCallback((msg = "Встреча завершена.") => {
    leavingRef.current = true;
    if (onCallEndedRemotelyRef.current) onCallEndedRemotelyRef.current(msg);
    else onLeaveRef.current();
  }, []);

  const reconnect = useMeetingReconnect({
    serverUrl,
    token,
    breakoutAuthToken,
    callSessionId,
    directCallId: callState.directCallId,
    initialLivekitUrl: callState.session.livekit.url,
    initialLivekitToken: callState.session.livekit.token,
    canManageBreakoutsRef,
    activeBreakoutRoomIdRef: breakouts.activeBreakoutRoomIdRef,
    breakoutStateRef: breakouts.breakoutStateRef,
    leavingRef,
    switchingRoomRef,
    activeLkKeyRef,
    onClearBreakoutsToMain: handleClearBreakoutsToMain,
    onBreakoutRoomSynced: handleBreakoutRoomSynced,
    onClearBreakoutTimers: clearBreakoutTimers,
    onSwitchingRoomLabel: breakouts.setSwitchingRoomLabel,
    onSwitchLiveKitRoom: breakouts.switchLiveKitRoom,
    onFinishCallRemotely: finishCallRemotely,
    onLeaveExplicitRef: onLeaveRef,
  });

  credsCallbackRef.current = ({ url, token: nextTok, reconnectKey, clearError }) => {
    reconnect.applyNewCredentials(url, nextTok, Boolean(clearError), false);
    reconnect.setLkReconnectKey(reconnectKey);
  };

  const moderation = useMeetingModeration({
    serverUrl,
    token,
    currentUserId,
    callSessionId,
    allowExternalGuests: Boolean(callState.session.meeting.allowExternalGuests),
    initialLobbyEnabled: Boolean(callState.session.meeting.lobbyEnabled),
    initialRecordingId: callState.session.meeting.activeRecordingId ?? null,
    initialRecordingMode: callState.session.meeting.activeRecordingMode ?? null,
    initialRecordingLayout: callState.session.meeting.activeRecordingLayout ?? null,
    defaultRecordingLayout: callState.session.meeting.recordingLayout ?? "smart",
    activeModal,
    activeModalRef,
    canModerateRef,
    openOnlyModal,
    onShowToastRef,
  });

  const plushkin = useMeetingPlushkin({
    serverUrl,
    token,
    callSessionId,
    currentUserRole,
    initialActiveAgent: callState.session.meeting.activeAgentSession ?? null,
    activeBreakoutRoomIdRef: breakouts.activeBreakoutRoomIdRef,
  });

  const myBreakoutIdentity = breakouts.breakoutState?.myIdentity || myIdentityFallback;
  myBreakoutIdentityRef.current = myBreakoutIdentity;

  useEffect(() => {
    void getMicHotkeysConfig().then(setHotkeysConfig);
  }, []);

  useEffect(() => {
    setMeetingTitle(callState.session.meeting.title);
    if (callState.session.meeting.participants)
      setMeetingParticipants(callState.session.meeting.participants);
  }, [callState.session.meeting.participants, callState.session.meeting.title]);

  useEffect(() => {
    if (breakouts.activeBreakoutRoomId !== null) setChatModalTab("room");
    else {
      setChatModalTab("main");
      breakouts.setBreakoutChatUnread(0);
    }
  }, [breakouts.activeBreakoutRoomId, breakouts.setBreakoutChatUnread]);

  useEffect(() => {
    if (activeModal === "chat" && chatModalTab === "room") breakouts.setBreakoutChatUnread(0);
    if (
      activeModal === "chat" &&
      (breakouts.activeBreakoutRoomId === null || chatModalTab === "main")
    ) {
      setMainChatUnread(0);
    }
  }, [activeModal, breakouts.activeBreakoutRoomId, breakouts.setBreakoutChatUnread, chatModalTab]);

  useEffect(() => {
    plushkin.refreshPlushkinCatalog();
    plushkin.refreshTranscript();
    plushkin.refreshInsights();
    void breakouts.refreshBreakouts();
    moderation.refreshInvites();
    moderation.refreshLobbyRequests();
  }, [
    breakouts.refreshBreakouts,
    moderation.refreshInvites,
    moderation.refreshLobbyRequests,
    plushkin.refreshInsights,
    plushkin.refreshPlushkinCatalog,
    plushkin.refreshTranscript,
  ]);

  useEffect(() => {
    if (!socket || !canManageBreakouts) return;
    return retainMobileRoom(socket, "meeting:join_host", "meeting:leave_host", callSessionId);
  }, [socket, callSessionId, canManageBreakouts]);

  useEffect(() => {
    if (activeModal === "plushkin") plushkin.refreshInsights();
    if (activeModal === "breakouts") void breakouts.refreshBreakouts();
    if (activeModal === "participants") moderation.refreshLobbyRequests();
  }, [
    activeModal,
    breakouts.refreshBreakouts,
    moderation.refreshLobbyRequests,
    plushkin.refreshInsights,
  ]);

  useEffect(() => {
    if (!socket) return;
    let needsResync = false;
    const stopAudioPlayer = plushkin.createAudioPlayerSession();
    const leaveConv = joinMobileConversationRoom(socket, conversationId);
    const leaveCall = retainMobileRoom(socket, "call:join", "call:leave", callSessionId);

    const unbindSocket = bindMobileSocketEvents(socket, {
      disconnect: () => {
        needsResync = true;
      },
      connect: () => {
        if (needsResync) {
          needsResync = false;
          plushkin.refreshTranscript();
          plushkin.refreshInsights();
          moderation.refreshInvites();
          moderation.refreshLobbyRequests();
        }
        void breakouts.refreshBreakouts();
      },
      "meeting:agent_status": plushkin.onSocketAgentStatus,
      "meeting:transcript_segment": plushkin.onSocketTranscriptSegment,
      "meeting:agent_heartbeat": (hb) => {
        if (hb.meetingId === callSessionId) plushkin.setLatestHeartbeat(hb);
      },
      "meeting:agent_tool_log": (log) => {
        if (log.meetingId === callSessionId) {
          plushkin.setToolLogs((prev) =>
            [log, ...prev.filter((l) => l.id !== log.id)].slice(0, 30),
          );
        }
      },
      "meeting:agent_insights": (ev) => {
        if (ev.meetingId === callSessionId) plushkin.mergeInsightsIfNewer(ev.insights);
      },
      "meeting:agent_tool_progress": plushkin.onSocketToolProgress,
      "meeting:agent_speech": plushkin.onSocketAgentSpeech,
      "meeting:agent_speech_cancel": plushkin.onSocketAgentSpeechCancel,
      "meeting:recording": moderation.onSocketRecording,
      "meeting:room_updated": (ev) => {
        if (ev.meetingId !== callSessionId) return;
        if (ev.title) setMeetingTitle(ev.title);
        if (typeof ev.lobbyEnabled === "boolean") moderation.setLobbyEnabled(ev.lobbyEnabled);
        if (typeof ev.breakoutRoomsEnabled === "boolean") {
          breakouts.setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
        }
        if (ev.status === "ended") finishCallRemotely("Встреча завершена.");
      },
      "meeting:participants_updated": (ev) => {
        if (ev.meetingId === callSessionId) setMeetingParticipants(ev.participants);
      },
      "meeting:breakout_state": breakouts.onSocketBreakoutState,
      "meeting:breakout_move": breakouts.onSocketBreakoutMove,
      "meeting:breakout_broadcast": breakouts.onSocketBreakoutBroadcast,
      "meeting:breakout_help_requested": breakouts.onSocketBreakoutHelpRequested,
      "meeting:breakout_help_resolved": breakouts.onSocketBreakoutHelpResolved,
      "meeting:lobby_request": moderation.onSocketLobbyRequest,
      "meeting:lobby_resolved": moderation.onSocketLobbyResolved,
      "call:invite_updated": moderation.onSocketInviteUpdated,
      "message:new": (msg) => {
        if (
          msg.conversationId !== conversationId ||
          msg.senderId === currentUserId ||
          msg.threadRootId != null
        ) {
          return;
        }
        if (
          !(
            chatOpenRef.current &&
            (breakouts.activeBreakoutRoomIdRef.current === null ||
              chatModalTabRef.current === "main")
          )
        ) {
          setMainChatUnread((c) => c + 1);
        }
      },
    });

    return () => {
      stopAudioPlayer();
      leaveConv();
      leaveCall();
      unbindSocket();
    };
  }, [
    breakouts.activeBreakoutRoomIdRef,
    breakouts.onSocketBreakoutBroadcast,
    breakouts.onSocketBreakoutHelpRequested,
    breakouts.onSocketBreakoutHelpResolved,
    breakouts.onSocketBreakoutMove,
    breakouts.onSocketBreakoutState,
    breakouts.refreshBreakouts,
    breakouts.setBreakoutRoomsEnabled,
    callSessionId,
    conversationId,
    currentUserId,
    finishCallRemotely,
    moderation.onSocketInviteUpdated,
    moderation.onSocketLobbyRequest,
    moderation.onSocketLobbyResolved,
    moderation.onSocketRecording,
    moderation.refreshInvites,
    moderation.refreshLobbyRequests,
    moderation.setLobbyEnabled,
    plushkin.createAudioPlayerSession,
    plushkin.mergeInsightsIfNewer,
    plushkin.onSocketAgentSpeech,
    plushkin.onSocketAgentSpeechCancel,
    plushkin.onSocketAgentStatus,
    plushkin.onSocketToolProgress,
    plushkin.onSocketTranscriptSegment,
    plushkin.refreshInsights,
    plushkin.refreshTranscript,
    plushkin.setLatestHeartbeat,
    plushkin.setToolLogs,
    socket,
  ]);

  const handleIncomingReaction = useCallback(
    (params: { id: string; emoji: string; senderIdentity: string; senderName: string }) => {
      const { id, emoji, senderIdentity, senderName } = params;
      if (!id || !emoji || !addBoundedSetEntry(seenReactionIdsRef.current, id, 500)) return;
      const now = Date.now();
      setFloatingReactions((prev) => [
        ...prev.slice(-24),
        { id, emoji, senderName, leftPercent: 14 + Math.random() * 72, createdAt: now },
      ]);
      const ft = setTimeout(() => {
        reactionTimersRef.current.delete(ft);
        setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
      }, 3400);
      reactionTimersRef.current.add(ft);
      setRecentReactions((prev) => ({ ...prev, [senderIdentity]: emoji }));
      const prevTile = tileReactionTimersRef.current.get(senderIdentity);
      if (prevTile) clearTimeout(prevTile);
      const tt = setTimeout(() => {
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
          participantIdentities,
          clownVotes: clownVotesRef.current,
          now,
        });
        if (eva.triggered) {
          setClownTarget({ identity: eva.targetIdentity, name: eva.targetIdentity });
          if (clownClearTimerRef.current) clearTimeout(clownClearTimerRef.current);
          clownClearTimerRef.current = setTimeout(() => {
            setClownTarget(null);
            clownClearTimerRef.current = null;
          }, CLOWN_MASK_DURATION_MS);
          onShowToastRef.current?.({ title: "Маска дня активна!", kind: "info" });
        }
      }
    },
    [participantIdentities],
  );

  const handleIncomingHand = useCallback(
    (senderIdentity: string, senderName: string, raised: boolean) => {
      setRaisedHands((prev) => ({ ...prev, [senderIdentity]: raised }));
      if (raised) onShowToastRef.current?.({ title: `${senderName} поднял(а) руку`, kind: "info" });
    },
    [],
  );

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
      if (callState.session.meeting.createdById === uid) return false;
      const mp = meetingParticipants.find((m) => m.userId === uid);
      return mp?.role !== "organizer" && mp?.role !== "moderator";
    }).length;
  }, [
    canManageBreakouts,
    callState.session.meeting.createdById,
    meetingParticipants,
    myBreakoutIdentity,
    nonAgentIdentities,
  ]);

  const { clearReconnectTimer } = reconnect;
  const cleanupTimers = useCallback(() => {
    leavingRef.current = true;
    clearReconnectTimer();
    if (modalSwitchTimerRef.current) clearTimeout(modalSwitchTimerRef.current);
    if (clownClearTimerRef.current) clearTimeout(clownClearTimerRef.current);
    for (const t of reactionTimersRef.current) clearTimeout(t);
    for (const t of tileReactionTimersRef.current.values()) clearTimeout(t);
    reactionTimersRef.current.clear();
    tileReactionTimersRef.current.clear();
    clearBreakoutTimers();
  }, [clearBreakoutTimers, clearReconnectTimer]);

  return {
    callSessionId,
    breakoutAuthToken,
    isHost,
    canManageAgent,
    isMeetingModerator,
    canModerateMeeting,
    canManageBreakouts,
    myBreakoutIdentity,
    ...reconnect,
    startedAtRef,
    switchingRoomRef,
    activeModal,
    openOnlyModal,
    meetingTitle,
    meetingParticipants,
    setMeetingParticipants,
    setParticipantIdentities,
    hotkeysConfig,
    ...moderation,
    ...plushkin,
    ...breakouts,
    activeParticipantSet,
    chatModalTab,
    setChatModalTab,
    mainChatUnread,
    sendBreakoutChatRef,
    floatingReactions,
    recentReactions,
    raisedHands,
    clownTarget,
    handleIncomingReaction,
    handleIncomingHand,
    liveParticipantCount,
    liveNonManagerCount,
    cleanupTimers,
  };
}
