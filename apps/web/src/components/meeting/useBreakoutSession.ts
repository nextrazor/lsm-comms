import type {
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutSessionPublicDTO,
  CreateBreakoutSessionInput,
  JoinMeetingResponse,
  ServerToClientEvents,
  UpdateBreakoutOptionsInput,
} from "@lsm/shared/client";
import { ConnectionState, type Room } from "livekit-client";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import type { AgentAudioPlayer } from "../../lib/agentAudioPlayer";
import { getBreakoutDisplayTitle, resolveBreakoutMoveAction } from "../../lib/breakoutRooms";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { MOBILE_CONNECT_OPTIONS, withTimeout } from "../../lib/livekitResilience";
import type { PushToastFn, ReconnectPhase } from "./meetingTypes";

interface UseBreakoutParams {
  session: JoinMeetingResponse;
  liveSessionRef: MutableRefObject<JoinMeetingResponse>;
  userToken: string | null;
  canModerateMeeting: boolean;
  canModerateMeetingRef: MutableRefObject<boolean>;
  room: Room;
  unmountedRef: MutableRefObject<boolean>;
  leavingRef: MutableRefObject<boolean>;
  switchingRoomRef: MutableRefObject<boolean>;
  suppressNextMicRestoredToastRef: MutableRefObject<boolean>;
  fatalDisconnectRef: MutableRefObject<boolean>;
  duplicateIdentityRef: MutableRefObject<boolean>;
  outerAttemptRef: MutableRefObject<number>;
  activeLivekitCredentialsRef: MutableRefObject<{ url: string; token: string } | null>;
  audioPlayerRef: MutableRefObject<AgentAudioPlayer | null>;
  clearOuterReconnectTimer: () => void;
  scheduleOuterReconnect: (delayOverrideMs?: number) => void;
  setReconnectPhase: (phase: ReconnectPhase) => void;
  setReconnectAttempt: (attempt: number) => void;
  setReconnectMessage: (msg: string | null) => void;
  setActionError: (msg: string | null) => void;
  pushToast: PushToastFn;
  onBreakoutRoomChange?: (roomName: string | null) => void;
  meetingTitle: string;
}

function updateHelpRequestState(
  prev: BreakoutSessionPublicDTO | null,
  roomId: string,
  mapRequests: (requests: BreakoutHelpRequestDTO[]) => BreakoutHelpRequestDTO[],
): BreakoutSessionPublicDTO | null {
  if (!prev) return prev;
  const nextHelp = mapRequests(prev.helpRequests);
  return {
    ...prev,
    helpRequests: nextHelp,
    rooms: prev.rooms.map((r) =>
      r.id === roomId
        ? {
            ...r,
            openHelpRequestCount: nextHelp.filter((h) => h.roomId === r.id && h.status === "open")
              .length,
          }
        : r,
    ),
  };
}

