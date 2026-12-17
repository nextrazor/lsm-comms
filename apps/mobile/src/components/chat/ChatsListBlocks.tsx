import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type ChatFolderDTO,
  type ConversationSummaryDTO,
  type FeedbackProduct,
  formatTopicsCountLabel,
  type GlobalSearchMessageDTO,
  type PublicUser,
  type UpdateConversationPreferencesInput,
  type UserRole,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
import { Alert, Image, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatMobilePreview, isConversationMuted } from "../../chatUtils";
import { getConversationRowBadges } from "../../lib/mobileChatTelegramHelpers";
import {
  doesConversationMatchFolder,
  sortConversationsForList,
} from "../../screens/chatDetailHelpers";
import { formatShortDateTime, useAppTheme } from "../../theme";
import { ActionSheet, type ActionSheetItem, createThemedStyles } from "../../ui";
import { AssignFoldersModal } from "./AssignFoldersModal";
import { ChatFolderModal } from "./ChatFolderModal";
import { ComposeChatModals, type ComposeModalMode } from "./ComposeChatModals";
import { ExternalInviteModal } from "./ExternalInviteModal";

export type ChatsListItem =
  | { kind: "section"; id: string; title: string; count: number; canReorder?: boolean }
  | {
      kind: "conv";
      id: string;
      conv: ConversationSummaryDTO;
      pinnedIdx?: number;
      pinnedTotal?: number;
    };

export function groupAndFilterConversations(params: {
  conversations: ConversationSummaryDTO[];
  activeFolder: ChatFolderDTO | null;
  search: string;
  localPinOrder: string[] | null;
}): {
  pinnedConvs: ConversationSummaryDTO[];
  archivedConvs: ConversationSummaryDTO[];
  listItems: ChatsListItem[];
} {
  const { conversations, activeFolder, search, localPinOrder } = params;
  const q = search.trim().toLowerCase();
  const matches = (c: ConversationSummaryDTO) => {
    if (activeFolder && !doesConversationMatchFolder(c, activeFolder)) return false;
    if (!q) return true;
    const title = (c.title || c.peerUser?.displayName || "").toLowerCase();
    const last = (c.lastMessage?.content || "").toLowerCase();
    return title.includes(q) || last.includes(q);
  };

  const active = sortConversationsForList(conversations.filter((c) => !c.isArchived && matches(c)));
  const archivedConvs = sortConversationsForList(
    conversations.filter((c) => Boolean(c.isArchived) && matches(c)),
  );
  let pinnedConvs = active.filter((c) => c.isPinned);
  if (localPinOrder) {
    const idxMap = new Map(localPinOrder.map((id, i) => [id, i]));
    pinnedConvs = [...pinnedConvs].sort(
      (a, b) => (idxMap.get(a.id) ?? 9999) - (idxMap.get(b.id) ?? 9999),
    );
  }
  const regularConvs = active.filter((c) => !c.isPinned);
  const listItems: ChatsListItem[] = [];
  if (pinnedConvs.length > 0) {
    listItems.push({
      kind: "section",
      id: "__hdr_pinned__",
      title: "Закреплённые",
      count: pinnedConvs.length,
      canReorder: !q && pinnedConvs.length > 1,
    });
    pinnedConvs.forEach((conv, idx) => {
      listItems.push({
        kind: "conv",
        id: conv.id,
        conv,
        pinnedIdx: idx,
        pinnedTotal: pinnedConvs.length,
      });
    });
    if (regularConvs.length > 0) {
      listItems.push({
        kind: "section",
        id: "__hdr_chats__",
        title: "Все сообщения",
        count: regularConvs.length,
      });
    }
  }
  for (const conv of regularConvs) listItems.push({ kind: "conv", id: conv.id, conv });
  return { pinnedConvs, archivedConvs, listItems };
}

