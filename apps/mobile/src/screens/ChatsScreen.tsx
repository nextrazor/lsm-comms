import { Ionicons } from "@expo/vector-icons";
import type {
  ChatFolderDTO,
  ConversationSummaryDTO,
  GlobalSearchMessageDTO,
  PublicUser,
  UpdateConversationPreferencesInput,
  UserRole,
} from "@lsm/shared/client";
import {
  type ComponentProps,
  type ComponentType,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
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
import type { ComposeModalMode } from "../components/chat/ComposeChatModals";
import { MobilePlushkinLauncherBtn } from "../components/MobilePlushkinExtras";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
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

const PlushkinLauncherCompat: ComponentType<
  ComponentProps<typeof MobilePlushkinLauncherBtn> & { canUseAi?: boolean }
> = MobilePlushkinLauncherBtn;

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
  onOpenCommandPalette,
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

  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setGlobalMessages([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void mobileApi
        .searchGlobalMessages(serverUrl, token, { q, limit: 20, signal: ctrl.signal })
        .then((res) => setGlobalMessages(res.messages))
        .catch(() => {
          if (!ctrl.signal.aborted) setGlobalMessages([]);
        });
    }, 260);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [search, serverUrl, token]);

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

  const runSwipeWithUndo = async (
    label: string,
    exec: () => Promise<void>,
    undo: () => Promise<void>,
  ) => {
    try {
      await exec();
      setUndoToast({ label, undo });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось выполнить действие");
    }
  };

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
      }),
    [
      isGuest,
      onGroupVideoChat,
      onSelectConversation,
      onLeaveConversation,
      onMarkConversationRead,
      onTogglePinConversation,
      onUpdatePreferences,
      sheetTarget,
    ],
  );

  return (
    <View style={s.root}>
      <View style={s.topBar}>
        <View style={s.searchWrap}>
          <SearchBar value={search} onChangeText={setSearch} placeholder="Поиск чатов..." />
        </View>
        {!isGuest ? (
          <PlushkinLauncherCompat
            serverUrl={serverUrl}
            token={token}
            canUseAi
            onOpened={(conv) => onSelectConversation(conv)}
            onError={setErr}
          />
        ) : null}
        {onOpenCommandPalette ? (
          <Pressable onPress={onOpenCommandPalette} style={s.topIconBtn}>
            <Ionicons name="terminal-outline" size={18} color={colors.text} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Создать чат"
          onPress={() => setComposeMenuOpen(true)}
          style={[s.topIconBtn, { backgroundColor: colors.primary }]}
        >
          <Ionicons name="create-outline" size={19} color="#ffffff" />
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
        data={listItems}
        keyExtractor={(it) => it.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={
          refreshing && conversations.length === 0 ? (
            <ChatListSkeleton />
          ) : archivedConvs.length === 0 && globalMessages.length === 0 ? (
            activeFolder ? (
              <EmptyState
                icon="folder-open-outline"
                title={`В папке «${activeFolder.name}» пока пусто`}
                description="Добавьте нужные чаты или включите авто-фильтры по типу беседы."
                actionLabel="Добавить чаты в папку"
                onAction={() => setFolderModal({ open: true, folder: activeFolder })}
              />
            ) : (
              <EmptyState
                icon="chatbubbles-outline"
                title={search.trim() ? "Ничего не найдено" : "Пока нет чатов"}
                description={
                  search.trim()
                    ? "Попробуйте другой запрос."
                    : "Начните личный диалог, группу или канал."
                }
                actionLabel={search.trim() ? undefined : "Новый чат"}
                onAction={
                  search.trim() ? undefined : () => setComposeModal({ open: true, mode: "dm" })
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
            archivedConvs={archivedConvs}
            showArchive={showArchive}
            onToggleArchiveOpen={() => setArchiveOpen((v) => !v)}
            renderConv={(c) => renderConv(c)}
            searchQuery={search}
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
  topIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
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
