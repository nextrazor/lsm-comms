import { Ionicons } from "@expo/vector-icons";
import {
  type AiMessageFeedback,
  type ChatMessageDTO,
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
  Pressable,
  Text,
  View,
} from "react-native";
import { type MobileQueuedUploadMessage, mobileChatUploadQueue } from "../../chatUploadQueue";
import { extractReplyDeletedAt, isMessageReadByPeer } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import {
  ChatMessagesSkeleton,
  createThemedStyles,
  EmptyState,
  formatMessageDateLabel,
  PERF_FLATLIST_PROPS,
} from "../../ui";
import { MessageBubbleRow } from "../MessageBubbleRow";
import { MobilePlushkinWelcome } from "../MobilePlushkinExtras";
import { MobileUploadingMessageRow } from "./UploadingMessageRow";

interface ChatDetailFeedProps {
  listRef: RefObject<FlatList<ChatMessageDTO> | null>;
  messages: ChatMessageDTO[];
  loading: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
  isPlushkinBotChat: boolean;
  isThread: boolean;
  conversation: ConversationSummaryDTO;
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
  const invertedMessages = useMemo(() => [...p.messages].reverse(), [p.messages]);
  // Shared SSOT grouping runs over the chronological list; the inverted FlatList reads it back.
  const grouping = useMemo(() => computeMessageGrouping(p.messages), [p.messages]);
  const selectedSet = useMemo(() => new Set(p.selectedIds), [p.selectedIds]);
  const isEmpty = p.messages.length === 0 && p.uploadJobs.length === 0;
  const swipeReplyHandler = p.onSwipeReply ? h.onSwipeReply : undefined;
  const isGroupOrChannel = p.conversation.type !== "dm";
  const isChannelWithComments =
    !p.isThread && p.conversation.type === "channel" && Boolean(p.conversation.commentsEnabled);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      p.listRef.current?.scrollToOffset({
        offset: Math.max(0, info.averageItemLength * info.index),
        animated: true,
      });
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
      const position = grouping[p.messages.length - 1 - index];
      const showDateSeparator = !prev || !isSameCalendarDay(prev.createdAt, item.createdAt);

      return (
        <MessageBubbleRow
          item={item}
          dateLabel={showDateSeparator ? formatMessageDateLabel(item.createdAt) : ""}
          showDateSeparator={showDateSeparator}
          isGroupedWithPrev={position?.isGroupedWithPrev ?? false}
          isSameNext={position ? !position.isLastInGroup : false}
          isGroupOrChannel={isGroupOrChannel}
          isPlushkinBotChat={p.isPlushkinBotChat}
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
      p.allMessagesById,
      p.currentUserId,
      p.currentUserName,
      p.currentUserRole,
      p.highlightedId,
      p.isPlushkinBotChat,
      p.latestAiId,
      p.messages.length,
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
      {p.loading ? (
        <ChatMessagesSkeleton />
      ) : isEmpty ? (
        <View style={s.emptyWrap}>
          {p.isPlushkinBotChat ? (
            <MobilePlushkinWelcome onSelectStarter={p.onSendStarter} />
          ) : (
            <EmptyState
              icon={p.isThread ? "chatbubbles-outline" : "mail-open-outline"}
              title={p.isThread ? "Пока нет комментариев" : "Сообщений пока нет"}
              description="Напишите первое сообщение или прикрепите файл."
            />
          )}
        </View>
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          ref={p.listRef}
          inverted
          data={invertedMessages}
          keyExtractor={keyExtractor}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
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
          style={s.scrollFab}
        >
          <Ionicons name="arrow-down" size={19} color="#ffffff" />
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

const useStyles = createThemedStyles((c) => ({
  feedWrap: { flex: 1 },
  emptyWrap: { flex: 1, justifyContent: "center" },
  pageLoader: { paddingVertical: 12 },
  scrollFab: {
    position: "absolute",
    right: 14,
    bottom: 14,
    zIndex: 20,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: c.primary,
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  fabBadge: {
    position: "absolute",
    top: -6,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: c.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  fabBadgeTxt: { fontSize: 10, fontWeight: "800", color: "#ffffff" },
}));