export function buildConversationSheetItems(params: {
  target: ConversationSummaryDTO | null;
  onTogglePinConversation: (conv: ConversationSummaryDTO) => Promise<void>;
  onAssignFolders: (conv: ConversationSummaryDTO) => void;
  onMarkConversationRead: (conversationId: string) => Promise<void>;
  onUpdatePreferences: (
    conversationId: string,
    prefs: UpdateConversationPreferencesInput,
  ) => Promise<void>;
  onLeaveConversation: (conversationId: string) => Promise<void>;
  onGroupVideoChat?: (conv: ConversationSummaryDTO, mode: "start" | "join") => void;
  onOpenTopics?: (conv: ConversationSummaryDTO) => void;
  onArchiveToggle?: (conv: ConversationSummaryDTO) => void;
}): ActionSheetItem[] {
  const { target } = params;
  if (!target) return [];
  const muted = isConversationMuted(target);
  const hasUnread = target.unreadCount > 0 || Boolean(target.markedUnread);
  const badges = getConversationRowBadges(target);
  const items: ActionSheetItem[] = [
    ...(target.type === "group" && params.onGroupVideoChat
      ? [
          {
            label: badges.liveCount !== null ? "Присоединиться к видеочату" : "Начать видеочат",
            icon: "videocam-outline" as const,
            tone: "accent" as const,
            onPress: () =>
              params.onGroupVideoChat?.(target, badges.liveCount !== null ? "join" : "start"),
          },
        ]
      : []),
    ...(target.type === "group" && target.topicsEnabled && params.onOpenTopics
      ? [
          {
            label: target.topicCount
              ? `Темы · ${formatTopicsCountLabel(target.topicCount)}`
              : "Темы",
            icon: "albums-outline" as const,
            onPress: () => params.onOpenTopics?.(target),
          },
        ]
      : []),
    {
      label: target.isPinned ? "Открепить" : "Закрепить сверху",
      icon: target.isPinned ? "pin-outline" : "pin",
      onPress: () => void params.onTogglePinConversation(target),
    },
    {
      label: "Настроить папки",
      icon: "folder-outline",
      onPress: () => params.onAssignFolders(target),
    },
    {
      label: hasUnread ? "Отметить прочитанным" : "Отметить непрочитанным",
      icon: hasUnread ? "checkmark-done-outline" : "mail-unread-outline",
      onPress: () =>
        void (hasUnread
          ? params.onMarkConversationRead(target.id)
          : params.onUpdatePreferences(target.id, { markedUnread: true })),
    },
    {
      label: muted ? "Включить уведомления" : "Отключить уведомления",
      icon: muted ? "notifications-outline" : "notifications-off-outline",
      onPress: () =>
        void params.onUpdatePreferences(target.id, {
          mutedUntil: muted ? null : "2099-12-31T23:59:59.000Z",
        }),
    },
    {
      label: target.isArchived ? "Убрать из архива" : "В архив",
      icon: "archive-outline",
      onPress: () => {
        if (params.onArchiveToggle) params.onArchiveToggle(target);
        else void params.onUpdatePreferences(target.id, { isArchived: !target.isArchived });
      },
    },
  ];
  if (target.type !== "dm" && target.myRole !== "owner") {
    items.push({
      label: "Покинуть чат",
      icon: "exit-outline",
      tone: "danger",
      onPress: () => void params.onLeaveConversation(target.id),
    });
  }
  return items;
}

