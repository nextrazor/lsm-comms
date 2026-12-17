import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { mobileApi } from "../api";
import {
  getMobileRealtimeToken,
  registerMobileDeviceForNotifications,
  unregisterMobileDeviceNotifications,
} from "../mobilePush";
import {
  cancelNativeCallNotification,
  isNativeRealtimeServiceAvailable,
  startNativeRealtimeService,
  stopNativeRealtimeService,
} from "../nativeNotifications";
import { clearActiveCallRecovery, getBackgroundServiceEnabled } from "../storage";
import type { ActiveCallState, IncomingCallPayload, PublicUser } from "../types";
import type { ShowToastFn } from "./appSocketHandlers";
import { useMobileDualCalls } from "./useMobileDualCalls";

export function useDevicePushRegistration(
  serverUrl: string,
  token: string | null,
  user: PublicUser | null,
): {
  activeDeviceToken: string | null;
  unregisterDevicePushToken: (baseUrl: string, authToken: string | null) => Promise<void>;
} {
  const registeredTokensRef = useRef<string[]>([]);
  const [activeDeviceToken, setActiveDeviceToken] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !user || Platform.OS === "web") {
      setActiveDeviceToken(null);
      return;
    }
    let active = true;
    const registerNow = async (requestPermission: boolean) => {
      try {
        const res = await registerMobileDeviceForNotifications({
          serverUrl,
          token,
          requestPermission,
        });
        if (!active) return;
        registeredTokensRef.current = res.registeredTokens;
        setActiveDeviceToken(res.realtimeToken);
      } catch {
        const fallbackTok = await getMobileRealtimeToken().catch(() => null);
        if (active && fallbackTok) {
          registeredTokensRef.current = [fallbackTok];
          setActiveDeviceToken(fallbackTok);
        }
      }
    };

    void registerNow(true);

    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || !active) return;
      if (Platform.OS === "android" && isNativeRealtimeServiceAvailable()) {
        const currentTok = registeredTokensRef.current[0];
        if (!currentTok) return;
        void getBackgroundServiceEnabled().then((enabled) => {
          if (!active) return;
          if (enabled) startNativeRealtimeService(serverUrl, token, currentTok);
          else stopNativeRealtimeService();
        });
      }
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, [serverUrl, token, user]);

  const unregisterDevicePushToken = useCallback(
    async (baseUrl: string, authToken: string | null) => {
      const tokens = [...registeredTokensRef.current];
      registeredTokensRef.current = [];
      setActiveDeviceToken(null);
      await unregisterMobileDeviceNotifications(baseUrl, authToken, tokens);
    },
    [],
  );

  return { activeDeviceToken, unregisterDevicePushToken };
}

