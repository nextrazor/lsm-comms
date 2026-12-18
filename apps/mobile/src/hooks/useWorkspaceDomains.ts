import {
  buildQuickTagPool,
  type ExchangeAccountDTO,
  getMeetingJoinAvailability,
  isPlushkinDm,
  isSessionExpiredHttpStatus,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, mobileApi } from "../api";
import type { MobileNavSection } from "../components/shell/MobileBottomNav";
import { cancelNativeConversationNotification } from "../nativeNotifications";
import { aiProgressStore, presenceStore, typingStore } from "../realtimeStores";
import { getSoundEnabled, saveSoundEnabled } from "../storage";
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
} from "../types";
import type { ShowToastFn } from "./appSocketHandlers";
import { useCallActions, useDevicePushRegistration } from "./useWorkspaceCalls";

export interface UseWorkspaceDomainsParams {
  serverUrl: string;
  token: string | null;
  user: PublicUser | null;
  activeCall: ActiveCallState | null;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  setGlobalError: (msg: string | null) => void;
  setOfflineStartupPending: (v: boolean) => void;
  signOutCleanly: (reason?: string) => Promise<void>;
  showToast: ShowToastFn;
  onNavigateTab: (tab: MobileNavSection | "admin") => void;
  onSelectConversationId: (id: string | null, jumpId?: string | null) => void;
  onOpenPreJoin: (target: { meeting?: MeetingSummary; meetingId?: string; slug?: string }) => void;
}

