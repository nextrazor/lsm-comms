import {
  adjustConversationTopicCount,
  type CalendarEventDTO,
  type ConversationListPatch,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  type ExchangeMailFolder,
  type MeetingSummary,
  type PublicUser,
  patchConversationList,
  type ServerToClientEvents,
  type UserNotificationItem,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
} from "react";
import type { Socket } from "socket.io-client";
import { api } from "../api";
import type { IncomingCallPayload } from "../components/IncomingCallModal";
import type { WorkspaceToastItem } from "../components/WorkspaceToastStack";
import type { CalendarScope, CalendarViewMode } from "../lib/calendarViewMode";
import { applyViewedMessageNotify, JOIN_REQUEST_EVENT } from "../lib/chatTelegramHelpers";
import { getDesktopBridge } from "../lib/desktopBridge";
import { clearActiveCallRecovery } from "../lib/mediaPrefs";
import { getCachedBrowserPushEndpoint } from "../lib/pushClient";
import { acquireSharedSocket } from "../lib/sharedSocket";
import { attachSocketLifecycleRecovery } from "../lib/socketResilience";
import { playToneProfile } from "../lib/soundEffects";
import { addBoundedSetEntry } from "../lib/uiHelpers";
import {
  removeConversationTypingUser,
  upsertConversationTyping,
  upsertPresence,
} from "../lib/workspaceLiveStore";
import type { RefreshMailFn } from "./useMailDomain";
import type { ActiveCallState } from "./useMeetingsDomain";
import { isConversationMuted, type MessageNotificationToast } from "./useMessengerDomain";

