import { Ionicons } from "@expo/vector-icons";
import {
  type ChatMessageDTO,
  getSenderNameHexColor,
  type ReactionSummaryDTO,
  type ThreadCommentAuthorDTO,
} from "@lsm/shared/client";
import { memo } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import { formatMobilePreview } from "../../chatUtils";
import { formatShortTime, TABULAR_NUMS, useAppTheme } from "../../theme";
import { formatCommentCountLabel } from "../../ui";
import { MobileEmojiGlyph } from "../MobileEmojiGlyph";
import { MobileUserAvatar, StatusEmojiBadge } from "../MobileUserAvatar";
import { useMessageBubbleStyles } from "./messageBubbleStyles";

export function BubbleSwipeIndicator({
  opacity,
  scale,
}: {
  opacity: Animated.AnimatedInterpolation<number>;
  scale: Animated.AnimatedInterpolation<number>;
}) {
  const { colors } = useAppTheme();
  const s = useMessageBubbleStyles();
  return (
    <Animated.View
      pointerEvents="none"
      style={[s.swipeIconWrap, s.swipeIconRight, { opacity, transform: [{ scale }] }]}
    >
      <View style={s.swipeIconCircle}>
        <Ionicons name="return-down-back" size={16} color={colors.primaryText} />
      </View>
    </Animated.View>
  );
}

