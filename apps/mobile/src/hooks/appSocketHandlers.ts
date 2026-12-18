import { AppState } from "react-native";
import { mobileApi } from "../api";
import { isConversationMuted } from "../chatUtils";
import { nextNotifyUnreadCount } from "../lib/mobileChatTelegramHelpers";
import {
  cancelNativeCallNotification,
  cancelNativeConversationNotification,
} from "../nativeNotifications";
import { typingStore } from "../realtimeStores";
import { playToneProfile } from "../soundEffects";
import { clearActiveCallRecovery } from "../storage";
import type {
  ActiveCallState,
  CalendarEventDTO,
  ChatFolderDTO,
  ClientReleaseDTO,
  ConversationSummaryDTO,
  IncomingCallPayload,
  JoinMeetingResponse,
  MeetingSummary,
  PublicUser,
  UserNotificationItem,
} from "../types";
import type { InAppToastState, ToastKind } from "../ui";

export type ShowToastFn = (input: Omit<InAppToastState, "id"> & { id?: string }) => void;

export interface AppSocketBridge {
  serverUrl: string;
  token: string;
  currentUserId: string;
  conversations: ConversationSummaryDTO[];
  users: PublicUser[];
  activeCallRef: { current: ActiveCallState | null };
  isCallMinimizedRef: { current: boolean };
  userRef: { current: PublicUser | null };
  selectedConversationIdRef: { current: string | null };
  notificationsRef: { current: UserNotificationItem[] };
  recentMissedCallToastsRef: { current: Map<string, number> };
  countedNotifyMsgIdsRef: { current: Set<string> };
  directCallConvMapRef: { current: Map<string, string> };
  refreshWorkspace: (
    baseUrl: string,
    authToken: string,
  ) => Promise<ConversationSummaryDTO[] | null>;
  saveStoredUser: (user: PublicUser | null) => Promise<void>;
  showToastRef: { current: ShowToastFn };
  scheduleLocalNotifRef: {
    current: (input: {
      title: string;
      body: string;
      data?: Record<string, unknown>;
      channelId?: "calls" | "messages";
      category?: "calls" | "messages" | "mail" | "meetings";
    }) => Promise<void>;
  };
  setConversations: React.Dispatch<React.SetStateAction<ConversationSummaryDTO[]>>;
  setFolders: React.Dispatch<React.SetStateAction<ChatFolderDTO[]>>;
  setUsers: React.Dispatch<React.SetStateAction<PublicUser[]>>;
  setUser: React.Dispatch<React.SetStateAction<PublicUser | null>>;
  setMeetings: React.Dispatch<React.SetStateAction<MeetingSummary[]>>;
  setCalendarEvents: React.Dispatch<React.SetStateAction<CalendarEventDTO[]>>;
  setNotifications: React.Dispatch<React.SetStateAction<UserNotificationItem[]>>;
  setUnreadNotificationsCount: React.Dispatch<React.SetStateAction<number>>;
  setNotificationsModalOpen: (v: boolean) => void;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  openConversation: (convId: string) => void;
  openMeetingFromNotification: (slug: string | null) => void;
  openCalendarFromNotification?: () => void;
  onCallBack?: (opts: { conversationId?: string; callerId?: string }) => void;
  onExchangeUpdated?: (scope: "calendar" | "mail" | "account") => void;
  onScheduledUpdated?: (conversationId: string) => void;
  onConversationMembersUpdated?: (conversationId: string) => void;
  onLobbyResolved?: (payload: {
    meetingId: string;
    requestId: string;
    status: "admitted" | "rejected";
  }) => void;
  onGuestLobbyAdmitted?: (payload: JoinMeetingResponse) => void;
  onGuestLobbyRejected?: (payload: { requestId: string; reason: string }) => void;
  onReleasePublished?: (release: ClientReleaseDTO) => void;
}

export function canShowMissedToast(map: Map<string, number>, callId: string): boolean {
  const now = Date.now();
  const last = map.get(callId);
  if (last && now - last < 3500) return false;
  for (const [k, ts] of map) if (now - ts >= 60_000) map.delete(k);
  if (map.size >= 50) {
    const old = map.keys().next().value;
    if (old !== undefined) map.delete(old);
  }
  map.set(callId, now);
  return true;
}