export function useBreakoutSession(p: UseBreakoutParams) {
  const {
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
    audioPlayerRef,
    clearOuterReconnectTimer,
    scheduleOuterReconnect,
    setReconnectPhase,
    setReconnectAttempt,
    setReconnectMessage,
    setActionError,
    pushToast,
    meetingTitle,
  } = p;
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(() =>
    Boolean(session.meeting.breakoutRoomsEnabled),
  );
  const [breakoutSession, setBreakoutSession] = useState<BreakoutSessionPublicDTO | null>(null);
  const breakoutSessionRef = useRef(breakoutSession);
  breakoutSessionRef.current = breakoutSession;
  const [activeBreakoutRoomId, setActiveBreakoutRoomId] = useState<string | null>(null);
  const activeBreakoutRoomIdRef = useRef<string | null>(activeBreakoutRoomId);
  activeBreakoutRoomIdRef.current = activeBreakoutRoomId;
  const [activeBreakoutRoomName, setActiveBreakoutRoomName] = useState<string | null>(null);
  const [switchingRoomLabel, setSwitchingRoomLabel] = useState<string | null>(null);
  const [breakoutBusyAction, setBreakoutBusyAction] = useState<string | null>(null);
  const [joiningBreakoutRoomId, setJoiningBreakoutRoomId] = useState<string | null>(null);
  const [pendingBreakoutInvite, setPendingBreakoutInvite] = useState<{
    roomId: string;
    roomName: string;
  } | null>(null);
  const [broadcastBanner, setBroadcastBanner] = useState<BreakoutBroadcastDTO | null>(null);
  const [dismissedHelpIds, setDismissedHelpIds] = useState<Set<string>>(() => new Set());
  const [roomSwitchSeq, setRoomSwitchSeq] = useState(0);
  const roomSwitchPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const onBreakoutRoomChangeRef = useRef(p.onBreakoutRoomChange);
  onBreakoutRoomChangeRef.current = p.onBreakoutRoomChange;

  useEffect(() => {
    setBreakoutRoomsEnabled(Boolean(session.meeting.breakoutRoomsEnabled));
  }, [session.meeting.breakoutRoomsEnabled]);
  useEffect(() => {
    onBreakoutRoomChangeRef.current?.(activeBreakoutRoomName);
    if (!activeBreakoutRoomName) return;
    const prev = document.title;
    document.title = getBreakoutDisplayTitle(meetingTitle, activeBreakoutRoomName);
    return () => {
      document.title = prev || "LSM.Comms";
    };
  }, [activeBreakoutRoomName, meetingTitle]);
  useEffect(() => () => onBreakoutRoomChangeRef.current?.(null), []);

  const switchLiveKitRoom = useCallback(
    (
      targetRoomId: string | null,
      opts?: { label?: string; toastMessage?: string },
    ): Promise<void> => {
      const nextTask = roomSwitchPromiseRef.current
        .catch(() => {})
        .then(async () => {
          if (unmountedRef.current || leavingRef.current) return;
          if (
            activeBreakoutRoomIdRef.current === targetRoomId &&
            room.state === ConnectionState.Connected
          )
            return;
          switchingRoomRef.current = true;
          setSwitchingRoomLabel(
            opts?.label ??
              (targetRoomId
                ? (breakoutSessionRef.current?.rooms.find((r) => r.id === targetRoomId)?.name ??
                  "Сессионный зал")
                : "Общий зал"),
          );
          clearOuterReconnectTimer();
          fatalDisconnectRef.current = false;
          duplicateIdentityRef.current = false;
          outerAttemptRef.current = 0;
          try {
            if (targetRoomId !== null) audioPlayerRef.current?.stop();
            if (room.localParticipant.isScreenShareEnabled)
              await withTimeout(
                room.localParticipant.setScreenShareEnabled(false),
                5_000,
                "breakout-stop-share",
              ).catch(() => {});
            const joined = await api.joinBreakoutRoom(
              liveSessionRef.current.chatToken,
              session.meeting.id,
              targetRoomId,
            );
            if (unmountedRef.current || leavingRef.current) return;
            activeBreakoutRoomIdRef.current = joined.roomId;
            setActiveBreakoutRoomId(joined.roomId);
            setActiveBreakoutRoomName(joined.isMainRoom ? null : joined.roomName);
            activeLivekitCredentialsRef.current = {
              url: joined.livekit.url,
              token: joined.livekit.token,
            };
            setPendingBreakoutInvite(null);
            if (room.state !== ConnectionState.Disconnected)
              await withTimeout(room.disconnect(true), 5_000, "breakout-disconnect").catch(
                () => {},
              );
            if (unmountedRef.current || leavingRef.current) return;
            setRoomSwitchSeq((n) => n + 1);
            suppressNextMicRestoredToastRef.current = true;
            await withTimeout(
              room.connect(joined.livekit.url, joined.livekit.token, MOBILE_CONNECT_OPTIONS),
              25_000,
              "breakout-connect",
            );
            if (unmountedRef.current || leavingRef.current) {
              void room.disconnect().catch(() => {});
              return;
            }
            setReconnectPhase("connected");
            setReconnectAttempt(0);
            setReconnectMessage(null);
            setActionError(null);
            pushToast({
              message:
                opts?.toastMessage ??
                (joined.isMainRoom
                  ? "Вы вернулись в общий зал"
                  : `Вы перешли в «${joined.roomName}»`),
              tone: "info",
              icon: "join",
            });
          } catch (err) {
            switchingRoomRef.current = false;
            if (!unmountedRef.current) {
              setSwitchingRoomLabel(null);
              setActionError(err instanceof Error ? err.message : "Не удалось переключить зал");
            }
            if (
              !unmountedRef.current &&
              !leavingRef.current &&
              room.state === ConnectionState.Disconnected
            )
              scheduleOuterReconnect(800);
          } finally {
            switchingRoomRef.current = false;
            if (!unmountedRef.current) setSwitchingRoomLabel(null);
          }
        });
      roomSwitchPromiseRef.current = nextTask;
      return nextTask;
    },
    [
      activeLivekitCredentialsRef,
      audioPlayerRef,
      clearOuterReconnectTimer,
      duplicateIdentityRef,
      fatalDisconnectRef,
      leavingRef,
      liveSessionRef,
      outerAttemptRef,
      pushToast,
      room,
      scheduleOuterReconnect,
      session.meeting.id,
      setActionError,
      setReconnectAttempt,
      setReconnectMessage,
      setReconnectPhase,
      suppressNextMicRestoredToastRef,
      switchingRoomRef,
      unmountedRef,
    ],
  );

  const switchLiveKitRoomRef = useRef(switchLiveKitRoom);
  switchLiveKitRoomRef.current = switchLiveKitRoom;

  const syncClosedIfNeeded = useCallback((nextSession: BreakoutSessionPublicDTO | null) => {
    if (activeBreakoutRoomIdRef.current !== null && nextSession) {
      const cur = nextSession.rooms.find((r) => r.id === activeBreakoutRoomIdRef.current);
      if (cur) setActiveBreakoutRoomName(cur.name);
    }
    if (
      (!nextSession || nextSession.status === "closed") &&
      activeBreakoutRoomIdRef.current !== null
    ) {
      setPendingBreakoutInvite(null);
      setBroadcastBanner(null);
      void switchLiveKitRoomRef.current(null, {
        label: "Общий зал",
        toastMessage: "Сессионные залы закрыты — вы в общем зале",
      });
    }
  }, []);

  const refreshBreakouts = useCallback(async () => {
    try {
      const res = await api.getBreakouts(session.chatToken, session.meeting.id);
      if (unmountedRef.current || leavingRef.current) return;
      setBreakoutRoomsEnabled(res.breakoutRoomsEnabled);
      setBreakoutSession(res.session);
      syncClosedIfNeeded(res.session);
    } catch {
      /* ignore */
    }
  }, [leavingRef, session.chatToken, session.meeting.id, syncClosedIfNeeded, unmountedRef]);

  const handleBreakoutState: ServerToClientEvents["meeting:breakout_state"] = useCallback(
    (ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      if (breakoutSessionRef.current?.status !== "closing" && ev.session?.status === "closing") {
        void getDesktopBridge()?.notifyBreakoutAlert?.({
          title: "Сессионные залы закрываются",
          body: `Возврат в общий зал через ${ev.session.countdownSeconds} сек`,
          urgent: false,
        });
      }
      setBreakoutRoomsEnabled(ev.breakoutRoomsEnabled);
      setBreakoutSession(ev.session);
      syncClosedIfNeeded(ev.session);
    },
    [session.meeting.id, syncClosedIfNeeded],
  );

  const handleBreakoutMove: ServerToClientEvents["meeting:breakout_move"] = useCallback(
    (ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      const res = resolveBreakoutMoveAction({
        moves: ev.moves,
        autoMove: ev.autoMove,
        reason: ev.reason,
        myIdentity: session.participant.identity,
        activeBreakoutRoomId: activeBreakoutRoomIdRef.current,
        canManage: canModerateMeetingRef.current,
      });
      if (res.action === "switch")
        void switchLiveKitRoomRef.current(res.targetRoomId, { label: res.targetRoomName });
      else if (res.action === "prompt")
        setPendingBreakoutInvite({ roomId: res.targetRoomId, roomName: res.targetRoomName });
    },
    [canModerateMeetingRef, session.meeting.id, session.participant.identity],
  );

  const handleBreakoutBroadcast: ServerToClientEvents["meeting:breakout_broadcast"] = useCallback(
    (ev) => {
      if (ev.meetingId !== session.meeting.id) return;
      setBroadcastBanner(ev.broadcast);
      void getDesktopBridge()?.notifyBreakoutAlert?.({
        title: `Объявление (${ev.broadcast.senderName})`,
        body: ev.broadcast.message,
      });
    },
    [session.meeting.id],
  );

  const handleBreakoutHelpRequested: ServerToClientEvents["meeting:breakout_help_requested"] =
    useCallback(
      (ev) => {
        if (ev.meetingId !== session.meeting.id) return;
        const req = ev.request;
        setBreakoutSession((prev) =>
          updateHelpRequestState(prev, req.roomId, (list) =>
            list.some((i) => i.id === req.id)
              ? list.map((i) => (i.id === req.id ? req : i))
              : [...list, req],
          ),
        );
        setDismissedHelpIds((prev) => {
          if (!prev.has(req.id)) return prev;
          const n = new Set(prev);
          n.delete(req.id);
          return n;
        });
        pushToast({
          message: `${req.requesterName} просит помощи в «${req.roomName}»`,
          tone: "warning",
          icon: "hand",
        });
        void getDesktopBridge()?.notifyBreakoutAlert?.({
          title: `Запрос помощи: ${req.roomName}`,
          body: `${req.requesterName} зовёт ведущего`,
          urgent: true,
        });
      },
      [pushToast, session.meeting.id],
    );

  const handleBreakoutHelpResolved: ServerToClientEvents["meeting:breakout_help_resolved"] =
    useCallback(
      (ev) => {
        if (ev.meetingId !== session.meeting.id) return;
        setBreakoutSession((prev) =>
          updateHelpRequestState(prev, ev.roomId, (list) =>
            list.map((i) => (i.id === ev.requestId ? { ...i, status: "resolved" as const } : i)),
          ),
        );
      },
      [session.meeting.id],
    );

  const authToken = userToken ?? session.chatToken;
  const runModSession = useCallback(
    async (fn: (tok: string) => Promise<{ session: BreakoutSessionPublicDTO | null }>) => {
      if (!authToken || !canModerateMeeting) return;
      setBreakoutSession((await fn(authToken)).session);
    },
    [authToken, canModerateMeeting],
  );

  const toggleBreakoutRooms = useCallback(async () => {
    if (!authToken || !canModerateMeeting || breakoutBusyAction) return;
    setBreakoutBusyAction("toggle-enabled");
    setActionError(null);
    try {
      const res = await api.setBreakoutRoomsEnabled(
        authToken,
        session.meeting.id,
        !breakoutRoomsEnabled,
      );
      setBreakoutRoomsEnabled(res.breakoutRoomsEnabled);
      setBreakoutSession(res.state.session);
      pushToast({
        message: res.breakoutRoomsEnabled
          ? "Сессионные залы включены"
          : "Сессионные залы выключены",
        tone: "info",
        icon: "join",
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Не удалось обновить настройку сессионных залов",
      );
    } finally {
      setBreakoutBusyAction(null);
    }
  }, [
    authToken,
    breakoutBusyAction,
    breakoutRoomsEnabled,
    canModerateMeeting,
    pushToast,
    session.meeting.id,
    setActionError,
  ]);

  const disableBreakoutRooms = useCallback(async () => {
    if (!authToken || !canModerateMeeting) return;
    const res = await api.setBreakoutRoomsEnabled(authToken, session.meeting.id, false);
    setBreakoutRoomsEnabled(res.breakoutRoomsEnabled);
    setBreakoutSession(res.state.session);
    pushToast({ message: "Сессионные залы выключены", tone: "info", icon: "join" });
  }, [authToken, canModerateMeeting, pushToast, session.meeting.id]);

  const createBreakoutSession = useCallback(
    async (input: CreateBreakoutSessionInput) => {
      if (!authToken || !canModerateMeeting) return;
      const res = await api.createBreakoutSession(authToken, session.meeting.id, input);
      setBreakoutRoomsEnabled(res.breakoutRoomsEnabled);
      setBreakoutSession(res.session);
    },
    [authToken, canModerateMeeting, session.meeting.id],
  );

  const renameBreakoutRoom = useCallback(
    async (roomId: string, name: string) => {
      await runModSession((tok) =>
        api.renameBreakoutRoom(tok, session.meeting.id, roomId, { name }),
      );
      if (activeBreakoutRoomIdRef.current === roomId) setActiveBreakoutRoomName(name);
    },
    [runModSession, session.meeting.id],
  );

  const closeBreakoutSession = useCallback(
    async (immediate = false) => {
      setActionError(null);
      try {
        await runModSession((tok) =>
          api.closeBreakoutSession(tok, session.meeting.id, { immediate }),
        );
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Не удалось закрыть сессионные залы");
        throw err;
      }
    },
    [runModSession, session.meeting.id, setActionError],
  );

  const joinBreakoutRoom = useCallback(
    async (roomId: string | null) => {
      setJoiningBreakoutRoomId(roomId);
      setActionError(null);
      try {
        await switchLiveKitRoom(roomId);
      } finally {
        setJoiningBreakoutRoomId((prev) => (prev === roomId ? null : prev));
      }
    },
    [setActionError, switchLiveKitRoom],
  );

  const broadcastBreakout = useCallback(
    async (message: string) => {
      if (!authToken || !canModerateMeeting) return;
      setBreakoutSession(
        (await api.broadcastBreakout(authToken, session.meeting.id, { message })).state.session,
      );
      pushToast({ message: "Объявление отправлено во все залы", tone: "info", icon: "join" });
    },
    [authToken, canModerateMeeting, pushToast, session.meeting.id],
  );

  const requestBreakoutHelp = useCallback(async () => {
    setActionError(null);
    try {
      const res = await api.requestBreakoutHelp(
        session.chatToken,
        session.meeting.id,
        activeBreakoutRoomIdRef.current ?? undefined,
      );
      setBreakoutSession((prev) =>
        updateHelpRequestState(prev, res.request.roomId, (list) =>
          list.some((i) => i.id === res.request.id)
            ? list.map((i) => (i.id === res.request.id ? res.request : i))
            : [...list, res.request],
        ),
      );
      pushToast({ message: "Запрос помощи отправлен ведущему", tone: "info", icon: "hand" });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Не удалось позвать ведущего");
      throw err;
    }
  }, [pushToast, session.chatToken, session.meeting.id, setActionError]);

  const resolveBreakoutHelp = useCallback(
    async (requestId: string) => {
      if (!authToken || !canModerateMeeting) return;
      const res = await api.resolveBreakoutHelp(authToken, session.meeting.id, requestId);
      setBreakoutSession((prev) =>
        updateHelpRequestState(prev, res.roomId, (list) =>
          list.map((i) => (i.id === requestId ? { ...i, status: "resolved" as const } : i)),
        ),
      );
      setDismissedHelpIds((prev) => {
        if (!prev.has(requestId)) return prev;
        const n = new Set(prev);
        n.delete(requestId);
        return n;
      });
    },
    [authToken, canModerateMeeting, session.meeting.id],
  );

  return {
    breakoutRoomsEnabled,
    setBreakoutRoomsEnabled,
    breakoutSession,
    activeBreakoutRoomId,
    setActiveBreakoutRoomId,
    activeBreakoutRoomIdRef,
    activeBreakoutRoomName,
    setActiveBreakoutRoomName,
    switchingRoomLabel,
    breakoutBusyAction,
    joiningBreakoutRoomId,
    pendingBreakoutInvite,
    setPendingBreakoutInvite,
    broadcastBanner,
    setBroadcastBanner,
    dismissedHelpIds,
    roomSwitchSeq,
    switchLiveKitRoom,
    switchLiveKitRoomRef,
    refreshBreakouts,
    handleBreakoutState,
    handleBreakoutMove,
    handleBreakoutBroadcast,
    handleBreakoutHelpRequested,
    handleBreakoutHelpResolved,
    toggleBreakoutRooms,
    disableBreakoutRooms,
    createBreakoutSession,
    renameBreakoutRoom,
    closeBreakoutSession,
    joinBreakoutRoom,
    broadcastBreakout,
    requestBreakoutHelp,
    resolveBreakoutHelp,
    updateBreakoutOptions: useCallback(
      (input: UpdateBreakoutOptionsInput) =>
        runModSession((t) => api.updateBreakoutOptions(t, session.meeting.id, input)),
      [runModSession, session.meeting.id],
    ),
    addBreakoutRoom: useCallback(
      (name?: string) =>
        runModSession((t) =>
          api.addBreakoutRoom(t, session.meeting.id, name ? { name } : undefined),
        ),
      [runModSession, session.meeting.id],
    ),
    deleteBreakoutRoom: useCallback(
      (roomId: string) =>
        runModSession((t) => api.deleteBreakoutRoom(t, session.meeting.id, roomId)),
      [runModSession, session.meeting.id],
    ),
    assignBreakoutParticipant: useCallback(
      (identity: string, roomId: string | null) =>
        runModSession((t) =>
          api.assignBreakoutParticipants(t, session.meeting.id, {
            assignments: [{ identity, roomId }],
          }),
        ),
      [runModSession, session.meeting.id],
    ),
    autoAssignBreakout: useCallback(
      (onlyUnassigned = false, includeManagers = false) =>
        runModSession((t) =>
          api.autoAssignBreakout(t, session.meeting.id, { onlyUnassigned, includeManagers }),
        ),
      [runModSession, session.meeting.id],
    ),
    openBreakoutSession: useCallback(
      () => runModSession((t) => api.openBreakoutSession(t, session.meeting.id)),
      [runModSession, session.meeting.id],
    ),
    dismissBreakoutInvite: useCallback(() => setPendingBreakoutInvite(null), []),
    dismissBroadcast: useCallback(() => setBroadcastBanner(null), []),
    dismissHelpRequest: useCallback(
      (id: string) => setDismissedHelpIds((p) => (p.has(id) ? p : new Set([...p, id]))),
      [],
    ),
  };
}
