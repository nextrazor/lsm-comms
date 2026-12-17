import type {
  ChatMessageDTO,
  ConversationSummaryDTO,
  ConversationTopicDTO,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { mobileApi } from "../../api";
import {
  resolveTopicSwitchForJump,
  shouldWaitForTopicsBeforeJump,
} from "../../lib/mobileChatTelegramHelpers";
import { mergeFetched } from "../../screens/chatDetailHelpers";
import { computeInvertedFeedScrollMetrics, toInvertedIndex } from "./chatScrollMath";

const MAX_ANCHORED_MESSAGES = 250;

export function useChatFeedPagination({
  serverUrl,
  token,
  conversation,
  threadRootPost,
  topicId,
  enabled = true,
  initialJumpMessageId,
  onJumpHandled,
  onConversationRead,
  onExternalError,
  topics,
  topicsLoaded = true,
  onSelectTopic,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  threadRootPost?: ChatMessageDTO;
  /** Forum topic scope; General uses its own id. */
  topicId?: string;
  /** False while the Topics list is shown instead of a feed. */
  enabled?: boolean;
  initialJumpMessageId?: string | null;
  onJumpHandled?: () => void;
  onConversationRead?: () => void;
  onExternalError: (msg: string) => void;
  /** Forum topics; a jump target living in another topic switches the feed there first. */
  topics?: readonly Pick<ConversationTopicDTO, "id" | "isGeneral">[];
  /** True once `topics` have loaded so General (`topicId === null`) can be resolved before jumping. */
  topicsLoaded?: boolean;
  onSelectTopic?: (topicId: string) => void;
}) {
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [hasMoreNewer, setHasMoreNewer] = useState(false);
  const [newerCursor, setNewerCursor] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [unreadBelow, setUnreadBelow] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const listRef = useRef<FlatList<ChatMessageDTO>>(null);
  const nearBottomRef = useRef(true);
  const hasNewerRef = useRef(false);
  hasNewerRef.current = hasMoreNewer;
  const suppressAutoScrollRef = useRef(false);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const activeConvRef = useRef(conversation.id);
  activeConvRef.current = conversation.id;
  const activeThreadRef = useRef<string | undefined>(threadRootPost?.id);
  activeThreadRef.current = threadRootPost?.id;
  const activeTopicRef = useRef<string | undefined>(topicId);
  activeTopicRef.current = topicId;
  const initialJumpRef = useRef(initialJumpMessageId);
  initialJumpRef.current = initialJumpMessageId;
  const onJumpHandledRef = useRef(onJumpHandled);
  onJumpHandledRef.current = onJumpHandled;
  const onConversationReadRef = useRef(onConversationRead);
  onConversationReadRef.current = onConversationRead;
  const onExternalErrorRef = useRef(onExternalError);
  onExternalErrorRef.current = onExternalError;
  const appStateRef = useRef(AppState.currentState);
  const loadSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  const scheduleScrollEnd = useCallback((ms = 40, animated = true) => {
    if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    scrollEndTimerRef.current = setTimeout(() => {
      scrollEndTimerRef.current = null;
      listRef.current?.scrollToOffset({ offset: 0, animated });
    }, ms);
  }, []);

  const applyAnchoredWindow = useCallback((list: ChatMessageDTO[]) => {
    if (!nearBottomRef.current || hasNewerRef.current || list.length <= MAX_ANCHORED_MESSAGES) {
      return list;
    }
    const sliced = list.slice(-MAX_ANCHORED_MESSAGES);
    const head = sliced[0];
    if (head) {
      setHasMoreOlder(true);
      setOlderCursor(head.createdAt);
    }
    return sliced;
  }, []);

  const triggerHighlight = useCallback((id: string) => {
    setHighlightedId(id);
    if (hlTimerRef.current) clearTimeout(hlTimerRef.current);
    hlTimerRef.current = setTimeout(() => setHighlightedId(null), 1600);
  }, []);

  const scrollToIndex = useCallback(
    (idx: number, totalLen: number) => {
      const invertedIdx = toInvertedIndex(idx, totalLen);
      if (invertedIdx < 0) return;
      suppressAutoScrollRef.current = true;
      scheduleTimer(() => {
        try {
          listRef.current?.scrollToIndex({
            index: invertedIdx,
            animated: true,
            viewPosition: 0.5,
          });
        } catch {
          // Layout race handled via onScrollToIndexFailed
        }
        scheduleTimer(() => {
          suppressAutoScrollRef.current = false;
        }, 350);
      }, 60);
    },
    [scheduleTimer],
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      const prev = appStateRef.current;
      appStateRef.current = next;
      if (
        prev !== "active" &&
        next === "active" &&
        enabled &&
        !threadRootPost?.id &&
        !topicId &&
        !conversation.topicsEnabled &&
        nearBottomRef.current
      ) {
        void mobileApi
          .markConversationRead(serverUrl, token, conversation.id)
          .then(() => onConversationReadRef.current?.())
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, [
    conversation.id,
    conversation.topicsEnabled,
    enabled,
    serverUrl,
    threadRootPost?.id,
    token,
    topicId,
  ]);

  useEffect(() => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const seq = ++loadSeqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setMessages([]);
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadingOlder(false);
    setLoadingNewer(false);
    suppressAutoScrollRef.current = false;
    setHasMoreOlder(false);
    setHasMoreNewer(false);
    setOlderCursor(null);
    setNewerCursor(null);
    setUnreadBelow(0);
    setShowScrollBottom(false);
    nearBottomRef.current = true;

    void (async () => {
      try {
        const res = await mobileApi.listMessages(serverUrl, token, convId, {
          limit: 60,
          threadRootId: threadId,
          topicId,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted || loadSeqRef.current !== seq) return;
        setMessages(res.messages);
        setHasMoreOlder(Boolean(res.hasMore));
        setOlderCursor(res.nextCursor ?? null);
        if (!threadId && !topicId && appStateRef.current === "active") {
          void mobileApi
            .markConversationRead(serverUrl, token, convId)
            .then(() => onConversationReadRef.current?.())
            .catch(() => {});
        }
        if (!initialJumpRef.current) scheduleScrollEnd(0, false);
      } catch (e) {
        if (!ctrl.signal.aborted) {
          onExternalErrorRef.current(
            e instanceof Error ? e.message : "Не удалось загрузить сообщения",
          );
        }
      } finally {
        if (!ctrl.signal.aborted && loadSeqRef.current === seq) setLoading(false);
      }
    })();

    return () => ctrl.abort();
  }, [conversation.id, enabled, scheduleScrollEnd, serverUrl, threadRootPost?.id, token, topicId]);

  const topicsRef = useRef(topics);
  topicsRef.current = topics;
  const onSelectTopicRef = useRef(onSelectTopic);
  onSelectTopicRef.current = onSelectTopic;
  /** Jump deferred until the switched-to topic feed has finished its initial load. */
  const pendingJumpRef = useRef<{ messageId: string; topicId: string; armed: boolean } | null>(
    null,
  );

  const jumpToMessage = useCallback(
    async (targetId: string) => {
      const convId = conversation.id;
      const threadId = threadRootPost?.id;
      const topicScope = topicId;
      const cur = messagesRef.current;
      const idx = cur.findIndex((m) => m.id === targetId);
      if (idx !== -1) {
        scrollToIndex(idx, cur.length);
        triggerHighlight(targetId);
        return;
      }
      const seq = ++loadSeqRef.current;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await mobileApi.listMessagesAround(serverUrl, token, convId, targetId, {
          signal: ctrl.signal,
        });
        if (
          ctrl.signal.aborted ||
          loadSeqRef.current !== seq ||
          activeConvRef.current !== convId ||
          activeThreadRef.current !== threadId ||
          activeTopicRef.current !== topicScope
        ) {
          return;
        }
        const anchor = res.messages.find((m) => m.id === res.anchorMessageId);
        const switchTo = anchor
          ? resolveTopicSwitchForJump(
              conversation,
              anchor,
              topicsRef.current ?? [],
              topicId ?? null,
            )
          : null;
        if (switchTo && onSelectTopicRef.current) {
          pendingJumpRef.current = { messageId: targetId, topicId: switchTo, armed: false };
          onSelectTopicRef.current(switchTo);
          return;
        }
        suppressAutoScrollRef.current = true;
        nearBottomRef.current = !res.hasMoreNewer;
        setShowScrollBottom(res.hasMoreNewer);
        setMessages(res.messages);
        setHasMoreOlder(res.hasMoreOlder);
        setOlderCursor(res.olderCursor);
        setHasMoreNewer(res.hasMoreNewer);
        setNewerCursor(res.newerCursor);
        const tIdx = res.messages.findIndex((m) => m.id === res.anchorMessageId);
        if (tIdx !== -1) {
          scrollToIndex(tIdx, res.messages.length);
          triggerHighlight(res.anchorMessageId);
        }
      } catch (e) {
        if (!ctrl.signal.aborted) {
          onExternalErrorRef.current(
            e instanceof Error ? e.message : "Сообщение не найдено в истории",
          );
        }
      }
    },
    [conversation, scrollToIndex, serverUrl, threadRootPost?.id, token, topicId, triggerHighlight],
  );

  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (!pending || pending.topicId !== topicId) return;
    if (loading) {
      pending.armed = true;
      return;
    }
    if (!pending.armed) return;
    pendingJumpRef.current = null;
    void jumpToMessage(pending.messageId);
  }, [jumpToMessage, loading, topicId]);

  const waitingForTopics = shouldWaitForTopicsBeforeJump({
    topicsEnabled: conversation.topicsEnabled,
    isThread: Boolean(threadRootPost),
    activeTopicId: topicId,
    topicsLoaded,
  });

  useEffect(() => {
    if (!initialJumpMessageId || loading || waitingForTopics) return;
    onJumpHandledRef.current?.();
    void jumpToMessage(initialJumpMessageId);
  }, [initialJumpMessageId, jumpToMessage, loading, waitingForTopics]);

  const loadOlder = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const topicScope = topicId;
    if (!hasMoreOlder || !olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    suppressAutoScrollRef.current = true;
    try {
      const res = await mobileApi.listMessages(serverUrl, token, convId, {
        before: olderCursor,
        limit: 80,
        threadRootId: threadId,
        topicId: topicScope,
      });
      if (
        activeConvRef.current !== convId ||
        activeThreadRef.current !== threadId ||
        activeTopicRef.current !== topicScope
      ) {
        return;
      }
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      if (res.messages.length > 0) {
        setMessages((p) => {
          const ex = new Set(p.map((m) => m.id));
          return [...res.messages.filter((m) => !ex.has(m.id)), ...p];
        });
      }
    } catch {
      // Non-fatal
    } finally {
      if (
        activeConvRef.current === convId &&
        activeThreadRef.current === threadId &&
        activeTopicRef.current === topicScope
      ) {
        setLoadingOlder(false);
        scheduleTimer(() => {
          suppressAutoScrollRef.current = false;
        }, 250);
      }
    }
  }, [
    conversation.id,
    hasMoreOlder,
    loadingOlder,
    olderCursor,
    scheduleTimer,
    serverUrl,
    threadRootPost?.id,
    token,
    topicId,
  ]);

  const loadNewer = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const topicScope = topicId;
    if (!hasMoreNewer || !newerCursor || loadingNewer) return;
    setLoadingNewer(true);
    suppressAutoScrollRef.current = true;
    try {
      const res = await mobileApi.listMessages(serverUrl, token, convId, {
        after: newerCursor,
        limit: 80,
        threadRootId: threadId,
        topicId: topicScope,
      });
      if (
        activeConvRef.current !== convId ||
        activeThreadRef.current !== threadId ||
        activeTopicRef.current !== topicScope
      ) {
        return;
      }
      setHasMoreNewer(Boolean(res.hasMore));
      setNewerCursor(res.nextCursor ?? null);
      if (res.messages.length > 0) setMessages((p) => mergeFetched(res.messages, p));
      if (!threadId && !topicScope && !res.hasMore && appStateRef.current === "active") {
        setUnreadBelow(0);
        void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
      }
    } catch {
      // Non-fatal
    } finally {
      if (
        activeConvRef.current === convId &&
        activeThreadRef.current === threadId &&
        activeTopicRef.current === topicScope
      ) {
        setLoadingNewer(false);
        scheduleTimer(() => {
          suppressAutoScrollRef.current = false;
        }, 250);
      }
    }
  }, [
    conversation.id,
    hasMoreNewer,
    loadingNewer,
    newerCursor,
    scheduleTimer,
    serverUrl,
    threadRootPost?.id,
    token,
    topicId,
  ]);

  const jumpToLatest = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const topicScope = topicId;
    setUnreadBelow(0);
    setShowScrollBottom(false);
    if (!hasMoreNewer) {
      nearBottomRef.current = true;
      setMessages((p) => applyAnchoredWindow(p));
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      if (!threadId && !topicScope && appStateRef.current === "active") {
        void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
      }
      return;
    }
    try {
      const res = await mobileApi.listMessages(serverUrl, token, convId, {
        limit: 60,
        threadRootId: threadId,
        topicId: topicScope,
      });
      if (
        activeConvRef.current !== convId ||
        activeThreadRef.current !== threadId ||
        activeTopicRef.current !== topicScope
      ) {
        return;
      }
      setMessages(res.messages);
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      setHasMoreNewer(false);
      setNewerCursor(null);
      nearBottomRef.current = true;
      scheduleScrollEnd(40, false);
    } catch {
      // Non-fatal
    }
  }, [
    applyAnchoredWindow,
    conversation.id,
    hasMoreNewer,
    scheduleScrollEnd,
    serverUrl,
    threadRootPost?.id,
    token,
    topicId,
  ]);

  const handleFeedScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const metrics = computeInvertedFeedScrollMetrics({
        contentOffsetY: contentOffset.y,
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
        hasMoreNewer: hasNewerRef.current,
        hasMoreOlder,
        loadingOlder,
        loadingNewer,
        suppressAutoScroll: suppressAutoScrollRef.current,
      });
      nearBottomRef.current = metrics.nearBottom;
      setShowScrollBottom((prev) =>
        prev === metrics.showScrollBottom ? prev : metrics.showScrollBottom,
      );
      if (metrics.nearBottom && unreadBelow > 0) {
        setUnreadBelow(0);
        if (!threadRootPost && !topicId) {
          void mobileApi.markConversationRead(serverUrl, token, conversation.id).catch(() => {});
        }
      }
      if (metrics.shouldLoadOlder) void loadOlder();
      if (metrics.shouldLoadNewer) void loadNewer();
    },
    [
      conversation.id,
      hasMoreOlder,
      loadNewer,
      loadOlder,
      loadingNewer,
      loadingOlder,
      serverUrl,
      threadRootPost,
      token,
      topicId,
      unreadBelow,
    ],
  );

  useEffect(
    () => () => {
      for (const id of timersRef.current) clearTimeout(id);
      timersRef.current.clear();
      if (hlTimerRef.current) clearTimeout(hlTimerRef.current);
      if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    },
    [],
  );

  return {
    messages,
    setMessages,
    loading,
    loadingOlder,
    loadingNewer,
    hasMoreOlder,
    hasMoreNewer,
    highlightedId,
    unreadBelow,
    setUnreadBelow,
    showScrollBottom,
    listRef,
    nearBottomRef,
    hasNewerRef,
    appStateRef,
    activeConvRef,
    activeThreadRef,
    applyAnchoredWindow,
    scheduleScrollEnd,
    loadOlder,
    loadNewer,
    jumpToMessage,
    jumpToLatest,
    handleFeedScroll,
  };
}
