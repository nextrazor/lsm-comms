import { Ionicons } from "@expo/vector-icons";
import {
  type AiMessageFeedback,
  analyzeEmojiOnlyMessage,
  buildAuthAssetUrl,
  CHAT_LONG_PRESS_MS,
  type ChatMessageDTO,
  getAutomatedSenderBadge,
  getSenderNameHexColor,
  isPlushkinAiMessage,
  isRedundantAttachmentCaption,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  resolveRichMessageRenderPlan,
  type UserRole,
} from "@lsm/shared/client";
import { type ComponentProps, type ComponentType, memo, useRef } from "react";
import { Animated, Image, Pressable, Text, View } from "react-native";
import { formatMobilePreview, parseMediaContent } from "../chatUtils";
import {
  DOUBLE_TAP_REACTION,
  getBubbleCornerRadii,
  isDoubleTap,
} from "../lib/mobileChatTelegramHelpers";
import { formatShortTime, TABULAR_NUMS, useAppTheme } from "../theme";
import { formatCommentCountLabel, hapticLight, hapticMedium } from "../ui";
import { MessageAttachmentsBlock } from "./chat/MessageAttachmentsBlock";
import { openChatLibraryMediaOrViewer } from "./chat/MobileMediaLibraryItemSheet";
import { useMessageBubbleStyles } from "./chat/messageBubbleStyles";
import { useSwipeToReply } from "./chat/useSwipeToReply";
import { MobileEmojiGlyph, MobileJumboEmojiCluster } from "./MobileEmojiGlyph";
import { MobileLinkPreviews, MobileMarkdownText } from "./MobileMarkdownText";
import { MobilePollCard } from "./MobilePollCard";
import { MobileUserAvatar } from "./MobileUserAvatar";
import { MobilePlushkinAiFooter, MobilePlushkinAiHeader } from "./PlushkinAiBlocks";

const MarkdownTextCompat: ComponentType<
  ComponentProps<typeof MobileMarkdownText> & {
    currentUserName?: string;
    persistSeed?: string;
  }
> = MobileMarkdownText;

