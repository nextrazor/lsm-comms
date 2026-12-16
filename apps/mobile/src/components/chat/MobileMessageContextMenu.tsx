import { Ionicons } from "@expo/vector-icons";
import {
  CHAT_QUICK_REACTIONS,
  type ChatMessageDTO,
  type ConversationType,
  canShowMessageAction,
  extractFirstCustomEmojiId,
  extractMediaLibraryItemId,
  extractQuotablePlainText,
  MESSAGE_ACTION_LABELS,
  type MessageActionContext,
} from "@lsm/shared/client";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatMobilePreview, parseMediaContent } from "../../chatUtils";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { emitOpenEmojiPack } from "../../lib/emojiPackEvents";
import { emitOpenMediaLibraryItem } from "../../lib/mediaLibraryEvents";
import {
  buildMessageMenuActions,
  computeReactionStripWidth,
  getReactionButtonSize,
  type MessageMenuActionKey,
} from "../../lib/mobileChatTelegramHelpers";
import { formatShortTime, useAppTheme } from "../../theme";
import { copyText, createThemedStyles, hapticLight, type IoniconName } from "../../ui";

const ACTION_ICONS: Record<MessageMenuActionKey, IoniconName> = {
  reply: "return-down-back-outline",
  edit: "create-outline",
  pin: "pin-outline",
  copy: "copy-outline",
  forward: "arrow-redo-outline",
  discuss: "chatbubble-outline",
  select: "checkmark-done-outline",
  delete: "trash-outline",
};

/** Horizontal padding of the menu content; the reaction strip must fit inside the rest. */
const CONTENT_PADDING_X = 14;
/** Six quick reactions plus the "more" button. */
const REACTION_SLOTS = CHAT_QUICK_REACTIONS.length + 1;

export interface MobileMessageContextMenuProps {
  message: ChatMessageDTO | null;
  currentUserId: string;
  canPost: boolean;
  /** Owner/admin/moderator or platform admin: may delete others' messages. */
  canModerate: boolean;
  isGuest: boolean;
  isThread: boolean;
  conversationType: ConversationType;
  commentsEnabled: boolean;
  onClose: () => void;
  onReact: (messageId: string, emoji: string) => void;
  onMoreReactions: (msg: ChatMessageDTO) => void;
  onReply: (msg: ChatMessageDTO) => void;
  onQuoteFragment?: (msg: ChatMessageDTO) => void;
  onForward: (msg: ChatMessageDTO) => void;
  onPin: (msg: ChatMessageDTO) => void;
  onEdit: (msg: ChatMessageDTO) => void;
  onOpenThread: (msg: ChatMessageDTO) => void;
  onEnterSelect: (msg: ChatMessageDTO) => void;
  onDelete: (messageId: string) => void;
}