export function ChatsArchiveAndSearchFooter({
  serverUrl,
  token,
  archivedConvs,
  showArchive,
  onToggleArchiveOpen,
  renderConv,
  searchQuery,
  hasAttachmentOnly = false,
  contactsSection,
  globalMessages,
  onPressGlobalMessage,
}: {
  serverUrl?: string;
  token?: string;
  archivedConvs: ConversationSummaryDTO[];
  showArchive: boolean;
  onToggleArchiveOpen: () => void;
  renderConv: (conv: ConversationSummaryDTO) => ReactNode;
  searchQuery: string;
  hasAttachmentOnly?: boolean;
  contactsSection?: ReactNode;
  globalMessages: GlobalSearchMessageDTO[];
  onPressGlobalMessage: (msg: GlobalSearchMessageDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const archivedUnread = archivedConvs.reduce(
    (acc, c) => acc + (c.unreadCount > 0 ? c.unreadCount : c.markedUnread ? 1 : 0),
    0,
  );

  return (
    <View>
      {!hasAttachmentOnly && archivedConvs.length > 0 ? (
        <View style={s.archiveBlock}>
          <Pressable onPress={onToggleArchiveOpen} style={s.archiveHeader}>
            <Ionicons name="archive-outline" size={16} color={colors.textSecondary} />
            <Text style={s.archiveTitle}>Архив ({archivedConvs.length})</Text>
            {archivedUnread > 0 ? (
              <View style={s.archiveBadge}>
                <Text style={s.archiveBadgeTxt}>{archivedUnread}</Text>
              </View>
            ) : null}
            <Ionicons
              name={showArchive ? "chevron-up" : "chevron-down"}
              size={16}
              color={colors.textMuted}
            />
          </Pressable>
          {showArchive ? archivedConvs.map((c) => renderConv(c)) : null}
        </View>
      ) : null}

      {contactsSection}

      {(searchQuery.trim().length >= 1 || hasAttachmentOnly) && globalMessages.length > 0 ? (
        <View style={s.globalSection}>
          <Text style={s.globalHdr}>
            {hasAttachmentOnly ? "С вложениями" : "Сообщения"} ({globalMessages.length})
          </Text>
          {globalMessages.map((m) => {
            const attCount = m.attachments?.length ?? 0;
            const firstAtt = m.attachments?.[0];
            const firstImg = m.attachments?.find((a) => a.kind === "image");
            const thumbUri =
              firstImg && serverUrl && token
                ? buildAuthAssetUrl(serverUrl, firstImg.url, token)
                : null;
            return (
              <Pressable key={m.id} onPress={() => onPressGlobalMessage(m)} style={s.globalCard}>
                {thumbUri ? (
                  <Image source={{ uri: thumbUri }} style={s.globalThumb} />
                ) : firstAtt ? (
                  <View style={s.globalThumbFallback}>
                    <Ionicons
                      name={
                        firstAtt.kind === "video"
                          ? "videocam-outline"
                          : firstAtt.kind === "audio"
                            ? "mic-outline"
                            : "document-text-outline"
                      }
                      size={20}
                      color={colors.primary}
                    />
                  </View>
                ) : null}
                <View style={s.globalMainCol}>
                  <View style={s.globalTop}>
                    <Text style={s.globalTitle} numberOfLines={1}>
                      {m.conversationTitle}
                    </Text>
                    <Text style={s.globalTime}>{formatShortDateTime(m.createdAt)}</Text>
                  </View>
                  <Text style={s.globalBody} numberOfLines={2}>
                    {m.senderName}: {formatMobilePreview(m.type, m.content, m.deletedAt)}
                  </Text>
                  {attCount > 0 ? (
                    <View style={s.globalAttRow}>
                      <Ionicons name="attach-outline" size={12} color={colors.accent} />
                      <Text style={s.globalAttTxt} numberOfLines={1}>
                        {attCount === 1
                          ? firstAtt?.fileName || "Вложение"
                          : `${firstAtt?.fileName || "Вложение"} (+${attCount - 1})`}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function ChatsUndoToast({
  toast,
  onUndo,
}: {
  toast: { label: string } | null;
  onUndo: () => void;
}) {
  const s = useStyles();
  if (!toast) return null;
  return (
    <View style={s.undoBar}>
      <Text style={s.undoTxt}>{toast.label}</Text>
      <Pressable onPress={onUndo} style={s.undoBtn}>
        <Text style={s.undoBtnTxt}>Отменить</Text>
      </Pressable>
    </View>
  );
}

export function ChatsModalsHost({
  serverUrl,
  token,
  users,
  conversations,
  folders,
  currentUserId,
  currentUserRole,
  composeMenuOpen,
  onCloseComposeMenu,
  composeModal,
  onOpenComposeModal,
  onCloseComposeModal,
  sheetTarget,
  sheetItems,
  onCloseSheet,
  folderModal,
  onOpenFolderModal,
  onCloseFolderModal,
  onFoldersChange,
  assignFoldersTarget,
  onCloseAssignFolders,
  externalInviteOpen,
  onOpenExternalInvite,
  onCloseExternalInvite,
  onCreateDm,
  onCreatedConversation,
}: {
  serverUrl: string;
  token: string;
  users: PublicUser[];
  conversations: ConversationSummaryDTO[];
  folders: ChatFolderDTO[];
  currentUserId: string;
  currentUserRole: UserRole;
  composeMenuOpen: boolean;
  onCloseComposeMenu: () => void;
  composeModal: { open: boolean; mode: ComposeModalMode };
  onOpenComposeModal: (mode: ComposeModalMode) => void;
  onCloseComposeModal: () => void;
  sheetTarget: ConversationSummaryDTO | null;
  sheetItems: ActionSheetItem[];
  onCloseSheet: () => void;
  folderModal: { open: boolean; folder: ChatFolderDTO | null };
  onOpenFolderModal: (folder: ChatFolderDTO | null) => void;
  onCloseFolderModal: () => void;
  onFoldersChange: (folders: ChatFolderDTO[], nextActiveId?: string | null) => void;
  assignFoldersTarget: ConversationSummaryDTO | null;
  onCloseAssignFolders: () => void;
  externalInviteOpen: boolean;
  onOpenExternalInvite: () => void;
  onCloseExternalInvite: () => void;
  onCreateDm: (userId: string) => Promise<void>;
  onCreatedConversation: (conv: ConversationSummaryDTO) => void;
}) {
  const isGuest = currentUserRole === "guest";
  const openFeedbackBot = (product: FeedbackProduct) => {
    void mobileApi
      .openFeedbackBotDm(serverUrl, token, product)
      .then((res) => onCreatedConversation(res.conversation))
      .catch((e) =>
        Alert.alert(
          "Обратная связь",
          e instanceof Error ? e.message : "Не удалось открыть чат с ботом обратной связи",
        ),
      );
  };
  const composeItems: ActionSheetItem[] = [
    {
      label: "Личный чат",
      icon: "person-outline",
      onPress: () => onOpenComposeModal("dm"),
    },
    ...(!isGuest
      ? [
          {
            label: "Новая группа",
            icon: "people-outline" as const,
            onPress: () => onOpenComposeModal("group"),
          },
          {
            label: "Новый канал",
            icon: "megaphone-outline" as const,
            onPress: () => onOpenComposeModal("channel"),
          },
          {
            label: "Пригласить внешнего (1-на-1)",
            icon: "link-outline" as const,
            onPress: onOpenExternalInvite,
          },
          {
            label: "Обратная связь · LSM.AI",
            icon: "chatbox-ellipses-outline" as const,
            onPress: () => openFeedbackBot("lsm_ai"),
          },
          {
            label: "Обратная связь · Comms",
            icon: "chatbox-ellipses-outline" as const,
            onPress: () => openFeedbackBot("comms"),
          },
        ]
      : []),
    {
      label: "Публичные каналы",
      icon: "compass-outline",
      onPress: () => onOpenComposeModal("discover"),
    },
  ];

  return (
    <>
      <ActionSheet
        visible={composeMenuOpen}
        onClose={onCloseComposeMenu}
        title="Создать или открыть"
        items={composeItems}
        asModal
      />

      <ActionSheet
        visible={Boolean(sheetTarget)}
        onClose={onCloseSheet}
        title={sheetTarget?.title || sheetTarget?.peerUser?.displayName || "Чат"}
        items={sheetItems}
        asModal
      />

      <ComposeChatModals
        visible={composeModal.open}
        initialMode={composeModal.mode}
        serverUrl={serverUrl}
        token={token}
        users={users}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        onClose={onCloseComposeModal}
        onCreateDm={onCreateDm}
        onCreatedConversation={onCreatedConversation}
        onOpenExternalInvite={onOpenExternalInvite}
      />

      <ChatFolderModal
        visible={folderModal.open}
        serverUrl={serverUrl}
        token={token}
        folder={folderModal.folder}
        conversations={conversations}
        currentUserRole={currentUserRole}
        onClose={onCloseFolderModal}
        onSaved={onFoldersChange}
      />

      <AssignFoldersModal
        visible={Boolean(assignFoldersTarget)}
        serverUrl={serverUrl}
        token={token}
        conversation={assignFoldersTarget}
        folders={folders}
        onClose={onCloseAssignFolders}
        onSaved={(next) => onFoldersChange(next)}
        onCreateFolder={() => onOpenFolderModal(null)}
      />

      <ExternalInviteModal
        visible={externalInviteOpen}
        serverUrl={serverUrl}
        token={token}
        onClose={onCloseExternalInvite}
      />
    </>
  );
}

const useStyles = createThemedStyles((c) => ({
  archiveBlock: { borderTopWidth: 1, borderTopColor: c.surfaceBorder, marginTop: 6 },
  archiveHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: c.surfaceSubtle,
  },
  archiveTitle: { flex: 1, fontSize: 13, fontWeight: "700", color: c.textSecondary },
  archiveBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    backgroundColor: c.textMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  archiveBadgeTxt: { fontSize: 11, fontWeight: "700", color: "#ffffff" },
  globalSection: { padding: 12, gap: 8 },
  globalHdr: { fontSize: 12, fontWeight: "700", color: c.textMuted, textTransform: "uppercase" },
  globalCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 10,
  },
  globalThumb: { width: 44, height: 44, borderRadius: 10, backgroundColor: c.surfaceAlt },
  globalThumbFallback: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  globalMainCol: { flex: 1, minWidth: 0, gap: 3 },
  globalTop: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  globalTitle: { flex: 1, fontSize: 13, fontWeight: "700", color: c.primary },
  globalTime: { fontSize: 11, color: c.textMuted },
  globalBody: { fontSize: 13, color: c.textSecondary },
  globalAttRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    marginTop: 2,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: c.accentSoft,
  },
  globalAttTxt: { fontSize: 11, fontWeight: "600", color: c.accent, maxWidth: 240 },
  undoBar: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.surfaceBorderStrong,
  },
  undoTxt: { fontSize: 13, fontWeight: "600", color: c.text },
  undoBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  undoBtnTxt: { fontSize: 13, fontWeight: "700", color: c.primary },
}));
