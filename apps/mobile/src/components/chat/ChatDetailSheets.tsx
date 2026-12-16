import {
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  isPlushkinDm,
  type UserRole,
} from "@lsm/shared/client";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { isConversationMuted } from "../../chatUtils";
import { ActionSheet, type ActionSheetItem, createThemedStyles, ModalSheet } from "../../ui";
import { MobileMessageContextMenu } from "./MobileMessageContextMenu";
import { MobilePartialQuoteModal } from "./MobilePartialQuoteModal";

interface ChatDetailSheetsProps {
  conversation: ConversationSummaryDTO;
  currentUserId: string;
  currentUserRole?: UserRole;
  isThread: boolean;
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
  onOpenSharedMedia: () => void;
  onOpenClean: () => void;
  onOpenInfo: () => void;
  onOpenBots?: () => void;
  pendingJoinCount?: number;
  onPickMediaSource: (source: "gallery" | "camera" | "files") => void;
  onOpenPollCreator: () => void;
}

export function ChatDetailSheets(p: ChatDetailSheetsProps) {
  const s = useStyles();
  const [quoteTarget, setQuoteTarget] = useState<ChatMessageDTO | null>(null);
  const isGuest = p.currentUserRole === "guest";
  const isPlushkin = isPlushkinDm(p.conversation);
  const isMuted = isConversationMuted(p.conversation);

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
      <MobileMessageContextMenu
        message={p.menuMessage}
        currentUserId={p.currentUserId}
        canPost={p.canPost}
        canModerate={p.canModerate}
        isGuest={isGuest}
        isThread={p.isThread}
        conversationType={p.conversation.type}
        commentsEnabled={Boolean(p.conversation.commentsEnabled)}
        onClose={p.onCloseMenuMessage}
        onReact={p.onReact}
        onMoreReactions={p.onOpenReactionPicker}
        onReply={(m) => p.onReply(m)}
        onQuoteFragment={setQuoteTarget}
        onForward={p.onForward}
        onPin={p.onPin}
        onEdit={p.onEdit}
        onOpenThread={p.onOpenThread}
        onEnterSelect={p.onEnterSelect}
        onDelete={p.onDelete}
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
        message={quoteTarget}
        onClose={() => setQuoteTarget(null)}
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