export function BubbleAvatarCol({
  showAvatar,
  canOpenProfile,
  isAi,
  serverUrl,
  displayName,
  avatarUrl,
  onPress,
}: {
  showAvatar: boolean;
  canOpenProfile: boolean;
  isAi: boolean;
  serverUrl: string;
  displayName: string;
  avatarUrl?: string | null;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useMessageBubbleStyles();
  return (
    <View style={s.avatarCol}>
      {showAvatar ? (
        <Pressable disabled={!canOpenProfile} onPress={onPress}>
          {isAi ? (
            <View style={[s.aiAvatar, { backgroundColor: colors.accentSoft }]}>
              <Ionicons name="sparkles" size={15} color={colors.accent} />
            </View>
          ) : (
            <MobileUserAvatar
              serverUrl={serverUrl}
              displayName={displayName}
              avatarUrl={avatarUrl}
              size={32}
            />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

export function SystemMessageRow({
  item,
  dateLabel,
  showDateSeparator,
}: {
  item: ChatMessageDTO;
  dateLabel: string;
  showDateSeparator: boolean;
}) {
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

export const BubbleSenderHeader = memo(function BubbleSenderHeader({
  senderName,
  senderColor,
  senderStatusEmoji,
  isAi,
  automatedBadge,
  isGuestSender,
  canOpenProfile,
  onPressSender,
}: {
  senderName: string;
  senderColor: string;
  senderStatusEmoji?: string | null;
  isAi: boolean;
  automatedBadge: string | null;
  isGuestSender: boolean;
  canOpenProfile: boolean;
  onPressSender: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useMessageBubbleStyles();

  return (
    <Pressable disabled={!canOpenProfile} onPress={onPressSender} style={s.senderHeader}>
      <Text style={[s.senderName, { color: isAi ? colors.accent : senderColor }]} numberOfLines={1}>
        {senderName}
      </Text>
      <StatusEmojiBadge emoji={senderStatusEmoji} size={13} />
      {automatedBadge ? (
        <View style={[s.rolePill, { backgroundColor: colors.botBadgeBg }]}>
          {!isAi ? (
            <Ionicons name="hardware-chip-outline" size={10} color={colors.botBadgeText} />
          ) : null}
          <Text style={[s.rolePillTxt, { color: colors.botBadgeText }]}>{automatedBadge}</Text>
        </View>
      ) : null}
      {isGuestSender ? (
        <View style={[s.rolePill, { backgroundColor: colors.warnSurface }]}>
          <Text style={[s.rolePillTxt, { color: colors.warnText }]}>Внешний</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export const BubbleForwardedHeader = memo(function BubbleForwardedHeader({
  forwardedFrom,
  isMine,
}: {
  forwardedFrom: NonNullable<ChatMessageDTO["forwardedFrom"]>;
  isMine: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useMessageBubbleStyles();
  const sourceLabel = forwardedFrom.chatTitle
    ? `${forwardedFrom.senderName} (${forwardedFrom.chatTitle})`
    : forwardedFrom.senderName;

  return (
    <View style={s.forwardedRow}>
      <Ionicons
        name="arrow-redo-outline"
        size={12}
        color={isMine ? colors.outgoingTextMuted : colors.textMuted}
      />
      <Text style={[s.forwardedTxt, isMine && s.ownMuted]} numberOfLines={1}>
        Переслано от {sourceLabel}
      </Text>
    </View>
  );
});

export const BubbleReplyQuote = memo(function BubbleReplyQuote({
  replyTo,
  replyDeletedAt,
  isMine,
  onJumpToMessage,
}: {
  replyTo: NonNullable<ChatMessageDTO["replyTo"]>;
  replyDeletedAt: string | null;
  isMine: boolean;
  onJumpToMessage: (id: string) => void;
}) {
  const { colors, isDark } = useAppTheme();
  const s = useMessageBubbleStyles();
  const accentColor = isMine
    ? isDark
      ? colors.outgoingText
      : colors.primary
    : getSenderNameHexColor(replyTo.senderName, isDark ? "dark" : "light");

  return (
    <Pressable
      onPress={() => onJumpToMessage(replyTo.id)}
      style={({ pressed }) => [
        s.replyQuote,
        isMine && s.replyQuoteOwn,
        { borderLeftColor: accentColor },
        pressed && { opacity: 0.78 },
      ]}
    >
      <View style={s.replyAuthorRow}>
        <Text style={[s.replyQuoteAuthor, { color: accentColor }]} numberOfLines={1}>
          {replyTo.senderName}
        </Text>
        {replyTo.quoteText ? (
          <View style={[s.quoteTag, isMine && s.quoteTagOwn]}>
            <Text style={[s.quoteTagTxt, isMine && isDark && s.ownMuted]}>Цитата</Text>
          </View>
        ) : null}
      </View>
      <Text
        style={[
          s.replyQuoteBody,
          isMine && s.ownMuted,
          replyTo.quoteText ? { fontStyle: "italic" } : undefined,
        ]}
        numberOfLines={replyTo.quoteText ? 3 : 1}
      >
        {replyTo.quoteText
          ? `«${replyTo.quoteText}»`
          : formatMobilePreview(replyTo.type, replyTo.content, replyDeletedAt)}
      </Text>
    </Pressable>
  );
});

export const BubbleReactionsRow = memo(function BubbleReactionsRow({
  reactions,
  message,
  serverUrl,
  isMine,
  isGuestUser,
  onToggleReaction,
  onShowReactionUsers,
}: {
  reactions: ReactionSummaryDTO[];
  message: ChatMessageDTO;
  serverUrl: string;
  isMine: boolean;
  isGuestUser: boolean;
  onToggleReaction: (msgId: string, emoji: string, reactedByMe: boolean) => void;
  onShowReactionUsers: (msg: ChatMessageDTO) => void;
}) {
  const { colors, isDark } = useAppTheme();
  const s = useMessageBubbleStyles();

  return (
    <View style={s.reactionsRow}>
      {reactions.map((r) => {
        const bg = isMine
          ? r.reactedByMe
            ? colors.reactionActiveOutBg
            : isDark
              ? "rgba(255, 255, 255, 0.12)"
              : "rgba(15, 23, 42, 0.06)"
          : r.reactedByMe
            ? colors.primarySurface
            : colors.surfaceAlt;
        const border = isMine
          ? r.reactedByMe
            ? colors.reactionActiveOutBorder
            : isDark
              ? "rgba(255, 255, 255, 0.2)"
              : "rgba(37, 99, 235, 0.22)"
          : r.reactedByMe
            ? colors.primary
            : colors.surfaceBorder;
        const countFg = isMine
          ? r.reactedByMe
            ? colors.reactionActiveOutFg
            : colors.outgoingText
          : r.reactedByMe
            ? colors.primary
            : colors.textSecondary;

        return (
          <Pressable
            key={r.emoji}
            onPress={() => {
              if (isGuestUser) onShowReactionUsers(message);
              else onToggleReaction(message.id, r.emoji, r.reactedByMe);
            }}
            onLongPress={() => onShowReactionUsers(message)}
            style={[s.reactionChip, { backgroundColor: bg, borderColor: border }]}
          >
            <MobileEmojiGlyph emoji={r.emoji} size={17} animated serverUrl={serverUrl} />
            <Text style={[s.reactionCount, { color: countFg }]}>{r.count}</Text>
          </Pressable>
        );
      })}
    </View>
  );
});

export const BubbleMetaCluster = memo(function BubbleMetaCluster({
  createdAt,
  editedAt,
  pinnedAt,
  personalPinnedAt,
  isMine,
  isDeleted,
  isReadByPeer,
  variant = "default",
}: {
  createdAt: string;
  editedAt?: string | null;
  pinnedAt: string | null;
  personalPinnedAt?: string | null;
  isMine: boolean;
  isDeleted: boolean;
  isReadByPeer: boolean;
  variant?: "default" | "overlay" | "frosted";
}) {
  const { colors, isDark } = useAppTheme();
  const s = useMessageBubbleStyles();
  const frosted = variant === "frosted";
  const pinColor = frosted
    ? pinnedAt
      ? "#fcd34d"
      : "#93c5fd"
    : pinnedAt
      ? isMine && isDark
        ? "#fcd34d"
        : colors.warning
      : isMine && isDark
        ? "#93c5fd"
        : colors.accent;
  const mutedFg = frosted ? "#e2e8f0" : isMine ? colors.outgoingTextMuted : colors.textMuted;
  const tickColor = frosted
    ? isReadByPeer
      ? "#7cc0ff"
      : "#e2e8f0"
    : isReadByPeer
      ? colors.tickRead
      : colors.outgoingTextMuted;

  return (
    <View
      style={[s.metaRow, variant === "overlay" && s.metaRowOverlay, frosted && s.metaRowFrosted]}
    >
      {pinnedAt || personalPinnedAt ? <Ionicons name="pin" size={11} color={pinColor} /> : null}
      {editedAt && !isDeleted ? (
        <Text style={[s.metaTxt, { color: mutedFg }]}>изменено</Text>
      ) : null}
      <Text style={[s.metaTxt, TABULAR_NUMS, { color: frosted ? "#ffffff" : mutedFg }]}>
        {formatShortTime(createdAt)}
      </Text>
      {isMine && !isDeleted ? (
        <Ionicons
          name={isReadByPeer ? "checkmark-done" : "checkmark"}
          size={13.5}
          color={tickColor}
        />
      ) : null}
    </View>
  );
});

export const BubbleThreadFooter = memo(function BubbleThreadFooter({
  commentCount,
  recentCommentAuthors,
  serverUrl,
  isMine,
  onPress,
}: {
  commentCount: number;
  recentCommentAuthors?: ThreadCommentAuthorDTO[];
  serverUrl: string;
  isMine: boolean;
  onPress: () => void;
}) {
  const { colors, isDark } = useAppTheme();
  const s = useMessageBubbleStyles();
  const authors = (recentCommentAuthors ?? [])
    .filter(
      (a, idx, arr) =>
        arr.findIndex((b) => (b.senderId || b.senderName) === (a.senderId || a.senderName)) === idx,
    )
    .slice(0, 3);
  const labelColor = isMine ? (isDark ? colors.outgoingText : colors.primary) : colors.primary;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.threadBtn, isMine && s.threadBtnOwn, pressed && { opacity: 0.76 }]}
    >
      {authors.length > 0 ? (
        <View style={s.threadAvatars}>
          {authors.map((a, idx) => (
            <View
              key={a.senderId || a.senderName}
              style={[
                s.threadAvatarItem,
                idx > 0 && { marginLeft: -7 },
                { borderColor: isMine ? colors.outgoingBubble : colors.incomingBubble },
              ]}
            >
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={a.senderName}
                avatarUrl={a.senderAvatarUrl}
                size={18}
                fontSize={8}
              />
            </View>
          ))}
        </View>
      ) : (
        <Ionicons name="chatbubble-outline" size={13} color={labelColor} />
      )}
      <Text style={[s.threadTxt, { color: labelColor }]}>
        {commentCount > 0 ? formatCommentCountLabel(commentCount) : "Комментировать"}
      </Text>
      <Ionicons
        name="chevron-forward"
        size={13}
        color={isMine ? colors.outgoingTextMuted : colors.textMuted}
      />
    </Pressable>
  );
});

export const BubbleSelectCheckbox = memo(function BubbleSelectCheckbox({
  selected,
  isOutgoing = false,
  onPress,
}: {
  selected: boolean;
  isOutgoing?: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useMessageBubbleStyles();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={selected ? "Снять выделение сообщения" : "Выбрать сообщение"}
      onPress={onPress}
      style={[s.checkboxCol, isOutgoing && s.checkboxAutoRight]}
      hitSlop={8}
    >
      <Ionicons
        name={selected ? "checkmark-circle" : "ellipse-outline"}
        size={23}
        color={selected ? colors.primary : colors.textMuted}
      />
    </Pressable>
  );
});
