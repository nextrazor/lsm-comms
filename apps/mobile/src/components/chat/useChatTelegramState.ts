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
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  isBotApiUser,
  isFeedbackBotUsername,
  nextTopicMutedUntil,
  removeTopic,
  resolveBuiltInDmBotUsername,
  resolveJumpTopicId,
  sortTopics,
  toComposerBotCommands,
  upsertTopic,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { mobileApi } from "../../api";
import {
  findEnabledDmBot,
  resolveVideoChatJoinWithVideo,
  shouldFetchTelegramPrivilegedData,
  totalTopicUnread,
} from "../../lib/mobileChatTelegramHelpers";
import { openForumTopicStore } from "../../realtimeStores";
import { bindMobileSocketEvents, type MobileSocket } from "../../socket";

export interface ChatTelegramState {
  topicsActive: boolean;
  topics: ConversationTopicDTO[];
  topicsLoading: boolean;
  /** True once the current conversation's topics list has loaded at least once. */
  topicsLoaded: boolean;
  /** Last `listTopics` failure; the topics list shows a retry state instead of a stuck feed. */
  topicsError: string | null;
  activeTopic: ConversationTopicDTO | null;
  /** Referentially stable id/isGeneral pair for socket filters (does not change on unread bumps). */
  feedTopic: Pick<ConversationTopicDTO, "id" | "isGeneral"> | null;
  showTopicsList: boolean;
  openTopic: (topic: ConversationTopicDTO) => void;
  closeTopic: () => void;
  /** Switches the feed to a topic by id (jump-to-message into another topic). */
  selectTopicById: (topicId: string) => void;
  applyTopic: (topic: ConversationTopicDTO) => void;
  dropTopic: (topicId: string) => void;
  toggleTopicMute: (topic: ConversationTopicDTO) => Promise<void>;
  reloadTopics: () => Promise<void>;
  videoChat: ActiveGroupVideoChatDTO | null;
  bots: ConversationBotDTO[];
  /** Slash-command source: connected group/channel bots, or the peer bot in a bot DM. */
  botCommands: ComposerBotCommand[];
  /** Quick-action pills above the composer (bot DMs & feedback channel threads). */
  botQuickActions: BotQuickActionButton[];
  /** True when this channel is bound to a built-in feedback support bot. */
  isFeedbackChannel: boolean;
  /** Slash-commands forwarded to channel discussion thread drawers (e.g. `/internal`). */
  threadBotCommands: ComposerBotCommand[];
  /** Quick-action pills forwarded to channel discussion thread drawers. */
  threadQuickActions: BotQuickActionButton[];
  pendingJoinCount: number;
  startVideoChat: (withVideo: boolean) => Promise<void>;
  joinVideoChat: () => Promise<void>;
  endVideoChat: () => Promise<void>;
}

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const warn = (what: string) => (err: unknown) => console.warn(`[chat-telegram] ${what}`, err);
/** New messages in the open topic are marked read on the server after a short quiet period. */
const TOPIC_READ_DEBOUNCE_MS = 800;