export function handleMessageNotifyEvent(
  s: AppSocketBridge,
  payload: {
    conversationId: string;
    conversationTitle: string;
    conversationType: ConversationSummaryDTO["type"];
    messageId: string;
    senderId?: string | null;
    senderName: string;
    preview: string;
    createdAt: string;
    viewedElsewhere?: boolean;
  },
): void {
  const meId = s.userRef.current?.id ?? s.currentUserId;
  if (payload.senderId) typingStore.deleteEntry(payload.conversationId, payload.senderId);
  if (payload.senderId && payload.senderId === meId) return;

  const isViewingNow =
    AppState.currentState === "active" &&
    s.selectedConversationIdRef.current === payload.conversationId &&
    (!s.activeCallRef.current || s.isCallMinimizedRef.current);

  const seen = s.countedNotifyMsgIdsRef.current;
  if (!seen.has(payload.messageId)) {
    seen.add(payload.messageId);
    if (seen.size > 500) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    s.setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== payload.conversationId) return c;
        return {
          ...c,
          unreadCount: nextNotifyUnreadCount(c.unreadCount, {
            isViewingNow: isViewingNow || Boolean(payload.viewedElsewhere),
            topicsEnabled: Boolean(c.topicsEnabled),
          }),
          lastMessage: {
            id: payload.messageId,
            senderName: payload.senderName,
            content: payload.preview,
            type: "text",
            createdAt: payload.createdAt,
          },
        };
      }),
    );
  }

  const targetConv = s.conversations.find((c) => c.id === payload.conversationId);
  if (isViewingNow) {
    cancelNativeConversationNotification(payload.conversationId);
    if (!targetConv?.topicsEnabled) {
      void mobileApi
        .markConversationRead(s.serverUrl, s.token, payload.conversationId)
        .catch(() => {});
    }
    return;
  }

  if (payload.viewedElsewhere) {
    cancelNativeConversationNotification(payload.conversationId);
    return;
  }

  if (targetConv && isConversationMuted(targetConv)) return;

  const senderUser = payload.senderId ? s.users.find((u) => u.id === payload.senderId) : undefined;
  const title = payload.conversationType === "dm" ? payload.senderName : payload.conversationTitle;
  const body =
    payload.conversationType === "dm"
      ? payload.preview
      : `${payload.senderName}: ${payload.preview}`;

  const markConvReadFromToast = async () => {
    cancelNativeConversationNotification(payload.conversationId);
    let rollback = {
      unreadCount: Math.max(1, (targetConv?.unreadCount ?? 0) + 1),
      markedUnread: Boolean(targetConv?.markedUnread),
    };
    s.setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== payload.conversationId) return c;
        rollback = {
          unreadCount: Math.max(1, c.unreadCount),
          markedUnread: Boolean(c.markedUnread),
        };
        return { ...c, unreadCount: 0, markedUnread: false };
      }),
    );
    try {
      await mobileApi.markConversationRead(s.serverUrl, s.token, payload.conversationId);
    } catch (firstErr) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      try {
        await mobileApi.markConversationRead(s.serverUrl, s.token, payload.conversationId);
      } catch {
        s.setConversations((prev) =>
          prev.map((c) => (c.id === payload.conversationId ? { ...c, ...rollback } : c)),
        );
        throw firstErr;
      }
    }
  };

  void playToneProfile("message");
  s.showToastRef.current({
    groupKey: payload.conversationId,
    durationMs: 10000,
    title,
    body: payload.preview,
    kind: "message",
    senderName: payload.senderName,
    avatarUrl: senderUser?.avatarUrl ?? targetConv?.peerUser?.avatarUrl ?? null,
    serverUrl: s.serverUrl,
    createdAt: payload.createdAt,
    actionLabel: "Перейти",
    onAction: () => s.openConversation(payload.conversationId),
    onMarkRead: markConvReadFromToast,
    onQuickReply:
      targetConv?.type === "channel"
        ? undefined
        : async (replyText) => {
            const res = await mobileApi.sendMessage(s.serverUrl, s.token, payload.conversationId, {
              content: replyText,
            });
            cancelNativeConversationNotification(payload.conversationId);
            void mobileApi
              .markConversationRead(s.serverUrl, s.token, payload.conversationId)
              .catch(() => {});
            s.setConversations((prev) =>
              prev.map((c) =>
                c.id === payload.conversationId
                  ? {
                      ...c,
                      unreadCount: 0,
                      markedUnread: false,
                      lastMessage: {
                        id: res.message.id,
                        senderName: res.message.senderName,
                        content: res.message.content,
                        type: res.message.type,
                        createdAt: res.message.createdAt,
                      },
                    }
                  : c,
              ),
            );
          },
  });
  void s.scheduleLocalNotifRef.current({
    title,
    body,
    channelId: "messages",
    data: { conversationId: payload.conversationId, messageId: payload.messageId },
  });
}