export function useWorkspaceDomains(p: UseWorkspaceDomainsParams) {
  const [conversations, setConversations] = useState<ConversationSummaryDTO[]>([]);
  const [folders, setFolders] = useState<ChatFolderDTO[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [quickTagPool, setQuickTagPool] = useState<string[]>([]);
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventDTO[]>([]);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exchangeAccount, setExchangeAccount] = useState<ExchangeAccountDTO | null>(null);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [unseenMeetingsCount, setUnseenMeetingsCount] = useState(0);
  const [calendarRefreshSignal, setCalendarRefreshSignal] = useState(0);
  const [mailRefreshSignal, setMailRefreshSignal] = useState(0);
  const [soundEnabled, setSoundEnabledState] = useState(true);
  const [activeMeetingConversation, setActiveMeetingConversation] =
    useState<ConversationSummaryDTO | null>(null);

  const { activeDeviceToken, unregisterDevicePushToken } = useDevicePushRegistration(
    p.serverUrl,
    p.token,
    p.user,
  );

  useEffect(() => {
    void getSoundEnabled()
      .then(setSoundEnabledState)
      .catch(() => {});
  }, []);

  const toggleSoundEnabled = useCallback((next: boolean) => {
    setSoundEnabledState(next);
    void saveSoundEnabled(next);
  }, []);

  const refreshExchangeSummary = useCallback(async (baseUrl: string, authToken: string) => {
    try {
      const accRes = await mobileApi.getExchangeAccount(baseUrl, authToken);
      const acc = accRes.account;
      setExchangeAccount(acc);
      if (acc?.status === "connected" && acc.syncMailEnabled) {
        const fRes = await mobileApi
          .listExchangeMailFolders(baseUrl, authToken)
          .catch(() => ({ folders: [], flaggedCount: 0 }));
        const inbox = fRes.folders.find((f) => f.systemType === "inbox");
        setUnreadInboxCount(inbox?.unreadCount ?? 0);
      } else {
        setUnreadInboxCount(0);
      }
    } catch {
      setExchangeAccount(null);
      setUnreadInboxCount(0);
    }
  }, []);

  const refreshWorkspace = useCallback(
    async (baseUrl: string, authToken: string): Promise<ConversationSummaryDTO[] | null> => {
      setRefreshing(true);
      setNotificationsLoading(true);
      try {
        const now = Date.now();
        const from = new Date(now - 24 * 3600_000).toISOString();
        const to = new Date(now + 30 * 24 * 3600_000).toISOString();
        const [convR, fldR, usrR, mtR, calR, prR, ntfR, unseenR] = await Promise.all([
          mobileApi.listConversations(baseUrl, authToken),
          mobileApi.listChatFolders(baseUrl, authToken).catch(() => ({ folders: [] })),
          mobileApi
            .listUsers(baseUrl, authToken)
            .catch(() => ({ users: [], availableTags: [], quickTagPool: undefined })),
          mobileApi.listMeetings(baseUrl, authToken).catch(() => ({ meetings: [] })),
          mobileApi.listCalendarEvents(baseUrl, authToken, from, to).catch(() => ({ events: [] })),
          mobileApi.getUsersPresence(baseUrl, authToken).catch(() => ({ presences: [] })),
          mobileApi
            .getNotifications(baseUrl, authToken)
            .catch(() => ({ items: [], unreadCount: 0 })),
          mobileApi
            .getUnseenMeetingsCount(baseUrl, authToken)
            .catch(() => ({ unseenCount: 0, meetingIds: [], externalEventIds: [] })),
        ]);
        setConversations(convR.conversations);
        setFolders(fldR.folders);
        setUsers(usrR.users);
        setAvailableTags(usrR.availableTags ?? []);
        setQuickTagPool(
          usrR.quickTagPool ?? buildQuickTagPool({ availableTags: usrR.availableTags ?? [] }),
        );
        setMeetings(mtR.meetings);
        setCalendarEvents(calR.events);
        notificationsRef.current = ntfR.items;
        setNotifications(ntfR.items);
        setUnreadNotificationsCount(ntfR.unreadCount);
        setUnseenMeetingsCount(unseenR.unseenCount);
        if (prR.presences.length > 0) presenceStore.setMany(prR.presences);
        void refreshExchangeSummary(baseUrl, authToken);
        p.setOfflineStartupPending(false);
        return convR.conversations;
      } catch (err) {
        if (err instanceof ApiError && isSessionExpiredHttpStatus(err.status)) {
          await p.signOutCleanly("Сессия истекла. Войдите снова.");
          return null;
        }
        if (err instanceof ApiError) p.setGlobalError(err.message);
        else p.setOfflineStartupPending(true);
        return null;
      } finally {
        setRefreshing(false);
        setNotificationsLoading(false);
      }
    },
    [p, refreshExchangeSummary],
  );

  const clearDomainState = useCallback(() => {
    setConversations([]);
    setFolders([]);
    setUsers([]);
    setAvailableTags([]);
    setQuickTagPool([]);
    setMeetings([]);
    setCalendarEvents([]);
    setExchangeAccount(null);
    setUnreadInboxCount(0);
    setUnseenMeetingsCount(0);
    setActiveMeetingConversation(null);
    notificationsRef.current = [];
    setNotifications([]);
    setUnreadNotificationsCount(0);
    setNotificationsModalOpen(false);
    presenceStore.clear();
    typingStore.clear();
    aiProgressStore.clear();
  }, []);

  const totalUnread = useMemo(
    () =>
      conversations
        .filter((c) => c.type !== "meeting" && !c.isArchived)
        .reduce((acc, c) => acc + (c.unreadCount > 0 ? c.unreadCount : c.markedUnread ? 1 : 0), 0),
    [conversations],
  );

  const openCreatedConversation = useCallback(
    (conv: ConversationSummaryDTO, openImmediately = true) => {
      setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
      if (openImmediately) {
        setActiveMeetingConversation(null);
        p.onSelectConversationId(conv.id, null);
        p.onNavigateTab("chats");
      }
    },
    [p],
  );

  const callActions = useCallActions({
    serverUrl: p.serverUrl,
    token: p.token,
    activeCall: p.activeCall,
    setActiveCall: p.setActiveCall,
    setIsCallMinimized: p.setIsCallMinimized,
    setIncomingCall: p.setIncomingCall,
    setGlobalError: p.setGlobalError,
    showToast: p.showToast,
    onMeetingCreated: (m) => setMeetings((prev) => [m, ...prev]),
    onEnsureDmAndOpen: async (uid) => {
      if (!p.token) return null;
      const res = await mobileApi.createDm(p.serverUrl, p.token, uid);
      openCreatedConversation(res.conversation, false);
      return res.conversation.id;
    },
  });

  const handleOpenPlushkinChat = useCallback(async () => {
    if (!p.token || p.user?.role === "guest") return;
    const existing = conversations.find((c) => isPlushkinDm(c));
    if (existing) {
      openCreatedConversation(existing, true);
      return;
    }
    try {
      const res = await mobileApi.openPlushkinChat(p.serverUrl, p.token);
      openCreatedConversation(res.conversation, true);
    } catch (err) {
      p.showToast({
        title: "Не удалось открыть Плюшкина",
        body: err instanceof Error ? err.message : undefined,
        kind: "error",
      });
    }
  }, [conversations, openCreatedConversation, p]);

  const handleCreateDm = useCallback(
    async (targetUserId: string) => {
      if (!p.token) return;
      const res = await mobileApi.createDm(p.serverUrl, p.token, targetUserId);
      openCreatedConversation(res.conversation, true);
    },
    [openCreatedConversation, p.serverUrl, p.token],
  );

  const handleCreateGroup = useCallback(
    async (title: string, memberIds: string[]) => {
      if (!p.token) return;
      const res = await mobileApi.createGroup(p.serverUrl, p.token, { title, memberIds });
      openCreatedConversation(res.conversation, true);
    },
    [openCreatedConversation, p.serverUrl, p.token],
  );

  const handleTogglePinConversation = useCallback(
    async (conv: ConversationSummaryDTO) => {
      if (!p.token) return;
      const res = await mobileApi.pinConversation(p.serverUrl, p.token, conv.id, !conv.isPinned);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id ? { ...c, isPinned: res.isPinned, pinOrder: res.pinOrder } : c,
        ),
      );
    },
    [p.serverUrl, p.token],
  );

  const handleUpdatePreferences = useCallback(
    async (
      cid: string,
      prefs: { mutedUntil?: string | null; isArchived?: boolean; markedUnread?: boolean },
    ) => {
      if (!p.token) return;
      const { preferences } = await mobileApi.updateConversationPreferences(
        p.serverUrl,
        p.token,
        cid,
        prefs,
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.id === cid
            ? {
                ...c,
                mutedUntil: preferences.mutedUntil,
                isArchived: preferences.isArchived,
                markedUnread: preferences.markedUnread,
              }
            : c,
        ),
      );
    },
    [p.serverUrl, p.token],
  );

  const handleMarkConversationRead = useCallback(
    async (cid: string) => {
      if (!p.token) return;
      cancelNativeConversationNotification(cid);
      await mobileApi.markConversationRead(p.serverUrl, p.token, cid);
      setConversations((prev) =>
        prev.map((c) => (c.id === cid ? { ...c, unreadCount: 0, markedUnread: false } : c)),
      );
    },
    [p.serverUrl, p.token],
  );

  const handleLeaveConversation = useCallback(
    async (cid: string) => {
      if (!p.token || !p.user) return;
      await mobileApi.removeConversationMember(p.serverUrl, p.token, cid, p.user.id);
      setConversations((prev) => prev.filter((c) => c.id !== cid));
      p.onSelectConversationId(null, null);
    },
    [p],
  );

  const handleOpenMeetingChat = useCallback(
    async (meeting: MeetingSummary) => {
      if (!p.token) return;
      let found = conversations.find((c) => c.id === meeting.conversationId);
      if (!found) {
        const res = await mobileApi
          .listConversations(p.serverUrl, p.token, "meeting")
          .catch(() => null);
        found = res?.conversations.find((c) => c.id === meeting.conversationId);
      }
      if (found) {
        setActiveMeetingConversation(conversations.some((c) => c.id === found.id) ? null : found);
        p.onSelectConversationId(found.id, null);
      } else {
        const isMod = Boolean(
          meeting.isModerator ||
            meeting.participants?.some((x) => x.userId === p.user?.id && x.role === "moderator"),
        );
        const myRole: MemberRole =
          meeting.isOrganizer || p.user?.role === "admin"
            ? "owner"
            : isMod
              ? "moderator"
              : "member";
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
        p.onSelectConversationId(meeting.conversationId, null);
      }
      p.onNavigateTab("chats");
    },
    [conversations, p],
  );

  const handleMarkNotificationsRead = useCallback(
    async (ids?: string[]) => {
      if (!p.token || notificationsBusy) return;
      setNotificationsBusy(true);
      try {
        const res = await mobileApi.markNotificationsRead(
          p.serverUrl,
          p.token,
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
    },
    [notificationsBusy, p.serverUrl, p.token],
  );

  const handleNotificationAction = useCallback(
    async (item: UserNotificationItem) => {
      if (!item.readAt) void handleMarkNotificationsRead([item.id]);
      const payload = item.payload ?? {};
      const convId = typeof payload.conversationId === "string" ? payload.conversationId : null;
      const callerId = typeof payload.callerId === "string" ? payload.callerId : null;
      const meetingId = typeof payload.meetingId === "string" ? payload.meetingId : null;
      const slug = typeof payload.slug === "string" ? payload.slug : null;
      setNotificationsModalOpen(false);
      if (item.type === "missed_call") {
        if (convId) await callActions.handleStartDirectCall(convId, false);
        else if (callerId) await callActions.handleStartCallWithUser(callerId, false);
        return;
      }
      if (item.type === "meeting_rescheduled") {
        if (callActions.activeCallRef.current) p.setIsCallMinimized(true);
        p.onNavigateTab("calendar");
        return;
      }
      if (item.type === "meeting_invited" || item.type === "meeting_reminder") {
        const isExchange =
          payload.source === "exchange" ||
          typeof payload.externalEventId === "string" ||
          typeof payload.ewsItemId === "string";
        if (!meetingId && !slug && isExchange) {
          if (callActions.activeCallRef.current) p.setIsCallMinimized(true);
          p.onNavigateTab("calendar");
          return;
        }
        if (callActions.guardBusyCall()) return;
        if (meetingId) {
          const found = meetings.find((m) => m.id === meetingId);
          if (found) {
            const avail = getMeetingJoinAvailability(found);
            if (avail.status !== "available") {
              p.showToast({ title: avail.message, kind: "warning" });
              return;
            }
          }
          p.onOpenPreJoin({ meeting: found, meetingId });
        } else if (slug) {
          p.onOpenPreJoin({ slug });
        }
        return;
      }
      if (item.type === "lobby_request" && callActions.activeCallRef.current) {
        p.setIsCallMinimized(false);
        return;
      }
      if (item.type === "added_to_conversation" && convId) {
        setActiveMeetingConversation(null);
        p.onSelectConversationId(convId, null);
        p.onNavigateTab("chats");
      }
    },
    [callActions, handleMarkNotificationsRead, meetings, p],
  );

  return {
    conversations,
    setConversations,
    folders,
    setFolders,
    users,
    setUsers,
    availableTags,
    quickTagPool,
    setQuickTagPool,
    meetings,
    setMeetings,
    calendarEvents,
    setCalendarEvents,
    notifications,
    setNotifications,
    notificationsRef,
    unreadNotificationsCount,
    setUnreadNotificationsCount,
    notificationsModalOpen,
    setNotificationsModalOpen,
    notificationsBusy,
    notificationsLoading,
    refreshing,
    exchangeAccount,
    setExchangeAccount,
    unreadInboxCount,
    unseenMeetingsCount,
    setUnseenMeetingsCount,
    calendarRefreshSignal,
    setCalendarRefreshSignal,
    mailRefreshSignal,
    setMailRefreshSignal,
    soundEnabled,
    toggleSoundEnabled,
    activeMeetingConversation,
    setActiveMeetingConversation,
    totalUnread,
    refreshWorkspace,
    refreshExchangeSummary,
    activeDeviceToken,
    unregisterDevicePushToken,
    clearDomainState,
    openCreatedConversation,
    handleOpenPlushkinChat,
    handleCreateDm,
    handleCreateGroup,
    handleTogglePinConversation,
    handleUpdatePreferences,
    handleMarkConversationRead,
    handleLeaveConversation,
    handleOpenMeetingChat,
    handleMarkNotificationsRead,
    handleNotificationAction,
    ...callActions,
  };
}
