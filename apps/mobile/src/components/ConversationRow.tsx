import { Ionicons } from "@expo/vector-icons";
import {
  CHAT_LONG_PRESS_MS,
  type ConversationSummaryDTO,
  formatConversationLastMessagePreview,
  formatSmartConversationTime,
  formatUnreadBadge,
  isPlushkinDm,
  type PresenceStatus,
} from "@lsm/shared/client";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { isConversationMuted } from "../chatUtils";
import { getConversationRowBadges } from "../lib/mobileChatTelegramHelpers";
import { useTypingUsers } from "../realtimeStores";
import { formatTypingSummary, getConversationDisplayTitle } from "../screens/chatDetailHelpers";
import { TABULAR_NUMS, useAppTheme } from "../theme";
import { createThemedStyles, hapticLight, hapticMedium } from "../ui";
import { ConversationRowAvatar, ConversationSwipeBackdrop } from "./chat/ConversationRowParts";
import { StatusEmojiBadge } from "./MobileUserAvatar";

export interface ConversationRowProps {
  serverUrl: string;
  item: ConversationSummaryDTO;
  currentUserId: string;
  currentUserName?: string;
  presenceStatus?: PresenceStatus;
  typingNames?: string[];
  draftText?: string;
  selected?: boolean;
  reorderMode?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onPress: () => void;
  onLongPress: () => void;
  onTogglePin: () => void;
  onToggleRead: () => void;
  onToggleMute: () => void;
  onToggleArchive: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}

const SWIPE_SNAP = 136;

