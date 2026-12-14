import {
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  isPlushkinBotConversation,
  type UserRole,
} from "@lsm/shared/client";
import { ScrollView, Text, View } from "react-native";
import { isConversationMuted } from "../../chatUtils";
import {
  ActionSheet,
  type ActionSheetItem,
  copyText,
  createThemedStyles,
  ModalSheet,
} from "../../ui";

interface ChatDetailSheetsProps {
  conversation: ConversationSummaryDTO;
  currentUserId: string;
  currentUserRole?: UserRole;
  isThread: boolean;
  canPost: boolean;
  canAdmin: boolean;
  isAsModalSheet?: boolean;
  menuMessage: ChatMessageDTO | null;
  onCloseMenuMessage: () => void;
  overflowOpen: boolean;
  onCloseOverflow: () => void;
  attachOpen: boolean;
  onCloseAttach: () => void;
  reactionUsersTarget: ChatMessageDTO | null;
  onCloseReactionUsers: () => void;
  onReply: (msg: ChatMessageDTO) => void;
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
  onOpenSharedMedia: () => void;
  onOpenClean: () => void;
  onOpenInfo: () => void;
  onPickMediaSource: (source: "gallery" | "camera" | "files") => void;
  onOpenPollCreator: () => void;
}

export function ChatDetailSheets(p: ChatDetailSheetsProps) {
  const s = useStyles();
  const isGuest = p.currentUserRole === "guest";
  const isPlushkin = isPlushkinBotConversation(p.conversation);
  const isMuted = isConversationMuted(p.conversation);

  const msgItems: ActionSheetItem[] = p.menuMessage
    ? (() => {
        const m = p.menuMessage;
        const isMine = m.senderId === p.currentUserId;
        const isDeleted = Boolean(m.deletedAt);
        const list: ActionSheetItem[] = [];
        if (!isDeleted && p.canPost) {
          list.push({
            label: "Ответить",
            icon: "return-down-back-outline",
            onPress: () => p.onReply(m),
          });
        }
        if (!isDeleted && !isGuest) {
          list.push({
            label: "Реакция",
            icon: "happy-outline",
            onPress: () => p.onOpenReactionPicker(m),
          });
        }
        if (!isDeleted && m.content) {
          list.push({
            label: "Копировать текст",
            icon: "copy-outline",
            onPress: () => void copyText(m.content),
          });
        }
        if (!isDeleted && isMine && m.type === "text") {
          list.push({
            label: "Редактировать",
            icon: "create-outline",
            onPress: () => p.onEdit(m),
          });
        }
        if (!isDeleted && !p.isThread) {
          list.push({
            label: m.pinnedAt || m.personalPinnedAt ? "Управление закрепом" : "Закрепить",
            icon: "pin-outline",
            onPress: () => p.onPin(m),
          });
        }
        if (!isDeleted && !isGuest) {
          list.push({
            label: "Переслать",
            icon: "arrow-redo-outline",
            onPress: () => p.onForward(m),
          });
        }
        if (!isDeleted && !p.isThread && p.conversation.type === "channel") {
          list.push({
            label: "Обсуждение",
            icon: "chatbubble-outline",
            onPress: () => p.onOpenThread(m),
          });
        }
        if (!isDeleted) {
          list.push({
            label: "Выбрать сообщения",
            icon: "checkmark-done-outline",
            onPress: () => p.onEnterSelect(m),
          });
        }
        if (!isDeleted && (isMine || p.canAdmin)) {
          list.push({
            label: "Удалить",
            icon: "trash-outline",
            tone: "danger",
            onPress: () => p.onDelete(m.id),
          });
        }
        return list;
      })()
    : [];

  const overflowItems: ActionSheetItem[] = [
    { label: "Поиск в чате", icon: "search-outline", onPress: p.onOpenSearch },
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
            icon: (isMuted ? "volume-high-outline" : "volume-mute-outline") as
              | "volume-high-outline"
              | "volume-mute-outline",
            onPress: p.onToggleConvMute,
          },
          {
            label: "Медиа, файлы и ссылки",
            icon: "images-outline" as const,
            onPress: p.onOpenSharedMedia,
          },
        ]
      : []),
    ...(p.canAdmin || p.conversation.type === "dm" || isPlushkin
      ? [
          {
            label: "Очистить сообщения",
            icon: "trash-outline" as const,
            onPress: p.onOpenClean,
          },
        ]
      : []),
    {
      label: "Информация о чате",
      icon: "information-circle-outline",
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
    ...(!p.isThread && !isPlushkin && !isGuest
      ? [
          {
            label: "Создать опрос",
            icon: "stats-chart-outline" as const,
            onPress: p.onOpenPollCreator,
          },
        ]
      : []),
  ];

  return (
    <>
      <ActionSheet
        visible={Boolean(p.menuMessage)}
        onClose={p.onCloseMenuMessage}
        title="Сообщение"
        items={msgItems}
        asModal={p.isAsModalSheet}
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

      <ModalSheet
        visible={Boolean(p.reactionUsersTarget)}
        onClose={p.onCloseReactionUsers}
        title="Реакции на сообщение"
        maxHeight="70%"
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.reactionsList}>
          {(p.reactionUsersTarget?.reactions ?? []).map((r) => (
            <View key={r.emoji} style={s.reactionGroup}>
              <Text style={s.reactionHeader}>
                {r.emoji} · {r.count}
              </Text>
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
  reactionHeader: { fontSize: 16, fontWeight: "700", color: c.text },
  reactionUsers: { fontSize: 13, color: c.textSecondary, lineHeight: 19 },
}));
