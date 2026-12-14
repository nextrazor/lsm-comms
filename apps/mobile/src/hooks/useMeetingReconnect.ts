import { canParticipantEnterRoom } from "@lsm/shared/client";
import { DisconnectReason } from "livekit-client";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { mobileApi, resolveLivekitUrlForDevice } from "../api";
import { classifyMobileDisconnectReason } from "../callResilience";
import type { BreakoutSessionStateDTO } from "../types";

export function useMeetingReconnect({
  serverUrl,
  token,
  breakoutAuthToken,
  callSessionId,
  directCallId,
  initialLivekitUrl,
  initialLivekitToken,
  canManageBreakoutsRef,
  activeBreakoutRoomIdRef,
  breakoutStateRef,
  leavingRef,
  switchingRoomRef,
  activeLkKeyRef,
  onClearBreakoutsToMain,
  onBreakoutRoomSynced,
  onClearBreakoutTimers,
  onSwitchingRoomLabel,
  onSwitchLiveKitRoom,
  onFinishCallRemotely,
  onLeaveExplicitRef,
}: {
  serverUrl: string;
  token: string;
  breakoutAuthToken: string;
  callSessionId: string;
  directCallId: string | null;
  initialLivekitUrl: string;
  initialLivekitToken: string;
  canManageBreakoutsRef: { current: boolean };
  activeBreakoutRoomIdRef: { current: string | null };
  breakoutStateRef: { current: BreakoutSessionStateDTO | null };
  leavingRef: { current: boolean };
  switchingRoomRef: { current: boolean };
  activeLkKeyRef: { current: number };
  onClearBreakoutsToMain: () => void;
  onBreakoutRoomSynced: (roomId: string | null, roomName: string | null) => void;
  onClearBreakoutTimers: () => void;
  onSwitchingRoomLabel: (label: string | null) => void;
  onSwitchLiveKitRoom: (targetRoomId: string | null, targetRoomName?: string) => Promise<void>;
  onFinishCallRemotely: (msg?: string) => void;
  onLeaveExplicitRef: { current: () => void };
}) {
  const [livekitUrl, setLivekitUrl] = useState(() =>
    resolveLivekitUrlForDevice(serverUrl, initialLivekitUrl),
  );
  const [livekitToken, setLivekitToken] = useState(initialLivekitToken);
  const [lkReconnectKey, setLkReconnectKey] = useState(0);
  const [lkReconnectingExternal, setLkReconnectingExternal] = useState(false);
  const [lkErrorBanner, setLkErrorBanner] = useState<string | null>(null);
  const [duplicateIdentity, setDuplicateIdentity] = useState(false);

  const externalReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const externalReconnectInFlightRef = useRef(false);
  const externalReconnectAttemptRef = useRef(0);

  const clearReconnectTimer = useCallback(() => {
    if (externalReconnectTimerRef.current) {
      clearTimeout(externalReconnectTimerRef.current);
      externalReconnectTimerRef.current = null;
    }
  }, []);

  const applyNewCredentials = useCallback(
    (url: string, nextToken: string, clearError = true, bumpKey = false) => {
      setLivekitUrl(resolveLivekitUrlForDevice(serverUrl, url));
      setLivekitToken(nextToken);
      setLkReconnectingExternal(false);
      if (clearError) setLkErrorBanner(null);
      setDuplicateIdentity(false);
      externalReconnectAttemptRef.current = 0;
      clearReconnectTimer();
      if (bumpKey) {
        setLkReconnectKey((k) => {
          const n = k + 1;
          activeLkKeyRef.current = n;
          return n;
        });
      }
    },
    [activeLkKeyRef, clearReconnectTimer, serverUrl],
  );

  const triggerExternalReconnect = useCallback(
    async (manual = false) => {
      if (leavingRef.current || (externalReconnectInFlightRef.current && !manual)) return;
      clearReconnectTimer();
      if (manual) externalReconnectAttemptRef.current = 0;
      externalReconnectInFlightRef.current = true;
      setDuplicateIdentity(false);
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
            onBreakoutRoomSynced(res.roomId, res.isMainRoom ? null : res.roomName);
            applyNewCredentials(res.livekit.url, res.livekit.token, true, true);
            return;
          } catch (boErr) {
            const st = (boErr as { status?: number })?.status;
            if (st === 404 || st === 409 || st === 403) onClearBreakoutsToMain();
            else throw boErr;
          }
        }
        if (directCallId) {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, directCallId);
          if (leavingRef.current) return;
          if (res.status === "ended") {
            clearReconnectTimer();
            setLkReconnectingExternal(false);
            return onFinishCallRemotely("Встреча завершена.");
          }
          applyNewCredentials(res.session.livekit.url, res.session.livekit.token, true, true);
          return;
        }
        const res = token
          ? await mobileApi.joinMeeting(serverUrl, token, callSessionId)
          : await mobileApi.joinBreakoutRoom(serverUrl, breakoutAuthToken, callSessionId, null);
        if (leavingRef.current) return;
        applyNewCredentials(res.livekit.url, res.livekit.token, true, true);
      } catch (err) {
        if (leavingRef.current) return;
        const st = (err as { status?: number })?.status;
        if (st === 404 || st === 409 || st === 410) {
          clearReconnectTimer();
          setLkReconnectingExternal(false);
          return onFinishCallRemotely("Встреча завершена.");
        }
        setLkReconnectingExternal(false);
        const attempt = ++externalReconnectAttemptRef.current;
        const delayMs =
          Math.min(15_000, 1500 * 2 ** Math.min(attempt - 1, 4)) + Math.floor(Math.random() * 500);
        setLkErrorBanner(`Нет связи со звонком. Повтор через ${Math.round(delayMs / 1000)}с...`);
        externalReconnectTimerRef.current = setTimeout(
          () => void triggerExternalReconnect(false),
          delayMs,
        );
      } finally {
        externalReconnectInFlightRef.current = false;
      }
    },
    [
      activeBreakoutRoomIdRef,
      applyNewCredentials,
      breakoutAuthToken,
      callSessionId,
      clearReconnectTimer,
      directCallId,
      leavingRef,
      onBreakoutRoomSynced,
      onClearBreakoutsToMain,
      onFinishCallRemotely,
      serverUrl,
      token,
    ],
  );

  const handleRoomConnected = useCallback(() => {
    onClearBreakoutTimers();
    switchingRoomRef.current = false;
    onSwitchingRoomLabel(null);
    externalReconnectAttemptRef.current = 0;
    setDuplicateIdentity(false);
    setLkReconnectingExternal(false);
    setLkErrorBanner(null);
  }, [onClearBreakoutTimers, onSwitchingRoomLabel, switchingRoomRef]);

  const handleRoomDisconnected = useCallback(
    (reason?: DisconnectReason) => {
      if (
        leavingRef.current ||
        lkReconnectKey !== activeLkKeyRef.current ||
        switchingRoomRef.current
      ) {
        return;
      }
      if (
        activeBreakoutRoomIdRef.current !== null &&
        (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED)
      ) {
        return void onSwitchLiveKitRoom(null, "Общий зал");
      }
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
        setDuplicateIdentity(true);
        setLkErrorBanner("Подключение активно на другом устройстве");
        return;
      }
      const c = classifyMobileDisconnectReason(reason, leavingRef.current);
      if (c.fatal) {
        setLkErrorBanner(c.message);
        clearReconnectTimer();
        setLkReconnectingExternal(false);
        onFinishCallRemotely(c.message ?? undefined);
        return;
      }
      void triggerExternalReconnect(false);
    },
    [
      activeBreakoutRoomIdRef,
      activeLkKeyRef,
      clearReconnectTimer,
      leavingRef,
      lkReconnectKey,
      onFinishCallRemotely,
      onSwitchLiveKitRoom,
      switchingRoomRef,
      triggerExternalReconnect,
    ],
  );

  const handleLeaveExplicit = useCallback(() => {
    leavingRef.current = true;
    clearReconnectTimer();
    onLeaveExplicitRef.current();
  }, [clearReconnectTimer, leavingRef, onLeaveExplicitRef]);

  const handlePressHangup = useCallback(() => {
    if (activeBreakoutRoomIdRef.current === null) return handleLeaveExplicit();
    const canReturn = canParticipantEnterRoom({
      canManage: canManageBreakoutsRef.current,
      session: breakoutStateRef.current?.session ?? null,
      myAssignedRoomId: breakoutStateRef.current?.myAssignedRoomId ?? null,
      targetRoomId: null,
    });
    Alert.alert(
      "Выход из зала",
      canReturn ? "Вернуться в общий зал или покинуть встречу?" : "Покинуть встречу?",
      [
        ...(canReturn
          ? [
              {
                text: "Вернуться в общий зал",
                onPress: () => void onSwitchLiveKitRoom(null, "Общий зал"),
              },
            ]
          : []),
        { text: "Покинуть встречу", style: "destructive" as const, onPress: handleLeaveExplicit },
        { text: "Отмена", style: "cancel" as const },
      ],
    );
  }, [
    activeBreakoutRoomIdRef,
    breakoutStateRef,
    canManageBreakoutsRef,
    handleLeaveExplicit,
    onSwitchLiveKitRoom,
  ]);

  return {
    livekitUrl,
    livekitToken,
    lkReconnectKey,
    setLkReconnectKey,
    lkReconnectingExternal,
    lkErrorBanner,
    duplicateIdentity,
    applyNewCredentials,
    clearReconnectTimer,
    triggerExternalReconnect,
    handleRoomConnected,
    handleRoomDisconnected,
    handlePressHangup,
  };
}