export interface MessageBubbleRowProps {
  item: ChatMessageDTO;
  dateLabel: string;
  showDateSeparator: boolean;
  isGroupedWithPrev: boolean;
  isSameNext: boolean;
  isGroupOrChannel: boolean;
  /** Plushkin DM: every `ai_agent` reply is the AI assistant (Web parity). */
  isPlushkinBotChat?: boolean;
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserName?: string;
  currentUserRole: UserRole;
  isChannelWithComments: boolean;
  multiSelectMode: boolean;
  selected: boolean;
  isHighlighted: boolean;
  isLatestAi: boolean;
  /**
   * Per-row primitives pre-resolved by the feed: passing the shared read marker, voting id or the
   * whole messages map would change on every update and re-render every memoised bubble.
   */
  isReadByPeer: boolean;
  voting: boolean;
  replyDeletedAt: string | null;
  onToggleSelect: (id: string) => void;
  onOpenMenu: (msg: ChatMessageDTO) => void;
  onSwipeReply?: (msg: ChatMessageDTO) => void;
  onJumpToMessage: (id: string) => void;
  onPressSender?: (senderId: string) => void;
  onOpenImage: (url: string, title: string) => void;
  onToggleReaction: (msgId: string, emoji: string, reactedByMe: boolean) => void;
  onShowReactionUsers: (msg: ChatMessageDTO) => void;
  onVotePoll: (
    pollId: string,
    optionId: string,
    currentlyVoted: boolean,
    allowMulti: boolean,
  ) => void;
  onOpenThread: (msg: ChatMessageDTO) => void;
  onSendAiFollowUp?: (text: string) => void;
  onRegenerateAi?: (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => void;
  onAiFeedback?: (msg: ChatMessageDTO, fb: AiMessageFeedback | null) => void;
  onSwitchAiVersion?: (msg: ChatMessageDTO, idx: number) => void;
}

/** Lightweight row for `system` / `call_log` events: never allocates Animated/PanResponder state. */
function SystemMessageRow({
  item,
  dateLabel,
  showDateSeparator,
}: Pick<MessageBubbleRowProps, "item" | "dateLabel" | "showDateSeparator">) {
  const { colors } = useAppTheme();
  const s = useMessageBubbleStyles();
  const isCall = item.type === "call_log";
  return (
    <View>
      {showDateSeparator ? (
        <View style={s.dateSep}>
          <Text style={s.dateSepTxt}>{dateLabel}</Text>
        </View>
      ) : null}
      <View style={s.sysWrap}>
        <View style={s.sysPill}>
          {isCall ? <Ionicons name="call-outline" size={13} color={colors.textSecondary} /> : null}
          <Text style={s.sysTxt}>{item.content || (isCall ? "Звонок" : "Системное событие")}</Text>
          <Text style={[s.sysTime, TABULAR_NUMS]}>{formatShortTime(item.createdAt)}</Text>
        </View>
      </View>
    </View>
  );
}

export const MessageBubbleRow = memo(function MessageBubbleRow(props: MessageBubbleRowProps) {
  if (props.item.type === "system" || props.item.type === "call_log") {
    return (
      <SystemMessageRow
        item={props.item}
        dateLabel={props.dateLabel}
        showDateSeparator={props.showDateSeparator}
      />
    );
  }
  return <RegularMessageBubbleRow {...props} />;
});

function RegularMessageBubbleRow({
  item,
  dateLabel,
  showDateSeparator,
  isGroupedWithPrev,
  isSameNext,
  isGroupOrChannel,
  isPlushkinBotChat = false,
  serverUrl,
  token,
  currentUserId,
  currentUserName,
  currentUserRole,
  isChannelWithComments,
  multiSelectMode,
  selected,
  isHighlighted,
  isLatestAi,
  isReadByPeer,
  voting,
  replyDeletedAt,
  onToggleSelect,
  onOpenMenu,
  onSwipeReply,
  onJumpToMessage,
  onPressSender,
  onOpenImage,
  onToggleReaction,
  onShowReactionUsers,
  onVotePoll,
  onOpenThread,
  onSendAiFollowUp,
  onRegenerateAi,
  onAiFeedback,
  onSwitchAiVersion,
}: MessageBubbleRowProps) {
  const { colors, isDark } = useAppTheme();
  const s = useMessageBubbleStyles();
  const lastTapAtRef = useRef(0);

  const isMine = item.senderId === currentUserId;
  // Plushkin AI (sparkle avatar, AI header/footer) is distinct from Bot API senders ("бот" pill).
  const isAi = isPlushkinAiMessage(item) || (isPlushkinBotChat && item.senderRole === "ai_agent");
  const automatedBadge = isAi ? "AI" : getAutomatedSenderBadge(item);
  const isGuestUser = currentUserRole === "guest";
  const isDeleted = Boolean(item.deletedAt);
  const isSticker = !isDeleted && item.type === "sticker";
  const isGif = !isDeleted && item.type === "gif";
  const attachments = item.attachments ?? [];
  const reactions = item.reactions ?? [];
  const commentCount = item.commentCount ?? 0;
  const media = (isSticker || isGif) && item.content ? parseMediaContent(item.content) : null;
  const emojiOnly =
    !isDeleted && !isSticker && !isGif && !item.poll && !isAi && attachments.length === 0
      ? analyzeEmojiOnlyMessage(item.content)
      : null;
  const isFramelessJumboEmoji = Boolean(emojiOnly?.isJumbo);
  const isFrameless = isSticker || isFramelessJumboEmoji;
  const senderColor = getSenderNameHexColor(
    item.senderId ?? item.senderName,
    isDark ? "dark" : "light",
  );

  const swipeEnabled = Boolean(onSwipeReply) && !multiSelectMode && !isDeleted;
  const swipe = useSwipeToReply({
    enabled: swipeEnabled,
    onReply: () => onSwipeReply?.(item),
  });
  const canOpenProfile = Boolean(item.senderId && onPressSender) && item.type !== "ai_summary";
  const openSenderProfile = () => {
    if (canOpenProfile && item.senderId) onPressSender?.(item.senderId);
  };
  const isFirstInGroup = !isGroupedWithPrev;
  const isLastInGroup = !isSameNext;

  const handleBubblePress = () => {
    if (multiSelectMode) {
      onToggleSelect(item.id);
      return;
    }
    const now = Date.now();
    const doubleTapped = isDoubleTap(lastTapAtRef.current, now);
    lastTapAtRef.current = doubleTapped ? 0 : now;
    if (!doubleTapped || isDeleted || isGuestUser) return;
    hapticLight();
    const mine = reactions.find((r) => r.emoji === DOUBLE_TAP_REACTION)?.reactedByMe ?? false;
    onToggleReaction(item.id, DOUBLE_TAP_REACTION, mine);
  };

  const showIncomingAvatarCol = !isMine && (isGroupOrChannel || isAi);
  const showAvatar = showIncomingAvatarCol && !isSameNext;
  const showSenderHeader = !isMine && !isGroupedWithPrev && (isGroupOrChannel || isAi);

  const bubbleBg = isFrameless
    ? "transparent"
    : isAi
      ? colors.aiBubble
      : isMine
        ? colors.outgoingBubble
        : colors.incomingBubble;
  const bubbleBorder = isFrameless
    ? "transparent"
    : isAi
      ? colors.violetBorder
      : isMine
        ? colors.outgoingBubbleBorder
        : colors.incomingBubbleBorder;

  const mediaUrl = media?.url ? buildAuthAssetUrl(serverUrl, media.url, token) : null;

  return (
    <View style={[isHighlighted && s.highlightedRow]}>
      {showDateSeparator ? (
        <View style={s.dateSep}>
          <Text style={s.dateSepTxt}>{dateLabel}</Text>
        </View>
      ) : null}

      <View>
        {swipeEnabled ? (
          <Animated.View
            pointerEvents="none"
            style={[
              s.swipeIconWrap,
              s.swipeIconRight,
              { opacity: swipe.iconOpacity, transform: [{ scale: swipe.iconScale }] },
            ]}
          >
            <View style={s.swipeIconCircle}>
              <Ionicons name="return-down-back" size={16} color={colors.primaryText} />
            </View>
          </Animated.View>
        ) : null}

        <Animated.View
          {...swipe.panHandlers}
          style={[
            s.rowOuter,
            isMine ? s.rowRight : s.rowLeft,
            isFirstInGroup && s.rowSpacedTop,
            { transform: [{ translateX: swipe.translateX }] },
          ]}
        >
          {multiSelectMode ? (
            <Pressable onPress={() => onToggleSelect(item.id)} style={s.checkboxCol} hitSlop={8}>
              <Ionicons
                name={selected ? "checkbox" : "square-outline"}
                size={22}
                color={selected ? colors.primary : colors.textMuted}
              />
            </Pressable>
          ) : null}

          {showIncomingAvatarCol ? (
            <View style={s.avatarCol}>
              {showAvatar ? (
                <Pressable disabled={!canOpenProfile} onPress={openSenderProfile}>
                  {isAi ? (
                    <View style={[s.aiAvatar, { backgroundColor: colors.accentSoft }]}>
                      <Ionicons name="sparkles" size={15} color={colors.accent} />
                    </View>
                  ) : (
                    <MobileUserAvatar
                      serverUrl={serverUrl}
                      displayName={item.senderName}
                      avatarUrl={item.senderAvatarUrl}
                      size={32}
                    />
                  )}
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <Pressable
            onPress={handleBubblePress}
            delayLongPress={CHAT_LONG_PRESS_MS}
            onLongPress={() => {
              if (multiSelectMode) return;
              hapticMedium();
              onOpenMenu(item);
            }}
            style={[
              s.bubble,
              isFrameless && s.stickerBubble,
              { backgroundColor: bubbleBg, borderColor: bubbleBorder },
              getBubbleCornerRadii({ isMine, isFirstInGroup, isLastInGroup }),
            ]}
          >
            {showSenderHeader ? (
              <Pressable
                disabled={!canOpenProfile}
                onPress={openSenderProfile}
                style={s.senderHeader}
              >
                <Text
                  style={[s.senderName, { color: isAi ? colors.accent : senderColor }]}
                  numberOfLines={1}
                >
                  {item.senderName}
                </Text>
                {automatedBadge ? (
                  <View style={[s.rolePill, { backgroundColor: colors.botBadgeBg }]}>
                    <Text style={[s.rolePillTxt, { color: colors.botBadgeText }]}>
                      {automatedBadge}
                    </Text>
                  </View>
                ) : null}
                {item.senderRole === "guest" ? (
                  <View style={[s.rolePill, { backgroundColor: colors.warnSurface }]}>
                    <Text style={[s.rolePillTxt, { color: colors.warnText }]}>Внешний</Text>
                  </View>
                ) : null}
              </Pressable>
            ) : null}

            {!isDeleted && isAi ? <MobilePlushkinAiHeader aiMeta={item.aiMeta} /> : null}

            {!isDeleted && item.forwardedFrom ? (
              <View style={s.forwardedRow}>
                <Ionicons
                  name="arrow-redo-outline"
                  size={12}
                  color={isMine ? colors.outgoingTextMuted : colors.textMuted}
                />
                <Text style={[s.forwardedTxt, isMine && s.ownMuted]} numberOfLines={1}>
                  Переслано от {item.forwardedFrom.senderName}
                </Text>
              </View>
            ) : null}

            {!isDeleted && item.replyTo ? (
              <Pressable
                onPress={() => {
                  if (item.replyTo) onJumpToMessage(item.replyTo.id);
                }}
                style={[s.replyQuote, isMine && s.replyQuoteOwn]}
              >
                <Text style={[s.replyQuoteAuthor, isMine && s.ownText]} numberOfLines={1}>
                  {item.replyTo.quoteText
                    ? `«Цитата» · ${item.replyTo.senderName}`
                    : item.replyTo.senderName}
                </Text>
                <Text
                  style={[
                    s.replyQuoteBody,
                    isMine && s.ownMuted,
                    item.replyTo.quoteText ? { fontStyle: "italic" } : undefined,
                  ]}
                  numberOfLines={item.replyTo.quoteText ? 3 : 1}
                >
                  {item.replyTo.quoteText
                    ? `«${item.replyTo.quoteText}»`
                    : formatMobilePreview(item.replyTo.type, item.replyTo.content, replyDeletedAt)}
                </Text>
              </Pressable>
            ) : null}

            {isDeleted ? (
              <View style={s.deletedRow}>
                <Ionicons
                  name="ban-outline"
                  size={15}
                  color={isMine ? colors.outgoingTextMuted : colors.textMuted}
                />
                <Text style={[s.deletedTxt, isMine && s.ownMuted]}>Сообщение удалено</Text>
              </View>
            ) : isSticker && mediaUrl ? (
              <Pressable
                onPress={() =>
                  openChatLibraryMediaOrViewer({
                    kind: "sticker",
                    rawUrl: media?.url,
                    resolvedUrl: mediaUrl,
                    title: media?.title,
                    onOpenImage,
                  })
                }
              >
                <Image source={{ uri: mediaUrl }} style={s.stickerImg} resizeMode="contain" />
              </Pressable>
            ) : isFramelessJumboEmoji && emojiOnly ? (
              <MobileJumboEmojiCluster
                tokens={emojiOnly.tokens}
                sizePx={emojiOnly.sizePx}
                serverUrl={serverUrl}
                token={token}
                isMine={isMine}
              />
            ) : isGif && mediaUrl ? (
              <Pressable
                onPress={() =>
                  openChatLibraryMediaOrViewer({
                    kind: "gif",
                    rawUrl: media?.url,
                    resolvedUrl: mediaUrl,
                    title: media?.title,
                    onOpenImage,
                  })
                }
                style={s.gifWrap}
              >
                <Image source={{ uri: mediaUrl }} style={s.gifImg} resizeMode="cover" />
                <View style={s.gifBadge}>
                  <Text style={s.gifBadgeTxt}>GIF</Text>
                </View>
              </Pressable>
            ) : (
              <>
                {item.poll ? (
                  <MobilePollCard
                    poll={item.poll}
                    voting={voting}
                    canVote={!isGuestUser}
                    isOutgoing={isMine}
                    onVote={(optId, voted) =>
                      onVotePoll(
                        item.poll?.id ?? "",
                        optId,
                        voted,
                        item.poll?.allowMultiple ?? false,
                      )
                    }
                  />
                ) : null}

                {resolveRichMessageRenderPlan({
                  content: item.content,
                  attachments,
                  formatting: item.formatting,
                  hideRedundantText:
                    isRedundantAttachmentCaption({
                      type: item.type,
                      content: item.content,
                      attachments,
                    }) || Boolean(item.poll && item.content.trim() === item.poll.question.trim()),
                }).segments.map((seg) =>
                  seg.kind === "media" ? (
                    <MessageAttachmentsBlock
                      key={seg.key}
                      attachments={seg.attachments}
                      layout={seg.layout}
                      serverUrl={serverUrl}
                      token={token}
                      isOwn={isMine}
                      onOpenImage={onOpenImage}
                    />
                  ) : (
                    <MarkdownTextCompat
                      key={seg.key}
                      content={seg.content}
                      sources={item.aiMeta?.sources}
                      isOutgoing={isMine}
                      currentUserName={currentUserName}
                      persistSeed={`${item.id}-${seg.key}`}
                      font={seg.font}
                      align={seg.align}
                    />
                  ),
                )}

                <MobileLinkPreviews previews={item.linkPreviews ?? []} isOutgoing={isMine} />
              </>
            )}

            {!isDeleted && isAi ? (
              <MobilePlushkinAiFooter
                content={item.content}
                aiMeta={item.aiMeta}
                canInteract={Boolean(onSendAiFollowUp || onRegenerateAi)}
                isLatestAi={isLatestAi}
                serverUrl={serverUrl}
                token={token}
                onSendFollowUp={onSendAiFollowUp}
                onRegenerate={onRegenerateAi ? (o) => onRegenerateAi(item, o) : undefined}
                onFeedback={onAiFeedback ? (fb) => onAiFeedback(item, fb) : undefined}
                onSwitchVersion={
                  onSwitchAiVersion ? (idx) => onSwitchAiVersion(item, idx) : undefined
                }
              />
            ) : null}

            {!isDeleted && reactions.length > 0 ? (
              <View style={s.reactionsRow}>
                {reactions.map((r) => (
                  <Pressable
                    key={r.emoji}
                    onPress={() => {
                      if (isGuestUser) onShowReactionUsers(item);
                      else onToggleReaction(item.id, r.emoji, r.reactedByMe);
                    }}
                    onLongPress={() => onShowReactionUsers(item)}
                    style={[
                      s.reactionChip,
                      r.reactedByMe && s.reactionChipMine,
                      isMine && s.reactionChipOut,
                    ]}
                  >
                    <MobileEmojiGlyph emoji={r.emoji} size={18} animated serverUrl={serverUrl} />
                    <Text
                      style={[
                        s.reactionCount,
                        r.reactedByMe && { color: colors.primary },
                        isMine && !r.reactedByMe && s.ownText,
                      ]}
                    >
                      {r.count}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <View style={s.metaRow}>
              {item.pinnedAt || item.personalPinnedAt ? (
                <Ionicons
                  name="pin"
                  size={11}
                  color={isMine ? colors.outgoingTextMuted : colors.textMuted}
                />
              ) : null}
              {item.editedAt && !isDeleted ? (
                <Text style={[s.metaTxt, isMine && s.ownMuted]}>изменено</Text>
              ) : null}
              <Text style={[s.metaTxt, TABULAR_NUMS, isMine && s.ownMuted]}>
                {formatShortTime(item.createdAt)}
              </Text>
              {isMine && !isDeleted ? (
                <Ionicons
                  name={isReadByPeer ? "checkmark-done" : "checkmark"}
                  size={13}
                  color={isReadByPeer ? colors.cyan : colors.outgoingTextMuted}
                />
              ) : null}
            </View>

            {!isDeleted && (isChannelWithComments || commentCount > 0) ? (
              <Pressable
                onPress={() => onOpenThread(item)}
                style={[s.threadBtn, isMine && s.threadBtnOwn]}
              >
                <Ionicons
                  name="chatbubble-outline"
                  size={13}
                  color={isMine ? colors.outgoingText : colors.primary}
                />
                <Text style={[s.threadTxt, isMine && s.ownText]}>
                  {commentCount > 0 ? formatCommentCountLabel(commentCount) : "Комментировать"}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={13}
                  color={isMine ? colors.outgoingTextMuted : colors.textMuted}
                />
              </Pressable>
            ) : null}
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}
