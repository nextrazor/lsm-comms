import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { StatusBar } from "expo-status-bar";
import { Ionicons } from "@expo/vector-icons";
import type { Socket } from "socket.io-client";
import { ApiError, mobileApi } from "./api";
import { attachMobileAppStateRecovery } from "./callResilience";
import { IncomingCallOverlay } from "./components/IncomingCallOverlay";
import { UpdateModal } from "./components/UpdateModal";
import { connectMobileSocket, joinMobileConversationRoom } from "./socket";
import {
  clearActiveCallRecovery,
  DEFAULT_SERVER_URL,
  getStoredServerUrl,
  getStoredToken,
  loadActiveCallRecovery,
  saveActiveCallRecovery,
  saveServerUrl,
  saveToken,
} from "./storage";
import { formatShortDateTime, ThemeProvider, useAppTheme, type ThemePalette } from "./theme";
import type {
  ActiveCallState,
  CalendarEventDTO,
  ChatFolderDTO,
  ChatMessageDTO,
  ConversationReadEventDTO,
  ConversationSummaryDTO,
  ConversationType,
  ConversationTypingEventDTO,
  IncomingCallPayload,
  LobbyRequestDTO,
  MeetingSummary,
  MemberRole,
  PublicUser,
  UserNotificationItem,
  UserNotificationType,
  UserPresenceDTO,
} from "./types";
import { checkForMobileUpdate, type MobileUpdateCheckResult } from "./updater";
import { AuthScreen } from "./screens/AuthScreen";
import { ChatDetailScreen } from "./screens/ChatDetailScreen";
import { ChatsScreen } from "./screens/ChatsScreen";
import { ContactsScreen } from "./screens/ContactsScreen";
import { MeetingRoomScreen } from "./screens/MeetingRoomScreen";
import { MeetingsScreen } from "./screens/MeetingsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";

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
  // Ignore in non-native environments
}

type MainTab = "chats" | "contacts" | "meetings" | "settings";

type ToastKind = "info" | "success" | "warning" | "error";

interface InAppToastState {
  id: string;
  title: string;
  body?: string;
  kind: ToastKind;
  actionLabel?: string;
  onAction?: () => void;
}

const TAB_TITLES: Record<MainTab, string> = {
  chats: "Чаты",
  contacts: "Контакты",
  meetings: "Встречи",
  settings: "Настройки",
};

function getNotificationIconName(type: UserNotificationType): keyof typeof Ionicons.glyphMap {
  switch (type) {
    case "missed_call":
      return "call-outline";
    case "meeting_invited":
      return "videocam-outline";
    case "meeting_deleted":
      return "calendar-outline";
    case "added_to_conversation":
      return "chatbubbles-outline";
    case "lobby_request":
      return "person-add-outline";
    default:
      return "notifications-outline";
  }
}

const KEY_CACHED_USER = "lsm_comms_cached_user_v1";
let memoryCachedUser: string | null = null;

async function getStoredUser(): Promise<PublicUser | null> {
  let raw: string | null = null;
  try {
    raw = await SecureStore.getItemAsync(KEY_CACHED_USER);
  } catch {
    raw = memoryCachedUser;
  }
  if (!raw) raw = memoryCachedUser;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PublicUser>;
    if (parsed && typeof parsed.id === "string" && typeof parsed.displayName === "string") {
      return parsed as PublicUser;
    }
  } catch {
    // Ignore corrupted cache
  }
  return null;
}

async function saveStoredUser(user: PublicUser | null): Promise<void> {
  if (!user) {
    memoryCachedUser = null;
    try {
      await SecureStore.deleteItemAsync(KEY_CACHED_USER);
    } catch {
      // Ignore
    }
    return;
  }
  const raw = JSON.stringify(user);
  memoryCachedUser = raw;
  try {
    await SecureStore.setItemAsync(KEY_CACHED_USER, raw);
  } catch {
    // Ignore
  }
}

