import { getMeetingJoinAvailability, isSessionExpiredHttpStatus } from "@lsm/shared/client";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { ApiError, mobileApi } from "../api";
import type { MobileNavSection } from "../components/shell/MobileBottomNav";
import {
  dispatchWorkspaceDeepLink,
  extractChatInviteTokenFromUrl,
  extractGroupInviteCodeFromUrl,
  extractMeetingSlugFromUrl,
  extractOidcCallbackFromUrl,
} from "../deep-links";
import {
  reduceCallUpdateModalState,
  resolvePendingCallNotificationAction,
} from "../lib/callUpdateGuard";
import {
  getNativeNotificationCapabilities,
  isNativeRealtimeServiceAvailable,
  setNativeAppForeground,
} from "../nativeNotifications";
import { createOidcExchangeCoordinator } from "../oidcExchange";
import {
  clearActiveCallRecovery,
  DEFAULT_SERVER_URL,
  getPushPrefs,
  getSoundEnabled,
  getStoredServerUrl,
  getStoredToken,
  getStoredUser,
  loadActiveCallRecovery,
  saveActiveCallRecovery,
  saveServerUrl,
  saveStoredUser,
  saveToken,
} from "../storage";
import type { ActiveCallState, IncomingCallPayload, MeetingSummary, PublicUser } from "../types";
import { checkForMobileUpdate, type MobileUpdateCheckResult } from "../updater";
import type { ShowToastFn } from "./appSocketHandlers";
import { emitPendingWhiteboardSlug } from "./mobileWhiteboardNav";

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
} catch {
  /* non-native */
}

