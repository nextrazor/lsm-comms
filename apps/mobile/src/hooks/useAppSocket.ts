import { adjustConversationTopicCount, patchConversationList } from "@lsm/shared/client";
import * as Notifications from "expo-notifications";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, mobileApi } from "../api";
import { attachMobileAppStateRecovery } from "../callResilience";
import { isUnreadOutsideOpenTopic } from "../lib/mobileChatTelegramHelpers";
import {
  cancelNativeCallNotification,
  cancelNativeConversationNotification,
} from "../nativeNotifications";
import {
  aiProgressStore,
  openForumTopicStore,
  presenceStore,
  typingStore,
} from "../realtimeStores";
import {
  bindMobileSocketEvents,
  connectMobileSocket,
  joinMobileConversationRoom,
  type MobileSocket,
} from "../socket";
import { playToneProfile } from "../soundEffects";
import { clearActiveCallRecovery, getPushPrefs } from "../storage";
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
import {
  type AppSocketBridge,
  handleCallEndedEvent,
  handleMessageNotifyEvent,
  handleUserNotificationEvent,
  handleUserProfileUpdated,
  type ShowToastFn,
} from "./appSocketHandlers";

export interface UseAppSocketParams {
  serverUrl: string;
  token: string | null;
  currentUserId: string | null;
  activeDeviceToken: string | null;
  activeConversationId: string | null;
  conversations: ConversationSummaryDTO[];
  users: PublicUser[];
  isCallActive: boolean;
  activeCallRef: { current: ActiveCallState | null };
  heldCallRef?: { current: ActiveCallState | null };
  isCallMinimizedRef: { current: boolean };
  userRef: { current: PublicUser | null };
  selectedConversationIdRef: { current: string | null };
  notificationsRef: { current: UserNotificationItem[] };
  recentMissedCallToastsRef: { current: Map<string, number> };
  refreshWorkspace: (
    baseUrl: string,
    authToken: string,
  ) => Promise<ConversationSummaryDTO[] | null>;
  signOutCleanly: (reasonMessage?: string) => Promise<void>;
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
  openCalendarFromNotification?: () => void;
  onUnseenMeetingsUpdated?: (unseenCount: number) => void;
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
  onCallMerged?: (payload: {
    sourceCallId: string;
    targetCallId: string;
    targetCallKind: "meeting" | "direct_call";
    targetTitle: string;
    mergedByUserId: string;
    mergedByName: string;
  }) => void;
  onHeldCallEnded?: (callId: string) => void;
}

