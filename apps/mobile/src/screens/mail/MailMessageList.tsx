import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type BulkExchangeMailAction,
  type ExchangeMailFilter,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type ExchangeMailSort,
  type MailThreadGroup,
  resolveMailFolderName,
} from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import type { MobileMailDensity } from "../../storage";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  createThemedStyles,
  EmptyState,
  MailListSkeleton,
  PERF_FLATLIST_PROPS,
} from "../../ui";
import { MailMessageRow } from "./MailMessageRow";
import { buildMailThreadList, MailListActionSheets, MailSearchBar } from "./MailSearchBar";

export interface MailMessageListProps {
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  messages: ExchangeMailMessageDTO[];
  unreadInboxCount: number;
  hasMore: boolean;
  remoteTotalCount: number | null;
  hasMoreOnServer: boolean;
  threadCounts: Record<string, number>;
  search: string;
  onChangeSearch: (q: string) => void;
  searchAllFolders: boolean;
  onToggleSearchAllFolders: () => void;
  onSearchServer: () => void;
  serverSearching: boolean;
  filter: ExchangeMailFilter;
  onChangeFilter: (f: ExchangeMailFilter) => void;
  sort: ExchangeMailSort;
  onToggleSort: () => void;
  settings: ExchangeMailSettingsDTO;
  onToggleThreading: () => void;
  density: MobileMailDensity;
  onToggleDensity: () => void;
  loading: boolean;
  loadingMore: boolean;
  onRefresh: () => void;
  onLoadNextPage: () => void;
  onLoadMoreFromServer: () => void;
  onOpenFolderDrawer: () => void;
  onOpenCompose: () => void;
  onOpenMessage: (msg: ExchangeMailMessageDTO) => void;
  onToggleRead: (msg: ExchangeMailMessageDTO, nextRead?: boolean) => Promise<void>;
  onToggleFlag: (msg: ExchangeMailMessageDTO, nextFlag?: boolean) => Promise<void>;
  onMoveMessage: (msg: ExchangeMailMessageDTO, targetFolder: ExchangeMailFolder) => Promise<void>;
  onBulkAction: (
    action: BulkExchangeMailAction,
    ids: string[],
    threadKeys?: string[],
    targetFolder?: ExchangeMailFolder,
  ) => Promise<void>;
  onMarkFolderReadAll: () => Promise<void>;
  onEmptyFolder: (target: "deleteditems" | "junkemail") => Promise<void>;
}

const FOLDER_FALLBACK_TITLES: Record<string, string> = {
  inbox: "Входящие",
  flagged: "С флажком",
  sentitems: "Отправленные",
  drafts: "Черновики",
  archive: "Архив",
  junkemail: "Спам",
  deleteditems: "Корзина",
};

