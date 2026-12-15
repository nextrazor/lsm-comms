import { Ionicons } from "@expo/vector-icons";
import {
  type AiMessageFeedback,
  buildAuthAssetUrl,
  type ChatMessageDTO,
  getSenderNameHexColor,
  isRedundantAttachmentCaption,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  type UserRole,
} from "@lsm/shared/client";
import { type ComponentProps, type ComponentType, memo, useMemo, useRef } from "react";
import { Animated, Image, PanResponder, Pressable, Text, View } from "react-native";
import { formatMobilePreview, parseMediaContent } from "../chatUtils";
import { extractReplyDeletedAt } from "../screens/chatDetailHelpers";
import { formatShortTime, TABULAR_NUMS, useAppTheme } from "../theme";
import { formatCommentCountLabel, hapticLight } from "../ui";
import { MessageAttachmentsBlock } from "./chat/MessageAttachmentsBlock";
import { useMessageBubbleStyles } from "./chat/messageBubbleStyles";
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
  peerLastReadAt: string | null;
  votingPollId: string | null;
  allMessagesById?: ReadonlyMap<string, ChatMessageDTO>;
  onToggleSelect: (id: string) => void;
  onOpenMenu: (msg: ChatMessageDTO) => void;
  onSwipeReply: (msg: ChatMessageDTO) => void;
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

