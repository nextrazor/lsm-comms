import type { PublicUser } from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, isLobbyWaitingResponse } from "../api";
import type { IncomingCallPayload } from "../components/IncomingCallModal";
import { getDesktopBridge } from "../lib/desktopBridge";
import {
  clearActiveCallRecovery,
  loadActiveCallRecovery,
  loadSavedMediaConfig,
  mergeRecoveredCallMediaConfig,
  type PreJoinMediaConfig,
  saveActiveCallRecovery,
  saveMediaConfig,
} from "../lib/mediaPrefs";
import { playToneProfile } from "../lib/soundEffects";
import { setWebAutoUpdaterBusy } from "../lib/webAutoUpdater";
import { useDualCalls } from "./useDualCalls";
import type { ActiveCallState } from "./useMeetingsDomain";

export interface LobbyWaitingState {
  requestId: string;
  waitingToken: string;
  meeting: { id: string; title: string; inviteSlug: string };
  mediaConfig: PreJoinMediaConfig;
}

export function useDirectCalls(opts: {
  token: string | null;
  user: PublicUser | null;
  guestSlug: string | null;
  activeCall: ActiveCallState | null;
  setActiveCall: Dispatch<SetStateAction<ActiveCallState | null>>;
  isCallMinimized: boolean;
  setIsCallMinimized: Dispatch<SetStateAction<boolean>>;
  setActiveBreakoutRoomName: Dispatch<SetStateAction<string | null>>;
  setPreJoinMeeting?: (v: null) => void;
  clearPreJoinRef?: MutableRefObject<(() => void) | null>;
  setGuestError: Dispatch<SetStateAction<string | null>>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  onNotify?: (t: { tone: "info" | "success" | "warning"; title: string; message: string }) => void;
}) {
  const {
    token,
    user,
    guestSlug,
    activeCall,
    setActiveCall,
    isCallMinimized,
    setIsCallMinimized,
    setActiveBreakoutRoomName,
    setPreJoinMeeting,
    clearPreJoinRef,
    setGuestError,
    setWorkspaceError,
    onNotify,
  } = opts;

  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [callBusy, setCallBusy] = useState(false);
  const [startingCall, setStartingCall] = useState(false);
  const [joiningGuest, setJoiningGuest] = useState(false);
  const [lobbyWaiting, setLobbyWaiting] = useState<LobbyWaitingState | null>(null);
  const [lobbyRejectedReason, setLobbyRejectedReason] = useState<string | null>(null);

  const activeCallRef = useRef(activeCall);
  const incomingCallRef = useRef(incomingCall);
  incomingCallRef.current = incomingCall;
  const dual = useDualCalls({
    token,
    activeCall,
    activeCallRef,
    setActiveCall,
    incomingCallRef,
    setIncomingCall,
    setIsCallMinimized,
    setActiveBreakoutRoomName,
    setPreJoinMeeting,
    clearPreJoinRef,
    setWorkspaceError,
    onNotify,
  });
  const isCallMinimizedRef = useRef(isCallMinimized);
  useEffect(() => {
    isCallMinimizedRef.current = isCallMinimized;
  }, [isCallMinimized]);

  useEffect(() => {
    activeCallRef.current = activeCall;
    if (!activeCall) {
      setIsCallMinimized(false);
      return;
    }
    if (activeCall.directCallId)
      saveActiveCallRecovery({
        kind: "direct_call",
        callId: activeCall.directCallId,
        meetingId: activeCall.session.meeting.id,
        mediaConfig: activeCall.mediaConfig,
      });
    else if (activeCall.session.participant.isExternal)
      saveActiveCallRecovery({
        kind: "guest_meeting",
        meetingId: activeCall.session.meeting.id,
        guestChatToken: activeCall.session.chatToken,
        mediaConfig: activeCall.mediaConfig,
      });
    else
      saveActiveCallRecovery({
        kind: "meeting",
        meetingId: activeCall.session.meeting.id,
        mediaConfig: activeCall.mediaConfig,
      });
  }, [activeCall, setIsCallMinimized]);

  const callRecoveryAttemptedRef = useRef(false);
  useEffect(() => {
    if (callRecoveryAttemptedRef.current || activeCallRef.current) return;
    const saved = loadActiveCallRecovery();
    if (!saved) {
      callRecoveryAttemptedRef.current = true;
      return;
    }
    if (saved.kind === "guest_meeting") {
      if (!saved.guestChatToken) {
        clearActiveCallRecovery();
        callRecoveryAttemptedRef.current = true;
        return;
      }
      callRecoveryAttemptedRef.current = true;
      void api
        .rejoinMeetingAsGuest(saved.guestChatToken, saved.meetingId, { timeoutMs: 10_000 })
        .then((session) => {
          if (!activeCallRef.current)
            setActiveCall({
              session,
              mediaConfig: mergeRecoveredCallMediaConfig(saved.mediaConfig),
            });
        })
        .catch(() => clearActiveCallRecovery());
      return;
    }
    if (!token || !user) return;
    callRecoveryAttemptedRef.current = true;
    if (saved.kind === "direct_call" && saved.callId) {
      const callId = saved.callId;
      void api
        .rejoinDirectCall(token, callId, { timeoutMs: 10_000 })
        .then((res) => {
          if (!activeCallRef.current)
            setActiveCall({
              session: res.session,
              mediaConfig: mergeRecoveredCallMediaConfig(saved.mediaConfig),
              directCallId: callId,
              directCallRinging: res.status === "ringing",
            });
        })
        .catch(() => clearActiveCallRecovery());
    } else if (saved.kind === "meeting") {
      void api
        .joinMeeting(token, saved.meetingId, { timeoutMs: 10_000 })
        .then((session) => {
          if (!activeCallRef.current)
            setActiveCall({
              session,
              mediaConfig: mergeRecoveredCallMediaConfig(saved.mediaConfig),
            });
        })
        .catch(() => clearActiveCallRecovery());
    }
  }, [token, user, setActiveCall]);

  const isInCall = Boolean(activeCall || dual.heldCall);
  const isCallBusy = Boolean(activeCall || dual.heldCall || lobbyWaiting || incomingCall);
  useEffect(() => {
    if (!isInCall) setActiveBreakoutRoomName(null);
  }, [isInCall, setActiveBreakoutRoomName]);

  useEffect(() => {
    setWebAutoUpdaterBusy(isCallBusy);
    getDesktopBridge()?.setCallActive?.(isCallBusy);
    return () => {
      if (isCallBusy) {
        setWebAutoUpdaterBusy(false);
        getDesktopBridge()?.setCallActive?.(false);
      }
    };
  }, [isCallBusy]);

  const hadIncomingCallRef = useRef(false);
  useEffect(() => {
    const hasIncoming = Boolean(incomingCall);
    if (hadIncomingCallRef.current && !hasIncoming) getDesktopBridge()?.dismissIncomingCall?.();
    hadIncomingCallRef.current = hasIncoming;
  }, [incomingCall]);

  useEffect(() => {
    if (!lobbyWaiting) return;
    let active = true;
    let resolved = false;
    let cleanupSocket: (() => void) | null = null;
    const pollStatus = async () => {
      if (resolved || document.hidden) return;
      try {
        const res = await api.getLobbyStatus(
          lobbyWaiting.meeting.inviteSlug,
          lobbyWaiting.requestId,
          lobbyWaiting.waitingToken,
        );
        if (!active || resolved) return;
        if (res.status === "admitted") {
          resolved = true;
          setActiveCall({ session: res.session, mediaConfig: lobbyWaiting.mediaConfig });
          setLobbyWaiting(null);
          setLobbyRejectedReason(null);
        } else if (res.status === "rejected") {
          resolved = true;
          setLobbyRejectedReason(res.reason || "Организатор отклонил ваш запрос на вход.");
          setLobbyWaiting(null);
        }
      } catch {
        /* ignore */
      }
    };
    void import("../lib/socketResilience").then(
      ({ attachSocketLifecycleRecovery, createResilientSocket }) => {
        if (!active || resolved) return;
        const socket = createResilientSocket({
          lobbyRequestId: lobbyWaiting.requestId,
          waitingToken: lobbyWaiting.waitingToken,
        });
        socket.on("lobby:admitted", (session) => {
          if (active && !resolved) {
            resolved = true;
            setActiveCall({ session, mediaConfig: lobbyWaiting.mediaConfig });
            setLobbyWaiting(null);
            setLobbyRejectedReason(null);
          }
        });
        socket.on("lobby:rejected", (p) => {
          if (active && !resolved) {
            resolved = true;
            setLobbyRejectedReason(p.reason || "Организатор отклонил ваш запрос на вход.");
            setLobbyWaiting(null);
          }
        });
        socket.on("connect", () => void pollStatus());
        const intervalId = window.setInterval(() => {
          if (!socket.connected) void pollStatus();
        }, 2500);
        const detachLifecycle = attachSocketLifecycleRecovery(socket, () => void pollStatus());
        cleanupSocket = () => {
          detachLifecycle();
          window.clearInterval(intervalId);
          socket.disconnect();
        };
      },
    );
    return () => {
      active = false;
      cleanupSocket?.();
    };
  }, [lobbyWaiting, setActiveCall]);

  const handleGuestPreJoinJoin = useCallback(
    async (mediaConfig: PreJoinMediaConfig, guestDisplayName?: string) => {
      const trimmed = guestDisplayName?.trim() ?? "";
      if (!guestSlug || !trimmed) return;
      setJoiningGuest(true);
      setGuestError(null);
      setLobbyRejectedReason(null);
      try {
        saveMediaConfig(mediaConfig);
        const res = await api.joinMeetingAsGuest(guestSlug, trimmed);
        if (isLobbyWaitingResponse(res))
          setLobbyWaiting({
            requestId: res.requestId,
            waitingToken: res.waitingToken,
            meeting: res.meeting,
            mediaConfig,
          });
        else setActiveCall({ session: res, mediaConfig });
      } catch (err) {
        setGuestError(err instanceof Error ? err.message : "Не удалось войти во встречу");
        throw err;
      } finally {
        setJoiningGuest(false);
      }
    },
    [guestSlug, setActiveCall, setGuestError],
  );

  const ringingCallId = activeCall?.directCallRinging
    ? (activeCall.directCallId ?? "direct")
    : null;
  useEffect(() => {
    if (!ringingCallId) return;
    const playIfEnabled = () => {
      try {
        if (localStorage.getItem("lsm_comms_sound_enabled") !== "false") {
          playToneProfile("ringback");
        }
      } catch {
        playToneProfile("ringback");
      }
    };
    playIfEnabled();
    const timer = window.setInterval(playIfEnabled, 3500);
    return () => window.clearInterval(timer);
  }, [ringingCallId]);

  const handleStartDirectCall = useCallback(
    async (conversationId: string) => {
      if (!token || startingCall) return;
      if (activeCall && dual.heldCallRef.current) {
        setWorkspaceError(
          "Уже открыты 2 одновременных звонка. Завершите или объедините один из них.",
        );
        return;
      }
      setStartingCall(true);
      setWorkspaceError(null);
      try {
        const res = await api.startDirectCall(token, conversationId, true);
        const nextCall: ActiveCallState = {
          session: res.session,
          mediaConfig: loadSavedMediaConfig(),
          directCallId: res.call.callId,
          directCallRinging: res.call.status === "ringing",
        };
        if (activeCallRef.current) dual.openAsSecondCall(nextCall);
        else setActiveCall(nextCall);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось начать звонок");
      } finally {
        setStartingCall(false);
      }
    },
    [token, startingCall, activeCall, dual, setActiveCall, setWorkspaceError],
  );

  /** Group video chats are drop-in rooms: they open `MeetingRoom` directly and never ring members. */
  const runGroupVideoChat = useCallback(
    async (conversationId: string, mode: "start" | "join", withVideo: boolean) => {
      if (!token || startingCall) return;
      if (activeCallRef.current) {
        setWorkspaceError("Сначала завершите текущий созвон, чтобы подключиться к видеочату.");
        return;
      }
      setStartingCall(true);
      setWorkspaceError(null);
      try {
        const res =
          mode === "start"
            ? await api.startGroupVideoChat(token, conversationId, { withVideo })
            : await api.joinGroupVideoChat(token, conversationId);
        // Starting or joining honours the running chat's mode: never force camera on in audio-only.
        const videoEnabled = withVideo && res.videoChat.withVideo;
        setActiveCall({
          session: res.session,
          mediaConfig: { ...loadSavedMediaConfig(), videoEnabled },
          directCallId: res.videoChat.callSessionId,
          directCallRinging: false,
        });
      } catch (err) {
        const fallback =
          mode === "start" ? "Не удалось начать видеочат" : "Не удалось подключиться к видеочату";
        setWorkspaceError(err instanceof Error ? err.message : fallback);
      } finally {
        setStartingCall(false);
      }
    },
    [token, startingCall, setActiveCall, setWorkspaceError],
  );
  const handleStartGroupVideoChat = useCallback(
    (conversationId: string, withVideo = true) =>
      runGroupVideoChat(conversationId, "start", withVideo),
    [runGroupVideoChat],
  );
  const handleJoinGroupVideoChat = useCallback(
    (conversationId: string, withVideo = true) =>
      runGroupVideoChat(conversationId, "join", withVideo),
    [runGroupVideoChat],
  );
  const handleEndGroupVideoChat = useCallback(
    async (conversationId: string) => {
      if (!token) return;
      try {
        await api.endGroupVideoChat(token, conversationId);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось завершить видеочат");
      }
    },
    [token, setWorkspaceError],
  );

  const handleLeaveActiveCallForSwitch = useCallback(async () => {
    const prev = activeCallRef.current;
    if (!prev) return;
    clearActiveCallRecovery();
    setIsCallMinimized(false);
    setActiveBreakoutRoomName(null);
    setActiveCall(null);
    activeCallRef.current = null;
    if (prev.directCallId && token) await api.endCall(token, prev.directCallId).catch(() => {});
    await new Promise((resolve) => window.setTimeout(resolve, 120));
  }, [token, setIsCallMinimized, setActiveBreakoutRoomName, setActiveCall]);

  const handleAcceptCallById = useCallback(
    async (callId: string, withVideoHint?: boolean, callKindHint?: "direct_call" | "meeting") => {
      if (!token || callBusy) return;
      setCallBusy(true);
      setWorkspaceError(null);
      try {
        if (
          activeCallRef.current &&
          activeCallRef.current.session.meeting.id !== callId &&
          activeCallRef.current.directCallId !== callId
        ) {
          await handleLeaveActiveCallForSwitch();
        }
        const res = await api.acceptCall(token, callId);
        const savedMedia = loadSavedMediaConfig();
        const resolvedVideo =
          withVideoHint ??
          (incomingCallRef.current?.callId === callId
            ? incomingCallRef.current.withVideo
            : savedMedia.videoEnabled);
        const isDirectCall = res.callKind !== "meeting" && callKindHint !== "meeting";
        setPreJoinMeeting?.(null);
        clearPreJoinRef?.current?.();
        setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
        getDesktopBridge()?.dismissIncomingCall?.();
        setActiveCall({
          session: res.session,
          mediaConfig: { ...savedMedia, videoEnabled: resolvedVideo },
          directCallId: isDirectCall ? callId : undefined,
          directCallRinging: false,
        });
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось принять звонок");
        setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
      } finally {
        setCallBusy(false);
      }
    },
    [
      token,
      callBusy,
      handleLeaveActiveCallForSwitch,
      setPreJoinMeeting,
      clearPreJoinRef,
      setActiveCall,
      setWorkspaceError,
    ],
  );

  const handleDeclineCallById = useCallback(
    async (callId: string) => {
      if (!token || callBusy) return;
      setCallBusy(true);
      try {
        await api.declineCall(token, callId).catch(() => {});
        setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
        getDesktopBridge()?.dismissIncomingCall?.();
      } finally {
        setCallBusy(false);
      }
    },
    [token, callBusy],
  );

  const handleAcceptIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    await handleAcceptCallById(incomingCall.callId, incomingCall.withVideo, incomingCall.callKind);
  }, [incomingCall, handleAcceptCallById]);

  const handleAcceptIncomingAsSecondCall = useCallback(async () => {
    if (!incomingCall || callBusy) return;
    setCallBusy(true);
    try {
      await dual.handleAcceptAsSecondCallById(
        incomingCall.callId,
        incomingCall.withVideo,
        incomingCall.callKind,
      );
    } finally {
      setCallBusy(false);
    }
  }, [incomingCall, callBusy, dual]);

  const handleDeclineIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    await handleDeclineCallById(incomingCall.callId);
  }, [incomingCall, handleDeclineCallById]);

  const resetDirectCallsState = useCallback(() => {
    clearActiveCallRecovery();
    setActiveCall(null);
    dual.resetDualCallsState();
    setIncomingCall(null);
  }, [dual, setActiveCall]);

  return {
    incomingCall,
    setIncomingCall,
    incomingCallRef,
    heldCall: dual.heldCall,
    heldCallRef: dual.heldCallRef,
    setHeldCall: dual.setHeldCall,
    mergeBusy: dual.mergeBusy,
    targetMergeTitle: dual.targetMergeTitle,
    callBusy,
    startingCall,
    joiningGuest,
    lobbyWaiting,
    setLobbyWaiting,
    lobbyRejectedReason,
    activeCallRef,
    isCallMinimizedRef,
    handleGuestPreJoinJoin,
    handleStartDirectCall,
    handleStartGroupVideoChat,
    handleJoinGroupVideoChat,
    handleEndGroupVideoChat,
    handleAcceptCallById,
    handleDeclineCallById,
    handleAcceptIncomingCall,
    handleAcceptIncomingAsSecondCall,
    handleDeclineIncomingCall,
    handleSwapCalls: dual.handleSwapCalls,
    handleEndHeldCall: dual.handleEndHeldCall,
    handleLeaveCurrentCall: dual.handleLeaveCurrentCall,
    handleMergeCalls: dual.handleMergeCalls,
    handleCallMergedEvent: dual.handleCallMergedEvent,
    handleHeldCallEndedRemotely: dual.handleHeldCallEndedRemotely,
    resetDirectCallsState,
  };
}
