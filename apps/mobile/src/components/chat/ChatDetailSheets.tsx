import {
  CHAT_QUICK_REACTIONS,
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  getMessageQuickReactions,
  isBotApiUser,
  isFeedbackTicketPostMessage,
  isPlushkinDm,
  isTopicMuted,
  type UserRole,
} from "@lsm/shared/client";
import { Alert, ScrollView, Text, View } from "react-native";
import { isConversationMuted } from "../../chatUtils";
import { ActionSheet, type ActionSheetItem, createThemedStyles, ModalSheet } from "../../ui";
import { MobileEmojiGlyph } from "../MobileEmojiGlyph";
import { MobileMessageContextMenu } from "./MobileMessageContextMenu";
import { MobilePartialQuoteModal } from "./MobilePartialQuoteModal";

interface ChatDetailSheetsProps {
  serverUrl: string;
  token?: string;
  conversation: ConversationSummaryDTO;
  activeTopic?: Pick<ConversationTopicDTO, "id" | "title" | "mutedUntil"> | null;
  currentUserId: string;
  currentUserRole?: UserRole;
  isThread: boolean;
  isFeedbackChannel?: boolean;
  canPost: boolean;
  /** Owner/admin/moderator or platform admin (Web `canModerateConv`). */
  canModerate: boolean;
  isAsModalSheet?: boolean;
  menuMessage: ChatMessageDTO | null;
  onCloseMenuMessage: () => void;
  overflowOpen: boolean;
  onCloseOverflow: () => void;
  attachOpen: boolean;
  onCloseAttach: () => void;
  reactionUsersTarget: ChatMessageDTO | null;
  onCloseReactionUsers: () => void;
  onReact: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageDTO, quoteText?: string) => void;
  onEdit: (msg: ChatMessageDTO) => void;
  onPin: (msg: ChatMessageDTO) => void;
  onForward: (msg: ChatMessageDTO) => void;
  onOpenReactionPicker: (msg: ChatMessageDTO) => void;
  onOpenThread: (msg: ChatMessageDTO) => void;
  onEnterSelect: (msg: ChatMessageDTO) => void;
  onDelete: (msgId: string) => void;
  onOpenSearch: () => void;
  onToggleConvPin: () => void;
  onOpenFolders: () => void;
  onToggleConvMute: () => void;
  onToggleTopicMute?: () => void;
  onOpenSharedMedia: () => void;
  onOpenCallHistory?: () => void;
  onOpenClean: () => void;
  onOpenMembers?: () => void;
  onOpenInfo: () => void;
  onOpenBots?: () => void;
  pendingJoinCount?: number;
  onPickMediaSource: (source: "gallery" | "camera" | "files" | "clipboard") => void;
  onOpenPollCreator: () => void;
  onOpenFormat?: () => void;
  quoteTarget: ChatMessageDTO | null;
  onSetQuoteTarget: (msg: ChatMessageDTO | null) => void;
}