/** Topics, live video chat, connected bots and join-request counters for one conversation. */
export function useChatTelegramState({
  serverUrl,
  token,
  conversation,
  socket,
  currentUserId,
  isGuest = false,
  isThread,
  onGroupVideoChat,
  onConversationUpdated,
  onError,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  socket: MobileSocket | null;
  currentUserId: string;
  isGuest?: boolean;
  isThread: boolean;
  /** Starts/joins the LiveKit session through the workspace call layer (busy-call guard included). */
  onGroupVideoChat?: (
    conversationId: string,
    mode: "start" | "join",
    withVideo: boolean,
  ) => Promise<void>;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onError: (msg: string) => void;
}): ChatTelegramState {
  const convId = conversation.id;
  const isGroup = conversation.type === "group" && !isThread;
  const topicsActive = isGroup && Boolean(conversation.topicsEnabled);
  const botDmPeerId =
    !isThread && conversation.type === "dm" && isBotApiUser(conversation.peerUser)
      ? (conversation.peerUser?.id ?? null)
      : null;
  const builtInDmBotUsername =
    !isThread && conversation.type === "dm"
      ? resolveBuiltInDmBotUsername(conversation.peerUser?.email)
      : null;

  const [topics, setTopics] = useState<ConversationTopicDTO[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsLoaded, setTopicsLoaded] = useState(false);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [videoChat, setVideoChat] = useState<ActiveGroupVideoChatDTO | null>(
    conversation.activeVideoChat ?? null,
  );
  const [bots, setBots] = useState<ConversationBotDTO[]>([]);
  const [dmBotCommands, setDmBotCommands] = useState<ComposerBotCommand[]>([]);
  const [dmBotUsername, setDmBotUsername] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [botCount, setBotCount] = useState(conversation.botCount ?? 0);
  const [pendingJoinCount, setPendingJoinCount] = useState(0);

  const activeTopicIdRef = useRef(activeTopicId);
  activeTopicIdRef.current = activeTopicId;
  const topicsRef = useRef(topics);
  topicsRef.current = topics;
  // Stale-response guards: a late reply for chat A must never land in chat B's state.
  const activeConvIdRef = useRef(convId);
  activeConvIdRef.current = convId;
  const topicsSeqRef = useRef(0);
  const botsSeqRef = useRef(0);
  const readTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  const onUpdatedRef = useRef(onConversationUpdated);
  onUpdatedRef.current = onConversationUpdated;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const reloadTopics = useCallback(async () => {
    if (!topicsActive) return;
    const seq = ++topicsSeqRef.current;
    const isCurrent = () => seq === topicsSeqRef.current && activeConvIdRef.current === convId;
    setTopicsLoading(true);
    try {
      const res = await mobileApi.listTopics(serverUrl, token, convId);
      if (!isCurrent()) return;
      setTopics(sortTopics(res.topics));
      setTopicsLoaded(true);
      setTopicsError(null);
    } catch (e) {
      if (!isCurrent()) return;
      const msg = errorText(e, "Не удалось загрузить темы");
      setTopicsError(msg);
      onErrorRef.current(msg);
    } finally {
      if (isCurrent()) setTopicsLoading(false);
    }
  }, [convId, serverUrl, token, topicsActive]);

  const reloadBots = useCallback(async () => {
    if (!shouldFetchTelegramPrivilegedData(isGuest)) return;
    const seq = ++botsSeqRef.current;
    try {
      const res = await mobileApi.listConversationBots(serverUrl, token, convId);
      if (seq === botsSeqRef.current && activeConvIdRef.current === convId) setBots(res.bots);
    } catch (e) {
      console.warn("[chat-telegram] conversation bots load failed", e);
    }
  }, [convId, isGuest, serverUrl, token]);

  /** Server-side read marker only: safe from unmount/background paths (no state updates). */
  const sendTopicRead = useCallback(
    (topicId: string) => {
      void mobileApi
        .markTopicRead(serverUrl, token, convId, topicId)
        .catch(warn("markTopicRead failed"));
    },
    [convId, serverUrl, token],
  );

  const markTopicRead = useCallback(
    (topicId: string) => {
      const prev = topicsRef.current;
      const hadUnread = prev.some((t) => t.id === topicId && t.unreadCount > 0);
      const next = prev.map((t) => (t.id === topicId ? { ...t, unreadCount: 0 } : t));
      topicsRef.current = next;
      setTopics((p) => p.map((t) => (t.id === topicId ? { ...t, unreadCount: 0 } : t)));
      if (hadUnread) {
        const unreadCount = totalTopicUnread(next);
        onUpdatedRef.current?.({
          ...conversationRef.current,
          unreadCount,
          markedUnread: unreadCount > 0 ? conversationRef.current.markedUnread : false,
        });
      }
      sendTopicRead(topicId);
    },
    [sendTopicRead],
  );

  const cancelPendingRead = useCallback(() => {
    if (readTimerRef.current) clearTimeout(readTimerRef.current);
    readTimerRef.current = null;
  }, []);

  // Conversation switch / unmount: the topic being read stays read on the server.
  useEffect(
    () => () => {
      cancelPendingRead();
      const leaving = activeTopicIdRef.current;
      if (leaving) sendTopicRead(leaving);
    },
    [cancelPendingRead, sendTopicRead],
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      cancelPendingRead();
      const reading = activeTopicIdRef.current;
      if (reading) markTopicRead(reading);
    });
    return () => sub.remove();
  }, [cancelPendingRead, markTopicRead]);

  useEffect(() => {
    if (!topicsActive) {
      openForumTopicStore.clear(convId);
      return;
    }
    openForumTopicStore.set({ conversationId: convId, topicId: activeTopicId, topics });
    return () => openForumTopicStore.clear(convId);
  }, [activeTopicId, convId, topics, topicsActive]);

  // Forum mode switched off (true -> false): drop topics so the feed/draft never stay scoped
  // to an obsolete topic; in-flight list responses are invalidated too.
  useEffect(() => {
    if (topicsActive) return;
    topicsSeqRef.current += 1;
    cancelPendingRead();
    setTopics((p) => (p.length === 0 ? p : []));
    setActiveTopicId(null);
    setTopicsLoaded(false);
    setTopicsError(null);
    setTopicsLoading(false);
  }, [cancelPendingRead, topicsActive]);

  useEffect(() => {
    if (conversationRef.current.id !== convId) return;
    setActiveTopicId(null);
    setTopics([]);
    setTopicsLoaded(false);
    setTopicsError(null);
    setDmBotCommands([]);
    setDmBotUsername(null);
    setPendingJoinCount(0);
    setVideoChat(conversationRef.current.activeVideoChat ?? null);
    setBotCount(conversationRef.current.botCount ?? 0);
    setBots([]);
  }, [convId]);

  useEffect(() => {
    void reconnectNonce;
    void reloadTopics();
  }, [reloadTopics, reconnectNonce]);

  useEffect(() => {
    if (!botDmPeerId || !shouldFetchTelegramPrivilegedData(isGuest)) return;
    let active = true;
    void mobileApi
      .listChatBots(serverUrl, token)
      .then((res) => {
        const bot = findEnabledDmBot(res.bots, botDmPeerId);
        if (active && bot) {
          setDmBotUsername(bot.username);
          setDmBotCommands(toComposerBotCommands([{ ...bot, canPost: true }]));
        }
      })
      .catch(warn("bot DM commands load failed"));
    return () => {
      active = false;
    };
  }, [botDmPeerId, isGuest, serverUrl, token]);

  useEffect(() => {
    if (!isGroup || !shouldFetchTelegramPrivilegedData(isGuest)) return;
    let active = true;
    void mobileApi
      .getGroupVideoChat(serverUrl, token, convId)
      .then((res) => {
        if (active) setVideoChat(res.videoChat);
      })
      .catch(warn("group video chat load failed"));
    return () => {
      active = false;
    };
  }, [convId, isGroup, isGuest, serverUrl, token]);

  const allowChannelThreadBots = isThread && conversation.type === "channel";
  useEffect(() => {
    if (
      (isThread && !allowChannelThreadBots) ||
      !shouldFetchTelegramPrivilegedData(isGuest) ||
      botCount <= 0
    ) {
      botsSeqRef.current += 1;
      setBots([]);
      return;
    }
    void reconnectNonce;
    void reloadBots();
  }, [allowChannelThreadBots, botCount, isGuest, isThread, reconnectNonce, reloadBots]);

  useEffect(() => {
    if (!socket || isThread) return;
    return bindMobileSocketEvents(socket, {
      // Topics/bots may have changed while offline: refetch both on every reconnect.
      connect: () => setReconnectNonce((n) => n + 1),
      "topic:created": (ev) => {
        if (ev.conversationId === convId) setTopics((p) => upsertTopic(p, ev.topic));
      },
      "topic:updated": (ev) => {
        if (ev.conversationId !== convId) return;
        // unread/mute are per-user; broadcast payloads must not clobber our own state
        setTopics((p) => upsertTopic(p, ev.topic, true));
      },
      "topic:preferences_updated": (ev) => {
        if (ev.conversationId !== convId) return;
        setTopics((p) => applyTopicPreferences(p, ev.topicId, ev.mutedUntil));
      },
      "topic:deleted": (ev) => {
        if (ev.conversationId !== convId) return;
        setTopics((p) => removeTopic(p, ev.topicId));
        setActiveTopicId((cur) => (cur === ev.topicId ? null : cur));
      },
      "group_video_chat:updated": (ev) => {
        if (ev.conversationId !== convId) return;
        setVideoChat(ev.videoChat);
        onUpdatedRef.current?.({ ...conversationRef.current, activeVideoChat: ev.videoChat });
      },
      "conversation:bots_updated": (ev) => {
        if (ev.conversationId !== convId) return;
        setBotCount(ev.botCount);
        if (ev.botCount === 0 || !shouldFetchTelegramPrivilegedData(isGuest)) {
          botsSeqRef.current += 1;
          setBots([]);
        } else void reloadBots();
      },
      "conversation:read": (ev) => {
        if (ev.conversationId !== convId || ev.userId !== currentUserId) return;
        setTopics((p) =>
          p.some((t) => t.unreadCount > 0) ? p.map((t) => ({ ...t, unreadCount: 0 })) : p,
        );
      },
      "conversation:join_request": (ev) => {
        if (ev.conversationId === convId) setPendingJoinCount(ev.pendingCount);
      },
      "message:new": (msg) => {
        if (msg.conversationId !== convId || msg.threadRootId) return;
        setTopics((p) =>
          p.length === 0
            ? p
            : applyIncomingMessageToTopics(p, msg, {
                activeTopicId: activeTopicIdRef.current,
                currentUserId,
              }),
        );
        const reading = activeTopicIdRef.current;
        if (!reading || msg.senderId === currentUserId) return;
        if (resolveJumpTopicId(conversationRef.current, msg, topicsRef.current) !== reading) return;
        cancelPendingRead();
        readTimerRef.current = setTimeout(() => {
          readTimerRef.current = null;
          if (activeTopicIdRef.current === reading) sendTopicRead(reading);
        }, TOPIC_READ_DEBOUNCE_MS);
      },
    });
  }, [
    cancelPendingRead,
    convId,
    currentUserId,
    isGuest,
    isThread,
    reloadBots,
    sendTopicRead,
    socket,
  ]);

  const openTopic = useCallback(
    (topic: ConversationTopicDTO) => {
      setActiveTopicId(topic.id);
      if (topic.unreadCount > 0) markTopicRead(topic.id);
    },
    [markTopicRead],
  );

  /** Messages that arrived while reading stay read when leaving the topic. */
  const closeTopic = useCallback(() => {
    const leaving = activeTopicIdRef.current;
    cancelPendingRead();
    setActiveTopicId(null);
    if (leaving) markTopicRead(leaving);
  }, [cancelPendingRead, markTopicRead]);

  const selectTopicById = useCallback(
    (topicId: string) => {
      const leaving = activeTopicIdRef.current;
      if (leaving && leaving !== topicId) {
        cancelPendingRead();
        markTopicRead(leaving);
      }
      setActiveTopicId(topicId);
      markTopicRead(topicId);
    },
    [cancelPendingRead, markTopicRead],
  );

  const feedbackChannelBot = useMemo(
    () =>
      conversation.type === "channel"
        ? (bots.find((b) => isFeedbackBotUsername(b.username)) ?? null)
        : null,
    [bots, conversation.type],
  );
  const threadBotCommands = useMemo<ComposerBotCommand[]>(
    () => (feedbackChannelBot ? buildFeedbackThreadBotCommands(feedbackChannelBot.username) : []),
    [feedbackChannelBot],
  );
  const threadQuickActions = useMemo<BotQuickActionButton[]>(
    () => (feedbackChannelBot ? buildFeedbackThreadQuickActions() : []),
    [feedbackChannelBot],
  );
  const botCommands = useMemo<ComposerBotCommand[]>(() => {
    if (isThread) return threadBotCommands;
    if (botDmPeerId) {
      return dmBotCommands.length > 0
        ? dmBotCommands
        : buildBuiltInDmBotCommands(builtInDmBotUsername);
    }
    return toComposerBotCommands(bots);
  }, [botDmPeerId, bots, builtInDmBotUsername, dmBotCommands, isThread, threadBotCommands]);
  const botQuickActions = useMemo<BotQuickActionButton[]>(() => {
    if (isThread) return threadQuickActions;
    const dmUsername = botDmPeerId ? (dmBotUsername ?? builtInDmBotUsername) : null;
    return dmUsername ? buildBotDmQuickActions(dmUsername, botCommands) : [];
  }, [botCommands, botDmPeerId, builtInDmBotUsername, dmBotUsername, isThread, threadQuickActions]);

  const runVideoChat = useCallback(
    async (mode: "start" | "join", withVideo: boolean) => {
      if (!onGroupVideoChat) return;
      await onGroupVideoChat(convId, mode, withVideo);
      void mobileApi
        .getGroupVideoChat(serverUrl, token, convId)
        .then((res) => {
          if (activeConvIdRef.current === convId) setVideoChat(res.videoChat);
        })
        .catch(warn("group video chat refresh failed"));
    },
    [convId, onGroupVideoChat, serverUrl, token],
  );
  const startVideoChat = useCallback(
    (withVideo: boolean) => runVideoChat("start", withVideo),
    [runVideoChat],
  );
  const joinWithVideo = resolveVideoChatJoinWithVideo(videoChat);
  const joinVideoChat = useCallback(
    () => runVideoChat("join", joinWithVideo),
    [joinWithVideo, runVideoChat],
  );

  const endVideoChat = useCallback(async () => {
    try {
      await mobileApi.endGroupVideoChat(serverUrl, token, convId);
      setVideoChat(null);
    } catch (e) {
      onErrorRef.current(e instanceof Error ? e.message : "Не удалось завершить видеочат");
    }
  }, [convId, serverUrl, token]);

  const toggleTopicMute = useCallback(
    async (topic: ConversationTopicDTO) => {
      const prevMuted = topic.mutedUntil ?? null;
      const nextMuted = nextTopicMutedUntil(topic);
      setTopics((p) => applyTopicPreferences(p, topic.id, nextMuted));
      try {
        const res = await mobileApi.updateTopicPreferences(serverUrl, token, convId, topic.id, {
          mutedUntil: nextMuted,
        });
        setTopics((p) => applyTopicPreferences(p, topic.id, res.preferences.mutedUntil));
      } catch (e) {
        setTopics((p) => applyTopicPreferences(p, topic.id, prevMuted));
        onErrorRef.current(errorText(e, "Не удалось обновить настройки уведомлений"));
      }
    },
    [convId, serverUrl, token],
  );

  // Gated on `topicsActive` so a forum -> plain switch un-scopes the feed in the same render.
  const activeTopic = useMemo(
    () => (topicsActive ? (topics.find((t) => t.id === activeTopicId) ?? null) : null),
    [activeTopicId, topics, topicsActive],
  );

  const feedTopicId = activeTopic?.id ?? null;
  const feedTopicGeneral = activeTopic?.isGeneral ?? false;
  const feedTopic = useMemo(
    () => (feedTopicId ? { id: feedTopicId, isGeneral: feedTopicGeneral } : null),
    [feedTopicGeneral, feedTopicId],
  );

  return {
    topicsActive,
    topics,
    topicsLoading,
    topicsLoaded,
    topicsError,
    activeTopic,
    feedTopic,
    showTopicsList: topicsActive && !activeTopic,
    openTopic,
    closeTopic,
    selectTopicById,
    applyTopic: useCallback(
      (topic: ConversationTopicDTO) => setTopics((p) => upsertTopic(p, topic)),
      [],
    ),
    dropTopic: useCallback((topicId: string) => {
      setTopics((p) => removeTopic(p, topicId));
      setActiveTopicId((cur) => (cur === topicId ? null : cur));
    }, []),
    toggleTopicMute,
    reloadTopics,
    videoChat,
    bots,
    botCommands,
    botQuickActions,
    isFeedbackChannel: Boolean(feedbackChannelBot),
    threadBotCommands,
    threadQuickActions,
    pendingJoinCount,
    startVideoChat,
    joinVideoChat,
    endVideoChat,
  };
}

