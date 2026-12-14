import { resolveBreakoutMoveAction } from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { mobileApi, resolveLivekitUrlForDevice } from "../api";
import type {
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutRoomChatMessage,
  BreakoutSessionStateDTO,
  ServerToClientEvents,
} from "../types";

export interface UseMeetingBreakoutsParams {
  serverUrl: string;
  breakoutAuthToken: string;
  callSessionId: string;
  initialBreakoutsEnabled: boolean;
  canManageBreakoutsRef: { current: boolean };
  myBreakoutIdentityRef: { current: string };
  leavingRef: { current: boolean };
  activeLkKeyRef: { current: number };
  switchingRoomRef: { current: boolean };
  chatOpenRef: { current: boolean };
  chatModalTabRef: { current: "main" | "room" };
  onRoomCredentialsReady: (next: {
    url: string;
    token: string;
    reconnectKey: number;
    clearError?: boolean;
  }) => void;
}

export function useMeetingBreakouts(p: UseMeetingBreakoutsParams) {
  const {
    serverUrl,
    breakoutAuthToken,
    callSessionId,
    initialBreakoutsEnabled,
    canManageBreakoutsRef,
    myBreakoutIdentityRef,
    leavingRef,
    activeLkKeyRef,
    switchingRoomRef,
    chatOpenRef,
    chatModalTabRef,
    onRoomCredentialsReady,
  } = p;

  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(initialBreakoutsEnabled);
  const [togglingBreakoutsEnabled, setTogglingBreakoutsEnabled] = useState(false);
  const [breakoutState, setBreakoutState] = useState<BreakoutSessionStateDTO | null>(null);
  const breakoutStateRef = useRef(breakoutState);
  breakoutStateRef.current = breakoutState;
  const [activeBreakoutRoomId, setActiveBreakoutRoomId] = useState<string | null>(null);
  const activeBreakoutRoomIdRef = useRef<string | null>(null);
  const [activeBreakoutRoomName, setActiveBreakoutRoomName] = useState<string | null>(null);
  const [switchingRoomLabel, setSwitchingRoomLabel] = useState<string | null>(null);
  const switchingRoomFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const roomSwitchPromiseRef = useRef<Promise<void>>(Promise.resolve());

  const [lastBreakoutBroadcast, setLastBreakoutBroadcast] = useState<BreakoutBroadcastDTO | null>(
    null,
  );
  const dismissedBroadcastIdRef = useRef<string | null>(null);
  const [pendingBreakoutInvite, setPendingBreakoutInvite] = useState<{
    targetRoomId: string | null;
    targetRoomName?: string;
  } | null>(null);
  const [incomingHelpAlert, setIncomingHelpAlert] = useState<BreakoutHelpRequestDTO | null>(null);
  const [dismissedHelpIds, setDismissedHelpIds] = useState<string[]>([]);
  const dismissedHelpIdsRef = useRef(dismissedHelpIds);
  dismissedHelpIdsRef.current = dismissedHelpIds;

  const [breakoutRoomChatMessages, setBreakoutRoomChatMessages] = useState<
    BreakoutRoomChatMessage[]
  >([]);
  const [breakoutChatUnread, setBreakoutChatUnread] = useState(0);

  const clearBreakoutTimers = useCallback(() => {
    if (switchingRoomFallbackTimerRef.current) {
      clearTimeout(switchingRoomFallbackTimerRef.current);
      switchingRoomFallbackTimerRef.current = null;
    }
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
          clearBreakoutTimers();
          switchingRoomFallbackTimerRef.current = setTimeout(() => {
            switchingRoomFallbackTimerRef.current = null;
            switchingRoomRef.current = false;
            setSwitchingRoomLabel(null);
          }, 12_000);
          const nextKey = activeLkKeyRef.current + 1;
          activeLkKeyRef.current = nextKey;
          onRoomCredentialsReady({
            url: resolveLivekitUrlForDevice(serverUrl, res.livekit.url),
            token: res.livekit.token,
            reconnectKey: nextKey,
            clearError: true,
          });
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
    [
      activeLkKeyRef,
      breakoutAuthToken,
      callSessionId,
      clearBreakoutTimers,
      leavingRef,
      onRoomCredentialsReady,
      serverUrl,
      switchingRoomRef,
    ],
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
      // Transient fetch failure ignored during active session
    }
  }, [breakoutAuthToken, callSessionId, serverUrl, switchLiveKitRoom, switchingRoomRef]);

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

  const handleReceiveBreakoutChat = useCallback(
    (msg: BreakoutRoomChatMessage) => {
      setBreakoutRoomChatMessages((prev) =>
        prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-199), msg],
      );
      if (!(chatOpenRef.current && chatModalTabRef.current === "room")) {
        setBreakoutChatUnread((c) => c + 1);
      }
    },
    [chatModalTabRef, chatOpenRef],
  );

  const onSocketBreakoutState = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:breakout_state"]>[0]) => {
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
        if (activeBreakoutRoomIdRef.current !== null && !switchingRoomRef.current) {
          void switchLiveKitRoom(null, "Общий зал");
        }
      } else if (activeBreakoutRoomIdRef.current !== null) {
        const curRoom = ev.session.rooms.find((r) => r.id === activeBreakoutRoomIdRef.current);
        if (!curRoom && !switchingRoomRef.current) void switchLiveKitRoom(null, "Общий зал");
        else if (curRoom) setActiveBreakoutRoomName(curRoom.name);
      }
    },
    [
      callSessionId,
      canManageBreakoutsRef,
      myBreakoutIdentityRef,
      switchLiveKitRoom,
      switchingRoomRef,
    ],
  );

  const onSocketBreakoutMove = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:breakout_move"]>[0]) => {
      if (ev.meetingId !== callSessionId) return;
      const d = resolveBreakoutMoveAction({
        moves: ev.moves,
        autoMove: ev.autoMove,
        reason: ev.reason,
        myIdentity: myBreakoutIdentityRef.current,
        activeBreakoutRoomId: activeBreakoutRoomIdRef.current,
      });
      if (d.action === "switch") void switchLiveKitRoom(d.targetRoomId, d.targetRoomName);
      else if (d.action === "prompt") {
        setPendingBreakoutInvite({
          targetRoomId: d.targetRoomId,
          targetRoomName: d.targetRoomName,
        });
      }
    },
    [callSessionId, myBreakoutIdentityRef, switchLiveKitRoom],
  );

  const onSocketBreakoutBroadcast = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:breakout_broadcast"]>[0]) => {
      if (ev.meetingId !== callSessionId) return;
      if (dismissedBroadcastIdRef.current !== ev.broadcast.id)
        setLastBreakoutBroadcast(ev.broadcast);
      setBreakoutState((prev) =>
        prev?.session
          ? { ...prev, session: { ...prev.session, lastBroadcast: ev.broadcast } }
          : prev,
      );
    },
    [callSessionId],
  );

  const onSocketBreakoutHelpRequested = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:breakout_help_requested"]>[0]) => {
      if (
        ev.meetingId === callSessionId &&
        canManageBreakoutsRef.current &&
        !dismissedHelpIdsRef.current.includes(ev.request.id)
      ) {
        setIncomingHelpAlert(ev.request);
      }
    },
    [callSessionId, canManageBreakoutsRef],
  );

  const onSocketBreakoutHelpResolved = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:breakout_help_resolved"]>[0]) => {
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
    [callSessionId],
  );

  useEffect(() => clearBreakoutTimers, [clearBreakoutTimers]);

  return {
    breakoutRoomsEnabled,
    setBreakoutRoomsEnabled,
    togglingBreakoutsEnabled,
    breakoutState,
    setBreakoutState,
    breakoutStateRef,
    activeBreakoutRoomId,
    setActiveBreakoutRoomId,
    activeBreakoutRoomIdRef,
    activeBreakoutRoomName,
    setActiveBreakoutRoomName,
    switchingRoomLabel,
    setSwitchingRoomLabel,
    lastBreakoutBroadcast,
    setLastBreakoutBroadcast,
    dismissedBroadcastIdRef,
    pendingBreakoutInvite,
    setPendingBreakoutInvite,
    incomingHelpAlert,
    breakoutRoomChatMessages,
    setBreakoutRoomChatMessages,
    breakoutChatUnread,
    setBreakoutChatUnread,
    clearBreakoutTimers,
    switchLiveKitRoom,
    refreshBreakouts,
    handleToggleBreakoutRoomsEnabled,
    handleRequestBreakoutHelpFromRoom,
    handleHideHelpAlert,
    handleResolveHelpAlert,
    handleReceiveBreakoutChat,
    onSocketBreakoutState,
    onSocketBreakoutMove,
    onSocketBreakoutBroadcast,
    onSocketBreakoutHelpRequested,
    onSocketBreakoutHelpResolved,
  };
}
