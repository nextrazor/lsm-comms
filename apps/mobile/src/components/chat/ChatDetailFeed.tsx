import { Ionicons } from "@expo/vector-icons";
import {
  type AiMessageFeedback,
  type ChatMessageDTO,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  computeMessageGrouping,
  isSameCalendarDay,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  type UserRole,
} from "@lsm/shared/client";
import { memo, type RefObject, useCallback, useMemo, useRef } from "react";
import {
  ActivityIndicator,
  FlatList,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { type MobileQueuedUploadMessage, mobileChatUploadQueue } from "../../chatUploadQueue";
import { extractReplyDeletedAt, isMessageReadByPeer } from "../../screens/chatDetailHelpers";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import {
  ChatMessagesSkeleton,
  createThemedStyles,
  EmptyState,
  formatMessageDateLabel,
  PERF_FLATLIST_PROPS,
} from "../../ui";
import { MessageBubbleRow } from "../MessageBubbleRow";
import { MobilePlushkinWelcome } from "../MobilePlushkinExtras";
import { ChatCanvasWallpaper } from "./ChatCanvasWallpaper";
import {
  FeedbackAllResolvedEmpty,
  FeedbackChannelBar,
  useMobileFeedbackChannelFilter,
} from "./FeedbackChannelBar";
import { MobileUploadingMessageRow } from "./UploadingMessageRow";

interface ChatDetailFeedProps {
  listRef: RefObject<FlatList<ChatMessageDTO> | null>;
  messages: ChatMessageDTO[];
  loading: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
  isPlushkinBotChat: boolean;
  isFeedbackChannel?: boolean;
  searchActive?: boolean;
  isThread: boolean;
  conversation: ConversationSummaryDTO;
  members?: readonly ConversationMemberDTO[];
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserName?: string;
  currentUserRole: UserRole;
  multiSelectMode: boolean;
  selectedIds: string[];
  highlightedId: string | null;
  latestAiId: string | null;
  peerLastReadAt: string | null;
  votingPollId: string | null;
  allMessagesById: ReadonlyMap<string, ChatMessageDTO>;
  uploadJobs: MobileQueuedUploadMessage[];
  showScrollBottom: boolean;
  unreadBelow: number;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onJumpToLatest: () => void;
  onToggleSelect: (id: string) => void;
  onOpenMenu: (msg: ChatMessageDTO) => void;
  onSwipeReply?: (msg: ChatMessageDTO) => void;
  onJumpToMessage: (id: string) => void;
  onPressSender: (senderId: string) => void;
  onOpenImage: (url: string, title: string) => void;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onShowReactionUsers: (msg: ChatMessageDTO) => void;
  onVotePoll: (pollId: string, optId: string, voted: boolean, multi: boolean) => void;
  onOpenThread: (msg: ChatMessageDTO) => void;
  onSendStarter: (prompt: string, mode?: PlushkinResponseMode) => void;
  onSendAiFollowUp: (prompt: string) => void;
  onRegenerateAi: (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => void;
  onAiFeedback: (msg: ChatMessageDTO, fb: AiMessageFeedback | null) => void;
  onSwitchAiVersion: (msg: ChatMessageDTO, idx: number) => void;
}

type BubbleHandlers = Pick<
  ChatDetailFeedProps,
  | "onToggleSelect"
  | "onOpenMenu"
  | "onJumpToMessage"
  | "onPressSender"
  | "onOpenImage"
  | "onToggleReaction"
  | "onShowReactionUsers"
  | "onVotePoll"
  | "onOpenThread"
  | "onSendAiFollowUp"
  | "onRegenerateAi"
  | "onAiFeedback"
  | "onSwitchAiVersion"
> & {
  onSwipeReply: (msg: ChatMessageDTO) => void;
};

const keyExtractor = (m: ChatMessageDTO) => m.id;

/**
 * The parent screen re-creates its inline callbacks on every message/typing/read-receipt render.
 * Bubbles get identity-stable forwarders to the latest props so `memo(MessageBubbleRow)` holds.
 */
function useStableBubbleHandlers(p: ChatDetailFeedProps): BubbleHandlers {
  const latest = useRef(p);
  latest.current = p;
  return useMemo<BubbleHandlers>(
    () => ({
      onToggleSelect: (id) => latest.current.onToggleSelect(id),
      onOpenMenu: (msg) => latest.current.onOpenMenu(msg),
      onSwipeReply: (msg) => latest.current.onSwipeReply?.(msg),
      onJumpToMessage: (id) => latest.current.onJumpToMessage(id),
      onPressSender: (senderId) => latest.current.onPressSender(senderId),
      onOpenImage: (url, title) => latest.current.onOpenImage(url, title),
      onToggleReaction: (msgId, emoji) => latest.current.onToggleReaction(msgId, emoji),
      onShowReactionUsers: (msg) => latest.current.onShowReactionUsers(msg),
      onVotePoll: (pollId, optId, voted, multi) =>
        latest.current.onVotePoll(pollId, optId, voted, multi),
      onOpenThread: (msg) => latest.current.onOpenThread(msg),
      onSendAiFollowUp: (prompt) => latest.current.onSendAiFollowUp(prompt),
      onRegenerateAi: (msg, opts) => latest.current.onRegenerateAi(msg, opts),
      onAiFeedback: (msg, fb) => latest.current.onAiFeedback(msg, fb),
      onSwitchAiVersion: (msg, idx) => latest.current.onSwitchAiVersion(msg, idx),
    }),
    [],
  );
}

export const ChatDetailFeed = memo(function ChatDetailFeed(p: ChatDetailFeedProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const h = useStableBubbleHandlers(p);
  const fbFilter = useMobileFeedbackChannelFilter(
    p.conversation.id,
    p.messages,
    Boolean(p.isFeedbackChannel),
    Boolean(p.searchActive),
    p.highlightedId,
  );
  const feedMessages = fbFilter.visible;
  const invertedMessages = useMemo(() => [...feedMessages].reverse(), [feedMessages]);
  // Shared SSOT grouping runs over the chronological list; the inverted FlatList reads it back.
  const grouping = useMemo(() => computeMessageGrouping(feedMessages), [feedMessages]);
  const selectedSet = useMemo(() => new Set(p.selectedIds), [p.selectedIds]);
  const memberStatusById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of p.members ?? []) map.set(m.userId, m.statusEmoji ?? null);
    return map;
  }, [p.members]);
  const isEmpty = feedMessages.length === 0 && p.uploadJobs.length === 0;
  const swipeReplyHandler = p.onSwipeReply ? h.onSwipeReply : undefined;
  const isGroupOrChannel = p.conversation.type !== "dm";
  const isChannelWithComments =
    !p.isThread && p.conversation.type === "channel" && Boolean(p.conversation.commentsEnabled);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      p.listRef.current?.scrollToOffset({
        offset: Math.max(0, info.averageItemLength * info.index),
        animated: false,
      });
      setTimeout(() => {
        try {
          p.listRef.current?.scrollToIndex({
            index: info.index,
            animated: true,
            viewPosition: 0.5,
          });
        } catch {
          // Ignore unmount race
        }
      }, 80);
    },
    [p.listRef],
  );

  const listHeader = useMemo(
    () => (
      <View>
        {p.uploadJobs.map((job) => (
          <MobileUploadingMessageRow
            key={job.id}
            job={job}
            onCancelJob={(id) => mobileChatUploadQueue.cancelJob(id)}
            onCancelFile={(jid, fid) => mobileChatUploadQueue.cancelFile(jid, fid)}
            onRetryJob={(id) => mobileChatUploadQueue.retryJob(id)}
          />
        ))}
        {p.loadingNewer ? <ActivityIndicator color={colors.primary} style={s.pageLoader} /> : null}
      </View>
    ),
    [colors.primary, p.loadingNewer, p.uploadJobs, s.pageLoader],
  );

  const listFooter = useMemo(
    () =>
      p.loadingOlder ? <ActivityIndicator color={colors.primary} style={s.pageLoader} /> : null,
    [colors.primary, p.loadingOlder, s.pageLoader],
  );

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<ChatMessageDTO>) => {
      // In an inverted list, index + 1 is chronologically earlier (above) and index - 1 is later (below)
      const prev = invertedMessages[index + 1];
      const position = grouping[feedMessages.length - 1 - index];
      const showDateSeparator = !prev || !isSameCalendarDay(prev.createdAt, item.createdAt);
      const liveStatus = item.senderId ? memberStatusById.get(item.senderId) : undefined;

      return (
        <MessageBubbleRow
          item={item}
          dateLabel={showDateSeparator ? formatMessageDateLabel(item.createdAt) : ""}
          showDateSeparator={showDateSeparator}
          isGroupedWithPrev={position?.isGroupedWithPrev ?? false}
          isSameNext={position ? !position.isLastInGroup : false}
          isGroupOrChannel={isGroupOrChannel}
          isPlushkinBotChat={p.isPlushkinBotChat}
          isFeedbackChannel={p.isFeedbackChannel}
          serverUrl={p.serverUrl}
          token={p.token}
          currentUserId={p.currentUserId}
          currentUserName={p.currentUserName}
          currentUserRole={p.currentUserRole}
          isChannelWithComments={isChannelWithComments}
          multiSelectMode={p.multiSelectMode}
          selected={selectedSet.has(item.id)}
          isHighlighted={p.highlightedId === item.id}
          isLatestAi={item.id === p.latestAiId}
          isReadByPeer={isMessageReadByPeer(item, p.currentUserId, p.peerLastReadAt)}
          senderStatusEmoji={liveStatus !== undefined ? liveStatus : item.senderStatusEmoji}
          voting={Boolean(item.poll) && p.votingPollId === item.poll?.id}
          replyDeletedAt={extractReplyDeletedAt(item.replyTo, p.allMessagesById)}
          {...h}
          onSwipeReply={swipeReplyHandler}
        />
      );
    },
    [
      grouping,
      h,
      invertedMessages,
      isChannelWithComments,
      isGroupOrChannel,
      memberStatusById,
      p.allMessagesById,
      p.currentUserId,
      p.currentUserName,
      p.currentUserRole,
      p.highlightedId,
      p.isFeedbackChannel,
      p.isPlushkinBotChat,
      p.latestAiId,
      feedMessages.length,
      p.multiSelectMode,
      p.peerLastReadAt,
      p.serverUrl,
      p.token,
      p.votingPollId,
      selectedSet,
      swipeReplyHandler,
    ],
  );

  return (
    <View style={s.feedWrap}>
      <ChatCanvasWallpaper />
      {p.isFeedbackChannel ? <FeedbackChannelBar filter={fbFilter} /> : null}
      {p.loading ? (
        <ChatMessagesSkeleton />
      ) : isEmpty ? (
        <ScrollView
          contentContainerStyle={s.emptyScrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          {p.isFeedbackChannel && fbFilter.hiddenResolvedCount > 0 ? (
            <FeedbackAllResolvedEmpty filter={fbFilter} />
          ) : p.isPlushkinBotChat ? (
            <MobilePlushkinWelcome onSelectStarter={p.onSendStarter} />
          ) : (
            <EmptyState
              icon={p.isThread ? "chatbubbles-outline" : "mail-open-outline"}
              title={p.isThread ? "Пока нет комментариев" : "Сообщений пока нет"}
              description="Напишите первое сообщение или прикрепите файл."
            />
          )}
        </ScrollView>
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          initialNumToRender={12}
          maxToRenderPerBatch={6}
          windowSize={5}
          updateCellsBatchingPeriod={60}
          removeClippedSubviews={false}
          ref={p.listRef}
          inverted
          data={invertedMessages}
          keyExtractor={keyExtractor}
          contentContainerStyle={s.listContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          maintainVisibleContentPosition={
            Platform.OS === "ios" && invertedMessages.length > 0 && !p.loading
              ? { minIndexForVisible: 0 }
              : undefined
          }
          onScroll={p.onScroll}
          scrollEventThrottle={60}
          onScrollToIndexFailed={handleScrollToIndexFailed}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listFooter}
          renderItem={renderItem}
        />
      )}

      {p.showScrollBottom ? (
        <Pressable
          onPress={p.onJumpToLatest}
          accessibilityRole="button"
          accessibilityLabel="Прокрутить вниз"
          style={({ pressed }) => [
            s.scrollFab,
            pressed && { opacity: 0.84, transform: [{ scale: 0.96 }] },
          ]}
        >
          <Ionicons name="chevron-down" size={20} color={colors.text} />
          {p.unreadBelow > 0 ? (
            <View style={s.fabBadge}>
              <Text style={s.fabBadgeTxt}>{p.unreadBelow > 99 ? "99+" : p.unreadBelow}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
});

const useStyles = createThemedStyles((c, isDark) => ({
  feedWrap: { flex: 1, backgroundColor: c.chatBg, overflow: "hidden" },
  emptyScrollContent: { flexGrow: 1, justifyContent: "center", paddingVertical: 10 },
  listContent: { paddingTop: 22 },
  pageLoader: { paddingVertical: 12 },
  scrollFab: {
    position: "absolute",
    right: 12,
    bottom: 12,
    zIndex: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: isDark ? "rgba(30, 41, 59, 0.9)" : "rgba(255, 255, 255, 0.92)",
    borderWidth: 1,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#000000",
    shadowOpacity: isDark ? 0.28 : 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  fabBadge: {
    position: "absolute",
    top: -7,
    right: -3,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: c.accentFill,
    alignItems: "center",
    justifyContent: "center",
  },
  fabBadgeTxt: { fontSize: 10, fontWeight: "800", color: "#ffffff", ...TABULAR_NUMS },
}));