export function MailMessageList({
  folder,
  folders,
  messages,
  unreadInboxCount,
  hasMore,
  remoteTotalCount,
  hasMoreOnServer,
  threadCounts,
  search,
  onChangeSearch,
  searchAllFolders,
  onToggleSearchAllFolders,
  onSearchServer,
  serverSearching,
  filter,
  onChangeFilter,
  sort,
  onToggleSort,
  settings,
  onToggleThreading,
  density,
  onToggleDensity,
  loading,
  loadingMore,
  onRefresh,
  onLoadNextPage,
  onLoadMoreFromServer,
  onOpenFolderDrawer,
  onOpenCompose,
  onOpenMessage,
  onToggleRead,
  onToggleFlag,
  onMoveMessage,
  onBulkAction,
  onMarkFolderReadAll,
  onEmptyFolder,
}: MailMessageListProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [confirmBulkHardDelete, setConfirmBulkHardDelete] = useState(false);

  const threads = useMemo(
    () => buildMailThreadList(messages, settings.groupByConversation, sort),
    [messages, settings.groupByConversation, sort],
  );

  const prevFolderRef = useRef(folder);
  useEffect(() => {
    if (prevFolderRef.current !== folder) {
      prevFolderRef.current = folder;
      setSelectedKeys(new Set());
    }
  }, [folder]);

  const folderTitle = searchAllFolders
    ? "Поиск по всем папкам"
    : (FOLDER_FALLBACK_TITLES[folder] ?? (resolveMailFolderName(folders, folder) || folder));

  const selectionMode = selectedKeys.size > 0;
  useBackHandler(
    () => {
      if (selectionMode) {
        setSelectedKeys(new Set());
        return true;
      }
      if (search.trim().length > 0 || searchAllFolders) {
        onChangeSearch("");
        if (searchAllFolders) onToggleSearchAllFolders();
        return true;
      }
      if (filter !== "all") {
        onChangeFilter("all");
        return true;
      }
      return false;
    },
    {
      enabled: selectionMode || search.trim().length > 0 || searchAllFolders || filter !== "all",
      priority: BackPriority.SCREEN_MODE,
    },
  );
  const toggleKey = (key: string) => {
    setSelectedKeys((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedThreads = useMemo(
    () => threads.filter((t) => selectedKeys.has(t.threadKey)),
    [selectedKeys, threads],
  );

  const runBulk = (action: BulkExchangeMailAction, targetFolder?: ExchangeMailFolder) => {
    if (selectedThreads.length === 0) return;
    const ids = selectedThreads.map((t) => t.latest.id);
    const threadKeys = settings.groupByConversation
      ? selectedThreads.map((t) => t.threadKey)
      : undefined;
    setSelectedKeys(new Set());
    void onBulkAction(action, ids, threadKeys, targetFolder);
  };

  const showInitialSkeleton = loading && threads.length === 0;

  return (
    <View style={s.root} testID="mail-message-list">
      <View style={s.header}>
        <Pressable onPress={onOpenFolderDrawer} style={s.folderBtn} testID="mail-drawer-btn">
          <Ionicons name="menu" size={20} color={colors.text} />
          <Text style={s.folderTitle} numberOfLines={1}>
            {folderTitle}
          </Text>
          {unreadInboxCount > 0 ? (
            <Badge size="xs" tone="accent" label={String(unreadInboxCount)} />
          ) : null}
          <Ionicons name="chevron-down" size={14} color={colors.textDim} />
        </Pressable>

        <View style={s.headerRight}>
          <Pressable onPress={onRefresh} style={s.iconBtn} accessibilityLabel="Обновить письма">
            {loading ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="refresh" size={17} color={colors.textMuted} />
            )}
          </Pressable>
          <Btn
            label="Написать"
            icon="create-outline"
            size="xs"
            onPress={onOpenCompose}
            testID="mail-compose-btn"
          />
        </View>
      </View>

      <MailSearchBar
        search={search}
        onChangeSearch={onChangeSearch}
        searchAllFolders={searchAllFolders}
        onToggleSearchAllFolders={onToggleSearchAllFolders}
        onSearchServer={onSearchServer}
        serverSearching={serverSearching}
        filter={filter}
        onChangeFilter={onChangeFilter}
        sort={sort}
        onToggleSort={onToggleSort}
        groupByConversation={settings.groupByConversation}
        onToggleThreading={onToggleThreading}
        density={density}
        onToggleDensity={onToggleDensity}
        onOpenFolderActions={() => setFolderMenuOpen(true)}
      />

      {selectionMode ? (
        <View style={s.bulkBar}>
          <Pressable
            onPress={() =>
              setSelectedKeys(
                selectedKeys.size === threads.length
                  ? new Set()
                  : new Set(threads.map((t) => t.threadKey)),
              )
            }
            style={s.bulkCountBtn}
          >
            <Ionicons name="checkmark-circle" size={16} color={colors.accent} />
            <Text style={[s.bulkCountText, TABULAR_NUMS]}>
              {selectedKeys.size}/{threads.length}
            </Text>
          </Pressable>

          <View style={s.bulkActions}>
            <Pressable onPress={() => runBulk("read")} style={s.bulkBtn}>
              <Ionicons name="mail-open-outline" size={17} color={colors.text} />
            </Pressable>
            <Pressable onPress={() => runBulk("unread")} style={s.bulkBtn}>
              <Ionicons name="mail-unread-outline" size={17} color={colors.text} />
            </Pressable>
            <Pressable onPress={() => runBulk("flag")} style={s.bulkBtn}>
              <Ionicons name="flag-outline" size={17} color={colors.warning} />
            </Pressable>
            <Pressable onPress={() => setBulkMoveOpen(true)} style={s.bulkBtn}>
              <Ionicons name="folder-open-outline" size={17} color={colors.text} />
            </Pressable>
            <Pressable
              onPress={() => {
                if (folder === "deleteditems") setConfirmBulkHardDelete(true);
                else runBulk("delete");
              }}
              style={s.bulkBtn}
            >
              <Ionicons name="trash-outline" size={17} color={colors.danger} />
            </Pressable>
            <Pressable onPress={() => setSelectedKeys(new Set())} style={s.bulkBtn}>
              <Ionicons name="close" size={17} color={colors.textDim} />
            </Pressable>
          </View>
        </View>
      ) : null}

      {showInitialSkeleton ? (
        <MailListSkeleton />
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={threads}
          keyExtractor={(item: MailThreadGroup) => item.threadKey}
          refreshing={loading && threads.length > 0}
          onRefresh={onRefresh}
          onEndReached={() => {
            if (hasMore && !loadingMore) onLoadNextPage();
          }}
          onEndReachedThreshold={0.4}
          contentContainerStyle={threads.length === 0 ? s.emptyGrow : s.listPad}
          renderItem={({ item }) => {
            const msg = item.latest;
            const serverCount = threadCounts[item.threadKey] ?? 0;
            const count = Math.max(item.messages.length, serverCount);
            return (
              <MailMessageRow
                thread={item}
                threadCount={count}
                selected={selectedKeys.has(item.threadKey)}
                selectionMode={selectionMode}
                density={density}
                searchHighlight={search}
                isArchiveFolder={folder === "archive"}
                onPress={() => onOpenMessage(msg)}
                onToggleSelect={() => toggleKey(item.threadKey)}
                onToggleRead={() => {
                  void onToggleRead(msg, !(item.unreadCount > 0));
                }}
                onToggleFlag={() => {
                  void onToggleFlag(msg, !item.isFlagged);
                }}
                onArchive={() => {
                  void onMoveMessage(msg, "archive");
                }}
              />
            );
          }}
          ListEmptyComponent={
            <View style={s.emptyOuter}>
              <EmptyState
                icon="mail-open-outline"
                title={search.trim() ? "Локально ничего не найдено" : "В этой папке пусто"}
                description={
                  search.trim()
                    ? "Попробуйте выполнить поиск напрямую на сервере Exchange."
                    : "Новые входящие письма появятся здесь автоматически."
                }
                primaryAction={
                  search.trim()
                    ? {
                        label: "Искать на сервере Exchange",
                        icon: "cloud-outline",
                        onPress: onSearchServer,
                      }
                    : undefined
                }
              />
            </View>
          }
          ListFooterComponent={
            threads.length > 0 ? (
              <View style={s.footerBox}>
                {loadingMore ? <ActivityIndicator size="small" color={colors.accent} /> : null}
                {hasMoreOnServer ? (
                  <Btn
                    label="Загрузить более ранние с сервера"
                    icon="cloud-download-outline"
                    variant="outline"
                    size="xs"
                    loading={loadingMore}
                    onPress={onLoadMoreFromServer}
                  />
                ) : null}
                {remoteTotalCount !== null ? (
                  <Text style={[s.footerMeta, TABULAR_NUMS]}>
                    Показано {messages.length} из {remoteTotalCount} на сервере
                  </Text>
                ) : null}
              </View>
            ) : null
          }
        />
      )}

      <MailListActionSheets
        folder={folder}
        folderTitle={folderTitle}
        folders={folders}
        selectedCount={selectedKeys.size}
        folderMenuOpen={folderMenuOpen}
        bulkMoveOpen={bulkMoveOpen}
        confirmEmptyOpen={confirmEmptyOpen}
        confirmBulkHardDelete={confirmBulkHardDelete}
        onCloseFolderMenu={() => setFolderMenuOpen(false)}
        onCloseBulkMove={() => setBulkMoveOpen(false)}
        onOpenConfirmEmpty={() => setConfirmEmptyOpen(true)}
        onCloseConfirmEmpty={() => setConfirmEmptyOpen(false)}
        onCloseBulkHardDelete={() => setConfirmBulkHardDelete(false)}
        onMarkFolderReadAll={onMarkFolderReadAll}
        onEmptyFolder={onEmptyFolder}
        onRunBulk={runBulk}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  folderBtn: { flex: 1, flexDirection: "row", alignItems: "center", gap: 7, minWidth: 0 },
  folderTitle: { flexShrink: 1, color: colors.text, fontSize: 16, fontWeight: "800" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  bulkBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: colors.accentSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.infoBorder,
  },
  bulkCountBtn: { flexDirection: "row", alignItems: "center", gap: 6 },
  bulkCountText: { color: colors.accent, fontSize: 13, fontWeight: "800" },
  bulkActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  bulkBtn: {
    width: 34,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  emptyGrow: { flexGrow: 1 },
  emptyOuter: { flex: 1, padding: 20, justifyContent: "center" },
  listPad: { paddingBottom: 72 },
  footerBox: { padding: 16, alignItems: "center", gap: 8 },
  footerMeta: { color: colors.textDim, fontSize: 11.5 },
}));