function extractMeetingSlugFromUrl(rawUrl: string): string | null {
  try {
    const parsed = Linking.parse(rawUrl);
    const cleanPath = (parsed.path ?? "").replace(/^\/+/, "");
    // lsmcomms://m/<slug> parses with hostname === "m" and path === "<slug>"
    if (parsed.hostname === "m" && cleanPath) {
      const slug = cleanPath.split("/")[0]?.trim();
      return slug ? decodeURIComponent(slug) : null;
    }
    // https://host/m/<slug>, lsmcomms:///m/<slug>, /m/<slug>, exp://.../--/m/<slug>
    const match = cleanPath.match(/(?:^|\/)m\/([^/?#]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1].trim());
    }
  } catch {
    const fallbackMatch = rawUrl.match(/(?:^|\/|:\/\/)m\/([^/?#]+)/i);
    if (fallbackMatch?.[1]) {
      try {
        return decodeURIComponent(fallbackMatch[1].trim());
      } catch {
        return fallbackMatch[1].trim();
      }
    }
  }
  return null;
}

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
  const insets = useSafeAreaInsets();
  const { mode, colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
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
  const notificationsRef = useRef<UserNotificationItem[]>(notifications);
  notificationsRef.current = notifications;
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [pendingJumpMessageId, setPendingJumpMessageId] = useState<string | null>(null);
  const [activeMeetingConversation, setActiveMeetingConversation] =
    useState<ConversationSummaryDTO | null>(null);
  const [presenceMap, setPresenceMap] = useState<Record<string, UserPresenceDTO>>({});
  const [typingByConvId, setTypingByConvId] = useState<Record<string, Record<string, string>>>({});
  const [pendingMeetingSlug, setPendingMeetingSlug] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [socketInstance, setSocketInstance] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<InAppToastState | null>(null);
  const [updateCheck, setUpdateCheck] = useState<MobileUpdateCheckResult | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeCallRef = useRef<ActiveCallState | null>(null);
  const userRef = useRef<PublicUser | null>(null);
  const selectedConversationIdRef = useRef<string | null>(null);
  const callRecoveryAttemptedRef = useRef(false);
  const deepLinkJoinInFlightRef = useRef<string | null>(null);
  const typingExpireTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const recentMissedCallToastsRef = useRef<Map<string, number>>(new Map());
  const isCallMinimizedRef = useRef(false);
  activeCallRef.current = activeCall;
  isCallMinimizedRef.current = isCallMinimized;
  userRef.current = user;
  selectedConversationIdRef.current = selectedConversationId;

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    Animated.timing(toastAnim, {
      toValue: 0,
      duration: 160,
      useNativeDriver: true,
    }).start(() => {
      setToast(null);
    });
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
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToast({
        id,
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

  const scheduleLocalNotificationIfBackgrounded = useCallback(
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
            ...(Platform.OS === "android"
              ? { channelId: input.channelId ?? "messages" }
              : {}),
          },
          trigger: null,
        });
      } catch {
        // Ignore if permissions unavailable
      }
    },
    [],
  );
  const scheduleLocalNotifRef = useRef(scheduleLocalNotificationIfBackgrounded);
  scheduleLocalNotifRef.current = scheduleLocalNotificationIfBackgrounded;

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === "android") {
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
    }
  }, []);

  useEffect(() => {
    let sub: { remove(): void } | null = null;
    try {
      sub = Notifications.addNotificationResponseReceivedListener((response) => {
        const rawData = response.notification.request.content.data as
          | Record<string, unknown>
          | undefined;
        if (!rawData) return;
        const conversationId =
          typeof rawData.conversationId === "string" ? rawData.conversationId : null;
        const slug = typeof rawData.slug === "string" ? rawData.slug : null;
        const meetingId = typeof rawData.meetingId === "string" ? rawData.meetingId : null;
        if (conversationId) {
          setActiveMeetingConversation(null);
          setPendingJumpMessageId(null);
          setSelectedConversationId(conversationId);
          setActiveTab("chats");
          if (activeCallRef.current) {
            setIsCallMinimized(true);
          }
          return;
        }
        if (slug) {
          setPendingMeetingSlug(slug);
          return;
        }
        if (meetingId) {
          setActiveTab("meetings");
          if (activeCallRef.current?.session.meeting.id === meetingId) {
            setIsCallMinimized(false);
          }
        }
      });
    } catch {
      // Ignore in non-native environments
    }
    return () => {
      sub?.remove();
    };
  }, []);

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

  const signOutCleanly = useCallback(async (reasonMessage?: string) => {
    socketRef.current?.disconnect();
    for (const t of typingExpireTimersRef.current.values()) clearTimeout(t);
    typingExpireTimersRef.current.clear();
    await Promise.all([saveToken(null), saveStoredUser(null), clearActiveCallRecovery()]);
    callRecoveryAttemptedRef.current = false;
    setToken(null);
    setUser(null);
    setOfflineStartupPending(false);
    setSelectedConversationId(null);
    setPendingJumpMessageId(null);
    setActiveMeetingConversation(null);
    setPresenceMap({});
    setTypingByConvId({});
    notificationsRef.current = [];
    setNotifications([]);
    setUnreadNotificationsCount(0);
    setNotificationsModalOpen(false);
    setActiveCall(null);
    setIsCallMinimized(false);
    setIncomingCall(null);
    setGlobalError(reasonMessage ?? null);
  }, []);

  // Авто-восстановление активного звонка/встречи после перезапуска приложения
  useEffect(() => {
    if (
      booting ||
      !token ||
      !user ||
      pendingMeetingSlug ||
      callRecoveryAttemptedRef.current ||
      activeCallRef.current
    ) {
      return;
    }
    callRecoveryAttemptedRef.current = true;
    void loadActiveCallRecovery().then(async (saved) => {
      if (!saved || activeCallRef.current) return;
      try {
        if (saved.kind === "direct_call" && saved.callId) {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, saved.callId);
          if (!activeCallRef.current) {
            setActiveCall({
              session: res.session,
              directCallId: saved.callId,
              directCallRinging: res.status === "ringing",
              initialAudio: saved.initialAudio,
              initialVideo: saved.initialVideo,
            });
          }
          return;
        }
        const session = await mobileApi.joinMeeting(serverUrl, token, saved.meetingId);
        if (!activeCallRef.current) {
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
      if (initialUrl) {
        const initialSlug = extractMeetingSlugFromUrl(initialUrl);
        if (initialSlug) {
          callRecoveryAttemptedRef.current = true;
          setPendingMeetingSlug((prev) => prev ?? initialSlug);
        }
      }

      if (!storedToken) {
        setToken(null);
        setUser(null);
        setOfflineStartupPending(false);
        return;
      }

      try {
        const meRes = await mobileApi.me(storedUrl, storedToken);
        await saveStoredUser(meRes.user);
        setToken(storedToken);
        setUser(meRes.user);
        setOfflineStartupPending(false);
        setGlobalError(null);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await signOutCleanly("Сессия истекла. Войдите снова.");
        } else {
          // Offline / transient network error at startup: preserve saved token/session and offer explicit retry
          setToken(storedToken);
          setUser(cachedUser);
          setOfflineStartupPending(true);
        }
      }
    } finally {
      setOfflineRetryBusy(false);
      setBooting(false);
    }
  }, [signOutCleanly]);

  useEffect(() => {
    void bootstrapAuth();
  }, [bootstrapAuth]);

  useEffect(() => {
    const sub = Linking.addEventListener("url", ({ url }) => {
      const slug = extractMeetingSlugFromUrl(url);
      if (slug) {
        setPendingMeetingSlug(slug);
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (booting || !token || !user || !pendingMeetingSlug) return;
    const slug = pendingMeetingSlug;
    setPendingMeetingSlug(null);

    if (activeCallRef.current) {
      if (activeCallRef.current.session.meeting.inviteSlug === slug) {
        setIsCallMinimized(false);
      } else {
        setGlobalError("Сначала завершите текущий звонок, чтобы перейти во встречу по ссылке.");
      }
      return;
    }

    if (deepLinkJoinInFlightRef.current === slug) return;
    deepLinkJoinInFlightRef.current = slug;

    void (async () => {
      try {
        const info = await mobileApi.getMeetingBySlug(serverUrl, slug);
        if (info.meeting.status === "ended") {
          setGlobalError("Встреча уже завершена.");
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
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await signOutCleanly("Сессия истекла. Войдите снова.");
          return;
        }
        setGlobalError(
          err instanceof Error ? err.message : "Не удалось открыть встречу по ссылке",
        );
      } finally {
        if (deepLinkJoinInFlightRef.current === slug) {
          deepLinkJoinInFlightRef.current = null;
        }
      }
    })();
  }, [booting, token, user, serverUrl, pendingMeetingSlug, signOutCleanly]);

  const runUpdateCheck = useCallback(
    async (targetServerUrl: string, openIfAvailable = true): Promise<MobileUpdateCheckResult | null> => {
      try {
        const res = await checkForMobileUpdate(targetServerUrl);
        setUpdateCheck(res);
        if (res.updateAvailable && res.latest && openIfAvailable) {
          setUpdateModalOpen(true);
        }
        return res;
      } catch {
        return null;
      }
    },
    [],
  );

  useEffect(() => {
    if (booting) return;
    const timer = setTimeout(() => {
      void runUpdateCheck(serverUrl, true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [booting, serverUrl, runUpdateCheck]);

  const refreshWorkspace = useCallback(
    async (baseUrl: string, authToken: string): Promise<ConversationSummaryDTO[] | null> => {
      setRefreshing(true);
      try {
        const now = new Date();
        const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
        const to = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();

        const [convRes, folderRes, userRes, meetRes, calRes, presenceRes, notifRes] =
          await Promise.all([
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
        setConversations(convRes.conversations);
        setFolders(folderRes.folders);
        setUsers(userRes.users);
        setMeetings(meetRes.meetings);
        setCalendarEvents(calRes.events);
        notificationsRef.current = notifRes.items;
        setNotifications(notifRes.items);
        setUnreadNotificationsCount(notifRes.unreadCount);
        if (presenceRes.presences.length > 0) {
          setPresenceMap((prev) => {
            const next = { ...prev };
            for (const p of presenceRes.presences) {
              next[p.userId] = p;
            }
            return next;
          });
        }
        setOfflineStartupPending(false);
        return convRes.conversations;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await signOutCleanly("Сессия истекла. Войдите снова.");
          return null;
        }
        if (err instanceof ApiError) {
          setGlobalError(err.message);
        } else {
          setOfflineStartupPending(true);
        }
        return null;
      } finally {
        setRefreshing(false);
      }
    },
    [signOutCleanly],
  );

  const currentUserId = user?.id ?? null;

  useEffect(() => {
    if (!token || !currentUserId) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setSocketInstance(null);
      setSocketConnected(false);
      return;
    }

    const syncCallsState = async () => {
      try {
        const { incomingCalls } = await mobileApi.listActiveCalls(serverUrl, token);
        const curCall = activeCallRef.current;
        const candidateCalls = curCall
          ? incomingCalls.filter(
              (c) =>
                c.callId !== curCall.session.meeting.id &&
                c.callId !== curCall.directCallId,
            )
          : incomingCalls;
        const first = candidateCalls[0];
        if (first) {
          setIncomingCall({
            callId: first.callId,
            conversationId: first.conversationId,
            conversationTitle: first.conversationTitle,
            callerId: first.callerId,
            callerName: first.callerName,
            callerAvatarUrl: first.callerAvatarUrl ?? null,
            withVideo: first.withVideo,
            callKind: first.callKind,
            inviteId: first.inviteId ?? null,
            isCallWaiting: first.isCallWaiting ?? Boolean(curCall),
          });
        } else {
          setIncomingCall(null);
        }
      } catch {
        // ignore transient errors
      }

      const curCall = activeCallRef.current;
      if (curCall?.directCallId) {
        try {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, curCall.directCallId);
          if (res.status === "ended") {
            void clearActiveCallRecovery();
            setActiveCall((prev) => (prev?.directCallId === curCall.directCallId ? null : prev));
          } else if (res.status === "active" && curCall.directCallRinging) {
            setActiveCall((prev) =>
              prev?.directCallId === curCall.directCallId
                ? { ...prev, directCallRinging: false }
                : prev,
            );
          }
        } catch (err) {
          if (err instanceof ApiError && (err.status === 404 || err.status === 409 || err.status === 410)) {
            void clearActiveCallRecovery();
            setActiveCall((prev) => (prev?.directCallId === curCall.directCallId ? null : prev));
          }
        }
      }
    };

    void refreshWorkspace(serverUrl, token);
    void syncCallsState();

    const socket = connectMobileSocket(serverUrl, token, {
      onAuthError: () => {
        void signOutCleanly("Сессия истекла. Войдите снова.");
      },
    });
    socketRef.current = socket;
    setSocketInstance(socket);

    let hasConnectedOnce = false;
    let convRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let meetingRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    socket.on("connect", () => {
      setSocketConnected(true);
      setOfflineStartupPending(false);
      if (hasConnectedOnce) {
        void refreshWorkspace(serverUrl, token);
        void syncCallsState();
      } else {
        void mobileApi
          .getUsersPresence(serverUrl, token)
          .then((presenceRes) => {
            if (presenceRes.presences.length > 0) {
              setPresenceMap((prev) => {
                const next = { ...prev };
                for (const p of presenceRes.presences) {
                  next[p.userId] = p;
                }
                return next;
              });
            }
          })
          .catch(() => {});
      }
      hasConnectedOnce = true;
    });
    socket.on("disconnect", () => setSocketConnected(false));

    const refreshConversationsDebounced = () => {
      if (convRefreshTimer) clearTimeout(convRefreshTimer);
      convRefreshTimer = setTimeout(() => {
        convRefreshTimer = null;
        void mobileApi
          .listConversations(serverUrl, token)
          .then((r) => setConversations(r.conversations))
          .catch(() => {});
      }, 200);
    };

    socket.on("conversation:updated", refreshConversationsDebounced);
    socket.on("conversation:members_updated", refreshConversationsDebounced);

    socket.on("folders:updated", () => {
      void mobileApi
        .listChatFolders(serverUrl, token)
        .then((r) => setFolders(r.folders))
        .catch(() => {});
    });

    const refreshMeetingsDebounced = () => {
      if (meetingRefreshTimer) clearTimeout(meetingRefreshTimer);
      meetingRefreshTimer = setTimeout(() => {
        meetingRefreshTimer = null;
        const now = new Date();
        const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
        const to = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
        void mobileApi
          .listMeetings(serverUrl, token)
          .then((r) => setMeetings(r.meetings))
          .catch(() => {});
        void mobileApi
          .listCalendarEvents(serverUrl, token, from, to)
          .then((r) => setCalendarEvents(r.events))
          .catch(() => {});
      }, 200);
    };

    socket.on("meeting:updated", refreshMeetingsDebounced);

    socket.on("meeting:deleted", (payload: { meetingId: string }) => {
      refreshMeetingsDebounced();
      setMeetings((prev) => prev.filter((m) => m.id !== payload.meetingId));
      if (activeCallRef.current?.session.meeting.id === payload.meetingId) {
        void clearActiveCallRecovery();
        setActiveCall(null);
        setIsCallMinimized(false);
      }
      showToastRef.current({
        title: "Встреча отменена",
        body: "Организатор отменил встречу",
        kind: "warning",
      });
    });

    socket.on("meeting:lobby_request", (payload: LobbyRequestDTO) => {
      if (
        activeCallRef.current?.session.meeting.id === payload.meetingId &&
        !isCallMinimizedRef.current
      ) {
        return;
      }
      showToastRef.current({
        title: "Запрос на вход в лобби",
        body: `${payload.displayName} ожидает допуска во встречу`,
        kind: "warning",
        actionLabel: activeCallRef.current ? "Открыть" : undefined,
        onAction: activeCallRef.current ? () => setIsCallMinimized(false) : undefined,
      });
    });

    socket.on(
      "conversation:message_notify",
      (payload: {
        conversationId: string;
        conversationTitle: string;
        conversationType: ConversationType;
        messageId: string;
        senderId: string | null;
        senderName: string;
        preview: string;
        createdAt: string;
      }) => {
        const meId = userRef.current?.id ?? currentUserId;
        if (payload.senderId && payload.senderId === meId) return;
        const isViewingThisConv =
          AppState.currentState === "active" &&
          selectedConversationIdRef.current === payload.conversationId &&
          !activeCallRef.current;
        if (isViewingThisConv) return;

        const title =
          payload.conversationType === "dm" ? payload.senderName : payload.conversationTitle;
        const body =
          payload.conversationType === "dm"
            ? payload.preview
            : `${payload.senderName}: ${payload.preview}`;

        showToastRef.current({
          title,
          body,
          kind: "info",
          actionLabel: "Открыть",
          onAction: () => {
            setActiveMeetingConversation(null);
            setPendingJumpMessageId(null);
            setSelectedConversationId(payload.conversationId);
            setActiveTab("chats");
            if (activeCallRef.current) {
              setIsCallMinimized(true);
            }
          },
        });
        void scheduleLocalNotifRef.current({
          title,
          body,
          channelId: "messages",
          data: { conversationId: payload.conversationId, messageId: payload.messageId },
        });
      },
    );

    socket.on("user:notification", (item: UserNotificationItem) => {
      if (!item?.id) return;
      const alreadyExists = notificationsRef.current.some((n) => n.id === item.id);
      if (alreadyExists) {
        const next = notificationsRef.current.map((n) => (n.id === item.id ? item : n));
        notificationsRef.current = next;
        setNotifications(next);
      } else {
        const next = [item, ...notificationsRef.current].slice(0, 50);
        notificationsRef.current = next;
        setNotifications(next);
        if (!item.readAt) {
          setUnreadNotificationsCount((c) => c + 1);
        }
      }

      const payloadObj = item.payload ?? {};
      const callId = typeof payloadObj.callId === "string" ? payloadObj.callId : null;
      const convId =
        typeof payloadObj.conversationId === "string" ? payloadObj.conversationId : null;
      const meetingId = typeof payloadObj.meetingId === "string" ? payloadObj.meetingId : null;
      const slug = typeof payloadObj.slug === "string" ? payloadObj.slug : null;

      if (item.type === "missed_call" && callId) {
        const lastShown = recentMissedCallToastsRef.current.get(callId);
        if (lastShown && Date.now() - lastShown < 3500) {
          return;
        }
        recentMissedCallToastsRef.current.set(callId, Date.now());
      }

      const kind: ToastKind =
        item.type === "missed_call"
          ? "error"
          : item.type === "meeting_deleted" || item.type === "lobby_request"
            ? "warning"
            : item.type === "meeting_invited"
              ? "success"
              : "info";

      let actionLabel: string | undefined;
      let onAction: (() => void) | undefined;
      if (item.type === "added_to_conversation" && convId) {
        actionLabel = "Открыть";
        onAction = () => {
          setActiveMeetingConversation(null);
          setPendingJumpMessageId(null);
          setSelectedConversationId(convId);
          setActiveTab("chats");
          if (activeCallRef.current) setIsCallMinimized(true);
        };
      } else if (item.type === "meeting_invited" && (slug || meetingId)) {
        actionLabel = "Открыть";
        onAction = () => {
          if (slug) {
            setPendingMeetingSlug(slug);
          } else {
            setActiveTab("meetings");
            if (activeCallRef.current) setIsCallMinimized(true);
          }
        };
      } else if (item.type === "missed_call") {
        actionLabel = "Центр";
        onAction = () => setNotificationsModalOpen(true);
      }

      showToastRef.current({
        title: item.title,
        body: item.body,
        kind,
        actionLabel,
        onAction,
      });

      if (item.type === "meeting_invited" || item.type === "missed_call") {
        void scheduleLocalNotifRef.current({
          title: item.title,
          body: item.body,
          channelId: item.type === "missed_call" ? "calls" : "messages",
          data: payloadObj,
        });
      }
    });

    socket.on("presence:update", (payload: UserPresenceDTO) => {
      setPresenceMap((prev) => ({
        ...prev,
        [payload.userId]: payload,
      }));
    });

    socket.on("user:profile_updated", (updatedUser: PublicUser) => {
      if (!updatedUser?.id) return;
      setUser((prev) => {
        if (prev && prev.id === updatedUser.id) {
          void saveStoredUser(updatedUser);
          return updatedUser;
        }
        return prev;
      });
      setUsers((prev) => prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)));
      setConversations((prev) =>
        prev.map((c) =>
          c.type === "dm" && (c.peerUser?.id === updatedUser.id || c.peerUserId === updatedUser.id)
            ? { ...c, title: updatedUser.displayName, peerUser: updatedUser }
            : c,
        ),
      );
    });

    socket.on("conversation:typing", (payload: ConversationTypingEventDTO) => {
      const meId = userRef.current?.id ?? currentUserId;
      if (payload.userId === meId) return;
      const timerKey = `${payload.conversationId}:${payload.userId}`;
      const prevTimer = typingExpireTimersRef.current.get(timerKey);
      if (prevTimer) {
        clearTimeout(prevTimer);
        typingExpireTimersRef.current.delete(timerKey);
      }

      if (!payload.isTyping) {
        setTypingByConvId((prev) => {
          const convMap = prev[payload.conversationId];
          if (!convMap || !(payload.userId in convMap)) return prev;
          const nextConv = { ...convMap };
          delete nextConv[payload.userId];
          return { ...prev, [payload.conversationId]: nextConv };
        });
        return;
      }

      setTypingByConvId((prev) => ({
        ...prev,
        [payload.conversationId]: {
          ...(prev[payload.conversationId] ?? {}),
          [payload.userId]: payload.displayName,
        },
      }));
      const timer = setTimeout(() => {
        typingExpireTimersRef.current.delete(timerKey);
        setTypingByConvId((prev) => {
          const convMap = prev[payload.conversationId];
          if (!convMap || !(payload.userId in convMap)) return prev;
          const nextConv = { ...convMap };
          delete nextConv[payload.userId];
          return { ...prev, [payload.conversationId]: nextConv };
        });
      }, 5000);
      typingExpireTimersRef.current.set(timerKey, timer);
    });

    socket.on("message:new", (msg: ChatMessageDTO) => {
      if (!msg.senderId) return;
      const timerKey = `${msg.conversationId}:${msg.senderId}`;
      const prevTimer = typingExpireTimersRef.current.get(timerKey);
      if (prevTimer) {
        clearTimeout(prevTimer);
        typingExpireTimersRef.current.delete(timerKey);
      }
      setTypingByConvId((prev) => {
        const convMap = prev[msg.conversationId];
        if (!convMap || !(msg.senderId! in convMap)) return prev;
        const nextConv = { ...convMap };
        delete nextConv[msg.senderId!];
        return { ...prev, [msg.conversationId]: nextConv };
      });
    });

    socket.on("conversation:read", (payload: ConversationReadEventDTO) => {
      const meId = userRef.current?.id ?? currentUserId;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== payload.conversationId) return c;
          if (payload.userId === meId) {
            return { ...c, unreadCount: 0, markedUnread: false };
          }
          if (c.type === "dm") {
            const existingTs = c.peerLastReadAt ? Date.parse(c.peerLastReadAt) : 0;
            const incomingTs = Date.parse(payload.lastReadAt);
            if (!c.peerLastReadAt || incomingTs >= existingTs) {
              return { ...c, peerLastReadAt: payload.lastReadAt };
            }
          }
          return c;
        }),
      );
    });

    socket.on("call:incoming", (payload: IncomingCallPayload) => {
      const cur = activeCallRef.current;
      if (
        cur &&
        (payload.callId === cur.session.meeting.id || payload.callId === cur.directCallId)
      ) {
        return;
      }
      setIncomingCall({
        ...payload,
        isCallWaiting: payload.isCallWaiting ?? Boolean(cur),
      });
      void scheduleLocalNotifRef.current({
        title: payload.callKind === "meeting" ? "Приглашение в созвон" : "Входящий звонок",
        body: `${payload.callerName} · ${payload.conversationTitle}`,
        channelId: "calls",
        data: { callId: payload.callId, conversationId: payload.conversationId },
      });
    });

    socket.on("call:answered_elsewhere", (payload: { callId: string }) => {
      setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
    });

    socket.on("call:accepted", (payload: { callId: string }) => {
      setActiveCall((prev) =>
        prev?.directCallId === payload.callId ? { ...prev, directCallRinging: false } : prev,
      );
    });

    socket.on("call:ended", (payload: { callId: string; reason?: string }) => {
      setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
      setActiveCall((prev) => {
        if (prev?.directCallId === payload.callId) {
          void clearActiveCallRecovery();
          return null;
        }
        return prev;
      });
      if (payload.reason === "missed") {
        const lastShown = recentMissedCallToastsRef.current.get(payload.callId);
        if (!lastShown || Date.now() - lastShown >= 3500) {
          recentMissedCallToastsRef.current.set(payload.callId, Date.now());
          showToastRef.current({
            title: "Пропущенный звонок",
            body: "Абонент не ответил на вызов",
            kind: "error",
          });
        }
      } else if (payload.reason === "declined") {
        showToastRef.current({
          title: "Вызов отклонён",
          kind: "warning",
        });
      } else if (payload.reason === "cancelled") {
        showToastRef.current({
          title: "Вызов отменён",
          kind: "info",
        });
      }
    });

    const detachAppState = attachMobileAppStateRecovery(socket, () => {
      void refreshWorkspace(serverUrl, token);
      void syncCallsState();
    });

    return () => {
      if (convRefreshTimer) clearTimeout(convRefreshTimer);
      if (meetingRefreshTimer) clearTimeout(meetingRefreshTimer);
      for (const t of typingExpireTimersRef.current.values()) clearTimeout(t);
      typingExpireTimersRef.current.clear();
      detachAppState();
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setSocketInstance((prev) => (prev === socket ? null : prev));
      setSocketConnected(false);
    };
  }, [serverUrl, token, currentUserId, refreshWorkspace, signOutCleanly]);

  const messengerRoomIdsKey = useMemo(
    () =>
      conversations
        .filter((c) => c.type !== "meeting")
        .slice(0, 50)
        .map((c) => c.id)
        .sort()
        .join(","),
    [conversations],
  );

  // Join active messenger conversation rooms so ChatsScreen receives live typing & read receipts
  useEffect(() => {
    if (!socketInstance || !messengerRoomIdsKey) return;
    const ids = messengerRoomIdsKey.split(",").filter(Boolean);
    const leaves = ids.map((id) => joinMobileConversationRoom(socketInstance, id));
    return () => {
      for (const leave of leaves) leave();
    };
  }, [socketInstance, messengerRoomIdsKey]);

  const selectedConversation = useMemo(() => {
    if (!selectedConversationId) return null;
    return (
      conversations.find((c) => c.id === selectedConversationId) ??
      (activeMeetingConversation?.id === selectedConversationId
        ? activeMeetingConversation
        : null)
    );
  }, [conversations, selectedConversationId, activeMeetingConversation]);

  const totalUnread = useMemo(
    () =>
      conversations
        .filter((c) => c.type !== "meeting" && !c.isArchived)
        .reduce(
          (acc, c) => acc + (c.unreadCount > 0 ? c.unreadCount : c.markedUnread ? 1 : 0),
          0,
        ),
    [conversations],
  );

  const handleAuthenticated = async (payload: {
    serverUrl: string;
    token: string;
    user: PublicUser;
  }) => {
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
  };

  const handleLogout = async () => {
    await signOutCleanly();
  };

  const handleChangeServerUrl = async (nextUrl: string) => {
    const saved = await saveServerUrl(nextUrl);
    await Promise.all([saveToken(null), saveStoredUser(null), clearActiveCallRecovery()]);
    callRecoveryAttemptedRef.current = false;
    setServerUrl(saved);
    setToken(null);
    setUser(null);
    setOfflineStartupPending(false);
    setSelectedConversationId(null);
    setPendingJumpMessageId(null);
    setActiveMeetingConversation(null);
    setPresenceMap({});
    setTypingByConvId({});
    notificationsRef.current = [];
    setNotifications([]);
    setUnreadNotificationsCount(0);
    setNotificationsModalOpen(false);
    setActiveCall(null);
    setIsCallMinimized(false);
  };

  const handleCreateDm = async (targetUserId: string) => {
    if (!token) return;
    const res = await mobileApi.createDm(serverUrl, token, targetUserId);
    setConversations((prev) => [
      res.conversation,
      ...prev.filter((c) => c.id !== res.conversation.id),
    ]);
    setActiveMeetingConversation(null);
    setPendingJumpMessageId(null);
    setSelectedConversationId(res.conversation.id);
    setActiveTab("chats");
  };

  const handleCreateGroup = async (title: string, memberIds: string[]) => {
    if (!token) return;
    const res = await mobileApi.createGroup(serverUrl, token, { title, memberIds });
    setConversations((prev) => [
      res.conversation,
      ...prev.filter((c) => c.id !== res.conversation.id),
    ]);
    setActiveMeetingConversation(null);
    setPendingJumpMessageId(null);
    setSelectedConversationId(res.conversation.id);
    setActiveTab("chats");
  };

  const handleChannelJoinedOrCreated = (
    conv: ConversationSummaryDTO,
    openImmediately = true,
  ) => {
    setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
    if (openImmediately) {
      setActiveMeetingConversation(null);
      setPendingJumpMessageId(null);
      setSelectedConversationId(conv.id);
      setActiveTab("chats");
    }
  };

  const handleConversationUpdated = (updated: ConversationSummaryDTO) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)),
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
    conversationId: string,
    prefs: { mutedUntil?: string | null; isArchived?: boolean; markedUnread?: boolean },
  ) => {
    if (!token) return;
    const res = await mobileApi.updateConversationPreferences(serverUrl, token, conversationId, prefs);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              mutedUntil: res.preferences.mutedUntil,
              isArchived: res.preferences.isArchived,
              markedUnread: res.preferences.markedUnread,
            }
          : c,
      ),
    );
  };

  const handleMarkConversationRead = async (conversationId: string) => {
    if (!token) return;
    await mobileApi.markConversationRead(serverUrl, token, conversationId);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === conversationId ? { ...c, unreadCount: 0, markedUnread: false } : c,
      ),
    );
  };

  const handleLeaveConversation = async (conversationId: string) => {
    if (!token || !user) return;
    await mobileApi.removeConversationMember(serverUrl, token, conversationId, user.id);
    setConversations((prev) => prev.filter((c) => c.id !== conversationId));
    if (selectedConversationId === conversationId) {
      setSelectedConversationId(null);
      setPendingJumpMessageId(null);
      setActiveMeetingConversation(null);
    }
  };

  const handleStartDirectCall = async (conversationId: string, withVideo: boolean) => {
    if (!token) return;
    try {
      const res = await mobileApi.startDirectCall(serverUrl, token, conversationId, withVideo);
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

  const handleStartCallWithUser = async (targetUserId: string, withVideo: boolean) => {
    if (!token) return;
    try {
      const res = await mobileApi.createDm(serverUrl, token, targetUserId);
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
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
    const joined = await mobileApi.joinMeeting(serverUrl, token, created.meeting.id);
    setActiveCall({
      session: joined,
      directCallId: null,
      directCallRinging: false,
      initialAudio: true,
      initialVideo: true,
    });
  };

  const handleJoinMeeting = async (meetingId: string) => {
    if (!token) return;
    const joined = await mobileApi.joinMeeting(serverUrl, token, meetingId);
    setActiveCall({
      session: joined,
      directCallId: null,
      directCallRinging: false,
      initialAudio: true,
      initialVideo: true,
    });
  };

  const handleOpenMeetingChat = async (meeting: MeetingSummary) => {
    if (!token) return;
    setPendingJumpMessageId(null);
    const latestConvs = (await refreshWorkspace(serverUrl, token)) ?? conversations;
    const found = latestConvs.find((c) => c.id === meeting.conversationId);
    if (found) {
      setActiveMeetingConversation(null);
      setSelectedConversationId(found.id);
    } else {
      const isMeetingModerator = Boolean(
        meeting.isModerator ||
          meeting.participants?.some(
            (p) => p.userId === user?.id && p.role === "moderator",
          ),
      );
      const resolvedMyRole: MemberRole =
        meeting.isOrganizer || user?.role === "admin"
          ? "owner"
          : isMeetingModerator
            ? "moderator"
            : "member";
      const syntheticMeetingConv: ConversationSummaryDTO = {
        id: meeting.conversationId,
        type: "meeting",
        title: meeting.title,
        description: meeting.description,
        isBroadcast: false,
        isPublic: false,
        isExternalAllowed: meeting.allowExternalGuests,
        hasExternalParticipants: false,
        myRole: resolvedMyRole,
        memberCount: Math.max(1, meeting.participants?.length ?? 1),
        unreadCount: 0,
        isPinned: false,
        pinOrder: null,
        peerUser: null,
        lastMessage: null,
        createdAt: meeting.createdAt,
      };
      setActiveMeetingConversation(syntheticMeetingConv);
      setSelectedConversationId(meeting.conversationId);
    }
    setActiveTab("chats");
  };

  const handleRemoteCallEnded = useCallback(async (reasonMessage?: string) => {
    setActiveCall(null);
    setIsCallMinimized(false);
    await clearActiveCallRecovery();
    if (reasonMessage) {
      setGlobalError(reasonMessage);
    }
  }, []);

  const handleLeaveCall = async () => {
    const cur = activeCall;
    setActiveCall(null);
    setIsCallMinimized(false);
    await clearActiveCallRecovery();
    if (cur?.directCallId && token) {
      try {
        await mobileApi.endDirectCall(serverUrl, token, cur.directCallId);
      } catch {
        // Ignore
      }
    }
  };

  const handleAcceptIncoming = async (call: IncomingCallPayload) => {
    setIncomingCall(null);
    if (!token) return;
    try {
      const previousCall = activeCallRef.current;
      if (previousCall) {
        setActiveCall(null);
        setIsCallMinimized(false);
        await clearActiveCallRecovery();
        if (previousCall.directCallId) {
          await mobileApi.endDirectCall(serverUrl, token, previousCall.directCallId).catch(() => {});
        }
      }
      const res = await mobileApi.acceptDirectCall(serverUrl, token, call.callId);
      const isDirectCall = res.callKind !== "meeting" && call.callKind !== "meeting";
      setActiveCall({
        session: res.session,
        directCallId: isDirectCall ? call.callId : null,
        directCallRinging: false,
        initialAudio: true,
        initialVideo: call.withVideo,
      });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Не удалось принять вызов");
    }
  };

  const handleDeclineIncoming = async (call: IncomingCallPayload) => {
    setIncomingCall(null);
    if (!token) return;
    try {
      await mobileApi.declineDirectCall(serverUrl, token, call.callId);
    } catch {
      // Ignore
    }
  };

  const handleMarkNotificationsRead = async (ids?: string[]) => {
    if (!token || notificationsBusy) return;
    setNotificationsBusy(true);
    try {
      const res = await mobileApi.markNotificationsRead(
        serverUrl,
        token,
        ids && ids.length > 0 ? { ids } : { all: true },
      );
      const nowIso = new Date().toISOString();
      setNotifications((prev) => {
        const next = prev.map((item) =>
          !ids || ids.length === 0 || ids.includes(item.id)
            ? { ...item, readAt: item.readAt ?? nowIso }
            : item,
        );
        notificationsRef.current = next;
        return next;
      });
      setUnreadNotificationsCount(res.unreadCount);
    } catch {
      // Ignore transient error
    } finally {
      setNotificationsBusy(false);
    }
  };

  const handleNotificationAction = async (item: UserNotificationItem) => {
    if (!item.readAt) {
      void handleMarkNotificationsRead([item.id]);
    }
    const payloadObj = item.payload ?? {};
    const convId = typeof payloadObj.conversationId === "string" ? payloadObj.conversationId : null;
    const callerId = typeof payloadObj.callerId === "string" ? payloadObj.callerId : null;
    const meetingId = typeof payloadObj.meetingId === "string" ? payloadObj.meetingId : null;
    const slug = typeof payloadObj.slug === "string" ? payloadObj.slug : null;

    setNotificationsModalOpen(false);

    if (item.type === "missed_call") {
      if (convId) {
        await handleStartDirectCall(convId, false);
      } else if (callerId) {
        await handleStartCallWithUser(callerId, false);
      }
      return;
    }

    if (item.type === "meeting_invited") {
      if (activeCallRef.current) {
        showToast({
          title: "Сначала завершите текущий звонок",
          kind: "warning",
        });
        return;
      }
      if (meetingId) {
        try {
          await handleJoinMeeting(meetingId);
        } catch (err) {
          showToast({
            title: "Не удалось войти во встречу",
            body: err instanceof Error ? err.message : undefined,
            kind: "error",
          });
        }
      } else if (slug) {
        setPendingMeetingSlug(slug);
      }
      return;
    }

    if (item.type === "added_to_conversation" && convId) {
      setActiveMeetingConversation(null);
      setPendingJumpMessageId(null);
      setSelectedConversationId(convId);
      setActiveTab("chats");
      if (activeCallRef.current) setIsCallMinimized(true);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />

      {booting ? (
        <View style={styles.bootCenter}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={styles.bootText}>Запуск LSM.Comms...</Text>
        </View>
      ) : token && !user && offlineStartupPending ? (
        <View style={styles.offlineCenter}>
          <Ionicons name="cloud-offline-outline" size={44} color={colors.warning} />
          <Text style={styles.offlineTitle}>Нет сети</Text>
          <Text style={styles.offlineDesc}>
            Не удалось проверить сессию на сервере. Сохранённый вход сохранён — повторите
            подключение, когда появится интернет.
          </Text>
          <Pressable
            style={({ pressed }) => [
              styles.offlineRetryBtn,
              offlineRetryBusy && { opacity: 0.6 },
              pressed && { opacity: 0.72 },
            ]}
            disabled={offlineRetryBusy}
            onPress={() => void bootstrapAuth()}
          >
            {offlineRetryBusy ? (
              <ActivityIndicator color="#111827" size="small" />
            ) : (
              <Text style={styles.offlineRetryBtnText}>Нет сети — Повторить</Text>
            )}
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.offlineLogoutBtn, pressed && { opacity: 0.72 }]}
            onPress={() => void handleLogout()}
          >
            <Text style={styles.offlineLogoutText}>Войти в другой аккаунт</Text>
          </Pressable>
        </View>
      ) : !token || !user ? (
        <View style={styles.mainWrap}>
          {globalError && (
            <Pressable
              style={({ pressed }) => [styles.errorBanner, pressed && { opacity: 0.72 }]}
              onPress={() => setGlobalError(null)}
            >
              <Text style={styles.errorText}>{globalError}</Text>
            </Pressable>
          )}
          <AuthScreen
            initialServerUrl={serverUrl}
            onAuthenticated={(p) => {
              setGlobalError(null);
              void handleAuthenticated(p);
            }}
          />
        </View>
      ) : (
        <View style={styles.mainWrap}>
          {offlineStartupPending && (
            <Pressable
              style={({ pressed }) => [styles.offlineBanner, pressed && { opacity: 0.72 }]}
              disabled={offlineRetryBusy}
              onPress={() => void bootstrapAuth()}
            >
              <Ionicons name="cloud-offline-outline" size={14} color={colors.warningBannerText} />
              <Text style={styles.offlineBannerText}>
                {offlineRetryBusy ? "Подключение..." : "Нет сети — Повторить"}
              </Text>
            </Pressable>
          )}
          {globalError && (
            <Pressable
              style={({ pressed }) => [styles.errorBanner, pressed && { opacity: 0.72 }]}
              onPress={() => setGlobalError(null)}
            >
              <Text style={styles.errorText}>{globalError}</Text>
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
                presenceMap={presenceMap}
                socket={socketInstance}
                initialJumpMessageId={pendingJumpMessageId}
                onJumpHandled={() => setPendingJumpMessageId(null)}
                onConversationUpdated={handleConversationUpdated}
                onLeftConversation={(cid) => {
                  setConversations((prev) => prev.filter((c) => c.id !== cid));
                  setSelectedConversationId(null);
                  setPendingJumpMessageId(null);
                  setActiveMeetingConversation(null);
                }}
                onBack={() => {
                  setSelectedConversationId(null);
                  setPendingJumpMessageId(null);
                  setActiveMeetingConversation(null);
                }}
                onStartDirectCall={(cid, v) => void handleStartDirectCall(cid, v)}
              />
            ) : (
              <View style={styles.mainWrap}>
                <View style={styles.topAppHeader}>
                  <View style={styles.topAppHeaderLeft}>
                    <Text style={styles.topAppHeaderTitle}>{TAB_TITLES[activeTab]}</Text>
                    <View
                      style={[
                        styles.connDot,
                        { backgroundColor: socketConnected ? colors.success : colors.warning },
                      ]}
                    />
                  </View>
                  <Pressable
                    testID="mobile-notifications-bell-btn"
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.notifBellBtn,
                      pressed && { opacity: 0.72 },
                    ]}
                    onPress={() => setNotificationsModalOpen(true)}
                    accessibilityLabel="Центр уведомлений"
                  >
                    <Ionicons
                      name={
                        unreadNotificationsCount > 0
                          ? "notifications"
                          : "notifications-outline"
                      }
                      size={20}
                      color={unreadNotificationsCount > 0 ? colors.primary : colors.text}
                    />
                    {unreadNotificationsCount > 0 && (
                      <View style={styles.notifBellBadge}>
                        <Text style={styles.notifBellBadgeText}>
                          {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                </View>

                <View style={{ flex: 1 }}>
                  {activeTab === "chats" && (
                    <ChatsScreen
                      serverUrl={serverUrl}
                      token={token}
                      conversations={conversations}
                      folders={folders}
                      users={users}
                      currentUserId={user.id}
                      currentUserRole={user.role}
                      presenceMap={presenceMap}
                      typingByConvId={typingByConvId}
                      refreshing={refreshing}
                      onRefresh={() => void refreshWorkspace(serverUrl, token)}
                      onSelectConversation={(c, targetMessageId) => {
                        const exists = conversations.some((x) => x.id === c.id);
                        setActiveMeetingConversation(exists ? null : c);
                        setPendingJumpMessageId(targetMessageId ?? null);
                        setSelectedConversationId(c.id);
                      }}
                      onCreateDm={handleCreateDm}
                      onCreateGroup={handleCreateGroup}
                      onChannelJoinedOrCreated={handleChannelJoinedOrCreated}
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
                      presenceMap={presenceMap}
                      refreshing={refreshing}
                      onRefresh={() => void refreshWorkspace(serverUrl, token)}
                      onStartDm={(uid) => {
                        void handleCreateDm(uid).catch((err) => {
                          setGlobalError(
                            err instanceof Error ? err.message : "Не удалось открыть личный чат",
                          );
                        });
                      }}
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
                      onUserUpdated={(updatedUser) => {
                        setUser(updatedUser);
                        void saveStoredUser(updatedUser);
                        setUsers((prev) =>
                          prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)),
                        );
                      }}
                      onChangeServerUrl={handleChangeServerUrl}
                      onCheckForUpdates={() => runUpdateCheck(serverUrl, true)}
                      onLogout={() => void handleLogout()}
                    />
                  )}
                </View>

                {/* Нижний таб-бар */}
                <View style={styles.tabBar}>
                  <Pressable
                    testID="mobile-tab-chats"
                    style={({ pressed }) => [styles.tabItem, pressed && { opacity: 0.72 }]}
                    onPress={() => setActiveTab("chats")}
                  >
                    <View
                      style={[
                        styles.tabIconPill,
                        activeTab === "chats" && styles.tabIconPillActive,
                      ]}
                    >
                      <Ionicons
                        name={activeTab === "chats" ? "chatbubbles" : "chatbubbles-outline"}
                        size={21}
                        color={activeTab === "chats" ? colors.primary : colors.textMuted}
                      />
                      {totalUnread > 0 && (
                        <View style={styles.tabBadge}>
                          <Text style={styles.tabBadgeText}>
                            {totalUnread > 99 ? "99+" : totalUnread}
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.tabLabel, activeTab === "chats" && styles.tabLabelActive]}>
                      Чаты
                    </Text>
                  </Pressable>

                  <Pressable
                    testID="mobile-tab-contacts"
                    style={({ pressed }) => [styles.tabItem, pressed && { opacity: 0.72 }]}
                    onPress={() => setActiveTab("contacts")}
                  >
                    <View
                      style={[
                        styles.tabIconPill,
                        activeTab === "contacts" && styles.tabIconPillActive,
                      ]}
                    >
                      <Ionicons
                        name={activeTab === "contacts" ? "people" : "people-outline"}
                        size={21}
                        color={activeTab === "contacts" ? colors.primary : colors.textMuted}
                      />
                    </View>
                    <Text
                      style={[styles.tabLabel, activeTab === "contacts" && styles.tabLabelActive]}
                    >
                      Контакты
                    </Text>
                  </Pressable>

                  <Pressable
                    testID="mobile-tab-meetings"
                    style={({ pressed }) => [styles.tabItem, pressed && { opacity: 0.72 }]}
                    onPress={() => setActiveTab("meetings")}
                  >
                    <View
                      style={[
                        styles.tabIconPill,
                        activeTab === "meetings" && styles.tabIconPillActive,
                      ]}
                    >
                      <Ionicons
                        name={activeTab === "meetings" ? "videocam" : "videocam-outline"}
                        size={21}
                        color={activeTab === "meetings" ? colors.primary : colors.textMuted}
                      />
                    </View>
                    <Text
                      style={[styles.tabLabel, activeTab === "meetings" && styles.tabLabelActive]}
                    >
                      Встречи
                    </Text>
                  </Pressable>

                  <Pressable
                    testID="mobile-tab-settings"
                    style={({ pressed }) => [styles.tabItem, pressed && { opacity: 0.72 }]}
                    onPress={() => setActiveTab("settings")}
                  >
                    <View
                      style={[
                        styles.tabIconPill,
                        activeTab === "settings" && styles.tabIconPillActive,
                      ]}
                    >
                      <Ionicons
                        name={activeTab === "settings" ? "settings" : "settings-outline"}
                        size={21}
                        color={activeTab === "settings" ? colors.primary : colors.textMuted}
                      />
                    </View>
                    <Text
                      style={[styles.tabLabel, activeTab === "settings" && styles.tabLabelActive]}
                    >
                      Настройки
                    </Text>
                  </Pressable>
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
                onCallEndedRemotely={(msg) => void handleRemoteCallEnded(msg)}
                onShowToast={showToast}
              />
            )}
          </View>
        )}

        <IncomingCallOverlay
          serverUrl={serverUrl}
          call={incomingCall}
          isCallWaiting={Boolean(incomingCall && activeCall)}
          onAccept={(c) => void handleAcceptIncoming(c)}
          onDecline={(c) => void handleDeclineIncoming(c)}
        />

        <Modal
          visible={notificationsModalOpen}
          animationType="slide"
          transparent
          statusBarTranslucent
          onRequestClose={() => setNotificationsModalOpen(false)}
        >
          <View style={styles.notifBackdrop}>
            <View
              style={[
                styles.notifSheet,
                { paddingBottom: Math.max(insets.bottom, 12) + 8 },
              ]}
            >
              <View style={styles.notifHeader}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Ionicons name="notifications-outline" size={19} color={colors.primary} />
                  <Text style={styles.notifTitle}>Уведомления</Text>
                  {unreadNotificationsCount > 0 && (
                    <View style={styles.notifHeaderCountPill}>
                      <Text style={styles.notifHeaderCountText}>{unreadNotificationsCount}</Text>
                    </View>
                  )}
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  {unreadNotificationsCount > 0 && (
                    <Pressable
                      testID="mobile-notifications-read-all-btn"
                      disabled={notificationsBusy}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.notifReadAllBtn,
                        pressed && { opacity: 0.72 },
                      ]}
                      onPress={() => void handleMarkNotificationsRead()}
                    >
                      <Ionicons name="checkmark-done-outline" size={15} color={colors.primary} />
                      <Text style={styles.notifReadAllText}>Прочитать все</Text>
                    </Pressable>
                  )}
                  <Pressable
                    hitSlop={8}
                    onPress={() => setNotificationsModalOpen(false)}
                  >
                    <Ionicons name="close" size={22} color={colors.textMuted} />
                  </Pressable>
                </View>
              </View>

              <FlatList
                data={notifications}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: 12, gap: 8, flexGrow: 1 }}
                ListEmptyComponent={
                  <View style={styles.notifEmpty}>
                    <Ionicons
                      name="notifications-off-outline"
                      size={32}
                      color={colors.textDim}
                    />
                    <Text style={styles.notifEmptyText}>Уведомлений пока нет</Text>
                  </View>
                }
                renderItem={({ item }) => {
                  const isUnread = !item.readAt;
                  const actionLabel =
                    item.type === "missed_call"
                      ? "Перезвонить"
                      : item.type === "meeting_invited"
                        ? "Войти"
                        : item.type === "added_to_conversation"
                          ? "Открыть"
                          : null;
                  const iconColor =
                    item.type === "missed_call"
                      ? colors.danger
                      : item.type === "meeting_invited"
                        ? colors.success
                        : item.type === "meeting_deleted" || item.type === "lobby_request"
                          ? colors.warning
                          : colors.primary;

                  return (
                    <Pressable
                      onPress={() => void handleNotificationAction(item)}
                      style={({ pressed }) => [
                        styles.notifItem,
                        isUnread && styles.notifItemUnread,
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <View style={[styles.notifIconCircle, { backgroundColor: `${iconColor}20` }]}>
                        <Ionicons
                          name={getNotificationIconName(item.type)}
                          size={18}
                          color={iconColor}
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Text style={styles.notifItemTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
                          {isUnread && <View style={styles.notifUnreadDot} />}
                        </View>
                        {Boolean(item.body) && (
                          <Text style={styles.notifItemBody} numberOfLines={2}>
                            {item.body}
                          </Text>
                        )}
                        <Text style={styles.notifItemTime}>
                          {formatShortDateTime(item.createdAt)}
                        </Text>
                      </View>
                      {actionLabel && (
                        <Pressable
                          hitSlop={6}
                          style={({ pressed }) => [
                            styles.notifQuickActionBtn,
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={() => void handleNotificationAction(item)}
                        >
                          <Text style={styles.notifQuickActionText}>{actionLabel}</Text>
                        </Pressable>
                      )}
                    </Pressable>
                  );
                }}
              />
            </View>
          </View>
        </Modal>

        <UpdateModal
          visible={updateModalOpen && Boolean(updateCheck?.latest)}
          serverUrl={serverUrl}
          currentVersion={updateCheck?.currentVersion ?? "0.1.0"}
          currentBuild={updateCheck?.currentBuild ?? 1}
          release={updateCheck?.latest ?? null}
          mandatory={Boolean(updateCheck?.mandatory)}
          onDismiss={() => setUpdateModalOpen(false)}
        />

        {toast && (
          <Animated.View
            testID="mobile-inapp-toast"
            style={[
              styles.toastContainer,
              {
                opacity: toastAnim,
                transform: [
                  {
                    translateY: toastAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-70, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <View
              style={[
                styles.toastAccent,
                {
                  backgroundColor:
                    toast.kind === "success"
                      ? colors.success
                      : toast.kind === "warning"
                        ? colors.warning
                        : toast.kind === "error"
                          ? colors.danger
                          : colors.primary,
                },
              ]}
            />
            <View style={styles.toastBodyWrap}>
              <Text style={styles.toastTitle} numberOfLines={1}>
                {toast.title}
              </Text>
              {Boolean(toast.body) && (
                <Text style={styles.toastBody} numberOfLines={2}>
                  {toast.body}
                </Text>
              )}
            </View>
            {toast.actionLabel && toast.onAction && (
              <Pressable
                hitSlop={6}
                style={({ pressed }) => [
                  styles.toastActionBtn,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => {
                  const fn = toast.onAction;
                  dismissToast();
                  fn?.();
                }}
              >
                <Text style={styles.toastActionText}>{toast.actionLabel}</Text>
              </Pressable>
            )}
            <Pressable hitSlop={8} onPress={dismissToast} style={styles.toastCloseBtn}>
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          </Animated.View>
        )}
    </SafeAreaView>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    safeArea: { flex: 1, backgroundColor: colors.bg },
    bootCenter: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
    bootText: { color: colors.textMuted, fontSize: 13 },
    mainWrap: { flex: 1 },
    errorBanner: {
      backgroundColor: colors.dangerSurface,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    errorText: { color: colors.dangerText, fontSize: 12, textAlign: "center" },
    offlineBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: colors.warningBannerBg,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    offlineBannerText: { color: colors.warningBannerText, fontSize: 12, fontWeight: "600" },
    offlineCenter: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 28,
      gap: 12,
    },
    offlineTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
    offlineDesc: { color: colors.textMuted, fontSize: 13, textAlign: "center", lineHeight: 19 },
    offlineRetryBtn: {
      backgroundColor: colors.warning,
      borderRadius: 12,
      paddingHorizontal: 20,
      paddingVertical: 12,
      minWidth: 200,
      alignItems: "center",
    },
    offlineRetryBtnText: { color: "#111827", fontSize: 14, fontWeight: "700" },
    offlineLogoutBtn: { paddingVertical: 8, paddingHorizontal: 12 },
    offlineLogoutText: { color: colors.textMuted, fontSize: 13 },
    tabBar: {
      flexDirection: "row",
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
      paddingVertical: 6,
    },
    tabItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, minHeight: 46 },
    tabIconPill: {
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 3,
      alignItems: "center",
      justifyContent: "center",
    },
    tabIconPillActive: {
      backgroundColor: colors.primarySurface,
    },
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
    tabBadgeText: { color: "#fff", fontSize: 9, fontWeight: "700" },
    topAppHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 8,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    topAppHeaderLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    topAppHeaderTitle: {
      color: colors.text,
      fontSize: 17,
      fontWeight: "700",
    },
    connDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    notifBellBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    notifBellBadge: {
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
    notifBellBadgeText: { color: "#fff", fontSize: 9, fontWeight: "800" },
    notifBackdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: "flex-end",
    },
    notifSheet: {
      maxHeight: "82%",
      minHeight: 280,
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
    },
    notifHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    notifTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
    notifHeaderCountPill: {
      backgroundColor: colors.primarySurface,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    notifHeaderCountText: { color: colors.primary, fontSize: 11, fontWeight: "700" },
    notifReadAllBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.primarySurface,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    notifReadAllText: { color: colors.primary, fontSize: 11.5, fontWeight: "700" },
    notifEmpty: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 48,
      gap: 8,
    },
    notifEmptyText: { color: colors.textMuted, fontSize: 13 },
    notifItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: colors.bg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 11,
    },
    notifItemUnread: {
      borderColor: colors.infoBorder,
      backgroundColor: colors.primarySurface,
    },
    notifIconCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    notifItemTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700", flexShrink: 1 },
    notifUnreadDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: colors.primary,
    },
    notifItemBody: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
    notifItemTime: { color: colors.textDim, fontSize: 10.5 },
    notifQuickActionBtn: {
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    notifQuickActionText: { color: "#fff", fontSize: 11.5, fontWeight: "700" },
    toastContainer: {
      position: "absolute",
      top: 8,
      left: 12,
      right: 12,
      zIndex: 9999,
      elevation: 28,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surfaceElevated,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
      shadowColor: "#000",
      shadowOpacity: 0.35,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
    },
    toastAccent: {
      width: 4,
      alignSelf: "stretch",
    },
    toastBodyWrap: {
      flex: 1,
      paddingHorizontal: 11,
      paddingVertical: 10,
      gap: 2,
      minWidth: 0,
    },
    toastTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
    toastBody: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
    toastActionBtn: {
      backgroundColor: colors.primarySurface,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      marginRight: 4,
    },
    toastActionText: { color: colors.primary, fontSize: 12, fontWeight: "700" },
    toastCloseBtn: {
      paddingHorizontal: 10,
      paddingVertical: 12,
    },
  });
