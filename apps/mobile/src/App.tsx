import Ionicons from "@expo/vector-icons/Ionicons";
import { getMeetingJoinAvailability } from "@lsm/shared/client";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { ApiError, mobileApi } from "./api";
import { IncomingCallOverlay } from "./components/IncomingCallOverlay";
import { NotificationsModal } from "./components/NotificationsModal";
import { type InAppToastState, ToastBanner, type ToastKind } from "./components/ToastBanner";
import { UpdateModal } from "./components/UpdateModal";
import { extractMeetingSlugFromUrl, extractOidcCallbackFromUrl } from "./deep-links";
import { useAppSocket } from "./hooks/useAppSocket";
import { createOidcExchangeCoordinator } from "./oidcExchange";
import { presenceStore, typingStore } from "./realtimeStores";
import { AuthScreen } from "./screens/AuthScreen";
import { ChatDetailScreen } from "./screens/ChatDetailScreen";
import { ChatsScreen } from "./screens/ChatsScreen";
import { ContactsScreen } from "./screens/ContactsScreen";
import { MeetingRoomScreen } from "./screens/MeetingRoomScreen";
import { MeetingsScreen } from "./screens/MeetingsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import {
  clearActiveCallRecovery,
  DEFAULT_SERVER_URL,
  getStoredServerUrl,
  getStoredToken,
  getStoredUser,
  loadActiveCallRecovery,
  saveActiveCallRecovery,
  saveServerUrl,
  saveStoredUser,
  saveToken,
} from "./storage";
import { ThemeProvider, useAppTheme } from "./theme";
import type {
  ActiveCallState,
  CalendarEventDTO,
  ChatFolderDTO,
  ConversationSummaryDTO,
  IncomingCallPayload,
  MeetingSummary,
  MemberRole,
  PublicUser,
  UserNotificationItem,
} from "./types";
import { createThemedStyles, type IoniconName } from "./ui";
import { checkForMobileUpdate, type MobileUpdateCheckResult } from "./updater";

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
} catch {
  /* non-native env */
}

type MainTab = "chats" | "contacts" | "meetings" | "settings";

const TABS: ReadonlyArray<{
  id: MainTab;
  label: string;
  icon: IoniconName;
  activeIcon: IoniconName;
}> = [
  { id: "chats", label: "Чаты", icon: "chatbubbles-outline", activeIcon: "chatbubbles" },
  { id: "contacts", label: "Контакты", icon: "people-outline", activeIcon: "people" },
  { id: "meetings", label: "Встречи", icon: "videocam-outline", activeIcon: "videocam" },
  { id: "settings", label: "Настройки", icon: "settings-outline", activeIcon: "settings" },
];
const TAB_TITLES: Record<MainTab, string> = {
  chats: "Чаты",
  contacts: "Контакты",
  meetings: "Встречи",
  settings: "Настройки",
};

