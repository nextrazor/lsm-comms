import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, mobileApi } from "../api";
import { attachMobileAppStateRecovery } from "../callResilience";
import type { ToastKind } from "../components/ToastBanner";
import { presenceStore, typingStore } from "../realtimeStores";
import {
  bindMobileSocketEvents,
  connectMobileSocket,
  joinMobileConversationRoom,
  type MobileSocket,
} from "../socket";
import { clearActiveCallRecovery } from "../storage";
import type {
  ActiveCallState,
  CalendarEventDTO,
  ChatFolderDTO,
  ClientReleaseDTO,
  ConversationSummaryDTO,
  IncomingCallPayload,
  MeetingSummary,
  PublicUser,
  UserNotificationItem,
} from "../types";

const canShowMissedToast = (map: Map<string, number>, callId: string): boolean => {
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
};

export interface UseAppSocketParams {
  serverUrl: string;
  token: string | null;
  currentUserId: string | null;
  conversations: ConversationSummaryDTO[];
  isCallActive: boolean;
  activeCallRef: { current: ActiveCallState | null };
  isCallMinimizedRef: { current: boolean };
  userRef: { current: PublicUser | null };
  selectedConversationIdRef: { current: string | null };
  notificationsRef: { current: UserNotificationItem[] };
  recentMissedCallToastsRef: { current: Map<string, number> };
  typingExpireTimersRef: { current: Map<string, ReturnType<typeof setTimeout>> };
  refreshWorkspace: (
    baseUrl: string,
    authToken: string,
  ) => Promise<ConversationSummaryDTO[] | null>;
  signOutCleanly: (reasonMessage?: string) => Promise<void>;
  saveStoredUser: (user: PublicUser | null) => Promise<void>;
  showToastRef: {
    current: (input: {
      title: string;
      body?: string;
      kind?: ToastKind;
      actionLabel?: string;
      onAction?: () => void;
    }) => void;
  };
  scheduleLocalNotifRef: {
    current: (input: {
      title: string;
      body: string;
      data?: Record<string, unknown>;
      channelId?: "calls" | "messages";
    }) => Promise<void>;
  };
  setOfflineStartupPending: (v: boolean) => void;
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
  onReleasePublished?: (release: ClientReleaseDTO) => void;
}