/** Telegram-like focused-message menu: dim backdrop, preview bubble, reactions bar, grouped actions. */
export function MobileMessageContextMenu(p: MobileMessageContextMenuProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const s = useStyles();
  const msg = p.message;
  const visible = Boolean(msg);

  useBackHandler(
    () => {
      p.onClose();
      return true;
    },
    { enabled: visible, priority: BackPriority.MODAL },
  );

  if (!msg) return null;
  const isMine = msg.senderId === p.currentUserId;
  const isPinned = Boolean(msg.pinnedAt || msg.personalPinnedAt);
  // The long-press in MessageBubbleRow already fired the haptic; opening the menu adds none.
  const ctx: MessageActionContext = {
    currentUserId: p.currentUserId,
    canPost: p.canPost,
    canModerate: p.canModerate,
    isEmployee: !p.isGuest,
    isThread: p.isThread,
    conversationType: p.conversationType,
    commentsEnabled: p.commentsEnabled,
  };
  const actions = buildMessageMenuActions(msg, ctx);
  const mediaPayload =
    !msg.deletedAt && (msg.type === "gif" || msg.type === "sticker")
      ? parseMediaContent(msg.content)
      : null;
  const mediaLibraryItemId = mediaPayload ? extractMediaLibraryItemId(mediaPayload.url) : null;
  const customEmojiId = !msg.deletedAt ? extractFirstCustomEmojiId(msg.content) : null;
  const canQuoteFragment =
    Boolean(p.onQuoteFragment) &&
    canShowMessageAction("reply", msg, ctx) &&
    extractQuotablePlainText(msg.content).length > 0;
  const showReactions = canShowMessageAction("react", msg, ctx);
  const btnSize = getReactionButtonSize(screenWidth);
  const reactionBtnStyle = { width: btnSize, height: btnSize, borderRadius: btnSize / 2 };
  const emojiStyle = { fontSize: Math.round(btnSize * 0.6) };
  // Very narrow screens / large font scales: let the strip scroll instead of clipping.
  const stripScrolls =
    computeReactionStripWidth(REACTION_SLOTS, btnSize) > screenWidth - 2 * CONTENT_PADDING_X;

  const run = (key: MessageMenuActionKey) => {
    hapticLight();
    p.onClose();
    if (key === "reply") p.onReply(msg);
    else if (key === "copy") void copyText(msg.content);
    else if (key === "forward") p.onForward(msg);
    else if (key === "pin") p.onPin(msg);
    else if (key === "edit") p.onEdit(msg);
    else if (key === "discuss") p.onOpenThread(msg);
    else if (key === "select") p.onEnterSelect(msg);
    else p.onDelete(msg.id);
  };

  return (
    <Modal transparent visible animationType="fade" onRequestClose={p.onClose} statusBarTranslucent>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.backdrop]} />
      <ScrollView
        style={StyleSheet.absoluteFill}
        contentContainerStyle={[
          s.content,
          { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
        ]}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Закрыть меню сообщения"
          style={s.dismissArea}
          onPress={p.onClose}
        >
          <View style={[s.column, isMine ? s.colRight : s.colLeft]}>
            {showReactions ? (
              <View onStartShouldSetResponder={() => true} style={s.reactionsWrap}>
                <ScrollView
                  horizontal
                  scrollEnabled={stripScrolls}
                  showsHorizontalScrollIndicator={false}
                  style={s.reactionsScroll}
                  contentContainerStyle={s.reactionsBar}
                >
                  {CHAT_QUICK_REACTIONS.map((emoji) => (
                    <Pressable
                      key={emoji}
                      accessibilityRole="button"
                      accessibilityLabel={`Реакция ${emoji}`}
                      onPress={() => {
                        hapticLight();
                        p.onClose();
                        p.onReact(msg.id, emoji);
                      }}
                      style={({ pressed }) => [
                        s.reactionBtn,
                        reactionBtnStyle,
                        pressed && s.pressed,
                      ]}
                    >
                      <Text style={emojiStyle}>{emoji}</Text>
                    </Pressable>
                  ))}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Больше реакций"
                    onPress={() => {
                      p.onClose();
                      p.onMoreReactions(msg);
                    }}
                    style={({ pressed }) => [
                      s.reactionBtn,
                      reactionBtnStyle,
                      s.moreBtn,
                      pressed && s.pressed,
                    ]}
                  >
                    <Ionicons name="add" size={20} color={colors.textSecondary} />
                  </Pressable>
                </ScrollView>
              </View>
            ) : null}

            <View
              onStartShouldSetResponder={() => true}
              style={[s.preview, isMine ? s.previewOut : s.previewIn]}
            >
              {!isMine ? (
                <Text style={s.previewSender} numberOfLines={1}>
                  {msg.senderName}
                </Text>
              ) : null}
              <Text style={[s.previewText, isMine && s.previewTextOut]} numberOfLines={6}>
                {formatMobilePreview(msg.type, msg.content, msg.deletedAt) || "Сообщение"}
              </Text>
              <Text style={[s.previewTime, isMine && s.previewTimeOut]}>
                {formatShortTime(msg.createdAt)}
              </Text>
            </View>

            {actions.length > 0 || mediaLibraryItemId || customEmojiId ? (
              <View onStartShouldSetResponder={() => true} style={s.menu}>
                {mediaLibraryItemId && mediaPayload ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      hapticLight();
                      p.onClose();
                      emitOpenMediaLibraryItem({
                        itemId: mediaLibraryItemId,
                        kind: msg.type === "gif" ? "gif" : "sticker",
                        url: mediaPayload.url,
                        title: mediaPayload.title,
                      });
                    }}
                    style={({ pressed }) => [s.menuRow, pressed && s.menuRowPressed]}
                  >
                    <Text style={s.menuLabel}>
                      {msg.type === "gif" ? "Добавить GIF себе" : "Добавить стикер себе"}
                    </Text>
                    <Ionicons name="bookmark-outline" size={19} color={colors.textSecondary} />
                  </Pressable>
                ) : null}
                {customEmojiId ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      hapticLight();
                      p.onClose();
                      emitOpenEmojiPack({ itemId: customEmojiId });
                    }}
                    style={({ pressed }) => [
                      s.menuRow,
                      Boolean(mediaLibraryItemId) && s.menuRowBorder,
                      pressed && s.menuRowPressed,
                    ]}
                  >
                    <Text style={s.menuLabel}>Пак эмодзи</Text>
                    <Ionicons name="sparkles-outline" size={19} color={colors.textSecondary} />
                  </Pressable>
                ) : null}
                {actions.map((a, idx) => {
                  const hasPrevExtra = Boolean(mediaLibraryItemId || customEmojiId);
                  const showDeleteDivider = a.key === "delete" && (idx > 0 || hasPrevExtra);
                  const iconName: IoniconName =
                    a.key === "pin" && isPinned ? "pin" : ACTION_ICONS[a.key];
                  return (
                    <View key={a.key}>
                      {showDeleteDivider ? <View style={s.deleteDivider} /> : null}
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => run(a.key)}
                        style={({ pressed }) => [
                          s.menuRow,
                          (idx > 0 || hasPrevExtra) && !showDeleteDivider && s.menuRowBorder,
                          pressed && s.menuRowPressed,
                        ]}
                      >
                        <Text style={[s.menuLabel, a.destructive && { color: colors.danger }]}>
                          {a.label}
                        </Text>
                        <Ionicons
                          name={iconName}
                          size={19}
                          color={a.destructive ? colors.danger : colors.textSecondary}
                        />
                      </Pressable>
                      {a.key === "reply" && canQuoteFragment ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            hapticLight();
                            p.onClose();
                            p.onQuoteFragment?.(msg);
                          }}
                          style={({ pressed }) => [
                            s.menuRow,
                            s.menuRowBorder,
                            pressed && s.menuRowPressed,
                          ]}
                        >
                          <Text style={s.menuLabel}>{MESSAGE_ACTION_LABELS.quoteFragment}</Text>
                          <Ionicons
                            name="chatbox-ellipses-outline"
                            size={19}
                            color={colors.textSecondary}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        </Pressable>
      </ScrollView>
    </Modal>
  );
}