export function useAppSocket(p: UseAppSocketParams) {
  const socketRef = useRef<MobileSocket | null>(null);
  const [socketInstance, setSocketInstance] = useState<MobileSocket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  const { serverUrl, token, currentUserId, activeDeviceToken, activeConversationId } = p;
  const pRef = useRef(p);
  pRef.current = p;
  const activeDeviceTokenRef = useRef(activeDeviceToken);
  activeDeviceTokenRef.current = activeDeviceToken;
  const activeConversationIdRef = useRef(activeConversationId);
  activeConversationIdRef.current = activeConversationId;

  const countedNotifyMsgIdsRef = useRef<Set<string>>(new Set());
  const directCallConvMapRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const cur = p.activeCallRef.current;
    if (cur?.directCallId && cur.session.meeting.conversationId) {
      directCallConvMapRef.current.set(cur.directCallId, cur.session.meeting.conversationId);
    }
  });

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

    const getBridge = (): AppSocketBridge => ({
      ...pRef.current,
      serverUrl,
      token,
      currentUserId,
      countedNotifyMsgIdsRef,
      directCallConvMapRef,
    });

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
        if (first) directCallConvMapRef.current.set(first.callId, first.conversationId);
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

    const emitPresenceState = () => {
      if (!socket.connected) return;
      const focused = AppState.currentState === "active";
      socket.emit("client:presence_state", {
        focused,
        deviceToken: activeDeviceTokenRef.current,
        clientType: "mobile",
        activeConversationId: focused ? activeConversationIdRef.current : null,
      });
    };

    const refreshConversationsDebounced = () => {
      if (convRefreshTimer) clearTimeout(convRefreshTimer);
      convRefreshTimer = setTimeout(() => {
        convRefreshTimer = null;
        void mobileApi
          .listConversations(serverUrl, token)
          .then((r) => pRef.current.setConversations(r.conversations))
          .catch(() => {});
      }, 150);
    };

    const refreshMeetingsDebounced = () => {
      if (meetingRefreshTimer) clearTimeout(meetingRefreshTimer);
      meetingRefreshTimer = setTimeout(() => {
        meetingRefreshTimer = null;
        const now = new Date();
        const from = new Date(now.getTime() - 24 * 3600_000).toISOString();
        const to = new Date(now.getTime() + 30 * 24 * 3600_000).toISOString();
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
        emitPresenceState();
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
      "group_video_chat:updated": (ev) =>
        pRef.current.setConversations((prev) =>
          patchConversationList(prev, ev.conversationId, { activeVideoChat: ev.videoChat }),
        ),
      "conversation:bots_updated": (ev) =>
        pRef.current.setConversations((prev) =>
          patchConversationList(prev, ev.conversationId, { botCount: ev.botCount }),
        ),
      "topic:created": (ev) =>
        pRef.current.setConversations((prev) =>
          adjustConversationTopicCount(prev, ev.conversationId, 1),
        ),
      "topic:deleted": (ev) =>
        pRef.current.setConversations((prev) =>
          adjustConversationTopicCount(prev, ev.conversationId, -1),
        ),
      "conversation:join_request": (ev) => {
        if (ev.pendingCount <= 0) return;
        const conv = pRef.current.conversations.find((c) => c.id === ev.conversationId);
        pRef.current.showToastRef.current({
          title: "Заявка на вступление",
          body: `${conv?.title ?? "Группа"}: ожидают ${ev.pendingCount}`,
          kind: "info",
        });
      },
      "conversation:members_updated": (payload) => {
        refreshConversationsDebounced();
        if (payload?.conversationId) {
          pRef.current.onConversationMembersUpdated?.(payload.conversationId);
        }
      },
      "folders:updated": () => {
        void mobileApi
          .listChatFolders(serverUrl, token)
          .then((r) => pRef.current.setFolders(r.folders))
          .catch(() => {});
      },
      "scheduled:updated": (payload) => {
        if (payload?.conversationId) pRef.current.onScheduledUpdated?.(payload.conversationId);
      },
      "exchange:updated": (payload) => {
        refreshMeetingsDebounced();
        pRef.current.onExchangeUpdated?.(payload.scope);
        if (payload.newMail) {
          const mail = payload.newMail;
          void getPushPrefs().then((prefs) => {
            if (!prefs.notifyMail) return;
            const title = prefs.privacyHideContent
              ? "Корпоративная почта"
              : mail.count > 1
                ? `Новые письма (${mail.count})`
                : `Письмо: ${mail.latestFrom}`;
            const body = prefs.privacyHideContent ? "Новое письмо на почте" : mail.latestSubject;
            void playToneProfile("message");
            pRef.current.showToastRef.current({
              title,
              body,
              kind: "info",
            });
            void pRef.current.scheduleLocalNotifRef.current({
              title,
              body,
              channelId: "messages",
              category: "mail",
              data: { openSection: "mail", type: "new_mail" },
            });
          });
        }
      },
      "conversation:ai_progress": (payload) => {
        aiProgressStore.upsert(payload);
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
        ) {
          return;
        }
        void playToneProfile("lobby");
        s.showToastRef.current({
          title: "Запрос на вход в лобби",
          body: `${payload.displayName} ожидает допуска во встречу`,
          kind: "warning",
          actionLabel: s.activeCallRef.current ? "Открыть" : undefined,
          onAction: s.activeCallRef.current ? () => s.setIsCallMinimized(false) : undefined,
        });
      },
      "meeting:lobby_resolved": (payload) => pRef.current.onLobbyResolved?.(payload),
      "lobby:admitted": (payload) => pRef.current.onGuestLobbyAdmitted?.(payload),
      "lobby:rejected": (payload) => pRef.current.onGuestLobbyRejected?.(payload),
      "conversation:message_notify": (payload) => handleMessageNotifyEvent(getBridge(), payload),
      "user:notification": (item) => handleUserNotificationEvent(getBridge(), item),
      "calendar:unseen_updated": (payload) =>
        pRef.current.onUnseenMeetingsUpdated?.(payload.unseenCount),
      "presence:update": (payload) => presenceStore.set(payload),
      "user:profile_updated": (updated) => handleUserProfileUpdated(getBridge(), updated),
      "conversation:typing": (payload) => {
        const meId = pRef.current.userRef.current?.id ?? currentUserId;
        if (payload.userId === meId) return;
        if (!payload.isTyping) typingStore.deleteEntry(payload.conversationId, payload.userId);
        else typingStore.setEntry(payload.conversationId, payload.userId, payload.displayName);
      },
      "message:new": (msg) => {
        if (msg.senderId) typingStore.deleteEntry(msg.conversationId, msg.senderId);
        const meId = pRef.current.userRef.current?.id ?? currentUserId;
        if (isUnreadOutsideOpenTopic(msg, openForumTopicStore.get(), meId)) {
          pRef.current.setConversations((prev) =>
            prev.map((c) =>
              c.id === msg.conversationId ? { ...c, unreadCount: c.unreadCount + 1 } : c,
            ),
          );
        }
      },
      "conversation:read": (payload) => {
        const meId = pRef.current.userRef.current?.id ?? currentUserId;
        if (payload.userId === meId) {
          cancelNativeConversationNotification(payload.conversationId);
        }
        pRef.current.setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== payload.conversationId) return c;
            if (payload.userId === meId) return { ...c, unreadCount: 0, markedUnread: false };
            if (c.type === "dm") {
              const exTs = c.peerLastReadAt ? Date.parse(c.peerLastReadAt) : 0;
              if (!c.peerLastReadAt || Date.parse(payload.lastReadAt) >= exTs) {
                return { ...c, peerLastReadAt: payload.lastReadAt };
              }
            }
            return c;
          }),
        );
      },
      "call:incoming": (payload) => {
        const s = pRef.current;
        const cur = s.activeCallRef.current;
        const held = s.heldCallRef?.current;
        if (
          (cur &&
            (payload.callId === cur.session.meeting.id || payload.callId === cur.directCallId)) ||
          (held &&
            (payload.callId === held.session.meeting.id || payload.callId === held.directCallId))
        ) {
          return;
        }
        directCallConvMapRef.current.set(payload.callId, payload.conversationId);
        s.setIncomingCall({ ...payload, isCallWaiting: payload.isCallWaiting ?? Boolean(cur) });
        if (!cur) {
          void s.scheduleLocalNotifRef.current({
            title: payload.callKind === "meeting" ? "Приглашение в созвон" : "Входящий звонок",
            body: `${payload.callerName} · ${payload.conversationTitle}`,
            channelId: "calls",
            data: { callId: payload.callId, conversationId: payload.conversationId },
          });
        }
      },
      "call:answered_elsewhere": (payload) => {
        cancelNativeCallNotification(payload.callId);
        void Notifications.dismissAllNotificationsAsync().catch(() => {});
        pRef.current.setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
      },
      "call:accepted": (payload) => {
        pRef.current.setActiveCall((prev) =>
          prev?.directCallId === payload.callId ? { ...prev, directCallRinging: false } : prev,
        );
      },
      "call:ended": (payload) => {
        void Notifications.dismissAllNotificationsAsync().catch(() => {});
        if (payload.reason === "merged") return;
        pRef.current.onHeldCallEnded?.(payload.callId);
        handleCallEndedEvent(getBridge(), payload);
      },
      "call:merged": (payload) => {
        pRef.current.onCallMerged?.(payload);
      },
      "device:test_notification": (payload) => {
        void playToneProfile("alert");
        pRef.current.showToastRef.current({
          title: payload.title,
          body: payload.body,
          kind: "info",
        });
      },
      "app:release_published": ({ release }) => pRef.current.onReleasePublished?.(release),
    });

    const appStateSub = AppState.addEventListener("change", () => emitPresenceState());
    const detachAppState = attachMobileAppStateRecovery(socket, () => {
      emitPresenceState();
      void pRef.current.refreshWorkspace(serverUrl, token);
      void syncCallsState();
    });

    return () => {
      appStateSub.remove();
      if (convRefreshTimer) clearTimeout(convRefreshTimer);
      if (meetingRefreshTimer) clearTimeout(meetingRefreshTimer);
      detachAppState();
      unbindSocket();
      socket.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      setSocketInstance((prev) => (prev === socket ? null : prev));
      setSocketConnected(false);
    };
  }, [serverUrl, token, currentUserId]);

  useEffect(() => {
    const sock = socketInstance;
    if (!sock?.connected) return;
    const focused = AppState.currentState === "active";
    sock.emit("client:presence_state", {
      focused,
      deviceToken: activeDeviceToken,
      clientType: "mobile",
      activeConversationId: focused ? activeConversationId : null,
    });
  }, [socketInstance, activeDeviceToken, activeConversationId]);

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
    for (const [id, leave] of joined.entries()) {
      if (!desired.has(id)) {
        leave();
        joined.delete(id);
      }
    }
    for (const id of desired) {
      if (!joined.has(id)) joined.set(id, joinMobileConversationRoom(socketInstance, id));
    }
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