const NOOP_ASYNC = async () => {};

/** State for views without Telegram-style features (thread comment screens). */
const INACTIVE_TELEGRAM_STATE: ChatTelegramState = {
  topicsActive: false,
  topics: [],
  topicsLoading: false,
  topicsLoaded: true,
  topicsError: null,
  activeTopic: null,
  feedTopic: null,
  showTopicsList: false,
  openTopic: () => {},
  closeTopic: () => {},
  selectTopicById: () => {},
  applyTopic: () => {},
  dropTopic: () => {},
  toggleTopicMute: NOOP_ASYNC,
  reloadTopics: NOOP_ASYNC,
  videoChat: null,
  bots: [],
  botCommands: [],
  botQuickActions: [],
  isFeedbackChannel: false,
  threadBotCommands: [],
  threadQuickActions: [],
  pendingJoinCount: 0,
  startVideoChat: NOOP_ASYNC,
  joinVideoChat: NOOP_ASYNC,
  endVideoChat: NOOP_ASYNC,
};

/** Adapts parent conversation Telegram state for nested thread comment views. */
export function toThreadTelegramState(telegram: ChatTelegramState): ChatTelegramState {
  return {
    ...INACTIVE_TELEGRAM_STATE,
    botCommands: telegram.threadBotCommands,
    botQuickActions: telegram.threadQuickActions,
  };
}