export function ChatDetailSheets(p: ChatDetailSheetsProps) {
  const s = useStyles();
  const isGuest = p.currentUserRole === "guest";
  const isPlushkin = isPlushkinDm(p.conversation);
  const isMuted = isConversationMuted(p.conversation);
  const isActiveTopicMuted = isTopicMuted(p.activeTopic);

  const overflowItems: ActionSheetItem[] = [
    { label: "Поиск в чате", icon: "search-outline", onPress: p.onOpenSearch },
    ...(!p.isThread &&
    p.onOpenCallHistory &&
    (p.conversation.type === "dm" || p.conversation.type === "group") &&
    !isPlushkin &&
    !isBotApiUser(p.conversation.peerUser)
      ? [
          {
            label: "История звонков",
            icon: "call-outline" as const,
            onPress: p.onOpenCallHistory,
          },
        ]
      : []),
    ...(!p.isThread && p.activeTopic && p.onToggleTopicMute
      ? [
          {
            label: isActiveTopicMuted ? "Включить уведомления темы" : "Отключить уведомления темы",
            icon: (isActiveTopicMuted ? "notifications-outline" : "notifications-off-outline") as
              | "notifications-outline"
              | "notifications-off-outline",
            onPress: p.onToggleTopicMute,
          },
        ]
      : []),
    ...(!p.isThread
      ? [
          {
            label: p.conversation.isPinned ? "Открепить чат" : "Закрепить чат",
            icon: (p.conversation.isPinned ? "pin" : "pin-outline") as "pin" | "pin-outline",
            onPress: p.onToggleConvPin,
          },
          { label: "Папки", icon: "folder-outline" as const, onPress: p.onOpenFolders },
          {
            label: isMuted ? "Включить уведомления" : "Отключить уведомления",
            icon: (isMuted ? "notifications-outline" : "notifications-off-outline") as
              | "notifications-outline"
              | "notifications-off-outline",
            onPress: p.onToggleConvMute,
          },
          {
            label: "Медиа, файлы и ссылки",
            icon: "images-outline" as const,
            onPress: p.onOpenSharedMedia,
          },
        ]
      : []),
    ...(p.canModerate || p.conversation.type === "dm" || isPlushkin
      ? [
          {
            label: "Очистить сообщения",
            icon: "trash-outline" as const,
            onPress: p.onOpenClean,
          },
        ]
      : []),
    ...(p.onOpenBots && !p.isThread && p.conversation.type !== "dm" && !isGuest
      ? [{ label: "Боты", icon: "hardware-chip-outline" as const, onPress: p.onOpenBots }]
      : []),
    ...(p.onOpenMembers && !p.isThread && p.conversation.type !== "dm"
      ? [{ label: "Участники", icon: "people-outline" as const, onPress: p.onOpenMembers }]
      : []),
    {
      label: "Информация о чате",
      icon: "information-circle-outline",
      ...(p.pendingJoinCount ? { subtitle: `Заявок на вступление: ${p.pendingJoinCount}` } : {}),
      onPress: p.onOpenInfo,
    },
  ];

  const attachItems: ActionSheetItem[] = [
    {
      label: "Фото и видео",
      icon: "images-outline",
      onPress: () => p.onPickMediaSource("gallery"),
    },
    {
      label: "Камера",
      icon: "camera-outline",
      onPress: () => p.onPickMediaSource("camera"),
    },
    {
      label: "Файл или документ",
      icon: "document-outline",
      onPress: () => p.onPickMediaSource("files"),
    },
    {
      label: "Вставить фото из буфера",
      icon: "clipboard-outline",
      onPress: () => p.onPickMediaSource("clipboard"),
    },
    ...(!p.isThread && !isPlushkin && !isGuest
      ? [
          {
            label: "Создать опрос",
            icon: "stats-chart-outline" as const,
            onPress: p.onOpenPollCreator,
          },
        ]
      : []),
    ...(p.onOpenFormat
      ? [
          {
            label: "Форматирование (Aa) и Rich",
            icon: "text-outline" as const,
            onPress: p.onOpenFormat,
          },
        ]
      : []),
  ];

  return (
    <>
      <MobileMessageContextMenu
        message={p.menuMessage}
        serverUrl={p.serverUrl}
        token={p.token}
        currentUserId={p.currentUserId}
        canPost={p.canPost}
        canModerate={p.canModerate}
        isGuest={isGuest}
        isThread={p.isThread}
        conversationType={p.conversation.type}
        commentsEnabled={Boolean(p.conversation.commentsEnabled)}
        quickReactions={getMessageQuickReactions({
          isFeedbackPost: Boolean(
            p.isFeedbackChannel && p.menuMessage && isFeedbackTicketPostMessage(p.menuMessage),
          ),
          defaultReactions: CHAT_QUICK_REACTIONS,
        })}
        onClose={p.onCloseMenuMessage}
        onReact={p.onReact}
        onMoreReactions={p.onOpenReactionPicker}
        onReply={(m) => p.onReply(m)}
        onQuoteFragment={p.onSetQuoteTarget}
        onForward={p.onForward}
        onPin={p.onPin}
        onEdit={p.onEdit}
        onOpenThread={p.onOpenThread}
        onEnterSelect={p.onEnterSelect}
        onDelete={(msgId) => {
          Alert.alert("Удалить сообщение?", "Это действие нельзя отменить", [
            { text: "Отмена", style: "cancel" },
            { text: "Удалить", style: "destructive", onPress: () => p.onDelete(msgId) },
          ]);
        }}
      />

      <ActionSheet
        visible={p.overflowOpen}
        onClose={p.onCloseOverflow}
        title="Действия с чатом"
        items={overflowItems}
        asModal={p.isAsModalSheet}
      />

      <ActionSheet
        visible={p.attachOpen}
        onClose={p.onCloseAttach}
        title="Прикрепить"
        items={attachItems}
        asModal={p.isAsModalSheet}
      />

      <MobilePartialQuoteModal
        message={p.quoteTarget}
        canReply={p.canPost}
        onClose={() => p.onSetQuoteTarget(null)}
        onConfirm={(m, quoteText) => p.onReply(m, quoteText)}
      />

      <ModalSheet
        visible={Boolean(p.reactionUsersTarget)}
        onClose={p.onCloseReactionUsers}
        title="Реакции на сообщение"
        maxHeight="70%"
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.reactionsList}>
          {(p.reactionUsersTarget?.reactions ?? []).map((r) => (
            <View key={r.emoji} style={s.reactionGroup}>
              <View style={s.reactionHeaderRow}>
                <MobileEmojiGlyph emoji={r.emoji} size={20} serverUrl={p.serverUrl} animated />
                <Text style={s.reactionHeader}>· {r.count}</Text>
              </View>
              <Text style={s.reactionUsers}>{r.users.join(", ") || "Участники"}</Text>
            </View>
          ))}
        </ScrollView>
      </ModalSheet>
    </>
  );
}

const useStyles = createThemedStyles((c) => ({
  reactionsList: { gap: 10, paddingBottom: 16 },
  reactionGroup: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 4,
  },
  reactionHeaderRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  reactionHeader: { fontSize: 15, fontWeight: "700", color: c.text },
  reactionUsers: { fontSize: 13, color: c.textSecondary, lineHeight: 19 },
}));
