import {
  buildCustomSchemeUrl,
  type ConversationSummaryDTO,
  type ParsedAppLink,
  type PublicUser,
  parseAppLink,
  shouldInterceptQuickAcceptWhileBusy,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import type { IncomingCallPayload } from "../components/IncomingCallModal";
import { getAutoOpenInApp, isStandalonePwaMode, launchCustomScheme } from "../lib/appHandoffPrefs";
import { getDesktopBridge } from "../lib/desktopBridge";
import { OPEN_APP_LINK_EVENT } from "../lib/inviteLinkIntercept";
import {
  detectPushEnvironment,
  ensureAutoPushSubscription,
  getCachedBrowserPushEndpoint,
} from "../lib/pushClient";
import { acquireSharedSocket } from "../lib/sharedSocket";
import type { ActiveCallState } from "./useMeetingsDomain";

export const DESKTOP_DEVICE_TOKEN_KEY = "lsm_desktop_device_token";

export function usePersistedBool(key: string, fallback: boolean): [boolean, () => void] {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored === null ? fallback : stored === "true";
    } catch {
      return fallback;
    }
  });
  const toggle = useCallback(() => {
    setValue((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(key, String(next));
      } catch {
        // Storage unavailable
      }
      return next;
    });
  }, [key]);
  return [value, toggle];
}

