import {
  type ActiveGroupVideoChatDTO,
  applyIncomingMessageToTopics,
  applyTopicPreferences,
  type BotQuickActionButton,
  buildBotDmQuickActions,
  buildBuiltInDmBotCommands,
  buildFeedbackThreadBotCommands,
  buildFeedbackThreadQuickActions,
  type ComposerBotCommand,
  type ConversationBotDTO,
  type ConversationTopicDTO,
  type FeedTopic,
  getLiveVideoChat,
  isBotApiUser,
  isFeedbackBotUsername,
  isTopicMuted,
  nextTopicMutedUntil,
  removeTopic,
  resolveBuiltInDmBotUsername,
  resolveTopicsBackTarget,
  type ServerToClientEvents,
  sortTopics,
  toComposerBotCommands,
  upsertTopic,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { sumTopicUnread } from "../lib/chatTelegramHelpers";
import { acquireSharedSocket } from "../lib/sharedSocket";
import { bindEventMany } from "../lib/socketResilience";

/** Workspace-level Telegram data for the open conversation (summary fields + call actions). */
export interface ChatPanelTelegramProps {
  topicsEnabled: boolean;
  conversationMuted?: boolean;
  activeVideoChat: ActiveGroupVideoChatDTO | null;
  botCount: number;
  /** The user's current call is this group's live video chat. */
  inVideoChat: boolean;
  canEndVideoChat: boolean;
  /** False for guests (API answers 403): hides every video-chat entry point and the banner. */
  videoChatEnabled?: boolean;
  /** Joins the live video chat, or starts a drop-in one when none is running. */
  onOpenVideoChat: () => void;
  onEndVideoChat: () => void;
  /** Syncs the forum group's sidebar unread counter to the per-topic unread sum. */
  onForumUnreadChange?: (unreadCount: number) => void;
  /** Controlled desktop topics pane visibility so the chat sidebar width stays in sync. */
  topicsPaneOpen?: boolean;
  onTopicsPaneOpenChange?: (open: boolean) => void;
}

type ComposerBotLike = Pick<
  ConversationBotDTO,
  "username" | "commands" | "canPost" | "isEnabled" | "kind" | "hasWebhook"
>;

const MOBILE_QUERY = "(max-width: 767px)";
/** Incoming messages in the open topic are acknowledged in one batched read after this pause. */
const TOPIC_READ_DEBOUNCE_MS = 800;

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(MOBILE_QUERY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isMobile;
}

/**
 * Forum topics, connected bots and the live video chat banner for one open conversation.
 * Keeps `ChatPanel` lean: it only spreads the derived props into header/pane/banner/composer.
 */
export function useChatTelegramState(opts: {
  token: string;
  conversationId: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  telegram?: ChatPanelTelegramProps;
  currentUserId?: string;
  /** External guest users receive 403 on bot/video-chat endpoints — skip fetching them. */
  isGuest?: boolean;
  /** DM peer: a Bot API bot (not Plushkin) still offers its `/` commands in the composer. */
  peerUser?: { id: string; role?: string; email?: string | null } | null;
  inCall: boolean;
  onMobileBack?: () => void;
}) {
  const { token, conversationId, telegram, currentUserId, inCall, onMobileBack } = opts;
  const isGuest = opts.isGuest ?? telegram?.videoChatEnabled === false;
  const isMobile = useIsMobileViewport();
  const isGroup = opts.conversationType === "group";
  const isGroupLike = isGroup || opts.conversationType === "channel";
  const topicsEnabled = isGroup && Boolean(telegram?.topicsEnabled);
  const botCount = isGroupLike ? (telegram?.botCount ?? 0) : 0;
  const botDmUserId =
    opts.conversationType === "dm" && isBotApiUser(opts.peerUser)
      ? (opts.peerUser?.id ?? null)
      : null;

  const [topics, setTopics] = useState<ConversationTopicDTO[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [topicsLoadedConvId, setTopicsLoadedConvId] = useState<string | null>(null);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [localTopicsOpen, setLocalTopicsOpen] = useState(true);
  const [bots, setBots] = useState<ComposerBotLike[]>([]);
  const [botsNonce, setBotsNonce] = useState(0);
  const topicsRef = useRef(topics);
  topicsRef.current = topics;
  const activeTopicIdRef = useRef(activeTopicId);
  activeTopicIdRef.current = activeTopicId;
  const dirtyTopicIdRef = useRef<string | null>(null);
  const topicsReqSeqRef = useRef(0);
  const onForumUnreadRef = useRef(telegram?.onForumUnreadChange);
  onForumUnreadRef.current = telegram?.onForumUnreadChange;
  const onTopicsPaneOpenChangeRef = useRef(telegram?.onTopicsPaneOpenChange);
  onTopicsPaneOpenChangeRef.current = telegram?.onTopicsPaneOpenChange;
  const topicsOpen = telegram?.topicsPaneOpen ?? localTopicsOpen;
  const setTopicsOpen = useCallback((next: boolean) => {
    setLocalTopicsOpen(next);
    onTopicsPaneOpenChangeRef.current?.(next);
  }, []);

  const reloadTopics = useCallback(async () => {
    if (!topicsEnabled) return;
    const seq = ++topicsReqSeqRef.current;
    setTopicsLoading(true);
    try {
      const res = await api.listTopics(token, conversationId);
      if (seq !== topicsReqSeqRef.current) return;
      setTopicsLoadedConvId(conversationId);
      setTopics(sortTopics(res.topics));
      setTopicsError(null);
    } catch (err) {
      if (seq !== topicsReqSeqRef.current) return;
      setTopicsError(err instanceof Error ? err.message : "Не удалось загрузить темы");
    } finally {
      if (seq === topicsReqSeqRef.current) setTopicsLoading(false);
    }
  }, [conversationId, token, topicsEnabled]);

  useEffect(() => {
    void conversationId;
    topicsReqSeqRef.current += 1;
    dirtyTopicIdRef.current = null;
    setTopicsLoadedConvId(null);
    setTopics([]);
    setTopicsError(null);
    setActiveTopicId(null);
    if (topicsEnabled) void reloadTopics();
  }, [conversationId, reloadTopics, topicsEnabled]);

  useEffect(() => {
    if (!topicsEnabled || topicsLoadedConvId !== conversationId) return;
    onForumUnreadRef.current?.(sumTopicUnread(topics));
  }, [conversationId, topics, topicsEnabled, topicsLoadedConvId]);

  const markRead = useCallback(
    (topicId: string) => {
      if (dirtyTopicIdRef.current === topicId) dirtyTopicIdRef.current = null;
      void api.markTopicRead(token, conversationId, topicId).catch((err: unknown) => {
        console.warn("[topics] mark topic read failed", err);
      });
    },
    [conversationId, token],
  );

  // Leaving the open topic acknowledges it server-side only when unread messages actually exist.
  useEffect(() => {
    if (!activeTopicId) return;
    return () => {
      const hasUnread =
        (topicsRef.current.find((t) => t.id === activeTopicId)?.unreadCount ?? 0) > 0;
      if (hasUnread || dirtyTopicIdRef.current === activeTopicId) markRead(activeTopicId);
    };
  }, [activeTopicId, markRead]);
  useEffect(() => {
    const onVisibility = () => {
      const id = activeTopicIdRef.current;
      if (document.visibilityState !== "hidden" || !id) return;
      const hasUnread = (topicsRef.current.find((t) => t.id === id)?.unreadCount ?? 0) > 0;
      if (hasUnread || dirtyTopicIdRef.current === id) markRead(id);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [markRead]);
  const readTimerRef = useRef<number | null>(null);
  const scheduleActiveRead = useCallback(() => {
    if (readTimerRef.current !== null) window.clearTimeout(readTimerRef.current);
    readTimerRef.current = window.setTimeout(() => {
      readTimerRef.current = null;
      const id = activeTopicIdRef.current;
      if (id && document.visibilityState === "visible") markRead(id);
    }, TOPIC_READ_DEBOUNCE_MS);
  }, [markRead]);
  useEffect(() => {
    void conversationId;
    return () => {
      if (readTimerRef.current !== null) window.clearTimeout(readTimerRef.current);
      readTimerRef.current = null;
    };
  }, [conversationId]);

  const generalTopic = topics.find((t) => t.isGeneral) ?? null;
  const generalTopicId = generalTopic?.id ?? null;
  const generalUnread = generalTopic?.unreadCount ?? 0;
  const generalTopicIdRef = useRef(generalTopicId);
  generalTopicIdRef.current = generalTopicId;
  const autoReadRef = useRef<string | null>(null);
  useEffect(() => {
    if (!topicsEnabled || isMobile || activeTopicId || !generalTopicId) return;
    setActiveTopicId(generalTopicId);
    // Desktop auto-opens General: mark it read once per auto-selection, not on every render.
    const key = `${conversationId}:${generalTopicId}`;
    if (generalUnread > 0 && autoReadRef.current !== key) {
      autoReadRef.current = key;
      markRead(generalTopicId);
      setTopics((prev) =>
        prev.map((t) => (t.id === generalTopicId ? { ...t, unreadCount: 0 } : t)),
      );
    }
  }, [
    activeTopicId,
    conversationId,
    generalTopicId,
    generalUnread,
    isMobile,
    markRead,
    topicsEnabled,
  ]);

  useEffect(() => {
    if (isGuest || (botCount <= 0 && !botDmUserId) || inCall) {
      setBots([]);
      return;
    }
    let active = true;
    void botsNonce;
    const load: Promise<ComposerBotLike[]> = botDmUserId
      ? api.listChatBots(token).then((res) =>
          res.bots
            .filter((b) => b.userId === botDmUserId && b.isEnabled)
            .map((b) => ({
              username: b.username,
              commands: b.commands,
              canPost: true,
              isEnabled: b.isEnabled,
              kind: b.kind,
              hasWebhook: b.hasWebhook,
            })),
        )
      : api.listConversationBots(token, conversationId).then((res) => res.bots);
    load
      .then((list) => {
        if (active) setBots(list);
      })
      .catch((err: unknown) => {
        console.warn("[bots] failed to load composer bot commands", err);
      });
    return () => {
      active = false;
    };
  }, [botCount, botDmUserId, botsNonce, conversationId, inCall, isGuest, token]);

  useEffect(() => {
    if (!topicsEnabled && botCount <= 0 && !botDmUserId) return;
    const { socket, release } = acquireSharedSocket(token);
    // Socket.IO drops room events while offline: refetch topics/bots after every reconnect.
    const onReconnect = () => {
      void reloadTopics();
      setBotsNonce((n) => n + 1);
    };
    socket.on("connect", onReconnect);
    const forThis = (id: string) => id === conversationId;
    const unbind = bindEventMany<ServerToClientEvents>(socket, {
      "topic:created": (p) => {
        if (forThis(p.conversationId)) setTopics((prev) => upsertTopic(prev, p.topic));
      },
      "topic:updated": (p) => {
        if (forThis(p.conversationId)) setTopics((prev) => upsertTopic(prev, p.topic, true));
      },
      "topic:preferences_updated": (p) => {
        if (forThis(p.conversationId)) {
          setTopics((prev) => applyTopicPreferences(prev, p.topicId, p.mutedUntil));
        }
      },
      "topic:deleted": (p) => {
        if (!forThis(p.conversationId)) return;
        setTopics((prev) => removeTopic(prev, p.topicId));
        setActiveTopicId((cur) => (cur === p.topicId ? null : cur));
      },
      "conversation:bots_updated": (p) => {
        if (forThis(p.conversationId)) setBotsNonce((n) => n + 1);
      },
      "conversation:read": (p) => {
        if (forThis(p.conversationId) && currentUserId && p.userId === currentUserId) {
          dirtyTopicIdRef.current = null;
          setTopics((prev) =>
            prev.some((t) => t.unreadCount > 0)
              ? prev.map((t) => (t.unreadCount > 0 ? { ...t, unreadCount: 0 } : t))
              : prev,
          );
        }
      },
      "message:new": (msg) => {
        if (!forThis(msg.conversationId) || msg.threadRootId) return;
        const activeId = activeTopicIdRef.current;
        const msgTopicId = msg.topicId ?? generalTopicIdRef.current;
        if (activeId && msgTopicId === activeId && msg.senderId !== currentUserId) {
          dirtyTopicIdRef.current = activeId;
          scheduleActiveRead();
        }
        setTopics((prev) =>
          prev.length === 0
            ? prev
            : applyIncomingMessageToTopics(prev, msg, {
                activeTopicId: activeTopicIdRef.current,
                currentUserId,
              }),
        );
      },
    });
    return () => {
      socket.off("connect", onReconnect);
      unbind();
      release();
    };
  }, [
    botCount,
    botDmUserId,
    conversationId,
    currentUserId,
    reloadTopics,
    scheduleActiveRead,
    token,
    topicsEnabled,
  ]);

  const selectTopic = useCallback(
    (topic: ConversationTopicDTO) => {
      // The previously open topic is marked read by the active-topic effect cleanup.
      if (topic.unreadCount > 0) markRead(topic.id);
      setTopics((prev) => prev.map((t) => (t.id === topic.id ? { ...t, unreadCount: 0 } : t)));
      setActiveTopicId(topic.id);
    },
    [markRead],
  );
  /** Jump-to-message across topics: switches only when the topic is loaded; returns success. */
  const selectTopicById = useCallback(
    (topicId: string): boolean => {
      const target = topics.find((t) => t.id === topicId);
      if (!target) return false;
      if (target.id !== activeTopicIdRef.current) selectTopic(target);
      return true;
    },
    [selectTopic, topics],
  );
  const closeTopic = useCallback(() => setActiveTopicId(null), []);

  const activeTopic = useMemo(
    () => (topicsEnabled ? (topics.find((t) => t.id === activeTopicId) ?? null) : null),
    [activeTopicId, topics, topicsEnabled],
  );
  const feedTopicId = activeTopic?.id ?? null;
  const feedTopicGeneral = activeTopic?.isGeneral ?? false;
  const feedTopic = useMemo<FeedTopic | null>(
    () => (feedTopicId ? { id: feedTopicId, isGeneral: feedTopicGeneral } : null),
    [feedTopicGeneral, feedTopicId],
  );
  const topicScope = useMemo(() => (feedTopicId ? { topicId: feedTopicId } : {}), [feedTopicId]);
  const builtInDmBotUsername =
    opts.conversationType === "dm" ? resolveBuiltInDmBotUsername(opts.peerUser?.email) : null;
  const botCommands = useMemo<ComposerBotCommand[]>(() => {
    const fromBots = toComposerBotCommands(bots);
    if (fromBots.length > 0) return fromBots;
    return builtInDmBotUsername ? buildBuiltInDmBotCommands(builtInDmBotUsername) : [];
  }, [bots, builtInDmBotUsername]);
  const botQuickActions = useMemo<BotQuickActionButton[]>(() => {
    const dmUsername = botDmUserId ? (bots[0]?.username ?? builtInDmBotUsername) : null;
    return dmUsername ? buildBotDmQuickActions(dmUsername, botCommands) : [];
  }, [botCommands, botDmUserId, bots, builtInDmBotUsername]);
  const feedbackChannelBot = useMemo(
    () =>
      opts.conversationType === "channel"
        ? (bots.find((b) => isFeedbackBotUsername(b.username)) ?? null)
        : null,
    [bots, opts.conversationType],
  );
  const threadBotCommands = useMemo<ComposerBotCommand[]>(
    () => (feedbackChannelBot ? buildFeedbackThreadBotCommands(feedbackChannelBot.username) : []),
    [feedbackChannelBot],
  );
  const threadQuickActions = useMemo<BotQuickActionButton[]>(
    () => (feedbackChannelBot ? buildFeedbackThreadQuickActions() : []),
    [feedbackChannelBot],
  );

  const backTarget = resolveTopicsBackTarget({ isMobile, topicsEnabled, activeTopicId });
  const onBack = backTarget === "topics-list" ? closeTopic : onMobileBack;
  const videoAllowed = isGroup && !isGuest && telegram?.videoChatEnabled !== false;
  const liveVideo = videoAllowed ? getLiveVideoChat(telegram?.activeVideoChat) : null;
  const showBanner = Boolean(liveVideo && telegram && !inCall);
  const showVideoControls = Boolean(telegram && videoAllowed && !inCall);
  const onOpenVideoChat = showVideoControls ? telegram?.onOpenVideoChat : undefined;
  const activeTopicTitle = activeTopic ? `${activeTopic.iconEmoji} ${activeTopic.title}` : null;
  const showTopicInTitle = Boolean(activeTopic && (isMobile || !activeTopic.isGeneral));

  const decorateTitle = useCallback(
    (title: string) => (showTopicInTitle ? `${activeTopicTitle} · ${title}` : title),
    [activeTopicTitle, showTopicInTitle],
  );
  const toggleTopics = useMemo(
    () => (topicsEnabled ? (isMobile ? closeTopic : () => setTopicsOpen(!topicsOpen)) : undefined),
    [closeTopic, isMobile, setTopicsOpen, topicsEnabled, topicsOpen],
  );
  const toggleTopicMute = useCallback(
    async (topic: ConversationTopicDTO) => {
      const prevMuted = topic.mutedUntil ?? null;
      const nextMuted = nextTopicMutedUntil(topic);
      setTopics((prev) => applyTopicPreferences(prev, topic.id, nextMuted));
      try {
        const res = await api.updateTopicPreferences(token, conversationId, topic.id, {
          mutedUntil: nextMuted,
        });
        setTopics((prev) => applyTopicPreferences(prev, topic.id, res.preferences.mutedUntil));
      } catch (err) {
        setTopics((prev) => applyTopicPreferences(prev, topic.id, prevMuted));
        throw err;
      }
    },
    [conversationId, token],
  );
  const activeTopicMuted = activeTopic ? isTopicMuted(activeTopic) : false;
  const onToggleActiveTopicMute = useMemo(
    () =>
      activeTopic
        ? () => {
            void toggleTopicMute(activeTopic).catch((err: unknown) => {
              console.warn("[topics] toggle topic mute failed", err);
            });
          }
        : undefined,
    [activeTopic, toggleTopicMute],
  );
  const headerProps = useMemo(
    () => ({
      activeVideoChat: liveVideo,
      onOpenVideoChat,
      onToggleTopics: toggleTopics,
      topicsOpen: topicsEnabled && (isMobile ? !activeTopicId : topicsOpen),
      topicMuted: activeTopicMuted,
      onToggleTopicMute: onToggleActiveTopicMute,
      botCount,
    }),
    [
      activeTopicId,
      activeTopicMuted,
      botCount,
      isMobile,
      liveVideo,
      onOpenVideoChat,
      onToggleActiveTopicMute,
      toggleTopics,
      topicsEnabled,
      topicsOpen,
    ],
  );
  const inVideoChat = telegram?.inVideoChat ?? false;
  const canEndVideoChat = telegram?.canEndVideoChat ?? false;
  const joinVideoChat = telegram?.onOpenVideoChat;
  const endVideoChat = telegram?.onEndVideoChat;
  const bannerProps = useMemo(
    () =>
      showBanner && liveVideo && joinVideoChat && endVideoChat
        ? {
            videoChat: liveVideo,
            inVideoChat,
            canEnd: canEndVideoChat,
            onJoin: joinVideoChat,
            onEnd: endVideoChat,
          }
        : null,
    [canEndVideoChat, endVideoChat, inVideoChat, joinVideoChat, liveVideo, showBanner],
  );
  const onTopicUpserted = useCallback(
    (topic: ConversationTopicDTO) => setTopics((p) => upsertTopic(p, topic)),
    [],
  );
  const onTopicRemoved = useCallback((topicId: string) => {
    setTopics((p) => removeTopic(p, topicId));
    setActiveTopicId((cur) => (cur === topicId ? null : cur));
  }, []);
  const closePane = useCallback(() => setTopicsOpen(false), [setTopicsOpen]);
  const conversationMuted = Boolean(telegram?.conversationMuted);
  const paneProps = useMemo(
    () => ({
      token,
      conversationId,
      conversationMuted,
      topics,
      loading: topicsLoading,
      error: topicsError,
      onRetry: reloadTopics,
      activeTopicId,
      onSelectTopic: selectTopic,
      onTopicUpserted,
      onTopicRemoved,
      onToggleTopicMute: toggleTopicMute,
      onClose: closePane,
    }),
    [
      activeTopicId,
      closePane,
      conversationId,
      conversationMuted,
      onTopicRemoved,
      onTopicUpserted,
      reloadTopics,
      selectTopic,
      toggleTopicMute,
      token,
      topics,
      topicsError,
      topicsLoading,
    ],
  );

  return {
    topicsEnabled,
    topicsLoaded: !topicsEnabled || topicsLoadedConvId === conversationId,
    activeTopic,
    feedTopic,
    generalTopicId,
    selectTopicById,
    /**
     * Feed waits for a topic in forum mode so it never flashes the unscoped history; if topics
     * failed to load it falls back to the whole chat instead of staying blank.
     */
    feedEnabled: !topicsEnabled || Boolean(feedTopic) || Boolean(topicsError),
    topicScope,
    draftKey: feedTopicId ? `${conversationId}:topic:${feedTopicId}` : conversationId,
    botCommands,
    botQuickActions,
    isFeedbackChannel: Boolean(feedbackChannelBot),
    threadBotCommands,
    threadQuickActions,
    onBack,
    showPane: topicsEnabled && !isMobile && topicsOpen,
    showMobileList: topicsEnabled && isMobile && !activeTopicId,
    decorateTitle,
    headerProps,
    bannerProps,
    paneProps,
  };
}