export function handleUserNotificationEvent(s: AppSocketBridge, item: UserNotificationItem): void {
  if (!item?.id) return;
  const exists = s.notificationsRef.current.some((n) => n.id === item.id);
  const nextList = exists
    ? s.notificationsRef.current.map((n) => (n.id === item.id ? item : n))
    : [item, ...s.notificationsRef.current].slice(0, 50);
  s.notificationsRef.current = nextList;
  s.setNotifications(nextList);
  if (!exists && !item.readAt) s.setUnreadNotificationsCount((c) => c + 1);

  const payloadObj = item.payload ?? {};
  const callId = typeof payloadObj.callId === "string" ? payloadObj.callId : null;
  const convId = typeof payloadObj.conversationId === "string" ? payloadObj.conversationId : null;
  const callerId = typeof payloadObj.callerId === "string" ? payloadObj.callerId : null;
  const meetingId = typeof payloadObj.meetingId === "string" ? payloadObj.meetingId : null;
  const slug = typeof payloadObj.slug === "string" ? payloadObj.slug : null;

  if (
    item.type === "missed_call" &&
    callId &&
    !canShowMissedToast(s.recentMissedCallToastsRef.current, callId)
  ) {
    return;
  }

  const isMeetingNotif = item.type === "meeting_invited" || item.type === "meeting_reminder";
  const isMeetingRescheduled = item.type === "meeting_rescheduled";
  const isExchangeMeeting =
    payloadObj.source === "exchange" ||
    typeof payloadObj.externalEventId === "string" ||
    typeof payloadObj.ewsItemId === "string";

  const kind: ToastKind =
    item.type === "missed_call"
      ? "error"
      : item.type === "meeting_deleted" ||
          item.type === "lobby_request" ||
          item.type === "meeting_reminder" ||
          isMeetingRescheduled
        ? "warning"
        : item.type === "meeting_invited"
          ? "success"
          : "info";

  let actionLabel: string | undefined;
  let onAction: (() => void) | undefined;
  if (item.type === "added_to_conversation" && convId) {
    actionLabel = "Открыть";
    onAction = () => s.openConversation(convId);
  } else if (isMeetingRescheduled && (meetingId || slug || isExchangeMeeting)) {
    actionLabel = "В календарь";
    onAction = () => {
      if (s.activeCallRef.current) s.setIsCallMinimized(true);
      s.openCalendarFromNotification?.();
    };
    void playToneProfile("invite");
  } else if (isMeetingNotif && (slug || meetingId)) {
    actionLabel = "Присоединиться";
    onAction = () => s.openMeetingFromNotification(slug);
    void playToneProfile("invite");
  } else if (isMeetingNotif && isExchangeMeeting) {
    actionLabel = "В календарь";
    onAction = () => {
      if (s.activeCallRef.current) s.setIsCallMinimized(true);
      s.openCalendarFromNotification?.();
    };
    void playToneProfile("invite");
  } else if (item.type === "missed_call") {
    void playToneProfile("missed");
    if (s.onCallBack && (convId || callerId)) {
      actionLabel = "Перезвонить";
      onAction = () =>
        s.onCallBack?.({
          conversationId: convId ?? undefined,
          callerId: callerId ?? undefined,
        });
    } else {
      actionLabel = "Центр";
      onAction = () => s.setNotificationsModalOpen(true);
    }
  } else if (item.type === "lobby_request") {
    void playToneProfile("lobby");
  } else {
    void playToneProfile("alert");
  }

  s.showToastRef.current({ title: item.title, body: item.body, kind, actionLabel, onAction });
  if (isMeetingNotif || item.type === "missed_call") {
    void s.scheduleLocalNotifRef.current({
      title: item.title,
      body: item.body,
      channelId: item.type === "missed_call" ? "calls" : "messages",
      category: item.type === "missed_call" ? "calls" : "meetings",
      data: payloadObj,
    });
  }
}

export function handleUserProfileUpdated(s: AppSocketBridge, updated: PublicUser): void {
  if (!updated?.id) return;
  s.setUser((prev) => {
    if (prev && prev.id === updated.id) {
      void s.saveStoredUser(updated);
      return updated;
    }
    return prev;
  });
  s.setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
  s.setConversations((prev) =>
    prev.map((c) =>
      c.type === "dm" && (c.peerUser?.id === updated.id || c.peerUserId === updated.id)
        ? { ...c, title: updated.displayName, peerUser: updated }
        : c,
    ),
  );
}

export function handleCallEndedEvent(
  s: AppSocketBridge,
  payload: { callId: string; reason: string },
): void {
  cancelNativeCallNotification(payload.callId);
  s.setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
  s.setActiveCall((prev) => {
    if (prev?.directCallId === payload.callId) {
      void clearActiveCallRecovery();
      return null;
    }
    return prev;
  });
  const mappedConvId = s.directCallConvMapRef.current.get(payload.callId);
  if (payload.reason === "missed") {
    if (canShowMissedToast(s.recentMissedCallToastsRef.current, payload.callId)) {
      void playToneProfile("missed");
      s.showToastRef.current({
        title: "Пропущенный звонок",
        body: "Абонент не ответил на вызов",
        kind: "error",
        actionLabel: s.onCallBack && mappedConvId ? "Перезвонить" : undefined,
        onAction:
          s.onCallBack && mappedConvId
            ? () => s.onCallBack?.({ conversationId: mappedConvId })
            : undefined,
      });
    }
  } else if (payload.reason === "declined") {
    s.showToastRef.current({ title: "Вызов отклонён", kind: "warning" });
  } else if (payload.reason === "cancelled") {
    s.showToastRef.current({ title: "Вызов отменён", kind: "info" });
  }
}