function useWorkspacePushLinks(opts: {
  token: string | null;
  user: PublicUser | null;
  hasActiveCall: boolean;
  setIsCallMinimized: (v: boolean) => void;
  setActiveNav: (
    nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "whiteboards" | "admin",
  ) => void;
  setMobileDetailOpen: (v: boolean) => void;
  setIncomingCall: Dispatch<SetStateAction<IncomingCallPayload | null>>;
  onOpenChat: (convId: string) => void;
  onOpenCalendarFromNotification?: (target: {
    meetingId?: string;
    externalEventId?: string;
    ewsItemId?: string;
    startAt?: string;
  }) => void;
  onAcceptCallById: (callId: string) => Promise<void>;
  onDeclineCallById: (callId: string) => Promise<void>;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const { token, user } = opts;

  useEffect(() => {
    if (!token || !user) return;
    const handleDeepLinkParams = async (params: URLSearchParams) => {
      const cur = optsRef.current;
      const openChat = params.get("openChat");
      const openSection = params.get("openSection");
      const openCall = params.get("openCall");
      const callAction = params.get("callAction");
      if (openChat) {
        cur.onOpenChat(openChat);
      } else if (openSection === "calendar" && user.role !== "guest") {
        if (cur.hasActiveCall) cur.setIsCallMinimized(true);
        const meetingId = params.get("meetingId") || undefined;
        const externalEventId = params.get("externalEventId") || undefined;
        const startAt = params.get("startAt") || undefined;
        if (cur.onOpenCalendarFromNotification) {
          cur.onOpenCalendarFromNotification({ meetingId, externalEventId, startAt });
        } else {
          cur.setActiveNav("calendar");
          cur.setMobileDetailOpen(false);
        }
      } else if (
        (openSection === "mail" || openSection === "whiteboards") &&
        user.role !== "guest"
      ) {
        if (cur.hasActiveCall) cur.setIsCallMinimized(true);
        cur.setActiveNav(openSection);
        cur.setMobileDetailOpen(false);
      } else if (openCall) {
        if (callAction === "decline") {
          await cur.onDeclineCallById(openCall);
        } else if (
          callAction === "accept" &&
          !shouldInterceptQuickAcceptWhileBusy({
            hasActiveCall: cur.hasActiveCall,
            incomingCallId: openCall,
          })
        ) {
          await cur.onAcceptCallById(openCall);
        } else {
          const activeRes = await api.listActiveCalls(token).catch(() => null);
          const matched = activeRes?.incomingCalls.find((c) => c.callId === openCall);
          if (matched) cur.setIncomingCall({ ...matched, inviteId: matched.inviteId ?? null });
          else if (callAction === "accept") {
            await cur.onAcceptCallById(openCall);
          } else {
            const convId = params.get("conv");
            if (convId) cur.onOpenChat(convId);
          }
        }
      }
    };
    const initial = new URLSearchParams(window.location.search);
    if (initial.has("openChat") || initial.has("openCall") || initial.has("openSection")) {
      void handleDeepLinkParams(initial).finally(() =>
        window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`),
      );
    }
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type !== "LSM_PUSH_NOTIFICATION_CLICK") return;
      if (event.data.action === "mark_read") {
        const convId =
          typeof event.data.payload?.conversationId === "string"
            ? event.data.payload.conversationId
            : "";
        if (convId && token) void api.markConversationRead(token, convId).catch(() => {});
        return;
      }
      if (typeof event.data.url === "string") {
        try {
          const targetUrl = new URL(event.data.url, window.location.origin);
          if (!getDesktopBridge() && !isStandalonePwaMode() && getAutoOpenInApp()) {
            const parsed = parseAppLink(targetUrl.href);
            if (parsed) launchCustomScheme(buildCustomSchemeUrl(parsed));
          }
          void handleDeepLinkParams(targetUrl.searchParams);
        } catch {
          /* ignore */
        }
      }
    };
    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker?.removeEventListener("message", onSwMessage);
  }, [token, user]);
}

function useDesktopDeviceSync(opts: {
  token: string | null;
  userId: string | null;
  userRole: string | null;
  hasActiveCall: boolean;
  activeConversationId: string | null;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: Dispatch<SetStateAction<IncomingCallPayload | null>>;
  setActiveNav: (
    nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "whiteboards" | "admin",
  ) => void;
  setMobileDetailOpen: (v: boolean) => void;
  onOpenConversation: (convId: string) => void;
  onAcceptCallById: (callId: string) => Promise<void>;
  onDeclineCallById: (callId: string) => Promise<void>;
  onJoinMeetingById: (meetingId: string) => Promise<void>;
  onOpenCalendarFromNotification?: (target: {
    meetingId?: string;
    externalEventId?: string;
    ewsItemId?: string;
    startAt?: string;
  }) => void;
  onOpenWhiteboard?: (slug: string) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const emitPresenceRef = useRef<(() => void) | null>(null);
  const { token, userId, userRole, activeConversationId } = opts;

  useEffect(() => {
    if (!token || !userId || !userRole) return;
    let active = true;
    const bridge = getDesktopBridge();
    const env = detectPushEnvironment();
    const { socket, release } = acquireSharedSocket(token);

    let activeDeviceToken: string | null = null;
    const emitPresence = () => {
      if (!active || !socket.connected) return;
      const focused =
        typeof document !== "undefined" &&
        !document.hidden &&
        (typeof document.hasFocus === "function" ? document.hasFocus() : true);
      const clientType = bridge ? "desktop" : env.isStandalone ? "pwa" : "web";
      socket.emit("client:presence_state", {
        focused,
        pushEndpoint: bridge ? null : getCachedBrowserPushEndpoint(),
        deviceToken: activeDeviceToken,
        clientType,
        activeConversationId: focused ? optsRef.current.activeConversationId : null,
      });
    };
    emitPresenceRef.current = emitPresence;

    let removeGestureListener: (() => void) | null = null;
    if (bridge) {
      void (async () => {
        try {
          const [settings, info] = await Promise.all([
            bridge.getNotificationSettings?.() ??
              Promise.resolve({
                deviceId: "default",
                notifyCalls: true,
                notifyMessages: true,
                notifyMail: true,
                notifyMeetings: true,
                privacyHideContent: false,
                focusOnIncomingCall: true,
                minimizeToTray: true,
                openAtLogin: false,
              }),
            bridge.getInfo(),
          ]);
          if (!active) return;
          const deviceToken = `desktop-${info.platform}-${settings.deviceId}`;
          activeDeviceToken = deviceToken;
          try {
            localStorage.setItem(DESKTOP_DEVICE_TOKEN_KEY, deviceToken);
          } catch {
            /* ignore */
          }
          const platformLabel =
            info.platform === "darwin" ? "macOS" : info.platform === "win32" ? "Windows" : "Linux";
          await api.registerDeviceToken(token, {
            platform: "desktop_electron",
            token: deviceToken,
            deviceLabel: `${platformLabel} • Desktop`,
            appVersion: info.version,
            notifyCalls: settings.notifyCalls,
            notifyMessages: settings.notifyMessages,
            notifyMail: settings.notifyMail,
            notifyMeetings: settings.notifyMeetings !== false,
            privacyHideContent: settings.privacyHideContent,
          });
          emitPresence();
        } catch {
          /* non-fatal */
        }
      })();
    } else {
      void ensureAutoPushSubscription(token).then((res) => {
        if (!active) return;
        if (res.status === "subscribed") {
          emitPresence();
        } else if (res.status === "needs_gesture") {
          const onGesture = () => {
            removeGestureListener?.();
            removeGestureListener = null;
            void ensureAutoPushSubscription(token).then(() => emitPresence());
          };
          window.addEventListener("pointerdown", onGesture, { once: true, capture: true });
          window.addEventListener("keydown", onGesture, { once: true, capture: true });
          removeGestureListener = () => {
            window.removeEventListener("pointerdown", onGesture, { capture: true });
            window.removeEventListener("keydown", onGesture, { capture: true });
          };
        }
      });
    }

    const onFocusOrVis = () => emitPresence();
    window.addEventListener("focus", onFocusOrVis);
    window.addEventListener("blur", onFocusOrVis);
    document.addEventListener("visibilitychange", onFocusOrVis);
    socket.on("connect", emitPresence);
    if (socket.connected) emitPresence();

    const onSwMsg = (event: MessageEvent) => {
      const data = event.data as { type?: string; callId?: string | null } | undefined;
      if (!data?.type) return;
      if (data.type === "LSM_CALL_ENDED_PUSH") {
        optsRef.current.setIncomingCall((prev) =>
          !data.callId || prev?.callId === data.callId ? null : prev,
        );
      } else if (data.type === "LSM_PUSH_SUBSCRIPTION_CHANGED" && !bridge) {
        void ensureAutoPushSubscription(token).then(() => emitPresence());
      }
    };
    navigator.serviceWorker?.addEventListener("message", onSwMsg);

    const offCallAction = bridge?.onIncomingCallAction?.(({ callId, action }) => {
      if (action === "accept") {
        const cur = optsRef.current;
        if (
          shouldInterceptQuickAcceptWhileBusy({
            hasActiveCall: cur.hasActiveCall,
            incomingCallId: callId,
          })
        ) {
          void api
            .listActiveCalls(token)
            .then((activeRes) => {
              const matched = activeRes.incomingCalls.find((c) => c.callId === callId);
              if (matched) {
                cur.setIncomingCall({
                  ...matched,
                  inviteId: matched.inviteId ?? null,
                  isCallWaiting: true,
                });
              }
            })
            .catch(() => {});
          return;
        }
        void cur.onAcceptCallById(callId);
      } else void optsRef.current.onDeclineCallById(callId);
    });
    const offOpenSection = bridge?.onOpenSection?.((section) => {
      if (section === "mail" && optsRef.current.userRole !== "guest") {
        if (optsRef.current.hasActiveCall) optsRef.current.setIsCallMinimized(true);
        optsRef.current.setActiveNav("mail");
        optsRef.current.setMobileDetailOpen(false);
      }
    });
    const applyAppLinkInWorkspace = (link: ParsedAppLink | undefined) => {
      if (!link) return;
      const cur = optsRef.current;
      if (link.kind === "chat") {
        cur.onOpenConversation(link.conversationId);
      } else if (link.kind === "section") {
        if (link.section === "settings") return;
        if ((link.section === "mail" || link.section === "whiteboards") && cur.userRole === "guest")
          return;
        if (cur.hasActiveCall) cur.setIsCallMinimized(true);
        cur.setActiveNav(link.section);
        cur.setMobileDetailOpen(false);
      } else if (link.kind === "whiteboard") {
        if (cur.userRole === "guest") return;
        if (cur.hasActiveCall) cur.setIsCallMinimized(true);
        cur.onOpenWhiteboard?.(link.slug);
        cur.setActiveNav("whiteboards");
        cur.setMobileDetailOpen(false);
      } else if (link.kind === "call") {
        if (link.action === "decline") {
          void cur.onDeclineCallById(link.callId);
        } else if (
          link.action === "accept" &&
          !shouldInterceptQuickAcceptWhileBusy({
            hasActiveCall: cur.hasActiveCall,
            incomingCallId: link.callId,
          })
        ) {
          void cur.onAcceptCallById(link.callId);
        } else {
          void api
            .listActiveCalls(token)
            .then((activeRes) => {
              const matched = activeRes.incomingCalls.find((c) => c.callId === link.callId);
              if (matched) {
                cur.setIncomingCall({
                  ...matched,
                  inviteId: matched.inviteId ?? null,
                  isCallWaiting: cur.hasActiveCall || matched.isCallWaiting,
                });
              } else if (link.conversationId) {
                cur.onOpenConversation(link.conversationId);
              }
            })
            .catch(() => {
              if (link.conversationId) cur.onOpenConversation(link.conversationId);
            });
        }
      }
    };
    const onAppLinkEvent = (e: Event) => {
      applyAppLinkInWorkspace((e as CustomEvent<{ link?: ParsedAppLink }>).detail?.link);
    };
    window.addEventListener(OPEN_APP_LINK_EVENT, onAppLinkEvent);
    const offOpenAppLink = bridge?.onOpenAppLink?.((link) => {
      applyAppLinkInWorkspace(link);
    });
    const offOpenNotif = bridge?.onOpenNotification?.((payload) => {
      const convId =
        typeof payload.conversationId === "string" ? payload.conversationId : undefined;
      const meetingId = typeof payload.meetingId === "string" ? payload.meetingId : undefined;
      const externalEventId =
        typeof payload.externalEventId === "string" ? payload.externalEventId : undefined;
      const ewsItemId = typeof payload.ewsItemId === "string" ? payload.ewsItemId : undefined;
      const startAt = typeof payload.startAt === "string" ? payload.startAt : undefined;
      const callId = typeof payload.callId === "string" ? payload.callId : undefined;
      const openSection = typeof payload.openSection === "string" ? payload.openSection : undefined;
      if (callId) {
        applyAppLinkInWorkspace({
          kind: "call",
          callId,
          ...(convId ? { conversationId: convId } : {}),
        });
      } else if (
        (openSection === "calendar" || externalEventId || ewsItemId) &&
        optsRef.current.userRole !== "guest"
      ) {
        if (optsRef.current.hasActiveCall) optsRef.current.setIsCallMinimized(true);
        if (optsRef.current.onOpenCalendarFromNotification) {
          optsRef.current.onOpenCalendarFromNotification({
            meetingId,
            externalEventId,
            ewsItemId,
            startAt,
          });
        } else {
          optsRef.current.setActiveNav("calendar");
          optsRef.current.setMobileDetailOpen(false);
        }
      } else if (meetingId) {
        void optsRef.current.onJoinMeetingById(meetingId);
      } else if (convId) {
        optsRef.current.onOpenConversation(convId);
      } else if (openSection === "mail" && optsRef.current.userRole !== "guest") {
        if (optsRef.current.hasActiveCall) optsRef.current.setIsCallMinimized(true);
        optsRef.current.setActiveNav("mail");
        optsRef.current.setMobileDetailOpen(false);
      }
    });
    const offOpenConv = bridge?.onOpenConversation?.((convId) => {
      optsRef.current.onOpenConversation(convId);
    });
    const offReplyConv = bridge?.onReplyConversation?.(({ conversationId, text }) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      void api
        .sendMessage(token, conversationId, { type: "text", content: trimmed })
        .catch(() => {});
    });
    const offMarkRead = bridge?.onMarkConversationRead?.((convId) => {
      void api.markConversationRead(token, convId).catch(() => {});
    });

    return () => {
      active = false;
      emitPresenceRef.current = null;
      removeGestureListener?.();
      window.removeEventListener("focus", onFocusOrVis);
      window.removeEventListener("blur", onFocusOrVis);
      document.removeEventListener("visibilitychange", onFocusOrVis);
      socket.off("connect", emitPresence);
      navigator.serviceWorker?.removeEventListener("message", onSwMsg);
      window.removeEventListener(OPEN_APP_LINK_EVENT, onAppLinkEvent);
      offCallAction?.();
      offOpenSection?.();
      offOpenAppLink?.();
      offOpenNotif?.();
      offOpenConv?.();
      offReplyConv?.();
      offMarkRead?.();
      release();
    };
  }, [token, userId, userRole]);

  useEffect(() => {
    void activeConversationId;
    emitPresenceRef.current?.();
  }, [activeConversationId]);
}

export function resolveNotificationCallBackTarget(
  o: { conversationId?: string; callerId?: string },
  conversations: Pick<ConversationSummaryDTO, "id" | "type">[],
): { kind: "direct"; conversationId: string } | { kind: "contact"; callerId: string } | null {
  if (o.conversationId) {
    const conv = conversations.find((c) => c.id === o.conversationId);
    if (!conv || conv.type === "dm" || conv.type === "group") {
      return { kind: "direct", conversationId: o.conversationId };
    }
  }
  if (o.callerId) return { kind: "contact", callerId: o.callerId };
  return null;
}

export function useWorkspaceNotificationSync(opts: {
  token: string | null;
  user: PublicUser;
  hasActiveCall: boolean;
  activeConversationId: string | null;
  activeCallRef: MutableRefObject<ActiveCallState | null>;
  conversationsRef: MutableRefObject<ConversationSummaryDTO[]>;
  setActiveNav: (
    nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "whiteboards" | "admin",
  ) => void;
  setActiveFolderId: (id: string) => void;
  setSelectedConversationId: (id: string | null) => void;
  setMobileDetailOpen: (v: boolean) => void;
  setOpenConvMenuId: (id: string | null) => void;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: Dispatch<SetStateAction<IncomingCallPayload | null>>;
  refreshConversations: (token: string) => Promise<void>;
  onStartDirectCall: (convId: string) => Promise<void>;
  onStartCallFromContact: (userId: string) => Promise<void>;
  onAcceptCallById: (callId: string) => Promise<void>;
  onDeclineCallById: (callId: string) => Promise<void>;
  onJoinMeetingById: (meetingId: string) => Promise<void>;
  onOpenCalendarFromNotification?: (target: {
    meetingId?: string;
    externalEventId?: string;
    ewsItemId?: string;
    startAt?: string;
  }) => void;
  onOpenWhiteboard?: (slug: string) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const openChatConv = useCallback((convId: string) => {
    const cur = optsRef.current;
    if (cur.activeCallRef.current) cur.setIsCallMinimized(true);
    cur.setOpenConvMenuId(null);
    cur.setActiveNav("chats");
    cur.setActiveFolderId("all");
    cur.setSelectedConversationId(convId);
    cur.setMobileDetailOpen(true);
  }, []);

  const handleOpenNotificationConversation = useCallback(
    (convId: string) => {
      openChatConv(convId);
      const tok = optsRef.current.token;
      if (tok) void optsRef.current.refreshConversations(tok);
    },
    [openChatConv],
  );

  const handleCallBackNotification = useCallback(
    async (o: { conversationId?: string; callerId?: string }) => {
      const target = resolveNotificationCallBackTarget(o, optsRef.current.conversationsRef.current);
      if (target?.kind === "direct") {
        await optsRef.current.onStartDirectCall(target.conversationId);
      } else if (target?.kind === "contact") {
        await optsRef.current.onStartCallFromContact(target.callerId);
      }
    },
    [],
  );

  useWorkspacePushLinks({
    token: opts.token,
    user: opts.user,
    hasActiveCall: opts.hasActiveCall,
    setIsCallMinimized: opts.setIsCallMinimized,
    setActiveNav: opts.setActiveNav,
    setMobileDetailOpen: opts.setMobileDetailOpen,
    setIncomingCall: opts.setIncomingCall,
    onOpenChat: openChatConv,
    onOpenCalendarFromNotification: opts.onOpenCalendarFromNotification,
    onAcceptCallById: opts.onAcceptCallById,
    onDeclineCallById: opts.onDeclineCallById,
  });

  useDesktopDeviceSync({
    token: opts.token,
    userId: opts.user.id,
    userRole: opts.user.role,
    hasActiveCall: opts.hasActiveCall,
    activeConversationId: opts.activeConversationId,
    setIsCallMinimized: opts.setIsCallMinimized,
    setIncomingCall: opts.setIncomingCall,
    setActiveNav: opts.setActiveNav,
    setMobileDetailOpen: opts.setMobileDetailOpen,
    onOpenConversation: openChatConv,
    onAcceptCallById: opts.onAcceptCallById,
    onDeclineCallById: opts.onDeclineCallById,
    onJoinMeetingById: opts.onJoinMeetingById,
    onOpenCalendarFromNotification: opts.onOpenCalendarFromNotification,
    onOpenWhiteboard: opts.onOpenWhiteboard,
  });

  return { openChatConv, handleOpenNotificationConversation, handleCallBackNotification };
}