const useStyles = createThemedStyles((c, isDark) => ({
  backdrop: { backgroundColor: isDark ? "rgba(2, 6, 12, 0.78)" : "rgba(15, 23, 42, 0.5)" },
  content: { flexGrow: 1 },
  dismissArea: { flexGrow: 1, justifyContent: "center", paddingHorizontal: CONTENT_PADDING_X },
  column: { gap: 10, maxWidth: "100%" },
  colLeft: { alignItems: "flex-start" },
  colRight: { alignItems: "flex-end" },
  reactionsWrap: { maxWidth: "100%" },
  reactionsScroll: {
    flexGrow: 0,
    maxWidth: "100%",
    borderRadius: 26,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
    elevation: 8,
  },
  reactionsBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  reactionBtn: {
    alignItems: "center",
    justifyContent: "center",
  },
  moreBtn: { backgroundColor: c.tintStrong },
  pressed: { backgroundColor: c.tintStrong },
  preview: {
    maxWidth: "88%",
    minWidth: 120,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    gap: 3,
  },
  previewIn: {
    backgroundColor: c.incomingBubble,
    borderColor: c.incomingBubbleBorder,
    borderBottomLeftRadius: 5,
  },
  previewOut: {
    backgroundColor: c.outgoingBubble,
    borderColor: c.outgoingBubbleBorder,
    borderBottomRightRadius: 5,
  },
  previewSender: { fontSize: 13, fontWeight: "700", color: c.primary },
  previewText: { fontSize: 15, lineHeight: 21, color: c.text },
  previewTextOut: { color: c.outgoingText },
  previewTime: { alignSelf: "flex-end", fontSize: 11, color: c.textMuted },
  previewTimeOut: { color: c.outgoingTextMuted },
  menu: {
    width: 244,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
    elevation: 8,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  menuRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.rowSeparator },
  deleteDivider: {
    height: 7,
    backgroundColor: c.tintStrong,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.rowSeparator,
  },
  menuRowPressed: { backgroundColor: c.tintStrong },
  menuLabel: { fontSize: 15, fontWeight: "500", color: c.text },
}));