export function useWorkspaceAuth(p: {
  activeCallRef: { current: ActiveCallState | null };
  isCallBusy: boolean;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  navigateTab: (tab: MobileNavSection | "admin") => void;
  openConversationFromOutside: (convId: string, jumpId?: string) => void;
  onOpenSettings: () => void;
  onOpenPreJoin: (target: {
    meeting?: MeetingSummary | null;
    meetingId?: string;
    slug?: string;
  }) => void;
  onOpenEndedMeetingLink: (slug: string) => void;
  onAcceptCallById: (callId: string) => Promise<void>;
  onDeclineCallById: (callId: string) => Promise<void>;
  onCleanupOnSignOut: (prevUrl: string, prevToken: string | null) => Promise<void>;
  showToast: ShowToastFn;
}) {
  const [booting, setBooting] = useState(true);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [offlineStartupPending, setOfflineStartupPending] = useState(false);
  const [offlineRetryBusy, setOfflineRetryBusy] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [pendingMeetingSlug, setPendingMeetingSlug] = useState<string | null>(null);
  const [pendingChatInviteToken, setPendingChatInviteToken] = useState<string | null>(null);
  const [pendingGroupInviteCode, setPendingGroupInviteCode] = useState<string | null>(null);
  const [pendingOidcTicket, setPendingOidcTicket] = useState<string | null>(null);
  const [oidcExchanging, setOidcExchanging] = useState(false);
  const [suppressAutoSso, setSuppressAutoSso] = useState(false);
  const [pendingOpenCall, setPendingOpenCall] = useState<{
    callId: string;
    action?: "accept" | "decline";
  } | null>(null);

  const [updateCheck, setUpdateCheck] = useState<MobileUpdateCheckResult | null>(null);
  const [updateModalState, setUpdateModalState] = useState({
    modalOpen: false,
    deferredMandatory: false,
  });
  const updateModalOpen = updateModalState.modalOpen;
  const setUpdateModalOpen = useCallback((open: boolean) => {
    setUpdateModalState((prev) =>
      reduceCallUpdateModalState(prev, { type: "set_modal_open", open }),
    );
  }, []);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);

  const mountedRef = useRef(true);
  const initialUrlHandledRef = useRef(false);
  const callRecoveryAttemptedRef = useRef(false);
  const deepLinkJoinInFlightRef = useRef<string | null>(null);
  const serverUrlRef = useRef(serverUrl);
  serverUrlRef.current = serverUrl;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const pRef = useRef(p);
  pRef.current = p;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resetSessionState = useCallback(
    async (opts?: {
      reasonMessage?: string;
      nextServerUrl?: string;
      suppressAutoSso?: boolean;
    }) => {
      await pRef.current.onCleanupOnSignOut(serverUrlRef.current, tokenRef.current);
      await Promise.all([saveToken(null), saveStoredUser(null), clearActiveCallRecovery()]);
      callRecoveryAttemptedRef.current = false;
      if (opts?.nextServerUrl !== undefined) {
        setServerUrl(opts.nextServerUrl);
        setSuppressAutoSso(false);
      } else {
        setSuppressAutoSso(Boolean(opts?.suppressAutoSso));
      }
      setToken(null);
      setUser(null);
      setOfflineStartupPending(false);
      if (opts?.nextServerUrl === undefined) setGlobalError(opts?.reasonMessage ?? null);
    },
    [],
  );

  const signOutCleanly = useCallback(
    (reasonMessage?: string) =>
      resetSessionState({ reasonMessage, suppressAutoSso: reasonMessage === undefined }),
    [resetSessionState],
  );

  const applyIncomingUrl = useCallback((url: string, isInitial = false): boolean => {
    const oidcCb = extractOidcCallbackFromUrl(url);
    if (oidcCb?.error) {
      setGlobalError(oidcCb.error);
      return false;
    }
    if (oidcCb?.ticket) {
      setPendingOidcTicket(oidcCb.ticket);
      return true;
    }
    const chatInvite = extractChatInviteTokenFromUrl(url);
    if (chatInvite) setPendingChatInviteToken(chatInvite);
    const groupInvite = extractGroupInviteCodeFromUrl(url);
    if (groupInvite) setPendingGroupInviteCode(groupInvite);
    const slug = extractMeetingSlugFromUrl(url);
    if (slug) {
      if (isInitial) {
        callRecoveryAttemptedRef.current = true;
        setPendingMeetingSlug((prev) => prev ?? slug);
      } else {
        setPendingMeetingSlug(slug);
      }
    }
    dispatchWorkspaceDeepLink(url, {
      openConversation: pRef.current.openConversationFromOutside,
      openSettings: pRef.current.onOpenSettings,
      navigateTab: pRef.current.navigateTab,
      openWhiteboard: (wbSlug) => {
        emitPendingWhiteboardSlug(wbSlug);
        pRef.current.navigateTab("whiteboards");
      },
      openCall: (c) => setPendingOpenCall(c),
    });
    return false;
  }, []);

  const bootstrapAuth = useCallback(async () => {
    setOfflineRetryBusy(true);
    try {
      const [storedUrl, storedToken, cachedUser, initialUrl] = await Promise.all([
        getStoredServerUrl(),
        getStoredToken(),
        getStoredUser(),
        initialUrlHandledRef.current
          ? Promise.resolve(null)
          : Linking.getInitialURL().catch(() => null),
      ]);
      initialUrlHandledRef.current = true;
      setServerUrl(storedUrl);
      if (initialUrl && applyIncomingUrl(initialUrl, true)) return;
      if (!storedToken) {
        setToken(null);
        setUser(null);
        setOfflineStartupPending(false);
        return;
      }
      try {
        const me = await mobileApi.me(storedUrl, storedToken);
        await saveStoredUser(me.user);
        setToken(storedToken);
        setUser(me.user);
        setOfflineStartupPending(false);
        setGlobalError(null);
      } catch (err) {
        if (err instanceof ApiError && isSessionExpiredHttpStatus(err.status)) {
          await resetSessionState({ reasonMessage: "Сессия истекла. Войдите снова." });
        } else {
          setToken(storedToken);
          setUser(cachedUser);
          setOfflineStartupPending(true);
        }
      }
    } finally {
      setOfflineRetryBusy(false);
      setBooting(false);
    }
  }, [applyIncomingUrl, resetSessionState]);

  useEffect(() => {
    void bootstrapAuth();
  }, [bootstrapAuth]);

  useEffect(() => {
    const sub = Linking.addEventListener("url", ({ url }) => {
      applyIncomingUrl(url);
    });
    return () => sub.remove();
  }, [applyIncomingUrl]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    void Notifications.setNotificationChannelAsync("calls", {
      name: "Входящие вызовы",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 700, 500, 700],
      enableVibrate: true,
    }).catch(() => {});
    void Notifications.setNotificationChannelAsync("messages", {
      name: "Сообщения и уведомления",
      importance: Notifications.AndroidImportance.HIGH,
      enableVibrate: true,
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setNativeAppForeground(AppState.currentState === "active");
    const sub = AppState.addEventListener("change", (st) => {
      setNativeAppForeground(st === "active");
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const handledIds = new Set<string>();
    const handleResponse = (res: Notifications.NotificationResponse | null | undefined) => {
      if (!res) return;
      const reqId = res.notification.request.identifier;
      if (reqId && handledIds.has(reqId)) return;
      if (reqId) handledIds.add(reqId);
      const data = res.notification.request.content.data as Record<string, unknown> | undefined;
      if (!data) return;
      if (typeof data.callId === "string") {
        const rawAction = data.callAction;
        const action = rawAction === "accept" || rawAction === "decline" ? rawAction : undefined;
        if (!action && pRef.current.activeCallRef.current?.directCallId === data.callId) {
          pRef.current.setIsCallMinimized(false);
        } else {
          setPendingOpenCall({ callId: data.callId, action });
        }
        return;
      }
      if (typeof data.conversationId === "string") {
        const msgId = typeof data.messageId === "string" ? data.messageId : undefined;
        pRef.current.openConversationFromOutside(data.conversationId, msgId);
        return;
      }
      if (data.openSection === "mail" || data.type === "new_mail") {
        if (pRef.current.activeCallRef.current) pRef.current.setIsCallMinimized(true);
        pRef.current.navigateTab("mail");
        return;
      }
      if (typeof data.slug === "string") {
        setPendingMeetingSlug(data.slug);
        return;
      }
      if (typeof data.meetingId === "string") {
        if (pRef.current.activeCallRef.current?.session.meeting.id === data.meetingId) {
          pRef.current.setIsCallMinimized(false);
        } else {
          pRef.current.onOpenPreJoin({ meetingId: data.meetingId });
        }
        return;
      }
      if (typeof data.url === "string" && data.url.trim()) {
        applyIncomingUrl(data.url);
      }
    };

    void Notifications.getLastNotificationResponseAsync()
      .then(handleResponse)
      .catch(() => {});

    let sub: { remove(): void } | null = null;
    try {
      sub = Notifications.addNotificationResponseReceivedListener(handleResponse);
    } catch {
      /* non-native */
    }
    return () => sub?.remove();
  }, [applyIncomingUrl]);

  const handleAuthenticated = useCallback(
    async (payload: { serverUrl: string; token: string; user: PublicUser }) => {
      await Promise.all([
        saveServerUrl(payload.serverUrl),
        saveToken(payload.token),
        saveStoredUser(payload.user),
      ]);
      setServerUrl(payload.serverUrl);
      setToken(payload.token);
      setUser(payload.user);
      setOfflineStartupPending(false);
      setGlobalError(null);
      setSuppressAutoSso(false);
    },
    [],
  );

  const oidcCoordinator = useMemo(
    () =>
      createOidcExchangeCoordinator({
        getServerUrl: getStoredServerUrl,
        exchangeTicket: (targetUrl, ticket) => mobileApi.exchangeOidcTicket(targetUrl, ticket),
        onAuthenticated: handleAuthenticated,
        onExchangingChange: setOidcExchanging,
        onError: setGlobalError,
        isMounted: () => mountedRef.current,
      }),
    [handleAuthenticated],
  );

  useEffect(() => {
    if (!pendingOidcTicket) return;
    const ticket = pendingOidcTicket;
    setPendingOidcTicket(null);
    void oidcCoordinator.exchange(ticket);
  }, [pendingOidcTicket, oidcCoordinator]);

  useEffect(() => {
    if (
      booting ||
      !token ||
      !user ||
      pendingMeetingSlug ||
      callRecoveryAttemptedRef.current ||
      pRef.current.activeCallRef.current
    ) {
      return;
    }
    callRecoveryAttemptedRef.current = true;
    void loadActiveCallRecovery().then(async (saved) => {
      if (!saved || pRef.current.activeCallRef.current) return;
      try {
        if (saved.kind === "direct_call" && saved.callId) {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, saved.callId);
          if (!pRef.current.activeCallRef.current) {
            pRef.current.setActiveCall({
              session: res.session,
              directCallId: saved.callId,
              directCallRinging: res.status === "ringing",
              initialAudio: saved.initialAudio,
              initialVideo: saved.initialVideo,
            });
          }
        } else {
          const session = await mobileApi.joinMeeting(serverUrl, token, saved.meetingId);
          if (!pRef.current.activeCallRef.current) {
            pRef.current.setActiveCall({
              session,
              directCallId: null,
              directCallRinging: false,
              initialAudio: saved.initialAudio,
              initialVideo: saved.initialVideo,
            });
          }
        }
      } catch {
        await clearActiveCallRecovery();
      }
    });
  }, [booting, token, user, serverUrl, pendingMeetingSlug]);

  useEffect(() => {
    if (booting || !token || !user || !pendingMeetingSlug) return;
    const slug = pendingMeetingSlug;
    setPendingMeetingSlug(null);
    if (pRef.current.activeCallRef.current) {
      if (pRef.current.activeCallRef.current.session.meeting.inviteSlug === slug) {
        pRef.current.setIsCallMinimized(false);
      } else {
        pRef.current.showToast({ title: "Сначала завершите текущий звонок", kind: "warning" });
      }
      return;
    }
    if (deepLinkJoinInFlightRef.current === slug) return;
    deepLinkJoinInFlightRef.current = slug;
    void mobileApi
      .getMeetingBySlug(serverUrl, slug)
      .then((info) => {
        const availability = getMeetingJoinAvailability(info.meeting);
        if (availability.status === "ended") {
          pRef.current.onOpenEndedMeetingLink(slug);
          return;
        }
        if (availability.status !== "available") {
          setGlobalError(availability.message);
          return;
        }
        pRef.current.onOpenPreJoin({ meeting: null, meetingId: info.meeting.id, slug });
      })
      .catch((err: unknown) => {
        setGlobalError(err instanceof Error ? err.message : "Не удалось открыть встречу по ссылке");
      })
      .finally(() => {
        if (deepLinkJoinInFlightRef.current === slug) deepLinkJoinInFlightRef.current = null;
      });
  }, [booting, token, user, serverUrl, pendingMeetingSlug]);

  useEffect(() => {
    if (booting || !token || !user || !pendingChatInviteToken) return;
    setPendingChatInviteToken(null);
    pRef.current.showToast({
      title: "Внешнее приглашение",
      body: "Эта ссылка предназначена для регистрации внешнего собеседника (гостя).",
      kind: "info",
    });
  }, [booting, token, user, pendingChatInviteToken]);

  useEffect(() => {
    if (!pendingOpenCall || !token || !user) return;
    const { callId, action } = pendingOpenCall;
    setPendingOpenCall(null);
    const cur = pRef.current.activeCallRef.current;
    const decision = resolvePendingCallNotificationAction({
      action,
      callId,
      activeCallId: cur?.directCallId ?? cur?.session.meeting.id ?? null,
    });
    if (decision === "decline") return void pRef.current.onDeclineCallById(callId);
    if (decision === "accept_now") return void pRef.current.onAcceptCallById(callId);
    void mobileApi
      .listActiveCalls(serverUrl, token)
      .then(({ incomingCalls }) => {
        const m = incomingCalls.find((c) => c.callId === callId) ?? incomingCalls[0];
        if (m)
          pRef.current.setIncomingCall(
            decision === "prompt_waiting" ? { ...m, isCallWaiting: true } : m,
          );
      })
      .catch(() => {});
  }, [pendingOpenCall, serverUrl, token, user]);

  const runUpdateCheck = useCallback(async (targetUrl: string, _openIfMandatory = true) => {
    try {
      const res = await checkForMobileUpdate(targetUrl);
      setUpdateCheck(res);
      setUpdateBannerDismissed(false);
      // Background download & floating circular bubble handle updates without blocking the screen.
      return res;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    setUpdateModalState((prev) =>
      reduceCallUpdateModalState(prev, { type: "call_busy_changed", isCallBusy: p.isCallBusy }),
    );
  }, [p.isCallBusy]);

  useEffect(() => {
    if (booting) return;
    const t = setTimeout(() => {
      void runUpdateCheck(serverUrl, true);
    }, 1500);
    return () => clearTimeout(t);
  }, [booting, serverUrl, runUpdateCheck]);

  const scheduleLocalNotif = useCallback(
    async (input: {
      title: string;
      body: string;
      data?: Record<string, unknown>;
      channelId?: "calls" | "messages";
      category?: "calls" | "messages" | "mail" | "meetings";
    }) => {
      if (AppState.currentState === "active") return;
      try {
        if (Platform.OS === "android" && isNativeRealtimeServiceAvailable()) {
          const caps = await getNativeNotificationCapabilities();
          if (caps.realtimeServiceRunning) return;
        }
        const [prefs, soundOn] = await Promise.all([getPushPrefs(), getSoundEnabled()]);
        const category = input.category ?? (input.channelId === "calls" ? "calls" : "messages");
        if (category === "calls" && !prefs.notifyCalls) return;
        if (category === "messages" && !prefs.notifyMessages) return;
        if (category === "mail" && !prefs.notifyMail) return;
        if (category === "meetings" && !prefs.notifyMeetings) return;

        const maskedTitle = prefs.privacyHideContent ? "LSM.Comms" : input.title;
        const maskedBody = prefs.privacyHideContent
          ? category === "calls"
            ? "Входящий звонок"
            : category === "mail"
              ? "Новое письмо на почте"
              : category === "meetings"
                ? "Уведомление о встрече"
                : "Новое сообщение"
          : input.body;

        await Notifications.scheduleNotificationAsync({
          content: {
            title: maskedTitle,
            body: maskedBody,
            data: input.data ?? {},
            sound: soundOn ? "default" : false,
            ...(Platform.OS === "android" ? { channelId: input.channelId ?? "messages" } : {}),
          },
          trigger: null,
        });
      } catch {
        /* ignore */
      }
    },
    [],
  );

  const persistCallRecovery = useCallback(
    (call: ActiveCallState | null) => {
      if (!call || !token) return;
      void saveActiveCallRecovery({
        kind: call.directCallId ? "direct_call" : "meeting",
        callId: call.directCallId ?? undefined,
        meetingId: call.session.meeting.id,
        initialAudio: call.initialAudio,
        initialVideo: call.initialVideo,
      });
    },
    [token],
  );

  return {
    booting,
    serverUrl,
    token,
    user,
    setUser,
    offlineStartupPending,
    setOfflineStartupPending,
    offlineRetryBusy,
    globalError,
    setGlobalError,
    pendingMeetingSlug,
    setPendingMeetingSlug,
    pendingChatInviteToken,
    pendingGroupInviteCode,
    setPendingGroupInviteCode,
    setPendingChatInviteToken,
    oidcExchanging,
    suppressAutoSso,
    applyIncomingUrl,
    updateCheck,
    updateModalOpen,
    setUpdateModalOpen,
    updateBannerDismissed,
    setUpdateBannerDismissed,
    bootstrapAuth,
    resetSessionState,
    signOutCleanly,
    handleAuthenticated,
    runUpdateCheck,
    scheduleLocalNotif,
    persistCallRecovery,
  };
}
