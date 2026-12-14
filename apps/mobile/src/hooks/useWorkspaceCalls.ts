import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";
import { mobileApi } from "../api";
import { clearActiveCallRecovery } from "../storage";
import type { ActiveCallState, IncomingCallPayload, PublicUser } from "../types";
import type { ShowToastFn } from "./appSocketHandlers";

export function useDevicePushRegistration(
  serverUrl: string,
  token: string | null,
  user: PublicUser | null,
) {
  const registeredTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!token || !user || Platform.OS === "web") return;
    let active = true;
    void (async () => {
      try {
        const perm = await Notifications.getPermissionsAsync();
        if (perm.status !== "granted") return;
        const projectId =
          (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ??
          Constants.easConfig?.projectId;
        const expoRes = await Notifications.getExpoPushTokenAsync(
          projectId ? { projectId } : undefined,
        );
        if (!active || !expoRes.data) return;
        registeredTokenRef.current = expoRes.data;
        await mobileApi.registerDeviceToken(serverUrl, token, {
          token: expoRes.data,
          platform: Platform.OS === "ios" ? "ios_apns" : "android_fcm",
          deviceLabel: Constants.deviceName ?? undefined,
        });
      } catch {
        /* non-fatal on emulators without FCM/APNs */
      }
    })();
    return () => {
      active = false;
    };
  }, [serverUrl, token, user]);

  return useCallback(async (baseUrl: string, authToken: string | null) => {
    const dt = registeredTokenRef.current;
    registeredTokenRef.current = null;
    if (!dt || !authToken) return;
    await mobileApi.deleteDeviceToken(baseUrl, authToken, { token: dt }).catch(() => {});
  }, []);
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

  const guardBusyCall = useCallback((): boolean => {
    if (!activeCallRef.current) return false;
    p.showToast({ title: "Сначала завершите текущий звонок", kind: "warning" });
    return true;
  }, [p]);

  const handleStartDirectCall = useCallback(
    async (cid: string, withVideo: boolean) => {
      if (!p.token || guardBusyCall()) return;
      try {
        const res = await mobileApi.startDirectCall(p.serverUrl, p.token, cid, withVideo);
        p.setActiveCall({
          session: res.session,
          directCallId: res.call.callId,
          directCallRinging: res.call.status === "ringing",
          initialAudio: true,
          initialVideo: withVideo,
        });
      } catch (err) {
        p.setGlobalError(err instanceof Error ? err.message : "Не удалось начать звонок");
      }
    },
    [guardBusyCall, p],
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

  const handleLeaveCall = useCallback(async () => {
    const cur = activeCallRef.current;
    p.setActiveCall(null);
    p.setIsCallMinimized(false);
    await clearActiveCallRecovery();
    if (cur?.directCallId && p.token) {
      await mobileApi.endDirectCall(p.serverUrl, p.token, cur.directCallId).catch(() => {});
    }
  }, [p]);

  const handleAcceptIncoming = useCallback(
    async (call: IncomingCallPayload) => {
      p.setIncomingCall(null);
      if (!p.token) return;
      try {
        const prev = activeCallRef.current;
        if (prev) {
          p.setActiveCall(null);
          p.setIsCallMinimized(false);
          await clearActiveCallRecovery();
          if (prev.directCallId) {
            await mobileApi.endDirectCall(p.serverUrl, p.token, prev.directCallId).catch(() => {});
          }
        }
        const res = await mobileApi.acceptDirectCall(p.serverUrl, p.token, call.callId);
        p.setActiveCall({
          session: res.session,
          directCallId:
            res.callKind !== "meeting" && call.callKind !== "meeting" ? call.callId : null,
          directCallRinging: false,
          initialAudio: true,
          initialVideo: call.withVideo,
        });
      } catch (err) {
        p.setGlobalError(err instanceof Error ? err.message : "Не удалось принять вызов");
      }
    },
    [p],
  );

  return {
    activeCallRef,
    guardBusyCall,
    handleStartDirectCall,
    handleStartCallWithUser,
    handleStartInstantMeeting,
    handleJoinMeetingImmediate,
    handleLeaveCall,
    handleAcceptIncoming,
  };
}