export function useCallActions(p: {
  serverUrl: string;
  token: string | null;
  activeCall: ActiveCallState | null;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  setGlobalError: (msg: string | null) => void;
  showToast: ShowToastFn;
  onMeetingCreated: (m: ActiveCallState["session"]["meeting"]) => void;
  onEnsureDmAndOpen: (userId: string) => Promise<string | null>;
}) {
  const activeCallRef = useRef(p.activeCall);
  activeCallRef.current = p.activeCall;
  const dual = useMobileDualCalls({
    serverUrl: p.serverUrl,
    token: p.token,
    activeCall: p.activeCall,
    activeCallRef,
    setActiveCall: p.setActiveCall,
    setIsCallMinimized: p.setIsCallMinimized,
    setIncomingCall: p.setIncomingCall,
    setGlobalError: p.setGlobalError,
    showToast: p.showToast,
  });

  const guardBusyCall = useCallback((): boolean => {
    if (!activeCallRef.current) return false;
    p.showToast({ title: "Сначала завершите текущий звонок", kind: "warning" });
    return true;
  }, [p]);

  const handleStartDirectCall = useCallback(
    async (cid: string, withVideo: boolean) => {
      if (!p.token) return;
      if (activeCallRef.current && dual.heldCallRef.current) {
        p.showToast({
          title: "Уже открыты 2 звонка",
          body: "Завершите или объедините один из них",
          kind: "warning",
        });
        return;
      }
      try {
        const res = await mobileApi.startDirectCall(p.serverUrl, p.token, cid, withVideo);
        const nextCall: ActiveCallState = {
          session: res.session,
          directCallId: res.call.callId,
          directCallRinging: res.call.status === "ringing",
          initialAudio: true,
          initialVideo: withVideo,
        };
        if (activeCallRef.current) dual.openAsSecondCall(nextCall);
        else p.setActiveCall(nextCall);
      } catch (err) {
        p.setGlobalError(err instanceof Error ? err.message : "Не удалось начать звонок");
      }
    },
    [dual, p],
  );

  const handleStartCallWithUser = useCallback(
    async (uid: string, withVideo: boolean) => {
      if (!p.token || guardBusyCall()) return;
      try {
        const convId = await p.onEnsureDmAndOpen(uid);
        if (convId) await handleStartDirectCall(convId, withVideo);
      } catch (err) {
        p.setGlobalError(err instanceof Error ? err.message : "Не удалось начать звонок");
      }
    },
    [guardBusyCall, handleStartDirectCall, p],
  );

  const handleStartInstantMeeting = useCallback(
    async (title?: string) => {
      if (!p.token || guardBusyCall()) return;
      const label =
        title ||
        `Встреча ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
      const created = await mobileApi.createMeeting(p.serverUrl, p.token, label);
      p.onMeetingCreated(created.meeting);
      p.setActiveCall({
        session: await mobileApi.joinMeeting(p.serverUrl, p.token, created.meeting.id),
        directCallId: null,
        directCallRinging: false,
        initialAudio: true,
        initialVideo: true,
      });
    },
    [guardBusyCall, p],
  );

  const handleJoinMeetingImmediate = useCallback(
    async (
      meetingId: string,
      opts: { initialAudio: boolean; initialVideo: boolean } = {
        initialAudio: true,
        initialVideo: true,
      },
    ) => {
      if (!p.token || guardBusyCall()) return;
      p.setActiveCall({
        session: await mobileApi.joinMeeting(p.serverUrl, p.token, meetingId),
        directCallId: null,
        directCallRinging: false,
        initialAudio: opts.initialAudio,
        initialVideo: opts.initialVideo,
      });
    },
    [guardBusyCall, p],
  );

  const handleGroupVideoChat = useCallback(
    async (cid: string, mode: "start" | "join", withVideo = true) => {
      if (!p.token || guardBusyCall()) return;
      try {
        const res =
          mode === "start"
            ? await mobileApi.startGroupVideoChat(p.serverUrl, p.token, cid, { withVideo })
            : await mobileApi.joinGroupVideoChat(p.serverUrl, p.token, cid);
        p.setActiveCall({
          session: res.session,
          directCallId: res.videoChat.callSessionId,
          directCallRinging: false,
          initialAudio: true,
          initialVideo: withVideo && res.videoChat.withVideo,
        });
      } catch (err) {
        p.setGlobalError(err instanceof Error ? err.message : "Не удалось открыть видеочат");
      }
    },
    [guardBusyCall, p],
  );

  const handleLeaveCall = dual.handleLeaveCurrentCall;

  const handleAcceptCallById = useCallback(
    async (callId: string, withVideoHint = true, callKindHint?: "direct_call" | "meeting") => {
      cancelNativeCallNotification(callId);
      void Notifications.dismissAllNotificationsAsync().catch(() => {});
      p.setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
      if (!p.token) return;
      try {
        const prev = activeCallRef.current;
        if (prev && prev.directCallId !== callId && prev.session.meeting.id !== callId) {
          p.setActiveCall(null);
          p.setIsCallMinimized(false);
          await clearActiveCallRecovery();
          if (prev.directCallId) {
            await mobileApi.endDirectCall(p.serverUrl, p.token, prev.directCallId).catch(() => {});
          }
        }
        const res = await mobileApi.acceptDirectCall(p.serverUrl, p.token, callId);
        p.setActiveCall({
          session: res.session,
          directCallId: res.callKind !== "meeting" && callKindHint !== "meeting" ? callId : null,
          directCallRinging: false,
          initialAudio: true,
          initialVideo: withVideoHint,
        });
      } catch (err) {
        p.setGlobalError(err instanceof Error ? err.message : "Не удалось принять вызов");
      }
    },
    [p],
  );

  const handleDeclineCallById = useCallback(
    async (callId: string) => {
      cancelNativeCallNotification(callId);
      void Notifications.dismissAllNotificationsAsync().catch(() => {});
      p.setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
      if (!p.token) return;
      await mobileApi.declineDirectCall(p.serverUrl, p.token, callId).catch(() => {});
    },
    [p],
  );

  const handleAcceptIncoming = useCallback(
    async (call: IncomingCallPayload) => {
      await handleAcceptCallById(call.callId, call.withVideo, call.callKind);
    },
    [handleAcceptCallById],
  );

  const handleAcceptIncomingAsSecond = useCallback(
    async (call: IncomingCallPayload) => {
      await dual.handleAcceptAsSecondCallById(call.callId, call.withVideo, call.callKind);
    },
    [dual],
  );

  return {
    activeCallRef,
    heldCall: dual.heldCall,
    heldCallRef: dual.heldCallRef,
    mergeBusy: dual.mergeBusy,
    targetMergeTitle: dual.targetMergeTitle,
    guardBusyCall,
    handleStartDirectCall,
    handleStartCallWithUser,
    handleStartInstantMeeting,
    handleJoinMeetingImmediate,
    handleGroupVideoChat,
    handleLeaveCall,
    handleAcceptIncoming,
    handleAcceptIncomingAsSecond,
    handleAcceptCallById,
    handleDeclineCallById,
    handleSwapCalls: dual.handleSwapCalls,
    handleEndHeldCall: dual.handleEndHeldCall,
    handleMergeCalls: dual.handleMergeCalls,
    handleCallMergedEvent: dual.handleCallMergedEvent,
    handleHeldCallEndedRemotely: dual.handleHeldCallEndedRemotely,
    resetDualCallsState: dual.resetDualCallsState,
  };
}