export function useAppSocket(p: UseAppSocketParams) {
  const socketRef = useRef<MobileSocket | null>(null);
  const [socketInstance, setSocketInstance] = useState<MobileSocket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  const { serverUrl, token, currentUserId } = p;
  const pRef = useRef(p);
  pRef.current = p;

  useEffect(() => {
    if (!token || !currentUserId) {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setSocketInstance(null);
      setSocketConnected(false);
      return;
    }

    const syncCallsState = async () => {
      const s = pRef.current;
      try {
        const { incomingCalls } = await mobileApi.listActiveCalls(serverUrl, token);
        const curCall = s.activeCallRef.current;
        const candidates = curCall
          ? incomingCalls.filter(
              (c) => c.callId !== curCall.session.meeting.id && c.callId !== curCall.directCallId,
            )
          : incomingCalls;
        const first = candidates[0];
        s.setIncomingCall(
          first
            ? {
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
              }
            : null,
        );
      } catch {
        /* transient */
      }

      const curCall = s.activeCallRef.current;
      if (curCall?.directCallId) {
        try {
          const res = await mobileApi.rejoinDirectCall(serverUrl, token, curCall.directCallId);
          if (res.status === "ended") {
            void clearActiveCallRecovery();
            s.setActiveCall((prev) => (prev?.directCallId === curCall.directCallId ? null : prev));
          } else if (res.status === "active" && curCall.directCallRinging) {
            s.setActiveCall((prev) =>
              prev?.directCallId === curCall.directCallId
                ? { ...prev, directCallRinging: false }
                : prev,
            );
          }
        } catch (err) {
          if (
            err instanceof ApiError &&
            (err.status === 404 || err.status === 409 || err.status === 410)
          ) {
            void clearActiveCallRecovery();
            s.setActiveCall((prev) => (prev?.directCallId === curCall.directCallId ? null : prev));
          }
        }
      }
    };

    void pRef.current.refreshWorkspace(serverUrl, token);
    void syncCallsState();

    const socket = connectMobileSocket(serverUrl, token, {
      onAuthError: () => {
        void pRef.current.signOutCleanly("Сессия истекла. Войдите снова.");
      },
    });
    socketRef.current = socket;
    setSocketInstance(socket);

    let hasConnectedOnce = false;
    let convRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let meetingRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTypingEntry = (convId: string, uid: string) => {
      const key = `${convId}:${uid}`;
      const prevTimer = pRef.current.typingExpireTimersRef.current.get(key);
      if (prevTimer) {
        clearTimeout(prevTimer);
        pRef.current.typingExpireTimersRef.current.delete(key);
      }
      typingStore.deleteEntry(convId, uid);
    };

    const refreshConversationsDebounced = () => {
      if (convRefreshTimer) clearTimeout(convRefreshTimer);
      convRefreshTimer = setTimeout(() => {
        convRefreshTimer = null;
        void mobileApi
          .listConversations(serverUrl, token)
          .then((r) => pRef.current.setConversations(r.conversations))
          .catch(() => {});
      }, 200);
    };

    const refreshMeetingsDebounced = () => {
      if (meetingRefreshTimer) clearTimeout(meetingRefreshTimer);
      meetingRefreshTimer = setTimeout(() => {
        meetingRefreshTimer = null;
        const now = new Date();
        const from = new Date(now.getTime() - 24 * 3600_000).toISOString();
        const to = new Date(now.getTime() + 14 * 24 * 3600_000).toISOString();
        void mobileApi
          .listMeetings(serverUrl, token)
          .then((r) => pRef.current.setMeetings(r.meetings))
          .catch(() => {});
        void mobileApi
          .listCalendarEvents(serverUrl, token, from, to)
          .then((r) => pRef.current.setCalendarEvents(r.events))
          .catch(() => {});
      }, 200);
    };

    const unbindSocket = bindMobileSocketEvents(socket, {
      connect: () => {
        setSocketConnected(true);
        pRef.current.setOfflineStartupPending(false);
        if (hasConnectedOnce) {
          void pRef.current.refreshWorkspace(serverUrl, token);
          void syncCallsState();
        } else {
          void mobileApi
            .getUsersPresence(serverUrl, token)
            .then((pr) => {
              if (pr.presences.length > 0) presenceStore.setMany(pr.presences);
            })
            .catch(() => {});
        }
        hasConnectedOnce = true;
      },
      disconnect: () => setSocketConnected(false),
      "conversation:updated": refreshConversationsDebounced,
      "conversation:members_updated": refreshConversationsDebounced,
      "folders:updated": () => {
        void mobileApi
          .listChatFolders(serverUrl, token)
          .then((r) => pRef.current.setFolders(r.folders))
          .catch(() => {});
      },
      "meeting:updated": refreshMeetingsDebounced,
      "meeting:deleted": (payload) => {
        const s = pRef.current;
        refreshMeetingsDebounced();
        s.setMeetings((prev) => prev.filter((m) => m.id !== payload.meetingId));
        if (s.activeCallRef.current?.session.meeting.id === payload.meetingId) {
          void clearActiveCallRecovery();
          s.setActiveCall(null);
          s.setIsCallMinimized(false);
        }
        s.showToastRef.current({
          title: "Встреча отменена",
          body: "Организатор отменил встречу",
          kind: "warning",
        });
      },
      "meeting:lobby_request": (payload) => {
        const s = pRef.current;
        if (
          s.activeCallRef.current?.session.meeting.id === payload.meetingId &&
          !s.isCallMinimizedRef.current
        )
          return;
        s.showToastRef.current({
          title: "Запрос на вход в лобби",
          body: `${payload.displayName} ожидает допуска во встречу`,
          kind: "warning",
          actionLabel: s.activeCallRef.current ? "Открыть" : undefined,
          onAction: s.activeCallRef.current ? () => s.setIsCallMinimized(false) : undefined,
        });
      },
      "conversation:message_notify": (payload) => {
        const s = pRef.current;
        const meId = s.userRef.current?.id ?? currentUserId;
        if (payload.senderId && payload.senderId === meId) return;
        if (
          AppState.currentState === "active" &&
          s.selectedConversationIdRef.current === payload.conversationId &&
          !s.activeCallRef.current
        )
          return;
        const title =
          payload.conversationType === "dm" ? payload.senderName : payload.conversationTitle;
        const body =
          payload.conversationType === "dm"
            ? payload.preview
            : `${payload.senderName}: ${payload.preview}`;
        s.showToastRef.current({
          title,
          body,
          kind: "info",
          actionLabel: "Открыть",
          onAction: () => s.openConversation(payload.conversationId),
        });
        void s.scheduleLocalNotifRef.current({
          title,
          body,
          channelId: "messages",
          data: { conversationId: payload.conversationId, messageId: payload.messageId },
        });
      },
      "user:notification": (item) => {
        const s = pRef.current;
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
        const convId =
          typeof payloadObj.conversationId === "string" ? payloadObj.conversationId : null;
        const meetingId = typeof payloadObj.meetingId === "string" ? payloadObj.meetingId : null;
        const slug = typeof payloadObj.slug === "string" ? payloadObj.slug : null;

        if (
          item.type === "missed_call" &&
          callId &&
          !canShowMissedToast(s.recentMissedCallToastsRef.current, callId)
        )
          return;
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
          onAction = () => s.openConversation(convId);
        } else if (item.type === "meeting_invited" && (slug || meetingId)) {
          actionLabel = "Открыть";
          onAction = () => s.openMeetingFromNotification(slug);
        } else if (item.type === "missed_call") {
          actionLabel = "Центр";
          onAction = () => s.setNotificationsModalOpen(true);
        }
        s.showToastRef.current({ title: item.title, body: item.body, kind, actionLabel, onAction });
        if (item.type === "meeting_invited" || item.type === "missed_call") {
          void s.scheduleLocalNotifRef.current({
            title: item.title,
            body: item.body,
            channelId: item.type === "missed_call" ? "calls" : "messages",
            data: payloadObj,
          });
        }
      },
      "presence:update": (payload) => {
        presenceStore.set(payload);
      },
      "user:profile_updated": (updated) => {
        const s = pRef.current;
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
      },
      "conversation:typing": (payload) => {
        const s = pRef.current;
        const meId = s.userRef.current?.id ?? currentUserId;
        if (payload.userId === meId) return;
        const timerKey = `${payload.conversationId}:${payload.userId}`;
        const prevTimer = s.typingExpireTimersRef.current.get(timerKey);
        if (prevTimer) {
          clearTimeout(prevTimer);
          s.typingExpireTimersRef.current.delete(timerKey);
        }
        if (!payload.isTyping) {
          clearTypingEntry(payload.conversationId, payload.userId);
          return;
        }
        typingStore.setEntry(payload.conversationId, payload.userId, payload.displayName);
        const timer = setTimeout(() => {
          pRef.current.typingExpireTimersRef.current.delete(timerKey);
          clearTypingEntry(payload.conversationId, payload.userId);
        }, 5000);
        s.typingExpireTimersRef.current.set(timerKey, timer);
      },
      "message:new": (msg) => {
        if (msg.senderId) clearTypingEntry(msg.conversationId, msg.senderId);
      },
      "conversation:read": (payload) => {
        const meId = pRef.current.userRef.current?.id ?? currentUserId;
        pRef.current.setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== payload.conversationId) return c;
            if (payload.userId === meId) return { ...c, unreadCount: 0, markedUnread: false };
            if (c.type === "dm") {
              const exTs = c.peerLastReadAt ? Date.parse(c.peerLastReadAt) : 0;
              if (!c.peerLastReadAt || Date.parse(payload.lastReadAt) >= exTs)
                return { ...c, peerLastReadAt: payload.lastReadAt };
            }
            return c;
          }),
        );
      },
      "call:incoming": (payload) => {
        const s = pRef.current;
        const cur = s.activeCallRef.current;
        if (
          cur &&
          (payload.callId === cur.session.meeting.id || payload.callId === cur.directCallId)
        )
          return;
        s.setIncomingCall({ ...payload, isCallWaiting: payload.isCallWaiting ?? Boolean(cur) });
        void s.scheduleLocalNotifRef.current({
          title: payload.callKind === "meeting" ? "Приглашение в созвон" : "Входящий звонок",
          body: `${payload.callerName} · ${payload.conversationTitle}`,
          channelId: "calls",
          data: { callId: payload.callId, conversationId: payload.conversationId },
        });
      },
      "call:answered_elsewhere": (payload) => {
        pRef.current.setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
      },
      "call:accepted": (payload) => {
        pRef.current.setActiveCall((prev) =>
          prev?.directCallId === payload.callId ? { ...prev, directCallRinging: false } : prev,
        );
      },
      "call:ended": (payload) => {
        const s = pRef.current;
        s.setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
        s.setActiveCall((prev) => {
          if (prev?.directCallId === payload.callId) {
            void clearActiveCallRecovery();
            return null;
          }
          return prev;
        });
        if (payload.reason === "missed") {
          if (canShowMissedToast(s.recentMissedCallToastsRef.current, payload.callId)) {
            s.showToastRef.current({
              title: "Пропущенный звонок",
              body: "Абонент не ответил на вызов",
              kind: "error",
            });
          }
        } else if (payload.reason === "declined")
          s.showToastRef.current({ title: "Вызов отклонён", kind: "warning" });
        else if (payload.reason === "cancelled")
          s.showToastRef.current({ title: "Вызов отменён", kind: "info" });
      },
      "app:release_published": ({ release }) => {
        pRef.current.onReleasePublished?.(release);
      },
    });

    const detachAppState = attachMobileAppStateRecovery(socket, () => {
      void pRef.current.refreshWorkspace(serverUrl, token);
      void syncCallsState();
    });

    return () => {
      if (convRefreshTimer) clearTimeout(convRefreshTimer);
      if (meetingRefreshTimer) clearTimeout(meetingRefreshTimer);
      for (const t of pRef.current.typingExpireTimersRef.current.values()) clearTimeout(t);
      pRef.current.typingExpireTimersRef.current.clear();
      detachAppState();
      unbindSocket();
      socket.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      setSocketInstance((prev) => (prev === socket ? null : prev));
      setSocketConnected(false);
    };
  }, [serverUrl, token, currentUserId]);

  const joinedRoomsRef = useRef(new Map<string, () => void>());
  const joinedSocketRef = useRef<MobileSocket | null>(null);
  const messengerRoomIdsKey = useMemo(
    () =>
      !socketInstance || p.isCallActive
        ? ""
        : p.conversations
            .filter((c) => c.type !== "meeting")
            .slice(0, 50)
            .map((c) => c.id)
            .sort()
            .join(","),
    [socketInstance, p.isCallActive, p.conversations],
  );

  useEffect(() => {
    const joined = joinedRoomsRef.current;
    if (joinedSocketRef.current !== socketInstance) {
      for (const leave of joined.values()) leave();
      joined.clear();
      joinedSocketRef.current = socketInstance;
    }
    if (!socketInstance) return;
    const desired = new Set(messengerRoomIdsKey ? messengerRoomIdsKey.split(",") : []);
    for (const [id, leave] of joined.entries())
      if (!desired.has(id)) {
        leave();
        joined.delete(id);
      }
    for (const id of desired)
      if (!joined.has(id)) joined.set(id, joinMobileConversationRoom(socketInstance, id));
  }, [socketInstance, messengerRoomIdsKey]);

  useEffect(
    () => () => {
      for (const leave of joinedRoomsRef.current.values()) leave();
      joinedRoomsRef.current.clear();
      joinedSocketRef.current = null;
    },
    [],
  );

  return { socketRef, socketInstance, socketConnected };
}