export function useWorkspaceSocket(opts: {
  token: string | null;
  userId: string | null;
  userRole: string | null;
  effectiveNavRef: MutableRefObject<string>;
  soundEnabledRef: MutableRefObject<boolean>;
  mobileDetailOpenRef: MutableRefObject<boolean>;
  activeCallRef: MutableRefObject<ActiveCallState | null>;
  heldCallRef?: MutableRefObject<ActiveCallState | null>;
  incomingCallRef: MutableRefObject<IncomingCallPayload | null>;
  isCallMinimizedRef: MutableRefObject<boolean>;
  selectedConversationIdRef: MutableRefObject<string | null>;
  conversationsRef: MutableRefObject<ConversationSummaryDTO[]>;
  meetingsRef: MutableRefObject<MeetingSummary[]>;
  notificationsRef: MutableRefObject<UserNotificationItem[]>;
  countedNotifyMsgIdsRef: MutableRefObject<Set<string>>;
  pendingNotifyByConvRef: MutableRefObject<
    Map<
      string,
      {
        messageId: string;
        senderName: string;
        content: string;
        createdAt: string;
        expiresAt: number;
      }
    >
  >;
  calendarRefreshArgsRef: MutableRefObject<{
    anchorDate: Date;
    viewMode: CalendarViewMode;
    scope: CalendarScope;
    includeInstant: boolean;
  }>;
  mailRefreshArgsRef: MutableRefObject<{ folder: ExchangeMailFolder; search: string }>;
  setSocketConnected: Dispatch<SetStateAction<boolean>>;
  setUser: Dispatch<SetStateAction<PublicUser | null>>;
  setDirectoryUsers: Dispatch<SetStateAction<PublicUser[]>>;
  setConversations: Dispatch<SetStateAction<ConversationSummaryDTO[]>>;
  setSelectedMembers: Dispatch<SetStateAction<ConversationMemberDTO[]>>;
  setViewingProfileUser: Dispatch<SetStateAction<PublicUser | null>>;
  setIncomingCall: Dispatch<SetStateAction<IncomingCallPayload | null>>;
  setActiveCall: Dispatch<SetStateAction<ActiveCallState | null>>;
  setSelectedCalendarEvent: Dispatch<SetStateAction<CalendarEventDTO | null>>;
  setNotifications: Dispatch<SetStateAction<UserNotificationItem[]>>;
  setUnreadNotificationsCount: Dispatch<SetStateAction<number>>;
  setUnreadInboxCount: Dispatch<SetStateAction<number>>;
  setMessageToasts: Dispatch<SetStateAction<MessageNotificationToast[]>>;
  setActiveNav: (nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin") => void;
  setActiveFolderId: (id: string) => void;
  setSelectedConversationId: (id: string | null) => void;
  setMobileDetailOpen: (v: boolean) => void;
  setIsCallMinimized: (v: boolean) => void;
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string;
  refreshConversations: (t: string) => Promise<void>;
  refreshChatFolders: (t: string) => Promise<void>;
  refreshPresences: (t: string) => Promise<void>;
  refreshNotifications: (t: string) => Promise<void>;
  refreshMembers: (t: string, id: string) => Promise<void>;
  refreshMeetings: (t: string) => Promise<void>;
  refreshCalendar: (
    t: string,
    anchor: Date,
    view: CalendarViewMode,
    scope: CalendarScope,
    includeInstant?: boolean,
  ) => Promise<void>;
  refreshExchangeAccount: (t: string) => Promise<void>;
  refreshMail: RefreshMailFn;
  onStartDirectCall: (convId: string) => Promise<void>;
  onJoinMeetingById: (meetingId: string) => Promise<void>;
  onOpenNotificationConversation: (convId: string) => void;
  onCallBackNotification: (o: { conversationId?: string; callerId?: string }) => Promise<void>;
  onCallMerged?: (p: Parameters<ServerToClientEvents["call:merged"]>[0]) => void;
  onHeldCallEnded?: (callId: string) => void;
  shownMissedCallToastIdsRef: MutableRefObject<Set<string>>;
  deletedMeetingToastIdsRef: MutableRefObject<Set<string>>;
}) {
  const callbacksRef = useRef(opts);
  callbacksRef.current = opts;
  const {
    token,
    userId,
    userRole,
    pushToast,
    refreshConversations,
    refreshChatFolders,
    refreshPresences,
    refreshNotifications,
    refreshMembers,
    refreshMeetings,
    refreshCalendar,
    refreshExchangeAccount,
    refreshMail,
  } = opts;

  useEffect(() => {
    if (!token || !userId || !userRole) return;
    let active = true;
    const c = () => callbacksRef.current;

    const syncIncomingCalls = () => {
      api
        .listActiveCalls(token)
        .then((res) => {
          if (!active) return;
          const activeMeetingId = c().activeCallRef.current?.session.meeting.id;
          const activeDirectId = c().activeCallRef.current?.directCallId;
          const first = res.incomingCalls.find(
            (i) => i.callId !== activeMeetingId && i.callId !== activeDirectId,
          );
          if (!first) {
            c().setIncomingCall(null);
            return;
          }
          const isCallWaiting = Boolean(c().activeCallRef.current);
          if (c().incomingCallRef.current?.callId !== first.callId) {
            getDesktopBridge()?.notifyIncomingCall({
              callId: first.callId,
              callerName: first.callerName,
              withVideo: first.withVideo,
              callKind: first.callKind,
              conversationTitle: first.conversationTitle,
            });
          }
          c().setIncomingCall({
            ...first,
            callerAvatarUrl: first.callerAvatarUrl ?? null,
            inviteId: first.inviteId ?? null,
            isCallWaiting,
          });
        })
        .catch(() => {});
    };

    syncIncomingCalls();
    const { socket, release } = acquireSharedSocket(token);
    c().setSocketConnected(socket.connected);
    if (socket.connected) void refreshPresences(token);

    let convTimer: number | null = null;
    let meetTimer: number | null = null;
    const scheduleConv = () => {
      if (!active) return;
      if (convTimer !== null) window.clearTimeout(convTimer);
      convTimer = window.setTimeout(() => {
        convTimer = null;
        if (active) void refreshConversations(token);
      }, 150);
    };
    const scheduleMeetCal = () => {
      if (!active || userRole === "guest") return;
      if (meetTimer !== null) window.clearTimeout(meetTimer);
      meetTimer = window.setTimeout(() => {
        meetTimer = null;
        if (!active) return;
        void refreshMeetings(token);
        if (c().effectiveNavRef.current === "calendar") {
          const { anchorDate, viewMode, scope, includeInstant } =
            c().calendarRefreshArgsRef.current;
          void refreshCalendar(token, anchorDate, viewMode, scope, includeInstant);
        }
      }, 150);
    };

    const trackNotifiedMsg = (id?: string) => {
      if (!id) return;
      const set = c().countedNotifyMsgIdsRef.current;
      set.add(id);
      if (set.size > 200) {
        const first = set.values().next().value;
        if (first) set.delete(first);
      }
    };

    const onConnect = () => {
      if (!active) return;
      c().setSocketConnected(true);
      syncIncomingCalls();
      void refreshConversations(token);
      void refreshPresences(token);
      void refreshNotifications(token);
    };
    const onDisconnect = () => {
      if (active) c().setSocketConnected(false);
    };
    const onConvUpdated: ServerToClientEvents["conversation:updated"] = () => {
      if (active) scheduleConv();
    };
    const onMembersUpdated = (p: { conversationId?: string }) => {
      if (!active) return;
      scheduleConv();
      if (p?.conversationId && p.conversationId === c().selectedConversationIdRef.current)
        void refreshMembers(token, p.conversationId);
    };
    const onPresenceUpdate: ServerToClientEvents["presence:update"] = (p) => {
      if (active && p?.userId) upsertPresence(p);
    };
    const onProfileUpdated: ServerToClientEvents["user:profile_updated"] = (u) => {
      if (!active || !u?.id) return;
      c().setUser((prev) => (prev && prev.id === u.id ? u : prev));
      c().setDirectoryUsers((prev) => prev.map((i) => (i.id === u.id ? u : i)));
      c().setConversations((prev) =>
        prev.map((cv) =>
          cv.type === "dm" && (cv.peerUser?.id === u.id || cv.peerUserId === u.id)
            ? { ...cv, title: u.displayName, peerUser: u }
            : cv,
        ),
      );
      c().setSelectedMembers((prev) =>
        prev.map((m) =>
          m.userId === u.id
            ? {
                ...m,
                displayName: u.displayName,
                fullName: u.fullName,
                avatarUrl: u.avatarUrl,
                jobTitle: u.jobTitle,
                statusText: u.statusText,
                statusEmoji: u.statusEmoji,
              }
            : m,
        ),
      );
      c().setViewingProfileUser((prev) => (prev && prev.id === u.id ? u : prev));
    };
    // Video chat / bots / topic counters are patched locally from socket payloads (no refetch).
    const patchConv = (id: string, patch: ConversationListPatch) =>
      active && c().setConversations((prev) => patchConversationList(prev, id, patch));
    const onGroupVideoChat: ServerToClientEvents["group_video_chat:updated"] = (p) =>
      patchConv(p.conversationId, { activeVideoChat: p.videoChat });
    const onBotsUpdated: ServerToClientEvents["conversation:bots_updated"] = (p) =>
      patchConv(p.conversationId, { botCount: p.botCount });
    const bumpTopics = (p: { conversationId: string }, delta: number) =>
      active &&
      c().setConversations((prev) => adjustConversationTopicCount(prev, p.conversationId, delta));
    const onJoinRequest: ServerToClientEvents["conversation:join_request"] = (p) => {
      if (!active) return;
      window.dispatchEvent(new CustomEvent(JOIN_REQUEST_EVENT, { detail: p }));
      if (p.pendingCount <= 0) return;
      const conv = c().conversationsRef.current.find((cv) => cv.id === p.conversationId);
      pushToast({
        id: `join-request-${p.conversationId}`,
        tone: "info",
        title: "Заявки на вступление",
        message: `${conv?.title ?? "Группа"}: ожидают одобрения — ${p.pendingCount}`,
        onClick: () => c().onOpenNotificationConversation(p.conversationId),
      });
    };
    const onTyping: ServerToClientEvents["conversation:typing"] = (p) => {
      if (!active || !p?.conversationId || p.userId === userId) return;
      upsertConversationTyping(p.conversationId, p.userId, p.displayName, p.isTyping, 6500);
    };
    const onRead: ServerToClientEvents["conversation:read"] = (p) => {
      if (!active || !p?.conversationId || p.userId === userId) return;
      c().setConversations((prev) =>
        prev.map((cv) => {
          if (cv.id !== p.conversationId || (cv.peerUserId && p.userId !== cv.peerUserId))
            return cv;
          const prevTs = cv.peerLastReadAt ? Date.parse(cv.peerLastReadAt) : 0;
          const nextTs = Date.parse(p.lastReadAt);
          return Number.isFinite(prevTs) && Number.isFinite(nextTs) && nextTs <= prevTs
            ? cv
            : { ...cv, peerLastReadAt: p.lastReadAt };
        }),
      );
    };
    const onCallIncoming: ServerToClientEvents["call:incoming"] = (p) => {
      const a = c().activeCallRef.current;
      const h = c().heldCallRef?.current;
      const same = (x: ActiveCallState | null | undefined) =>
        x?.session.meeting.id === p.callId || x?.directCallId === p.callId;
      if (!active || same(a) || same(h)) return;
      const isCallWaiting = Boolean(c().activeCallRef.current);
      getDesktopBridge()?.notifyIncomingCall({
        callId: p.callId,
        callerName: p.callerName,
        withVideo: p.withVideo,
        callKind: p.callKind,
        conversationTitle: p.conversationTitle,
      });
      c().setIncomingCall({
        ...p,
        callerAvatarUrl: p.callerAvatarUrl ?? null,
        inviteId: p.inviteId ?? null,
        isCallWaiting,
      });
    };
    const onCallAnsweredElsewhere: ServerToClientEvents["call:answered_elsewhere"] = (p) => {
      if (active) c().setIncomingCall((prev) => (prev?.callId === p.callId ? null : prev));
    };
    const onCallAccepted: ServerToClientEvents["call:accepted"] = (p) => {
      if (active)
        c().setActiveCall((prev) =>
          prev?.directCallId === p.callId ? { ...prev, directCallRinging: false } : prev,
        );
    };
    const onCallEnded: ServerToClientEvents["call:ended"] = (p) => {
      if (!active || p.reason === "merged") return;
      c().onHeldCallEnded?.(p.callId);
      const endedIncoming =
        c().incomingCallRef.current?.callId === p.callId ? c().incomingCallRef.current : null;
      const endedDirect =
        c().activeCallRef.current?.directCallId === p.callId ? c().activeCallRef.current : null;
      c().setIncomingCall((prev) => (prev?.callId === p.callId ? null : prev));
      c().setActiveCall((prev) => {
        if (prev?.directCallId !== p.callId) return prev;
        clearActiveCallRecovery();
        if (p.reason === "declined")
          pushToast({
            tone: "warning",
            title: "Вызов отклонён",
            message: "Собеседник отклонил входящий звонок",
            durationMs: 7500,
          });
        else if (p.reason === "missed") {
          if (c().soundEnabledRef.current) playToneProfile("missed");
          const convId = prev.session.meeting.conversationId;
          pushToast({
            id: `missed-caller-${p.callId}`,
            tone: "warning",
            title: "Абонент не ответил",
            message: "Собеседник не успел ответить на звонок",
            durationMs: 8500,
            action: convId
              ? { label: "Перезвонить", onClick: () => void c().onStartDirectCall(convId) }
              : undefined,
          });
        }
        return null;
      });
      if (
        !endedDirect &&
        p.reason === "missed" &&
        endedIncoming &&
        addBoundedSetEntry(c().shownMissedCallToastIdsRef.current, p.callId, 500)
      ) {
        if (c().soundEnabledRef.current) playToneProfile("missed");
        const isMeetingCall = endedIncoming.callKind === "meeting";
        const convId = endedIncoming.conversationId;
        pushToast({
          id: `missed-callee-${p.callId}`,
          tone: "warning",
          title: "Пропущенный звонок",
          message: `${endedIncoming.callerName} — ${endedIncoming.conversationTitle}`,
          durationMs: 9000,
          action: isMeetingCall
            ? {
                label: "Перезвонить",
                onClick: () =>
                  void c().onCallBackNotification({ callerId: endedIncoming.callerId }),
              }
            : convId
              ? { label: "Перезвонить", onClick: () => void c().onStartDirectCall(convId) }
              : undefined,
        });
      }
      scheduleConv();
    };
    const onFoldersUpdated: ServerToClientEvents["folders:updated"] = () => {
      if (active) void refreshChatFolders(token);
    };
    const onMessageNotify: ServerToClientEvents["conversation:message_notify"] = (p) => {
      if (!active) return;
      if (p.senderId) removeConversationTypingUser(p.conversationId, p.senderId);
      if (p.senderId === userId) return;
      const isMobile =
        typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
      const viewing =
        c().effectiveNavRef.current === "chats" &&
        c().selectedConversationIdRef.current === p.conversationId &&
        !document.hidden &&
        (!c().activeCallRef.current || c().isCallMinimizedRef.current) &&
        (!isMobile || c().mobileDetailOpenRef.current);
      if (viewing || p.viewedElsewhere) {
        trackNotifiedMsg(p.messageId);
        c().setConversations((prev) =>
          prev.map((cv) => (cv.id === p.conversationId ? applyViewedMessageNotify(cv, p) : cv)),
        );
        if (
          viewing &&
          !c().conversationsRef.current.find((cv) => cv.id === p.conversationId)?.topicsEnabled
        )
          void api.markConversationRead(token, p.conversationId).catch(() => {});
        return;
      }
      if (p.messageId && c().countedNotifyMsgIdsRef.current.has(p.messageId)) return;
      trackNotifiedMsg(p.messageId);
      if (p.messageId)
        c().pendingNotifyByConvRef.current.set(p.conversationId, {
          messageId: p.messageId,
          senderName: p.senderName,
          content: p.preview,
          createdAt: p.createdAt,
          expiresAt: Date.now() + 8000,
        });
      c().setConversations((prev) =>
        prev.map((cv) => {
          if (cv.id !== p.conversationId) return cv;
          const dup = Boolean(p.messageId && cv.lastMessage?.id === p.messageId);
          return {
            ...cv,
            unreadCount: dup ? cv.unreadCount || 0 : (cv.unreadCount || 0) + 1,
            markedUnread: false,
            lastMessage: dup
              ? cv.lastMessage
              : {
                  id: p.messageId,
                  senderName: p.senderName,
                  content: p.preview,
                  type: "text",
                  createdAt: p.createdAt,
                },
          };
        }),
      );
      if (
        isConversationMuted(c().conversationsRef.current.find((cv) => cv.id === p.conversationId))
      )
        return;
      const bridge = getDesktopBridge();
      const desktopBackground =
        Boolean(bridge) &&
        (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus()));
      if (c().soundEnabledRef.current && !desktopBackground) playToneProfile("message");
      const toastId = p.messageId || `${p.conversationId}-${Date.now()}`;
      c().setMessageToasts((prev) =>
        [
          ...prev.filter((t) => t.id !== toastId),
          {
            id: toastId,
            conversationId: p.conversationId,
            conversationTitle: p.conversationTitle,
            senderName: p.senderName,
            senderAvatarUrl: p.senderAvatarUrl ?? null,
            ...(p.messageType ? { messageType: p.messageType } : {}),
            mediaUrl: p.mediaUrl ?? null,
            mediaMimeType: p.mediaMimeType ?? null,
            preview: p.preview,
            createdAt: p.createdAt,
          },
        ].slice(-3),
      );
      const title =
        p.conversationType === "dm" ? p.senderName : `${p.conversationTitle} · ${p.senderName}`;
      bridge?.notifyMessage({
        title,
        body: p.preview,
        conversationId: p.conversationId,
        mediaUrl: p.mediaUrl ?? null,
        ...(p.messageType ? { messageType: p.messageType } : {}),
      });
      if (
        !bridge &&
        !getCachedBrowserPushEndpoint() &&
        document.hidden &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const n = new Notification(title, { body: p.preview, tag: `chat-${p.conversationId}` });
          n.onclick = () => {
            window.focus();
            if (c().activeCallRef.current) c().setIsCallMinimized(true);
            c().setActiveNav("chats");
            c().setActiveFolderId("all");
            c().setSelectedConversationId(p.conversationId);
            c().setMobileDetailOpen(true);
            n.close();
          };
        } catch {
          /* ignore */
        }
      }
    };
    const onMeetingUpdated: ServerToClientEvents["meeting:updated"] = () => scheduleMeetCal();
    const onMeetingDeleted: ServerToClientEvents["meeting:deleted"] = (p) => {
      if (!active || userRole === "guest") return;
      const title = c().meetingsRef.current.find((m) => m.id === p.meetingId)?.title;
      c().setSelectedCalendarEvent((prev) => (prev?.meetingId === p.meetingId ? null : prev));
      scheduleMeetCal();
      if (addBoundedSetEntry(c().deletedMeetingToastIdsRef.current, p.meetingId, 500)) {
        if (c().soundEnabledRef.current) playToneProfile("alert");
        pushToast({
          id: `meeting-deleted-${p.meetingId}`,
          tone: "warning",
          title: "Встреча отменена",
          message: title ? `«${title}» удалена организатором` : "Встреча отменена",
          durationMs: 7500,
        });
      }
    };
    const onExchangeUpdated: ServerToClientEvents["exchange:updated"] = (p) => {
      if (!active || userRole === "guest") return;
      void refreshExchangeAccount(token);
      if (p.scope === "calendar" || p.scope === "account") scheduleMeetCal();
      if (p.scope === "mail" || p.scope === "account") {
        if (c().effectiveNavRef.current === "mail") {
          const { folder: f, search: s } = c().mailRefreshArgsRef.current;
          void refreshMail(token, f, s.trim() || undefined, undefined, undefined, undefined, true);
        } else
          void api
            .listExchangeMail(token, { folder: "inbox" })
            .then((r) => {
              if (active) c().setUnreadInboxCount(r.unreadInboxCount);
            })
            .catch(() => {});
        if (p.newMail && p.newMail.count > 0) {
          const bridge = getDesktopBridge();
          const desktopBg =
            Boolean(bridge) &&
            (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus()));
          if (c().soundEnabledRef.current && !desktopBg) playToneProfile("message");
          const mailTitle =
            p.newMail.count > 1
              ? `Новых писем: ${p.newMail.count}`
              : `Письмо: ${p.newMail.latestFrom}`;
          const mailBody =
            p.newMail.count > 1
              ? `От ${p.newMail.latestFrom}: ${p.newMail.latestSubject}`
              : p.newMail.latestSubject;
          pushToast({
            id: `mail-${Date.now()}`,
            tone: "info",
            title: mailTitle,
            message: mailBody,
            durationMs: 7500,
            action: {
              label: "Открыть почту",
              onClick: () => {
                if (c().activeCallRef.current) c().setIsCallMinimized(true);
                c().setActiveNav("mail");
                c().setMobileDetailOpen(false);
              },
            },
          });
          bridge?.notifyMail?.({ title: mailTitle, body: mailBody });
        }
      }
    };
    const onDeviceTestNotif: ServerToClientEvents["device:test_notification"] = (p) => {
      if (!active) return;
      const bridge = getDesktopBridge();
      if (bridge?.sendTestNotification) {
        void bridge.sendTestNotification();
      } else {
        pushToast({
          id: `test-notif-${p.timestamp}`,
          tone: "info",
          title: p.title,
          message: p.body,
          durationMs: 5000,
        });
      }
    };
    const onUserNotification: ServerToClientEvents["user:notification"] = (item) => {
      if (!active || !item?.id) return;
      if (!c().notificationsRef.current.some((n) => n.id === item.id)) {
        const nextItems = [item, ...c().notificationsRef.current].slice(0, 50);
        c().notificationsRef.current = nextItems;
        c().setNotifications(nextItems);
        if (!item.readAt) c().setUnreadNotificationsCount((n) => n + 1);
      }
      const callId = typeof item.payload?.callId === "string" ? item.payload.callId : undefined;
      const meetingId =
        typeof item.payload?.meetingId === "string" ? item.payload.meetingId : undefined;
      const convId =
        typeof item.payload?.conversationId === "string" ? item.payload.conversationId : undefined;
      const callerId =
        typeof item.payload?.callerId === "string" ? item.payload.callerId : undefined;
      if (
        item.type === "missed_call" &&
        callId &&
        !addBoundedSetEntry(c().shownMissedCallToastIdsRef.current, callId, 500)
      )
        return;
      if (
        item.type === "meeting_deleted" &&
        meetingId &&
        !addBoundedSetEntry(c().deletedMeetingToastIdsRef.current, meetingId, 500)
      )
        return;
      if (c().soundEnabledRef.current)
        playToneProfile(
          item.type === "meeting_invited"
            ? "invite"
            : item.type === "missed_call"
              ? "missed"
              : "alert",
        );
      const tone =
        item.type === "missed_call" ||
        item.type === "meeting_deleted" ||
        item.type === "lobby_request"
          ? "warning"
          : "info";
      pushToast({
        id: `user-notif-${item.id}`,
        tone,
        title: item.title,
        message: item.body,
        durationMs: item.type === "meeting_invited" || item.type === "lobby_request" ? 9500 : 8000,
        action:
          item.type === "meeting_invited" && meetingId
            ? { label: "Войти во встречу", onClick: () => void c().onJoinMeetingById(meetingId) }
            : item.type === "missed_call" && (convId || callerId)
              ? {
                  label: "Перезвонить",
                  onClick: () =>
                    void c().onCallBackNotification({ conversationId: convId, callerId }),
                }
              : item.type === "added_to_conversation" && convId
                ? {
                    label: "Перейти к чату",
                    onClick: () => c().onOpenNotificationConversation(convId),
                  }
                : undefined,
      });
      if (
        item.type === "meeting_invited" ||
        item.type === "missed_call" ||
        item.type === "lobby_request"
      ) {
        void getDesktopBridge()?.notifyAlert?.({
          title: item.title,
          body: item.body,
          urgency:
            item.type === "missed_call" || item.type === "lobby_request" ? "critical" : "normal",
          force: false,
          category: item.type === "missed_call" ? "calls" : "system",
          deepLink: {
            type: item.type,
            ...(meetingId ? { meetingId } : {}),
            ...(convId ? { conversationId: convId } : {}),
            ...(callId ? { callId } : {}),
          },
        });
      }
    };

    const bindings: Array<[string, (...args: never[]) => void]> = [
      ["connect", onConnect],
      ["disconnect", onDisconnect],
      ["conversation:updated", onConvUpdated],
      ["conversation:members_updated", onMembersUpdated],
      ["presence:update", onPresenceUpdate],
      ["user:profile_updated", onProfileUpdated],
      ["conversation:typing", onTyping],
      ["group_video_chat:updated", onGroupVideoChat],
      ["conversation:bots_updated", onBotsUpdated],
      ["topic:created", (p: { conversationId: string }) => bumpTopics(p, 1)],
      ["topic:deleted", (p: { conversationId: string }) => bumpTopics(p, -1)],
      ["conversation:join_request", onJoinRequest],
      ["conversation:read", onRead],
      ["call:incoming", onCallIncoming],
      ["call:answered_elsewhere", onCallAnsweredElsewhere],
      ["call:accepted", onCallAccepted],
      ["call:ended", onCallEnded],
      [
        "call:merged",
        (p: Parameters<ServerToClientEvents["call:merged"]>[0]) => active && c().onCallMerged?.(p),
      ],
      ["folders:updated", onFoldersUpdated],
      ["conversation:message_notify", onMessageNotify],
      ["meeting:updated", onMeetingUpdated],
      ["meeting:deleted", onMeetingDeleted],
      ["exchange:updated", onExchangeUpdated],
      ["device:test_notification", onDeviceTestNotif],
      ["user:notification", onUserNotification],
    ];
    for (const [ev, fn] of bindings) {
      (socket as Socket).on(ev, fn as unknown as () => void);
    }
    const detachLifecycle = attachSocketLifecycleRecovery(socket, () => {
      if (!active) return;
      syncIncomingCalls();
      void refreshConversations(token);
      void refreshPresences(token);
      void refreshNotifications(token);
    });
    return () => {
      active = false;
      if (convTimer !== null) window.clearTimeout(convTimer);
      if (meetTimer !== null) window.clearTimeout(meetTimer);
      detachLifecycle();
      c().setSocketConnected(false);
      for (const [ev, fn] of bindings) {
        (socket as Socket).off(ev, fn as unknown as () => void);
      }
      release();
    };
  }, [
    token,
    userId,
    userRole,
    pushToast,
    refreshConversations,
    refreshChatFolders,
    refreshPresences,
    refreshNotifications,
    refreshMembers,
    refreshMeetings,
    refreshCalendar,
    refreshExchangeAccount,
    refreshMail,
  ]);
}