export default function App() {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <AppContent />
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const { mode, colors } = useAppTheme();
  const s = useStyles();
  const [booting, setBooting] = useState(true);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [offlineStartupPending, setOfflineStartupPending] = useState(false);
  const [offlineRetryBusy, setOfflineRetryBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<MainTab>("chats");
  const [conversations, setConversations] = useState<ConversationSummaryDTO[]>([]);
  const [folders, setFolders] = useState<ChatFolderDTO[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventDTO[]>([]);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [pendingJumpMessageId, setPendingJumpMessageId] = useState<string | null>(null);
  const [activeMeetingConversation, setActiveMeetingConversation] =
    useState<ConversationSummaryDTO | null>(null);
  const [pendingMeetingSlug, setPendingMeetingSlug] = useState<string | null>(null);
  const [pendingOidcTicket, setPendingOidcTicket] = useState<string | null>(null);
  const [oidcExchanging, setOidcExchanging] = useState(false);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<InAppToastState | null>(null);
  const [updateCheck, setUpdateCheck] = useState<MobileUpdateCheckResult | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const socketDisconnectRef = useRef<(() => void) | null>(null);
  const activeCallRef = useRef(activeCall);
  activeCallRef.current = activeCall;
  const isCallMinimizedRef = useRef(isCallMinimized);
  isCallMinimizedRef.current = isCallMinimized;
  const userRef = useRef(user);
  userRef.current = user;
  const selectedConversationIdRef = useRef(selectedConversationId);
  selectedConversationIdRef.current = selectedConversationId;
  const callRecoveryAttemptedRef = useRef(false);
  const deepLinkJoinInFlightRef = useRef<string | null>(null);
  const typingExpireTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const recentMissedCallToastsRef = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    Animated.timing(toastAnim, { toValue: 0, duration: 160, useNativeDriver: true }).start(() =>
      setToast(null),
    );
  }, [toastAnim]);

  const showToast = useCallback(
    (input: {
      title: string;
      body?: string;
      kind?: ToastKind;
      actionLabel?: string;
      onAction?: () => void;
    }) => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: input.title,
        body: input.body,
        kind: input.kind ?? "info",
        actionLabel: input.actionLabel,
        onAction: input.onAction,
      });
      toastAnim.setValue(0);
      Animated.spring(toastAnim, {
        toValue: 1,
        useNativeDriver: true,
        speed: 18,
        bounciness: 4,
      }).start();
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        dismissToast();
      }, 5000);
    },
    [dismissToast, toastAnim],
  );
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const scheduleLocalNotif = useCallback(
    async (input: {
      title: string;
      body: string;
      data?: Record<string, unknown>;
      channelId?: "calls" | "messages";
    }) => {
      if (AppState.currentState === "active") return;
      try {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: input.title,
            body: input.body,
            data: input.data ?? {},
            sound: "default",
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
  const scheduleLocalNotifRef = useRef(scheduleLocalNotif);
  scheduleLocalNotifRef.current = scheduleLocalNotif;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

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

  const openConversationFromOutside = useCallback((convId: string) => {
    setActiveMeetingConversation(null);
    setPendingJumpMessageId(null);
    setSelectedConversationId(convId);
    setActiveTab("chats");
    if (activeCallRef.current) setIsCallMinimized(true);
  }, []);

  useEffect(() => {
    let sub: { remove(): void } | null = null;
    try {
      sub = Notifications.addNotificationResponseReceivedListener((res) => {
        const data = res.notification.request.content.data as Record<string, unknown> | undefined;
        if (!data) return;
        if (typeof data.conversationId === "string") {
          openConversationFromOutside(data.conversationId);
          return;
        }
        if (typeof data.slug === "string") {
          setPendingMeetingSlug(data.slug);
          return;
        }
        if (typeof data.meetingId === "string") {
          setActiveTab("meetings");
          if (activeCallRef.current?.session.meeting.id === data.meetingId)
            setIsCallMinimized(false);
        }
      });
    } catch {
      /* non-native */
    }
    return () => sub?.remove();
  }, [openConversationFromOutside]);

  useEffect(() => {
    if (!activeCall) {
      setIsCallMinimized(false);
      return;
    }
    void saveActiveCallRecovery({
      kind: activeCall.directCallId ? "direct_call" : "meeting",
      callId: activeCall.directCallId ?? undefined,
      meetingId: activeCall.session.meeting.id,
      initialAudio: activeCall.initialAudio,
      initialVideo: activeCall.initialVideo,
    });
  }, [activeCall]);

  const resetSessionState = useCallback(
    async (opts?: { reasonMessage?: string; nextServerUrl?: string }) => {
      socketDisconnectRef.current?.();
      for (const t of typingExpireTimersRef.current.values()) clearTimeout(t);
      typingExpireTimersRef.current.clear();
      recentMissedCallToastsRef.current.clear();
      await Promise.all([saveToken(null), saveStoredUser(null), clearActiveCallRecovery()]);
      callRecoveryAttemptedRef.current = false;
      if (opts?.nextServerUrl !== undefined) setServerUrl(opts.nextServerUrl);
      setToken(null);
      setUser(null);
      setOfflineStartupPending(false);
      setSelectedConversationId(null);
      setPendingJumpMessageId(null);
      setActiveMeetingConversation(null);
      presenceStore.clear();
      typingStore.clear();
      notificationsRef.current = [];
      setNotifications([]);
      setUnreadNotificationsCount(0);
      setNotificationsModalOpen(false);
      setActiveCall(null);
      setIsCallMinimized(false);
      setIncomingCall(null);
      if (opts?.nextServerUrl === undefined) setGlobalError(opts?.reasonMessage ?? null);
    },
    [],
  );

  const signOutCleanly = useCallback(
    (reasonMessage?: string) => resetSessionState({ reasonMessage }),
    [resetSessionState],
  );

  useEffect(() => {
    if (
      booting ||
      !token ||
      !user ||
      pendingMeetingSlug ||
      callRecoveryAttemptedRef.current ||
      activeCallRef.current
    )
      return;
    callRecoveryAttemptedRef.current = true;
    void loadActiveCallRecovery().then(async (saved) => {
      if (!saved || activeCallRef.current) return;
      try {
        if (saved.kind === "direct_call" && saved.callId) {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, saved.callId);
          if (!activeCallRef.current)
            setActiveCall({
              session: res.session,
              directCallId: saved.callId,
              directCallRinging: res.status === "ringing",
              initialAudio: saved.initialAudio,
              initialVideo: saved.initialVideo,
            });
        } else {
          const session = await mobileApi.joinMeeting(serverUrl, token, saved.meetingId);
          if (!activeCallRef.current)
            setActiveCall({
              session,
              directCallId: null,
              directCallRinging: false,
              initialAudio: saved.initialAudio,
              initialVideo: saved.initialVideo,
            });
        }
      } catch {
        await clearActiveCallRecovery();
      }
    });
  }, [booting, token, user, serverUrl, pendingMeetingSlug]);

  const applyIncomingUrl = useCallback((url: string, isInitial = false): boolean => {
    const oidcCb = extractOidcCallbackFromUrl(url);
    let hasOidcTicket = false;
    if (oidcCb?.error) setGlobalError(oidcCb.error);
    else if (oidcCb?.ticket) {
      hasOidcTicket = true;
      setPendingOidcTicket(oidcCb.ticket);
    }
    const slug = extractMeetingSlugFromUrl(url);
    if (slug) {
      if (isInitial) {
        callRecoveryAttemptedRef.current = true;
        setPendingMeetingSlug((prev) => prev ?? slug);
      } else setPendingMeetingSlug(slug);
    }
    return hasOidcTicket;
  }, []);

  const bootstrapAuth = useCallback(async () => {
    setOfflineRetryBusy(true);
    try {
      const [storedUrl, storedToken, cachedUser, initialUrl] = await Promise.all([
        getStoredServerUrl(),
        getStoredToken(),
        getStoredUser(),
        Linking.getInitialURL().catch(() => null),
      ]);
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
        if (err instanceof ApiError && (err.status === 401 || err.status === 403))
          await signOutCleanly("Сессия истекла. Войдите снова.");
        else {
          setToken(storedToken);
          setUser(cachedUser);
          setOfflineStartupPending(true);
        }
      }
    } finally {
      setOfflineRetryBusy(false);
      setBooting(false);
    }
  }, [applyIncomingUrl, signOutCleanly]);

  useEffect(() => {
    void bootstrapAuth();
  }, [bootstrapAuth]);
  useEffect(() => {
    const sub = Linking.addEventListener("url", ({ url }) => {
      applyIncomingUrl(url);
    });
    return () => sub.remove();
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
    if (booting || !token || !user || !pendingMeetingSlug) return;
    const slug = pendingMeetingSlug;
    setPendingMeetingSlug(null);
    if (activeCallRef.current) {
      if (activeCallRef.current.session.meeting.inviteSlug === slug) setIsCallMinimized(false);
      else setGlobalError("Сначала завершите текущий звонок, чтобы перейти во встречу по ссылке.");
      return;
    }
    if (deepLinkJoinInFlightRef.current === slug) return;
    deepLinkJoinInFlightRef.current = slug;
    void (async () => {
      try {
        const info = await mobileApi.getMeetingBySlug(serverUrl, slug);
        const availability = getMeetingJoinAvailability(info.meeting);
        if (availability.status !== "available") {
          setGlobalError(availability.message);
          return;
        }
        const joined = await mobileApi.joinMeeting(serverUrl, token, info.meeting.id);
        await clearActiveCallRecovery();
        setActiveCall({
          session: joined,
          directCallId: null,
          directCallRinging: false,
          initialAudio: true,
          initialVideo: true,
        });
        setActiveTab("meetings");
        setGlobalError(null);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403))
          await signOutCleanly("Сессия истекла. Войдите снова.");
        else
          setGlobalError(
            err instanceof Error ? err.message : "Не удалось открыть встречу по ссылке",
          );
      } finally {
        if (deepLinkJoinInFlightRef.current === slug) deepLinkJoinInFlightRef.current = null;
      }
    })();
  }, [booting, token, user, serverUrl, pendingMeetingSlug, signOutCleanly]);

  const runUpdateCheck = useCallback(async (targetUrl: string, openIfAvailable = true) => {
    try {
      const res = await checkForMobileUpdate(targetUrl);
      setUpdateCheck(res);
      if (res.updateAvailable && res.latest && openIfAvailable) setUpdateModalOpen(true);
      return res;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (booting) return;
    const t = setTimeout(() => {
      void runUpdateCheck(serverUrl, true);
    }, 1500);
    return () => clearTimeout(t);
  }, [booting, serverUrl, runUpdateCheck]);

  const refreshWorkspace = useCallback(
    async (baseUrl: string, authToken: string): Promise<ConversationSummaryDTO[] | null> => {
      setRefreshing(true);
      try {
        const now = Date.now();
        const from = new Date(now - 24 * 3600_000).toISOString();
        const to = new Date(now + 14 * 24 * 3600_000).toISOString();
        const [convR, fldR, usrR, mtR, calR, prR, ntfR] = await Promise.all([
          mobileApi.listConversations(baseUrl, authToken),
          mobileApi.listChatFolders(baseUrl, authToken).catch(() => ({ folders: [] })),
          mobileApi.listUsers(baseUrl, authToken).catch(() => ({ users: [] })),
          mobileApi.listMeetings(baseUrl, authToken).catch(() => ({ meetings: [] })),
          mobileApi.listCalendarEvents(baseUrl, authToken, from, to).catch(() => ({ events: [] })),
          mobileApi.getUsersPresence(baseUrl, authToken).catch(() => ({ presences: [] })),
          mobileApi
            .getNotifications(baseUrl, authToken)
            .catch(() => ({ items: [], unreadCount: 0 })),
        ]);
        setConversations(convR.conversations);
        setFolders(fldR.folders);
        setUsers(usrR.users);
        setMeetings(mtR.meetings);
        setCalendarEvents(calR.events);
        notificationsRef.current = ntfR.items;
        setNotifications(ntfR.items);
        setUnreadNotificationsCount(ntfR.unreadCount);
        if (prR.presences.length > 0) presenceStore.setMany(prR.presences);
        setOfflineStartupPending(false);
        return convR.conversations;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await signOutCleanly("Сессия истекла. Войдите снова.");
          return null;
        }
        if (err instanceof ApiError) setGlobalError(err.message);
        else setOfflineStartupPending(true);
        return null;
      } finally {
        setRefreshing(false);
      }
    },
    [signOutCleanly],
  );

  const { socketRef, socketInstance, socketConnected } = useAppSocket({
    serverUrl,
    token,
    currentUserId: user?.id ?? null,
    conversations,
    isCallActive: Boolean(activeCall),
    activeCallRef,
    isCallMinimizedRef,
    userRef,
    selectedConversationIdRef,
    notificationsRef,
    recentMissedCallToastsRef,
    typingExpireTimersRef,
    refreshWorkspace,
    signOutCleanly,
    saveStoredUser,
    showToastRef,
    scheduleLocalNotifRef,
    setOfflineStartupPending,
    setConversations,
    setFolders,
    setUsers,
    setUser,
    setMeetings,
    setCalendarEvents,
    setNotifications,
    setUnreadNotificationsCount,
    setNotificationsModalOpen,
    setActiveCall,
    setIsCallMinimized,
    setIncomingCall,
    openConversation: openConversationFromOutside,
    openMeetingFromNotification: (slug) => {
      if (slug) setPendingMeetingSlug(slug);
      else {
        setActiveTab("meetings");
        if (activeCallRef.current) setIsCallMinimized(true);
      }
    },
    onReleasePublished: (rel) => {
      if (rel.platform === "android_arm64" || rel.platform === "android_universal")
        void runUpdateCheck(serverUrl, !activeCallRef.current);
    },
  });
  socketDisconnectRef.current = () => {
    socketRef.current?.removeAllListeners();
    socketRef.current?.disconnect();
  };

  const selectedConversation = useMemo(() => {
    if (!selectedConversationId) return null;
    return (
      conversations.find((c) => c.id === selectedConversationId) ??
      (activeMeetingConversation?.id === selectedConversationId ? activeMeetingConversation : null)
    );
  }, [conversations, selectedConversationId, activeMeetingConversation]);

  const totalUnread = useMemo(
    () =>
      conversations
        .filter((c) => c.type !== "meeting" && !c.isArchived)
        .reduce((acc, c) => acc + (c.unreadCount > 0 ? c.unreadCount : c.markedUnread ? 1 : 0), 0),
    [conversations],
  );

  const openCreatedConversation = (conv: ConversationSummaryDTO, openImmediately = true) => {
    setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
    if (openImmediately) {
      setActiveMeetingConversation(null);
      setPendingJumpMessageId(null);
      setSelectedConversationId(conv.id);
      setActiveTab("chats");
    }
  };
  const clearConvSelection = () => {
    setSelectedConversationId(null);
    setPendingJumpMessageId(null);
    setActiveMeetingConversation(null);
  };

  const handleCreateDm = async (targetUserId: string) => {
    if (token)
      openCreatedConversation(
        (await mobileApi.createDm(serverUrl, token, targetUserId)).conversation,
      );
  };
  const handleCreateGroup = async (title: string, memberIds: string[]) => {
    if (token)
      openCreatedConversation(
        (await mobileApi.createGroup(serverUrl, token, { title, memberIds })).conversation,
      );
  };
  const handleTogglePinConversation = async (conv: ConversationSummaryDTO) => {
    if (!token) return;
    const res = await mobileApi.pinConversation(serverUrl, token, conv.id, !conv.isPinned);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === conv.id ? { ...c, isPinned: res.isPinned, pinOrder: res.pinOrder } : c,
      ),
    );
  };
  const handleUpdateConversationPreferences = async (
    cid: string,
    prefs: { mutedUntil?: string | null; isArchived?: boolean; markedUnread?: boolean },
  ) => {
    if (!token) return;
    const { preferences: p } = await mobileApi.updateConversationPreferences(
      serverUrl,
      token,
      cid,
      prefs,
    );
    setConversations((prev) =>
      prev.map((c) =>
        c.id === cid
          ? {
              ...c,
              mutedUntil: p.mutedUntil,
              isArchived: p.isArchived,
              markedUnread: p.markedUnread,
            }
          : c,
      ),
    );
  };
  const handleMarkConversationRead = async (cid: string) => {
    if (!token) return;
    await mobileApi.markConversationRead(serverUrl, token, cid);
    setConversations((prev) =>
      prev.map((c) => (c.id === cid ? { ...c, unreadCount: 0, markedUnread: false } : c)),
    );
  };
  const handleLeaveConversation = async (cid: string) => {
    if (!token || !user) return;
    await mobileApi.removeConversationMember(serverUrl, token, cid, user.id);
    setConversations((prev) => prev.filter((c) => c.id !== cid));
    if (selectedConversationId === cid) clearConvSelection();
  };
  const handleStartDirectCall = async (cid: string, withVideo: boolean) => {
    if (!token) return;
    try {
      const res = await mobileApi.startDirectCall(serverUrl, token, cid, withVideo);
      setActiveCall({
        session: res.session,
        directCallId: res.call.callId,
        directCallRinging: res.call.status === "ringing",
        initialAudio: true,
        initialVideo: withVideo,
      });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Не удалось начать звонок");
    }
  };
  const handleStartCallWithUser = async (uid: string, withVideo: boolean) => {
    if (!token) return;
    try {
      const res = await mobileApi.createDm(serverUrl, token, uid);
      openCreatedConversation(res.conversation, false);
      await handleStartDirectCall(res.conversation.id, withVideo);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Не удалось начать звонок");
    }
  };
  const handleStartInstantMeeting = async (title?: string) => {
    if (!token) return;
    const label =
      title ||
      `Встреча ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
    const created = await mobileApi.createMeeting(serverUrl, token, label);
    setMeetings((prev) => [created.meeting, ...prev]);
    setActiveCall({
      session: await mobileApi.joinMeeting(serverUrl, token, created.meeting.id),
      directCallId: null,
      directCallRinging: false,
      initialAudio: true,
      initialVideo: true,
    });
  };
  const handleJoinMeeting = async (meetingId: string) => {
    if (!token) return;
    setActiveCall({
      session: await mobileApi.joinMeeting(serverUrl, token, meetingId),
      directCallId: null,
      directCallRinging: false,
      initialAudio: true,
      initialVideo: true,
    });
  };
  const handleOpenMeetingChat = async (meeting: MeetingSummary) => {
    if (!token) return;
    setPendingJumpMessageId(null);
    let found = conversations.find((c) => c.id === meeting.conversationId);
    if (!found) {
      const res = await mobileApi.listConversations(serverUrl, token, "meeting").catch(() => null);
      found = res?.conversations.find((c) => c.id === meeting.conversationId);
    }
    if (found) {
      setActiveMeetingConversation(conversations.some((c) => c.id === found!.id) ? null : found);
      setSelectedConversationId(found.id);
    } else {
      const isMod = Boolean(
        meeting.isModerator ||
          meeting.participants?.some((p) => p.userId === user?.id && p.role === "moderator"),
      );
      const myRole: MemberRole =
        meeting.isOrganizer || user?.role === "admin" ? "owner" : isMod ? "moderator" : "member";
      setActiveMeetingConversation({
        id: meeting.conversationId,
        type: "meeting",
        title: meeting.title,
        description: meeting.description,
        avatarUrl: null,
        tags: [],
        isBroadcast: false,
        isPublic: false,
        isExternalAllowed: meeting.allowExternalGuests,
        hasExternalParticipants: false,
        hasExternalMember: false,
        myRole,
        memberCount: Math.max(1, meeting.participants?.length ?? 1),
        unreadCount: 0,
        isPinned: false,
        pinOrder: null,
        peerUser: null,
        lastMessage: null,
        createdAt: meeting.createdAt,
      });
      setSelectedConversationId(meeting.conversationId);
    }
    setActiveTab("chats");
  };
  const handleLeaveCall = async () => {
    const cur = activeCall;
    setActiveCall(null);
    setIsCallMinimized(false);
    await clearActiveCallRecovery();
    if (cur?.directCallId && token)
      await mobileApi.endDirectCall(serverUrl, token, cur.directCallId).catch(() => {});
  };
  const handleAcceptIncoming = async (call: IncomingCallPayload) => {
    setIncomingCall(null);
    if (!token) return;
    try {
      const prev = activeCallRef.current;
      if (prev) {
        setActiveCall(null);
        setIsCallMinimized(false);
        await clearActiveCallRecovery();
        if (prev.directCallId)
          await mobileApi.endDirectCall(serverUrl, token, prev.directCallId).catch(() => {});
      }
      const res = await mobileApi.acceptDirectCall(serverUrl, token, call.callId);
      setActiveCall({
        session: res.session,
        directCallId:
          res.callKind !== "meeting" && call.callKind !== "meeting" ? call.callId : null,
        directCallRinging: false,
        initialAudio: true,
        initialVideo: call.withVideo,
      });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Не удалось принять вызов");
    }
  };
  const handleMarkNotificationsRead = async (ids?: string[]) => {
    if (!token || notificationsBusy) return;
    setNotificationsBusy(true);
    try {
      const res = await mobileApi.markNotificationsRead(
        serverUrl,
        token,
        ids?.length ? { ids } : { all: true },
      );
      const nowIso = new Date().toISOString();
      const next = notificationsRef.current.map((n) =>
        !ids?.length || ids.includes(n.id) ? { ...n, readAt: n.readAt ?? nowIso } : n,
      );
      notificationsRef.current = next;
      setNotifications(next);
      setUnreadNotificationsCount(res.unreadCount);
    } catch {
      /* transient */
    } finally {
      setNotificationsBusy(false);
    }
  };
  const handleNotificationAction = async (item: UserNotificationItem) => {
    if (!item.readAt) void handleMarkNotificationsRead([item.id]);
    const p = item.payload ?? {};
    const convId = typeof p.conversationId === "string" ? p.conversationId : null;
    const callerId = typeof p.callerId === "string" ? p.callerId : null;
    const meetingId = typeof p.meetingId === "string" ? p.meetingId : null;
    const slug = typeof p.slug === "string" ? p.slug : null;
    setNotificationsModalOpen(false);
    if (item.type === "missed_call") {
      if (convId) await handleStartDirectCall(convId, false);
      else if (callerId) await handleStartCallWithUser(callerId, false);
      return;
    }
    if (item.type === "meeting_invited") {
      if (activeCallRef.current) {
        showToast({ title: "Сначала завершите текущий звонок", kind: "warning" });
        return;
      }
      if (meetingId)
        await handleJoinMeeting(meetingId).catch((e) =>
          showToast({
            title: "Не удалось войти во встречу",
            body: e instanceof Error ? e.message : undefined,
            kind: "error",
          }),
        );
      else if (slug) setPendingMeetingSlug(slug);
      return;
    }
    if (item.type === "added_to_conversation" && convId) openConversationFromOutside(convId);
  };

  return (
    <SafeAreaView style={s.safeArea} edges={["top", "bottom"]}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      {booting ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={s.bootTxt}>Запуск LSM.Comms...</Text>
        </View>
      ) : token && !user && offlineStartupPending ? (
        <View style={s.offlineCenter}>
          <Ionicons name="cloud-offline-outline" size={44} color={colors.warning} />
          <Text style={s.offlineTitle}>Нет сети</Text>
          <Text style={s.offlineDesc}>
            Не удалось проверить сессию на сервере. Сохранённый вход сохранён — повторите
            подключение, когда появится интернет.
          </Text>
          <Pressable
            style={({ pressed }) => [
              s.retryBtn,
              offlineRetryBusy && { opacity: 0.6 },
              pressed && s.pressed,
            ]}
            disabled={offlineRetryBusy}
            onPress={() => void bootstrapAuth()}
          >
            {offlineRetryBusy ? (
              <ActivityIndicator color="#111827" size="small" />
            ) : (
              <Text style={s.retryTxt}>Нет сети — Повторить</Text>
            )}
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              { paddingVertical: 8, paddingHorizontal: 12 },
              pressed && s.pressed,
            ]}
            onPress={() => void signOutCleanly()}
          >
            <Text style={s.bootTxt}>Войти в другой аккаунт</Text>
          </Pressable>
        </View>
      ) : !token || !user ? (
        <View style={s.flex1}>
          {globalError && (
            <Pressable
              style={({ pressed }) => [s.errBanner, pressed && s.pressed]}
              onPress={() => setGlobalError(null)}
            >
              <Text style={s.errTxt}>{globalError}</Text>
            </Pressable>
          )}
          <AuthScreen
            initialServerUrl={serverUrl}
            oidcExchanging={oidcExchanging}
            onAuthenticated={(p) => {
              setGlobalError(null);
              void handleAuthenticated(p);
            }}
          />
        </View>
      ) : (
        <View style={s.flex1}>
          {offlineStartupPending && (
            <Pressable
              style={({ pressed }) => [s.offBanner, pressed && s.pressed]}
              disabled={offlineRetryBusy}
              onPress={() => void bootstrapAuth()}
            >
              <Ionicons name="cloud-offline-outline" size={14} color={colors.warningBannerText} />
              <Text style={s.offBannerTxt}>
                {offlineRetryBusy ? "Подключение..." : "Нет сети — Повторить"}
              </Text>
            </Pressable>
          )}
          {globalError && (
            <Pressable
              style={({ pressed }) => [s.errBanner, pressed && s.pressed]}
              onPress={() => setGlobalError(null)}
            >
              <Text style={s.errTxt}>{globalError}</Text>
            </Pressable>
          )}

          {selectedConversation ? (
            <ChatDetailScreen
              serverUrl={serverUrl}
              token={token}
              currentUserId={user.id}
              currentUserRole={user.role}
              conversation={selectedConversation}
              conversations={conversations}
              socket={socketInstance}
              initialJumpMessageId={pendingJumpMessageId}
              onJumpHandled={() => setPendingJumpMessageId(null)}
              onConversationUpdated={(upd) =>
                setConversations((prev) =>
                  prev.map((c) => (c.id === upd.id ? { ...c, ...upd } : c)),
                )
              }
              onLeftConversation={(cid) => {
                setConversations((prev) => prev.filter((c) => c.id !== cid));
                clearConvSelection();
              }}
              onBack={clearConvSelection}
              onStartDirectCall={(cid, v) => void handleStartDirectCall(cid, v)}
            />
          ) : (
            <View style={s.flex1}>
              <View style={s.topHeader}>
                <View style={s.topHeaderLeft}>
                  <Text style={s.topHeaderTitle}>{TAB_TITLES[activeTab]}</Text>
                  <View
                    style={[
                      s.connDot,
                      { backgroundColor: socketConnected ? colors.success : colors.warning },
                    ]}
                  />
                </View>
                <Pressable
                  testID="mobile-notifications-bell-btn"
                  hitSlop={8}
                  style={({ pressed }) => [s.bellBtn, pressed && s.pressed]}
                  onPress={() => setNotificationsModalOpen(true)}
                  accessibilityLabel="Центр уведомлений"
                >
                  <Ionicons
                    name={unreadNotificationsCount > 0 ? "notifications" : "notifications-outline"}
                    size={20}
                    color={unreadNotificationsCount > 0 ? colors.primary : colors.text}
                  />
                  {unreadNotificationsCount > 0 && (
                    <View style={s.bellBadge}>
                      <Text style={s.badgeTxt}>
                        {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
                      </Text>
                    </View>
                  )}
                </Pressable>
              </View>

              <View style={s.flex1}>
                {activeTab === "chats" && (
                  <ChatsScreen
                    serverUrl={serverUrl}
                    token={token}
                    conversations={conversations}
                    folders={folders}
                    users={users}
                    currentUserId={user.id}
                    currentUserRole={user.role}
                    refreshing={refreshing}
                    onRefresh={() => void refreshWorkspace(serverUrl, token)}
                    onSelectConversation={(c, msgId) => {
                      setActiveMeetingConversation(
                        conversations.some((x) => x.id === c.id) ? null : c,
                      );
                      setPendingJumpMessageId(msgId ?? null);
                      setSelectedConversationId(c.id);
                    }}
                    onCreateDm={handleCreateDm}
                    onCreateGroup={handleCreateGroup}
                    onChannelJoinedOrCreated={openCreatedConversation}
                    onTogglePinConversation={handleTogglePinConversation}
                    onUpdatePreferences={handleUpdateConversationPreferences}
                    onMarkConversationRead={handleMarkConversationRead}
                    onLeaveConversation={handleLeaveConversation}
                  />
                )}
                {activeTab === "contacts" && (
                  <ContactsScreen
                    serverUrl={serverUrl}
                    users={users}
                    currentUserId={user.id}
                    refreshing={refreshing}
                    onRefresh={() => void refreshWorkspace(serverUrl, token)}
                    onStartDm={(uid) =>
                      void handleCreateDm(uid).catch((e) =>
                        setGlobalError(
                          e instanceof Error ? e.message : "Не удалось открыть личный чат",
                        ),
                      )
                    }
                    onStartCall={(uid, v) => void handleStartCallWithUser(uid, v)}
                  />
                )}
                {activeTab === "meetings" && (
                  <MeetingsScreen
                    serverUrl={serverUrl}
                    token={token}
                    users={users}
                    currentUserId={user.id}
                    meetings={meetings}
                    calendarEvents={calendarEvents}
                    refreshing={refreshing}
                    onRefresh={() => void refreshWorkspace(serverUrl, token)}
                    onStartInstantMeeting={handleStartInstantMeeting}
                    onJoinMeeting={handleJoinMeeting}
                    onOpenMeetingChat={(m) => void handleOpenMeetingChat(m)}
                    onMeetingScheduled={() => void refreshWorkspace(serverUrl, token)}
                  />
                )}
                {activeTab === "settings" && (
                  <SettingsScreen
                    serverUrl={serverUrl}
                    token={token}
                    user={user}
                    socketConnected={socketConnected}
                    onUserUpdated={(upd) => {
                      setUser(upd);
                      void saveStoredUser(upd);
                      setUsers((prev) => prev.map((u) => (u.id === upd.id ? upd : u)));
                    }}
                    onChangeServerUrl={async (next) => {
                      const saved = await saveServerUrl(next);
                      await resetSessionState({ nextServerUrl: saved });
                    }}
                    onCheckForUpdates={() => runUpdateCheck(serverUrl, true)}
                    onLogout={() => void signOutCleanly()}
                  />
                )}
              </View>

              <View style={s.tabBar}>
                {TABS.map((t) => {
                  const active = activeTab === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      testID={`mobile-tab-${t.id}`}
                      style={({ pressed }) => [s.tabItem, pressed && s.pressed]}
                      onPress={() => setActiveTab(t.id)}
                    >
                      <View style={[s.tabPill, active && s.tabPillActive]}>
                        <Ionicons
                          name={active ? t.activeIcon : t.icon}
                          size={21}
                          color={active ? colors.primary : colors.textMuted}
                        />
                        {t.id === "chats" && totalUnread > 0 && (
                          <View style={s.tabBadge}>
                            <Text style={s.badgeTxt}>{totalUnread > 99 ? "99+" : totalUnread}</Text>
                          </View>
                        )}
                        {t.id === "settings" && updateCheck?.updateAvailable && (
                          <View
                            testID="mobile-tab-settings-update-dot"
                            style={[s.updateDot, { backgroundColor: colors.primary }]}
                          />
                        )}
                      </View>
                      <Text style={[s.tabLabel, active && s.tabLabelActive]}>{t.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {activeCall && (
            <MeetingRoomScreen
              serverUrl={serverUrl}
              token={token}
              currentUserId={user.id}
              currentUserRole={user.role}
              callState={activeCall}
              socket={socketInstance}
              minimized={isCallMinimized}
              onMinimize={() => setIsCallMinimized(true)}
              onExpand={() => setIsCallMinimized(false)}
              onLeave={() => void handleLeaveCall()}
              onCallEndedRemotely={(msg) => {
                setActiveCall(null);
                setIsCallMinimized(false);
                void clearActiveCallRecovery();
                if (msg) setGlobalError(msg);
              }}
              onShowToast={showToast}
            />
          )}
        </View>
      )}

      {incomingCall && (
        <IncomingCallOverlay
          serverUrl={serverUrl}
          call={incomingCall}
          isCallWaiting={Boolean(activeCall)}
          onAccept={(c) => void handleAcceptIncoming(c)}
          onDecline={(c) => {
            setIncomingCall(null);
            if (token) void mobileApi.declineDirectCall(serverUrl, token, c.callId).catch(() => {});
          }}
        />
      )}
      {notificationsModalOpen && (
        <NotificationsModal
          visible
          onClose={() => setNotificationsModalOpen(false)}
          notifications={notifications}
          unreadCount={unreadNotificationsCount}
          busy={notificationsBusy}
          onMarkAllRead={() => void handleMarkNotificationsRead()}
          onAction={(item) => void handleNotificationAction(item)}
        />
      )}
      {updateModalOpen && Boolean(updateCheck?.latest) && (
        <UpdateModal
          visible
          serverUrl={serverUrl}
          currentVersion={updateCheck?.currentVersion ?? "0.1.0"}
          currentBuild={updateCheck?.currentBuild ?? 1}
          release={updateCheck?.latest ?? null}
          mandatory={Boolean(updateCheck?.mandatory)}
          onDismiss={() => setUpdateModalOpen(false)}
        />
      )}
      <ToastBanner toast={toast} anim={toastAnim} onDismiss={dismissToast} />
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  safeArea: { flex: 1, backgroundColor: colors.bg },
  flex1: { flex: 1 },
  pressed: { opacity: 0.72 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  bootTxt: { color: colors.textMuted, fontSize: 13 },
  errBanner: { backgroundColor: colors.dangerSurface, paddingHorizontal: 14, paddingVertical: 8 },
  errTxt: { color: colors.dangerText, fontSize: 12, textAlign: "center" },
  offBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.warningBannerBg,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  offBannerTxt: { color: colors.warningBannerText, fontSize: 12, fontWeight: "600" },
  offlineCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 12,
  },
  offlineTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
  offlineDesc: { color: colors.textMuted, fontSize: 13, textAlign: "center", lineHeight: 19 },
  retryBtn: {
    backgroundColor: colors.warning,
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    minWidth: 200,
    alignItems: "center",
  },
  retryTxt: { color: "#111827", fontSize: 14, fontWeight: "700" },
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  topHeaderLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  topHeaderTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
  connDot: { width: 7, height: 7, borderRadius: 4 },
  bellBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  bellBadge: {
    position: "absolute",
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.danger,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  badgeTxt: { color: "#fff", fontSize: 9, fontWeight: "800" },
  tabBar: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    paddingVertical: 6,
  },
  tabItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, minHeight: 46 },
  tabPill: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  tabPillActive: { backgroundColor: colors.primarySurface },
  tabLabel: { color: colors.textMuted, fontSize: 11, fontWeight: "500" },
  tabLabelActive: { color: colors.primary, fontWeight: "700" },
  tabBadge: {
    position: "absolute",
    top: -3,
    right: 2,
    backgroundColor: colors.primary,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.surface,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: "center",
  },
  updateDot: { position: "absolute", top: 1, right: 8, width: 8, height: 8, borderRadius: 4 },
}));
