import { Ionicons } from "@expo/vector-icons";
import type {
  ChatFolderDTO,
  ConversationSummaryDTO,
  GlobalSearchMessageDTO,
  PublicUser,
  UpdateConversationPreferencesInput,
  UserRole,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { mobileApi } from "../api";
import { getChatDraftsSnapshot, isConversationMuted, subscribeChatDrafts } from "../chatUtils";
import { ConversationRow } from "../components/ConversationRow";
import { ChatFoldersBar } from "../components/chat/ChatFoldersBar";
import {
  buildConversationSheetItems,
  ChatsArchiveAndSearchFooter,
  ChatsModalsHost,
  ChatsUndoToast,
  groupAndFilterConversations,
} from "../components/chat/ChatsListBlocks";
import { ChatsSearchContactsSection } from "../components/chat/ChatsSearchContactsSection";
import type { ComposeModalMode } from "../components/chat/ComposeChatModals";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
import {
  getMobileQuickSearchContacts,
  shouldShowChatsListEmptyState,
} from "../lib/chatSearchHelpers";
import { useAllPresences } from "../realtimeStores";
import { useAppTheme } from "../theme";
import {
  ChatListSkeleton,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  PERF_FLATLIST_PROPS,
  SearchBar,
} from "../ui";

interface ChatsScreenProps {
  serverUrl: string;
  token: string;
  conversations: ConversationSummaryDTO[];
  folders: ChatFolderDTO[];
  users: PublicUser[];
  currentUserId: string;
  currentUserName?: string;
  currentUserRole: UserRole;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectConversation: (conv: ConversationSummaryDTO, jumpMessageId?: string) => void;
  onCreateDm: (userId: string) => Promise<void>;
  onCreateGroup: (title: string, memberIds: string[]) => Promise<void>;
  onChannelJoinedOrCreated: (conv: ConversationSummaryDTO) => void;
  onTogglePinConversation: (conv: ConversationSummaryDTO) => Promise<void>;
  onUpdatePreferences: (
    conversationId: string,
    prefs: UpdateConversationPreferencesInput,
  ) => Promise<void>;
  onMarkConversationRead: (conversationId: string) => Promise<void>;
  onLeaveConversation: (conversationId: string) => Promise<void>;
  onFoldersUpdated?: (folders: ChatFolderDTO[]) => void;
  onOpenCommandPalette?: () => void;
  onOpenExternalInvite?: () => void;
  onGroupVideoChat?: (conversationId: string, mode: "start" | "join") => void;
}

export function ChatsScreen({
  serverUrl,
  token,
  conversations,
  folders: propFolders,
  users,
  currentUserId,
  currentUserName,
  currentUserRole,
  refreshing,
  onRefresh,
  onSelectConversation,
  onCreateDm,
  onChannelJoinedOrCreated,
  onTogglePinConversation,
  onUpdatePreferences,
  onMarkConversationRead,
  onLeaveConversation,
  onFoldersUpdated,
  onOpenExternalInvite,
  onGroupVideoChat,
}: ChatsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isGuest = currentUserRole === "guest";
  const allPresences = useAllPresences();
  const drafts = useSyncExternalStore(subscribeChatDrafts, getChatDraftsSnapshot);

  const [localFolders, setLocalFolders] = useState<ChatFolderDTO[]>(propFolders);
  useEffect(() => {
    setLocalFolders(propFolders);
  }, [propFolders]);

  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [hasAttachmentOnly, setHasAttachmentOnly] = useState(false);
  const [globalMessages, setGlobalMessages] = useState<GlobalSearchMessageDTO[]>([]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [localPinOrder, setLocalPinOrder] = useState<string[] | null>(null);
  const [composeModal, setComposeModal] = useState<{ open: boolean; mode: ComposeModalMode }>({
    open: false,
    mode: "dm",
  });
  const [composeMenuOpen, setComposeMenuOpen] = useState(false);
  const [folderModal, setFolderModal] = useState<{
    open: boolean;
    folder: ChatFolderDTO | null;
  }>({ open: false, folder: null });
  const [assignFoldersTarget, setAssignFoldersTarget] = useState<ConversationSummaryDTO | null>(
    null,
  );
  const [externalInviteOpen, setExternalInviteOpen] = useState(false);
  const [sheetTarget, setSheetTarget] = useState<ConversationSummaryDTO | null>(null);
  const [undoToast, setUndoToast] = useState<{
    label: string;
    undo: () => Promise<void>;
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [startingContactId, setStartingContactId] = useState<string | null>(null);

  useEffect(() => {
    const q = search.trim();
    if (q.length < 1 && !hasAttachmentOnly) {
      setGlobalMessages([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void mobileApi
        .searchGlobalMessages(serverUrl, token, {
          q: q || undefined,
          hasAttachment: hasAttachmentOnly || undefined,
          limit: 25,
          signal: ctrl.signal,
        })
        .then((res) => setGlobalMessages(res.messages))
        .catch(() => {
          if (!ctrl.signal.aborted) setGlobalMessages([]);
        });
    }, 240);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [hasAttachmentOnly, search, serverUrl, token]);

  useEffect(() => {
    if (!undoToast) return;
    const t = setTimeout(() => setUndoToast(null), 4000);
    return () => clearTimeout(t);
  }, [undoToast]);

  const activeFolder = useMemo(
    () => localFolders.find((f) => f.id === activeFolderId) ?? null,
    [activeFolderId, localFolders],
  );

  const handleFoldersChange = useCallback(
    (next: ChatFolderDTO[], nextActiveId?: string | null) => {
      setLocalFolders(next);
      onFoldersUpdated?.(next);
      if (nextActiveId !== undefined) setActiveFolderId(nextActiveId);
    },
    [onFoldersUpdated],
  );

  const { pinnedConvs, archivedConvs, listItems } = useMemo(
    () =>
      groupAndFilterConversations({
        conversations,
        activeFolder,
        search,
        localPinOrder,
      }),
    [activeFolder, conversations, localPinOrder, search],
  );

  const matchedConversations = useMemo(
    () => [...listItems.flatMap((it) => (it.kind === "conv" ? [it.conv] : [])), ...archivedConvs],
    [archivedConvs, listItems],
  );
  const quickSearchContacts = useMemo(
    () =>
      getMobileQuickSearchContacts({
        users,
        query: search,
        currentUserId,
        matchedConversations,
        isGuest,
        hasAttachmentOnly,
      }),
    [currentUserId, hasAttachmentOnly, isGuest, matchedConversations, search, users],
  );
  const handleStartDmFromSearch = useCallback(
    async (userId: string) => {
      if (startingContactId) return;
      setStartingContactId(userId);
      setErr(null);
      try {
        await onCreateDm(userId);
        setSearch("");
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Не удалось открыть личный чат");
      } finally {
        setStartingContactId(null);
      }
    },
    [onCreateDm, startingContactId],
  );

  const movePinned = async (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= pinnedConvs.length) return;
    const ids = pinnedConvs.map((c) => c.id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(nextIdx, 0, moved);
    setLocalPinOrder(ids);
    try {
      await mobileApi.reorderPinnedConversations(serverUrl, token, ids);
      onRefresh();
    } catch (e) {
      setLocalPinOrder(null);
      setErr(e instanceof Error ? e.message : "Не удалось изменить порядок");
    }
  };

  const runSwipeWithUndo = useCallback(
    async (label: string, exec: () => Promise<void>, undo: () => Promise<void>) => {
      try {
        await exec();
        setUndoToast({ label, undo });
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Не удалось выполнить действие");
      }
    },
    [],
  );

  const convById = useMemo(() => new Map(conversations.map((c) => [c.id, c])), [conversations]);
  const showArchive = Boolean(search.trim()) || archiveOpen;

  useBackHandler(
    () => {
      if (reorderMode) {
        setReorderMode(false);
        return true;
      }
      if (search.trim().length > 0) {
        setSearch("");
        return true;
      }
      if (archiveOpen) {
        setArchiveOpen(false);
        return true;
      }
      if (activeFolderId !== null) {
        setActiveFolderId(null);
        return true;
      }
      return false;
    },
    {
      enabled: reorderMode || search.trim().length > 0 || archiveOpen || activeFolderId !== null,
      priority: BackPriority.SCREEN_MODE,
    },
  );

  const renderConv = (conv: ConversationSummaryDTO, pinnedIdx?: number, pinnedTotal?: number) => {
    const peerId = conv.peerUserId ?? conv.peerUser?.id;
    const muted = isConversationMuted(conv);
    const hasUnread = conv.unreadCount > 0 || Boolean(conv.markedUnread);
    return (
      <ConversationRow
        key={conv.id}
        serverUrl={serverUrl}
        item={conv}
        currentUserId={currentUserId}
        currentUserName={currentUserName}
        presenceStatus={peerId ? allPresences[peerId]?.status : undefined}
        draftText={drafts[conv.id]}
        reorderMode={reorderMode}
        canMoveUp={typeof pinnedIdx === "number" && pinnedIdx > 0}
        canMoveDown={
          typeof pinnedIdx === "number" &&
          typeof pinnedTotal === "number" &&
          pinnedIdx < pinnedTotal - 1
        }
        onPress={() => onSelectConversation(conv)}
        onLongPress={() => setSheetTarget(conv)}
        onTogglePin={() => {
          void runSwipeWithUndo(
            conv.isPinned ? "Чат откреплён" : "Чат закреплён",
            () => onTogglePinConversation(conv),
            () => onTogglePinConversation({ ...conv, isPinned: !conv.isPinned }),
          );
        }}
        onToggleRead={() => {
          void (hasUnread
            ? onMarkConversationRead(conv.id)
            : onUpdatePreferences(conv.id, { markedUnread: true }));
        }}
        onToggleMute={() => {
          const prevMuted = conv.mutedUntil ?? null;
          const nextMuted = muted ? null : "2099-12-31T23:59:59.000Z";
          void runSwipeWithUndo(
            muted ? "Уведомления включены" : "Уведомления отключены",
            () => onUpdatePreferences(conv.id, { mutedUntil: nextMuted }),
            () => onUpdatePreferences(conv.id, { mutedUntil: prevMuted }),
          );
        }}
        onToggleArchive={() => {
          const nextArch = !conv.isArchived;
          void runSwipeWithUndo(
            nextArch ? "Чат убран в архив" : "Чат возвращён из архива",
            () => onUpdatePreferences(conv.id, { isArchived: nextArch }),
            () => onUpdatePreferences(conv.id, { isArchived: !nextArch }),
          );
        }}
        onMoveUp={() => {
          if (typeof pinnedIdx === "number") void movePinned(pinnedIdx, -1);
        }}
        onMoveDown={() => {
          if (typeof pinnedIdx === "number") void movePinned(pinnedIdx, 1);
        }}
      />
    );
  };

  const sheetItems = useMemo(
    () =>
      buildConversationSheetItems({
        target: sheetTarget,
        onTogglePinConversation,
        onAssignFolders: setAssignFoldersTarget,
        onMarkConversationRead,
        onUpdatePreferences,
        onLeaveConversation,
        onGroupVideoChat:
          !isGuest && onGroupVideoChat
            ? (conv, mode) => onGroupVideoChat(conv.id, mode)
            : undefined,
        onOpenTopics: (conv) => onSelectConversation(conv),
        onArchiveToggle: (conv) => {
          const nextArch = !conv.isArchived;
          void runSwipeWithUndo(
            nextArch ? "Чат убран в архив" : "Чат возвращён из архива",
            () => onUpdatePreferences(conv.id, { isArchived: nextArch }),
            () => onUpdatePreferences(conv.id, { isArchived: !nextArch }),
          );
        },
      }),
    [
      isGuest,
      onGroupVideoChat,
      onSelectConversation,
      onLeaveConversation,
      onMarkConversationRead,
      onTogglePinConversation,
      onUpdatePreferences,
      runSwipeWithUndo,
      sheetTarget,
    ],
  );

  return (
    <View style={s.root}>
      <View style={s.topBar}>
        <View style={s.searchWrap}>
          <SearchBar
            value={search}
            onChangeText={setSearch}
            placeholder={
              hasAttachmentOnly
                ? "Поиск сообщений с вложениями..."
                : isGuest
                  ? "Поиск чатов и сообщений..."
                  : "Поиск чатов, контактов и сообщений..."
            }
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Только сообщения с вложениями"
          accessibilityState={{ selected: hasAttachmentOnly }}
          onPress={() => setHasAttachmentOnly((v) => !v)}
          style={[s.attFilterBtn, hasAttachmentOnly && s.attFilterBtnActive]}
        >
          <Ionicons
            name="attach-outline"
            size={18}
            color={hasAttachmentOnly ? colors.accent : colors.textSecondary}
          />
        </Pressable>
      </View>

      <ChatFoldersBar
        folders={localFolders}
        conversations={conversations}
        activeFolderId={activeFolderId}
        onSelectFolder={(fid) => {
          setActiveFolderId(fid);
          setReorderMode(false);
        }}
        onCreateFolder={() => setFolderModal({ open: true, folder: null })}
        onEditFolder={(folder) => setFolderModal({ open: true, folder })}
      />

      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={hasAttachmentOnly ? [] : listItems}
        keyExtractor={(it) => it.id}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={
          refreshing && conversations.length === 0 ? (
            <ChatListSkeleton />
          ) : shouldShowChatsListEmptyState({
              hasAttachmentOnly,
              archivedCount: archivedConvs.length,
              globalMessagesCount: globalMessages.length,
              quickSearchContactsCount: quickSearchContacts.length,
            }) ? (
            activeFolder && !hasAttachmentOnly ? (
              <EmptyState
                icon="folder-open-outline"
                title={`В папке «${activeFolder.name}» пока пусто`}
                description="Добавьте нужные чаты или включите авто-фильтры по типу беседы."
                actionLabel="Добавить чаты в папку"
                onAction={() => setFolderModal({ open: true, folder: activeFolder })}
              />
            ) : (
              <EmptyState
                icon={hasAttachmentOnly ? "attach-outline" : "chatbubbles-outline"}
                title={search.trim() || hasAttachmentOnly ? "Ничего не найдено" : "Пока нет чатов"}
                description={
                  hasAttachmentOnly
                    ? "Сообщений с вложениями по этому запросу не найдено."
                    : search.trim()
                      ? "Попробуйте другой запрос."
                      : "Начните личный диалог, группу или канал."
                }
                actionLabel={
                  search.trim() || hasAttachmentOnly || isGuest ? undefined : "Новый чат"
                }
                onAction={
                  search.trim() || hasAttachmentOnly || isGuest
                    ? undefined
                    : () => setComposeMenuOpen(true)
                }
              />
            )
          ) : null
        }
        renderItem={({ item }) =>
          item.kind === "section" ? (
            <View style={s.sectionHdr}>
              <Text style={s.sectionTitle}>
                {item.title} ({item.count})
              </Text>
              {item.canReorder ? (
                <Pressable onPress={() => setReorderMode((v) => !v)} style={s.reorderToggle}>
                  <Text style={s.reorderToggleTxt}>{reorderMode ? "Готово" : "Порядок"}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            renderConv(item.conv, item.pinnedIdx, item.pinnedTotal)
          )
        }
        ListFooterComponent={
          <ChatsArchiveAndSearchFooter
            serverUrl={serverUrl}
            token={token}
            archivedConvs={archivedConvs}
            showArchive={showArchive}
            onToggleArchiveOpen={() => setArchiveOpen((v) => !v)}
            renderConv={(c) => renderConv(c)}
            searchQuery={search}
            hasAttachmentOnly={hasAttachmentOnly}
            contactsSection={
              <ChatsSearchContactsSection
                serverUrl={serverUrl}
                contacts={quickSearchContacts}
                noChatsFound={listItems.length === 0 && archivedConvs.length === 0}
                busyUserId={startingContactId}
                onStartDm={(uid) => void handleStartDmFromSearch(uid)}
              />
            }
            globalMessages={globalMessages}
            onPressGlobalMessage={(m) => {
              const parentConv = convById.get(m.conversationId);
              if (parentConv) onSelectConversation(parentConv, m.id);
            }}
          />
        }
      />

      <ChatsUndoToast
        toast={undoToast}
        onUndo={() => {
          const fn = undoToast?.undo;
          setUndoToast(null);
          if (fn) void fn();
        }}
      />

      <ChatsModalsHost
        serverUrl={serverUrl}
        token={token}
        users={users}
        conversations={conversations}
        folders={localFolders}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        composeMenuOpen={composeMenuOpen}
        onCloseComposeMenu={() => setComposeMenuOpen(false)}
        composeModal={composeModal}
        onOpenComposeModal={(mode) => setComposeModal({ open: true, mode })}
        onCloseComposeModal={() => setComposeModal((p) => ({ ...p, open: false }))}
        sheetTarget={sheetTarget}
        sheetItems={sheetItems}
        onCloseSheet={() => setSheetTarget(null)}
        folderModal={folderModal}
        onOpenFolderModal={(folder) => setFolderModal({ open: true, folder })}
        onCloseFolderModal={() => setFolderModal({ open: false, folder: null })}
        onFoldersChange={handleFoldersChange}
        assignFoldersTarget={assignFoldersTarget}
        onCloseAssignFolders={() => setAssignFoldersTarget(null)}
        externalInviteOpen={externalInviteOpen}
        onOpenExternalInvite={() =>
          onOpenExternalInvite ? onOpenExternalInvite() : setExternalInviteOpen(true)
        }
        onCloseExternalInvite={() => setExternalInviteOpen(false)}
        onCreateDm={onCreateDm}
        onCreatedConversation={onChannelJoinedOrCreated}
      />
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  root: { flex: 1, backgroundColor: c.bg },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
  },
  searchWrap: { flex: 1 },
  attFilterBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  attFilterBtnActive: {
    backgroundColor: c.accentSoft,
    borderColor: c.accent,
  },
  sectionHdr: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: c.surfaceSubtle,
  },
  sectionTitle: { fontSize: 12, fontWeight: "700", color: c.textMuted, textTransform: "uppercase" },
  reorderToggle: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  reorderToggleTxt: { fontSize: 12, fontWeight: "700", color: c.primary },
}));