export const ConversationRow = memo(function ConversationRow({
  serverUrl,
  item,
  currentUserId,
  currentUserName,
  presenceStatus,
  typingNames,
  draftText,
  selected = false,
  reorderMode = false,
  canMoveUp = false,
  canMoveDown = false,
  onPress,
  onLongPress,
  onTogglePin,
  onToggleRead,
  onToggleMute,
  onToggleArchive,
  onMoveUp,
  onMoveDown,
}: ConversationRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const panX = useRef(new Animated.Value(0)).current;
  const openSideRef = useRef<"left" | "right" | null>(null);
  const [swipeRevealed, setSwipeRevealed] = useState(false);

  const isPlushkin = isPlushkinDm(item);
  const isMuted = isConversationMuted(item);
  const title = getConversationDisplayTitle(item);
  const timestamp = formatSmartConversationTime(item.lastMessage?.createdAt ?? item.createdAt);
  const liveTypingMap = useTypingUsers(item.id);
  const resolvedTyping = useMemo(
    () => typingNames ?? Object.values(liveTypingMap),
    [liveTypingMap, typingNames],
  );

  const previewText = useMemo(() => {
    if (resolvedTyping.length > 0) return formatTypingSummary(resolvedTyping);
    if (draftText?.trim()) return `Черновик: ${draftText.trim()}`;
    if (isPlushkin && !item.lastMessage) return "ИИ-ассистент готов к задачам и поиску";
    return formatConversationLastMessagePreview(item, currentUserId, currentUserName);
  }, [currentUserId, currentUserName, draftText, isPlushkin, item, resolvedTyping]);

  const resetSwipe = useCallback(() => {
    openSideRef.current = null;
    Animated.spring(panX, { toValue: 0, useNativeDriver: true, speed: 20, bounciness: 0 }).start(
      ({ finished }) => {
        if (finished && openSideRef.current === null) setSwipeRevealed(false);
      },
    );
  }, [panX]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          !reorderMode && Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
        onPanResponderGrant: () => {
          setSwipeRevealed(true);
        },
        onPanResponderMove: (_, g) => {
          const base =
            openSideRef.current === "right"
              ? SWIPE_SNAP
              : openSideRef.current === "left"
                ? -SWIPE_SNAP
                : 0;
          const next = Math.max(-SWIPE_SNAP - 24, Math.min(SWIPE_SNAP + 24, base + g.dx));
          panX.setValue(next);
        },
        onPanResponderRelease: (_, g) => {
          const base =
            openSideRef.current === "right"
              ? SWIPE_SNAP
              : openSideRef.current === "left"
                ? -SWIPE_SNAP
                : 0;
          const total = base + g.dx;
          if (total > 48) {
            openSideRef.current = "right";
            hapticLight();
            Animated.spring(panX, { toValue: SWIPE_SNAP, useNativeDriver: true }).start();
          } else if (total < -48) {
            openSideRef.current = "left";
            hapticLight();
            Animated.spring(panX, { toValue: -SWIPE_SNAP, useNativeDriver: true }).start();
          } else {
            resetSwipe();
          }
        },
        onPanResponderTerminate: () => {
          resetSwipe();
        },
      }),
    [panX, reorderMode, resetSwipe],
  );

  const badges = getConversationRowBadges(item);
  const unreadBadgeCount = item.unreadCount;
  const showDot = unreadBadgeCount === 0 && Boolean(item.markedUnread);

  return (
    <View style={s.outer}>
      {swipeRevealed ? (
        <ConversationSwipeBackdrop
          isPinned={item.isPinned}
          hasUnread={unreadBadgeCount > 0 || showDot}
          isMuted={isMuted}
          isArchived={Boolean(item.isArchived)}
          onPin={() => {
            resetSwipe();
            onTogglePin();
          }}
          onRead={() => {
            resetSwipe();
            onToggleRead();
          }}
          onMute={() => {
            resetSwipe();
            onToggleMute();
          }}
          onArchive={() => {
            resetSwipe();
            onToggleArchive();
          }}
        />
      ) : null}

      <Animated.View
        {...panResponder.panHandlers}
        style={[
          s.rowCard,
          item.isPinned && s.pinnedRowCard,
          selected && s.rowCardSelected,
          { transform: [{ translateX: panX }] },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityActions={[
            { name: "pin", label: item.isPinned ? "Открепить чат" : "Закрепить чат" },
            {
              name: "read",
              label:
                unreadBadgeCount > 0 || showDot ? "Отметить прочитанным" : "Отметить непрочитанным",
            },
            { name: "mute", label: isMuted ? "Включить уведомления" : "Отключить уведомления" },
            { name: "archive", label: item.isArchived ? "Вернуть из архива" : "Убрать в архив" },
          ]}
          onAccessibilityAction={(e) => {
            const act = e.nativeEvent.actionName;
            if (act === "pin") onTogglePin();
            else if (act === "read") onToggleRead();
            else if (act === "mute") onToggleMute();
            else if (act === "archive") onToggleArchive();
          }}
          onPress={() => {
            if (openSideRef.current) {
              resetSwipe();
              return;
            }
            onPress();
          }}
          delayLongPress={CHAT_LONG_PRESS_MS}
          onLongPress={() => {
            hapticMedium();
            onLongPress();
          }}
          style={({ pressed }) => [s.pressable, pressed && { opacity: 0.85 }]}
        >
          <ConversationRowAvatar
            serverUrl={serverUrl}
            item={item}
            title={title}
            isPlushkin={isPlushkin}
            presenceStatus={presenceStatus}
            liveCount={badges.liveCount}
          />

          <View style={s.center}>
            <View style={s.topRow}>
              <Text style={s.title} numberOfLines={1}>
                {isPlushkin ? "Плюшкин" : title}
              </Text>
              {item.type === "dm" && !isPlushkin && item.peerUser?.statusEmoji ? (
                <StatusEmojiBadge emoji={item.peerUser.statusEmoji} size={13} />
              ) : null}
              {isPlushkin ? (
                <View style={[s.pill, { backgroundColor: colors.accentSoft }]}>
                  <Text style={[s.pillTxt, { color: colors.accent }]}>AI</Text>
                </View>
              ) : null}
              {badges.isBotDm ? (
                <View style={[s.pill, { backgroundColor: colors.botBadgeBg }]}>
                  <Text style={[s.pillTxt, { color: colors.botBadgeText }]}>бот</Text>
                </View>
              ) : null}
              {item.type === "channel" ? (
                <View style={[s.pill, { backgroundColor: colors.violetSurface }]}>
                  <Text style={[s.pillTxt, { color: colors.violetText }]}>Канал</Text>
                </View>
              ) : null}
              {item.peerUser?.role === "guest" ? (
                <View style={[s.pill, { backgroundColor: colors.warnSurface }]}>
                  <Text style={[s.pillTxt, { color: colors.warnText }]}>Внешний</Text>
                </View>
              ) : null}
              {isMuted ? (
                <Ionicons name="notifications-off" size={13} color={colors.textMuted} />
              ) : null}
            </View>

            <View style={s.bottomRow}>
              {resolvedTyping.length > 0 ? (
                <Text
                  style={[s.preview, { color: colors.primary, fontWeight: "600" }]}
                  numberOfLines={2}
                >
                  {previewText}
                </Text>
              ) : draftText?.trim() ? (
                <Text style={s.preview} numberOfLines={2}>
                  <Text style={s.draftPrefix}>Черновик: </Text>
                  {draftText.trim().replace(/\s+/g, " ")}
                </Text>
              ) : (
                <Text style={s.preview} numberOfLines={2}>
                  {previewText}
                </Text>
              )}
            </View>
          </View>

          <View style={s.right}>
            <View style={s.timeRow}>
              {item.isPinned ? <Ionicons name="pin" size={11.5} color={colors.accent} /> : null}
              <Text style={[s.time, TABULAR_NUMS]}>{timestamp}</Text>
            </View>

            {reorderMode && item.isPinned ? (
              <View style={s.reorderBtns}>
                <Pressable
                  disabled={!canMoveUp}
                  onPress={onMoveUp}
                  style={[s.reorderBtn, !canMoveUp && s.reorderDisabled]}
                >
                  <Ionicons name="chevron-up" size={15} color={colors.text} />
                </Pressable>
                <Pressable
                  disabled={!canMoveDown}
                  onPress={onMoveDown}
                  style={[s.reorderBtn, !canMoveDown && s.reorderDisabled]}
                >
                  <Ionicons name="chevron-down" size={15} color={colors.text} />
                </Pressable>
              </View>
            ) : unreadBadgeCount > 0 ? (
              <View style={[s.unreadBadge, isMuted && s.unreadBadgeMuted]}>
                <Text style={s.unreadTxt}>{formatUnreadBadge(unreadBadgeCount)}</Text>
              </View>
            ) : showDot ? (
              <View style={[s.unreadDot, isMuted && s.unreadBadgeMuted]} />
            ) : null}
          </View>
        </Pressable>
        <View pointerEvents="none" style={s.insetSeparator} />
      </Animated.View>
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  outer: { position: "relative", overflow: "hidden" },
  rowCard: {
    position: "relative",
    backgroundColor: c.bg,
  },
  pinnedRowCard: { backgroundColor: c.surfaceSubtle },
  rowCardSelected: { backgroundColor: c.selectionBg },
  insetSeparator: {
    position: "absolute",
    left: 76,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.rowSeparator,
  },
  pressable: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  center: { flex: 1, minWidth: 0, gap: 3 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  title: { fontSize: 15.5, fontWeight: "700", color: c.text, flexShrink: 1 },
  pill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 },
  pillTxt: { fontSize: 10, fontWeight: "700" },
  bottomRow: { flexDirection: "row", alignItems: "flex-start" },
  preview: { fontSize: 13.5, lineHeight: 18, color: c.textSecondary, flex: 1 },
  draftPrefix: { color: c.danger, fontWeight: "600" },
  right: { alignSelf: "flex-start", alignItems: "flex-end", gap: 6, minWidth: 46, paddingTop: 2 },
  timeRow: { flexDirection: "row", alignItems: "center", gap: 3 },
  time: { fontSize: 11, color: c.textMuted },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: c.accentFill,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadBadgeMuted: { backgroundColor: c.textDim },
  unreadTxt: { fontSize: 11, fontWeight: "700", color: "#ffffff" },
  unreadDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.accentFill },
  reorderBtns: { flexDirection: "row", gap: 4 },
  reorderBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  reorderDisabled: { opacity: 0.35 },
}));