export const MessageBubbleRow = memo(function MessageBubbleRow({
  item,
  dateLabel,
  showDateSeparator,
  isGroupedWithPrev,
  isSameNext,
  isGroupOrChannel,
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
  peerLastReadAt,
  votingPollId,
  allMessagesById,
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
  const swipeX = useRef(new Animated.Value(0)).current;
  const haptickedRef = useRef(false);

  const isMine = item.senderId === currentUserId;
  const isAi = item.senderRole === "ai_agent" || item.type === "ai_summary";
  const isGuestUser = currentUserRole === "guest";
  const isDeleted = Boolean(item.deletedAt);
  const isSticker = !isDeleted && item.type === "sticker";
  const isGif = !isDeleted && item.type === "gif";
  const attachments = item.attachments ?? [];
  const reactions = item.reactions ?? [];
  const commentCount = item.commentCount ?? 0;
  const media = (isSticker || isGif) && item.content ? parseMediaContent(item.content) : null;
  const senderColor = getSenderNameHexColor(
    item.senderId ?? item.senderName,
    isDark ? "dark" : "light",
  );

  const swipeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          !multiSelectMode &&
          !isDeleted &&
          item.type !== "system" &&
          item.type !== "call_log" &&
          Math.abs(g.dx) > 16 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderGrant: () => {
          haptickedRef.current = false;
        },
        onPanResponderMove: (_, g) => {
          const clamped = isMine
            ? Math.max(-60, Math.min(0, g.dx))
            : Math.max(0, Math.min(60, g.dx));
          swipeX.setValue(clamped);
          if (!haptickedRef.current && Math.abs(clamped) >= 42) {
            haptickedRef.current = true;
            hapticLight();
          }
        },
        onPanResponderRelease: (_, g) => {
          const triggered = isMine ? g.dx <= -42 : g.dx >= 42;
          Animated.spring(swipeX, {
            toValue: 0,
            useNativeDriver: true,
            speed: 24,
            bounciness: 0,
          }).start();
          if (triggered) onSwipeReply(item);
        },
        onPanResponderTerminate: () => {
          Animated.spring(swipeX, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    [isDeleted, isMine, item, multiSelectMode, onSwipeReply, swipeX],
  );

  if (item.type === "system" || item.type === "call_log") {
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
            {isCall ? (
              <Ionicons name="call-outline" size={13} color={colors.textSecondary} />
            ) : null}
            <Text style={s.sysTxt}>
              {item.content || (isCall ? "Звонок" : "Системное событие")}
            </Text>
            <Text style={[s.sysTime, TABULAR_NUMS]}>{formatShortTime(item.createdAt)}</Text>
          </View>
        </View>
      </View>
    );
  }

  const isReadByPeer =
    isMine &&
    Boolean(peerLastReadAt) &&
    Date.parse(peerLastReadAt ?? "") >= Date.parse(item.createdAt);

  const showIncomingAvatarCol = !isMine && (isGroupOrChannel || isAi);
  const showAvatar = showIncomingAvatarCol && !isSameNext;
  const showSenderHeader = !isMine && !isGroupedWithPrev && (isGroupOrChannel || isAi);
  const replyDeletedAt = extractReplyDeletedAt(item.replyTo, allMessagesById);

  const bubbleBg = isSticker
    ? "transparent"
    : isAi
      ? colors.aiBubble
      : isMine
        ? colors.outgoingBubble
        : colors.incomingBubble;
  const bubbleBorder = isSticker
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

      <Animated.View
        {...swipeResponder.panHandlers}
        style={[
          s.rowOuter,
          isMine ? s.rowRight : s.rowLeft,
          !isGroupedWithPrev && s.rowSpacedTop,
          { transform: [{ translateX: swipeX }] },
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
              <Pressable
                disabled={!item.senderId || !onPressSender}
                onPress={() => {
                  if (item.senderId && onPressSender) onPressSender(item.senderId);
                }}
              >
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
          onPress={() => {
            if (multiSelectMode) onToggleSelect(item.id);
          }}
          onLongPress={() => {
            if (!multiSelectMode) onOpenMenu(item);
          }}
          style={[
            s.bubble,
            isSticker && s.stickerBubble,
            { backgroundColor: bubbleBg, borderColor: bubbleBorder },
            isMine ? s.bubbleOutRadius : s.bubbleInRadius,
          ]}
        >
          {showSenderHeader ? (
            <Pressable
              disabled={!item.senderId || !onPressSender}
              onPress={() => {
                if (item.senderId && onPressSender) onPressSender(item.senderId);
              }}
              style={s.senderHeader}
            >
              <Text
                style={[s.senderName, { color: isAi ? colors.accent : senderColor }]}
                numberOfLines={1}
              >
                {item.senderName}
              </Text>
              {isAi ? (
                <View style={[s.rolePill, { backgroundColor: colors.accentSoft }]}>
                  <Text style={[s.rolePillTxt, { color: colors.accent }]}>AI</Text>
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
                {item.replyTo.senderName}
              </Text>
              <Text style={[s.replyQuoteBody, isMine && s.ownMuted]} numberOfLines={1}>
                {formatMobilePreview(item.replyTo.type, item.replyTo.content, replyDeletedAt)}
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
            <Pressable onPress={() => onOpenImage(mediaUrl, media?.title || "Стикер")}>
              <Image source={{ uri: mediaUrl }} style={s.stickerImg} resizeMode="contain" />
            </Pressable>
          ) : isGif && mediaUrl ? (
            <Pressable
              onPress={() => onOpenImage(mediaUrl, media?.title || "GIF")}
              style={s.gifWrap}
            >
              <Image source={{ uri: mediaUrl }} style={s.gifImg} resizeMode="cover" />
              <View style={s.gifBadge}>
                <Text style={s.gifBadgeTxt}>GIF</Text>
              </View>
            </Pressable>
          ) : (
            <>
              {attachments.length > 0 ? (
                <MessageAttachmentsBlock
                  attachments={attachments}
                  serverUrl={serverUrl}
                  token={token}
                  isOwn={isMine}
                  onOpenImage={onOpenImage}
                />
              ) : null}

              {item.poll ? (
                <MobilePollCard
                  poll={item.poll}
                  voting={votingPollId === item.poll.id}
                  canVote={!isGuestUser}
                  isOutgoing={isMine}
                  onVote={(optId, voted) =>
                    onVotePoll(item.poll?.id ?? "", optId, voted, item.poll?.allowMultiple ?? false)
                  }
                />
              ) : null}

              {item.content &&
              !isRedundantAttachmentCaption({
                type: item.type,
                content: item.content,
                attachments,
              }) &&
              (!item.poll || item.content.trim() !== item.poll.question.trim()) ? (
                <MarkdownTextCompat
                  content={item.content}
                  sources={item.aiMeta?.sources}
                  isOutgoing={isMine}
                  currentUserName={currentUserName}
                  persistSeed={item.id}
                />
              ) : null}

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
                  <Text style={s.reactionEmoji}>{r.emoji}</Text>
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
              <Text style={[s.metaTxt, isMine && s.ownMuted]}>изм.</Text>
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
  );
});
