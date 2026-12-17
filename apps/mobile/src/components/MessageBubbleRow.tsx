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
import { memo, useRef } from "react";
import {
  Animated,
  Image,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { parseMediaContent } from "../chatUtils";
import {
  DOUBLE_TAP_REACTION,
  getBubbleCornerRadii,
  isDoubleTap,
} from "../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../theme";
import { hapticLight, hapticMedium } from "../ui";
import { MessageAttachmentsBlock } from "./chat/MessageAttachmentsBlock";
import {
  BubbleForwardedHeader,
  BubbleMetaCluster,
  BubbleReactionsRow,
  BubbleReplyQuote,
  BubbleSelectCheckbox,
  BubbleSenderHeader,
  BubbleThreadFooter,
  SystemMessageRow,
} from "./chat/MessageBubbleParts";
import { openChatLibraryMediaOrViewer } from "./chat/MobileMediaLibraryItemSheet";
import { useMessageBubbleStyles } from "./chat/messageBubbleStyles";
import { useSwipeToReply } from "./chat/useSwipeToReply";
import { MobileJumboEmojiCluster } from "./MobileEmojiGlyph";
import { canEmbedTrailingMeta, MobileLinkPreviews, MobileMarkdownText } from "./MobileMarkdownText";
import { MobilePollCard } from "./MobilePollCard";
import { MobileUserAvatar } from "./MobileUserAvatar";
import { MobilePlushkinAiFooter, MobilePlushkinAiHeader } from "./PlushkinAiBlocks";

export interface MessageBubbleRowProps {
  item: ChatMessageDTO;
  dateLabel: string;
  showDateSeparator: boolean;
  isGroupedWithPrev: boolean;
  isSameNext: boolean;
  isGroupOrChannel: boolean;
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
  isReadByPeer: boolean;
  senderStatusEmoji?: string | null;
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
  senderStatusEmoji,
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
  const { width: winW } = useWindowDimensions();
  const visualMediaMaxW = Math.min(296, Math.max(210, Math.round(winW * 0.74))) + 4;
  const lastTapAtRef = useRef(0);

  const isMine = item.senderId === currentUserId;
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
  const swipe = useSwipeToReply({ enabled: swipeEnabled, onReply: () => onSwipeReply?.(item) });
  const canOpenProfile = Boolean(item.senderId && onPressSender) && item.type !== "ai_summary";
  const openSenderProfile = () => {
    if (canOpenProfile && item.senderId) onPressSender?.(item.senderId);
  };
  const isFirstInGroup = !isGroupedWithPrev;
  const isLastInGroup = !isSameNext;
  const showIncomingAvatarCol = !isMine && (isGroupOrChannel || isAi);
  const showAvatar = showIncomingAvatarCol && !isSameNext;
  const showSenderHeader = !isMine && !isGroupedWithPrev && (isGroupOrChannel || isAi);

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

  const renderPlan = resolveRichMessageRenderPlan({
    content: item.content,
    attachments,
    formatting: item.formatting,
    hideRedundantText:
      isRedundantAttachmentCaption({ type: item.type, content: item.content, attachments }) ||
      Boolean(item.poll && item.content.trim() === item.poll.question.trim()),
  });

  const hasPhotoOrVideo = attachments.some((a) => a.kind === "image" || a.kind === "video");
  const isMediaBubble = !isDeleted && !isFrameless && hasPhotoOrVideo;
  const lastSeg = renderPlan.segments[renderPlan.segments.length - 1];
  const hasBottomExtra =
    reactions.length > 0 ||
    (item.linkPreviews?.length ?? 0) > 0 ||
    Boolean(!isDeleted && (isChannelWithComments || commentCount > 0)) ||
    Boolean(!isDeleted && isAi);
  const canInlineMeta =
    !isDeleted &&
    !isFrameless &&
    !isGif &&
    !hasBottomExtra &&
    lastSeg?.kind === "text" &&
    canEmbedTrailingMeta(lastSeg.content);

  let spacerChars = 0;
  if (canInlineMeta) {
    spacerChars = 10;
    if (item.editedAt) spacerChars += 8;
    if (isMine) spacerChars += 4;
    if (item.pinnedAt || item.personalPinnedAt) spacerChars += 2;
  }

  const isCaptionlessVisualMedia =
    !isDeleted &&
    !isFrameless &&
    !item.poll &&
    !hasBottomExtra &&
    ((isGif && Boolean(media)) ||
      (attachments.length > 0 &&
        attachments.every((a) => a.kind === "image") &&
        renderPlan.segments.every((seg) => seg.kind === "media")));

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
      ? colors.aiBubbleBorder
      : isMine
        ? colors.outgoingBubbleBorder
        : colors.incomingBubbleBorder;
  const mediaUrl = media?.url ? buildAuthAssetUrl(serverUrl, media.url, token) : null;
  const padChild = (node: React.ReactNode, isHeader = false, wrapperKey?: string) =>
    isMediaBubble ? (
      <View key={wrapperKey} style={[s.mediaInnerPad, isHeader && s.mediaHeaderPad]}>
        {node}
      </View>
    ) : (
      node
    );

  const metaNode = (variant: "default" | "overlay" | "frosted") => (
    <BubbleMetaCluster
      createdAt={item.createdAt}
      editedAt={item.editedAt}
      pinnedAt={item.pinnedAt}
      personalPinnedAt={item.personalPinnedAt}
      isMine={isMine}
      isDeleted={isDeleted}
      isReadByPeer={isReadByPeer}
      variant={variant}
    />
  );

  return (
    <View
      style={[isHighlighted && s.highlightedRow, multiSelectMode && selected && s.selectedRowBg]}
    >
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
            isAi && s.rowTopAlign,
            isMine ? s.rowRight : s.rowLeft,
            isFirstInGroup && s.rowSpacedTop,
            { transform: [{ translateX: swipe.translateX }] },
          ]}
        >
          {multiSelectMode ? (
            <BubbleSelectCheckbox
              selected={selected}
              isOutgoing={isMine}
              onPress={() => onToggleSelect(item.id)}
            />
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
              (isAi || isMediaBubble) && s.bubbleWide,
              isMediaBubble && s.mediaBubble,
              isMediaBubble &&
                attachments.some((a) => a.kind === "image" || a.kind === "video") && {
                  maxWidth: visualMediaMaxW,
                },
              isMediaBubble && !isCaptionlessVisualMedia && s.mediaBottomPad,
              isFrameless && s.stickerBubble,
              {
                backgroundColor: bubbleBg,
                borderColor: bubbleBorder,
                borderWidth:
                  isDark && isMine && !isAi ? 0 : isFrameless ? 0 : StyleSheet.hairlineWidth,
              },
              getBubbleCornerRadii({ isMine, isFirstInGroup, isLastInGroup }),
            ]}
          >
            {showSenderHeader
              ? padChild(
                  <BubbleSenderHeader
                    senderName={item.senderName}
                    senderColor={senderColor}
                    senderStatusEmoji={
                      senderStatusEmoji !== undefined ? senderStatusEmoji : item.senderStatusEmoji
                    }
                    isAi={isAi}
                    automatedBadge={automatedBadge}
                    isGuestSender={item.senderRole === "guest"}
                    canOpenProfile={canOpenProfile}
                    onPressSender={openSenderProfile}
                  />,
                  true,
                )
              : null}

            {!isDeleted && isAi ? padChild(<MobilePlushkinAiHeader aiMeta={item.aiMeta} />) : null}
            {!isDeleted && item.forwardedFrom
              ? padChild(
                  <BubbleForwardedHeader forwardedFrom={item.forwardedFrom} isMine={isMine} />,
                )
              : null}
            {!isDeleted && item.replyTo
              ? padChild(
                  <BubbleReplyQuote
                    replyTo={item.replyTo}
                    replyDeletedAt={replyDeletedAt}
                    isMine={isMine}
                    onJumpToMessage={onJumpToMessage}
                  />,
                )
              : null}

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
                style={s.stickerWrap}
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
                {!hasBottomExtra ? metaNode("frosted") : null}
              </Pressable>
            ) : isFramelessJumboEmoji && emojiOnly ? (
              <View>
                <MobileJumboEmojiCluster
                  tokens={emojiOnly.tokens}
                  sizePx={emojiOnly.sizePx}
                  serverUrl={serverUrl}
                  token={token}
                  isMine={isMine}
                />
                {!hasBottomExtra ? (
                  <View style={s.jumboFooterRow}>{metaNode("default")}</View>
                ) : null}
              </View>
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
                {isCaptionlessVisualMedia ? metaNode("frosted") : null}
              </Pressable>
            ) : (
              <>
                {item.poll
                  ? padChild(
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
                      />,
                    )
                  : null}

                {renderPlan.segments.map((seg, idx) =>
                  seg.kind === "media" ? (
                    <MessageAttachmentsBlock
                      key={seg.key}
                      attachments={seg.attachments}
                      layout={seg.layout}
                      serverUrl={serverUrl}
                      token={token}
                      isOwn={isMine}
                      onOpenImage={onOpenImage}
                      overlayMeta={
                        isCaptionlessVisualMedia && idx === renderPlan.segments.length - 1
                          ? metaNode("frosted")
                          : undefined
                      }
                    />
                  ) : (
                    padChild(
                      <MobileMarkdownText
                        key={seg.key}
                        content={seg.content}
                        sources={item.aiMeta?.sources}
                        isOutgoing={isMine}
                        currentUserName={currentUserName}
                        persistSeed={`${item.id}-${seg.key}`}
                        font={seg.font}
                        align={seg.align}
                        trailingSpacerChars={
                          canInlineMeta && idx === renderPlan.segments.length - 1
                            ? spacerChars
                            : undefined
                        }
                      />,
                      false,
                      seg.key,
                    )
                  ),
                )}

                {item.linkPreviews?.length
                  ? padChild(
                      <MobileLinkPreviews previews={item.linkPreviews} isOutgoing={isMine} />,
                    )
                  : null}
              </>
            )}

            {!isDeleted && isAi
              ? padChild(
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
                  />,
                )
              : null}

            {!isDeleted && reactions.length > 0
              ? padChild(
                  <BubbleReactionsRow
                    reactions={reactions}
                    message={item}
                    serverUrl={serverUrl}
                    isMine={isMine}
                    isGuestUser={isGuestUser}
                    onToggleReaction={onToggleReaction}
                    onShowReactionUsers={onShowReactionUsers}
                  />,
                )
              : null}

            {canInlineMeta
              ? metaNode("overlay")
              : !isCaptionlessVisualMedia && !isFrameless
                ? padChild(metaNode("default"))
                : isFrameless && hasBottomExtra
                  ? metaNode("default")
                  : null}

            {!isDeleted && (isChannelWithComments || commentCount > 0)
              ? padChild(
                  <BubbleThreadFooter
                    commentCount={commentCount}
                    recentCommentAuthors={item.recentCommentAuthors}
                    serverUrl={serverUrl}
                    isMine={isMine}
                    onPress={() => onOpenThread(item)}
                  />,
                )
              : null}
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}
