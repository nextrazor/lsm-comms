import type {
  BulkExchangeMailAction,
  ExchangeMailFilter,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  ExchangeMailSort,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  CheckCheck,
  CheckSquare,
  Keyboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  RefreshCw,
} from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { MailListSkeleton } from "../Skeletons";
import { MailListSearchBar, MailMobileListMenu } from "./MailListSearchBar";
import {
  MailBulkActionBar,
  MailListConfirmModal,
  MailListEmptyState,
  MailMessageContextMenu,
  MailPaginationFooter,
} from "./MailMessageContextMenu";
import { MailMessageRow, type MailMessageRowItem } from "./MailMessageRow";
import { groupMailMessagesIntoThreads } from "./mailThreading";

export interface MailMessageListProps {
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  messages: ExchangeMailMessageDTO[];
  threadCounts: Record<string, number>;
  totalCount: number;
  remoteTotalCount: number | null;
  hasMore: boolean;
  hasMoreOnServer: boolean;
  loading: boolean;
  loadingMore: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
  searchingServer?: boolean;
  syncing: boolean;
  searchQuery: string;
  searchAllFolders: boolean;
  onSearchChange: (q: string) => void;
  onToggleSearchAllFolders: () => void;
  onSearchServer?: () => Promise<void>;
  filter: ExchangeMailFilter;
  onFilterChange: (f: ExchangeMailFilter) => void;
  sort: ExchangeMailSort;
  onSortChange: (s: ExchangeMailSort) => void;
  mailSettings: ExchangeMailSettingsDTO;
  selectedMessageId: string | null;
  selectedThreadKey: string | null;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  folderRailCollapsed?: boolean;
  onToggleFolderRail?: () => void;
  onToggleGroupByConversation: () => void;
  onSelectMessage: (msg: ExchangeMailMessageDTO) => void;
  onReplyMessage: (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => void;
  onRowBulkAction: (
    ids: string[],
    action: BulkExchangeMailAction,
    targetFolder?: ExchangeMailFolder,
    threadKeys?: string[],
  ) => Promise<void>;
  onMarkFolderAllRead: () => Promise<void>;
  onEmptyFolder: (folder: "deleteditems" | "junkemail") => Promise<void>;
  onLoadMore: () => Promise<void>;
  onSyncMail: () => void;
  onOpenCompose: () => void;
  onOpenMobileFolders?: () => void;
  onOpenShortcuts?: () => void;
}

export function MailMessageList({
  folder,
  folders,
  messages,
  threadCounts,
  totalCount,
  remoteTotalCount,
  hasMore,
  hasMoreOnServer,
  loading,
  loadingMore,
  loadError = null,
  onRetryLoad,
  searchingServer = false,
  syncing,
  searchQuery,
  searchAllFolders,
  onSearchChange,
  onToggleSearchAllFolders,
  onSearchServer,
  filter,
  onFilterChange,
  sort,
  onSortChange,
  mailSettings,
  selectedMessageId,
  selectedThreadKey,
  searchInputRef,
  folderRailCollapsed = false,
  onToggleFolderRail,
  onToggleGroupByConversation,
  onSelectMessage,
  onReplyMessage,
  onRowBulkAction,
  onMarkFolderAllRead,
  onEmptyFolder,
  onLoadMore,
  onSyncMail,
  onOpenCompose,
  onOpenMobileFolders,
  onOpenShortcuts,
}: MailMessageListProps) {
  const [selectMode, setSelectMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmKind, setConfirmKind] = useState<null | "read-all" | "empty-folder">(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: MailMessageRowItem } | null>(
    null,
  );
  const loadSentinelRef = useRef<HTMLDivElement | null>(null);
  const lastCheckedIdxRef = useRef<number | null>(null);
  const autoLoadLockRef = useRef(false);

  const prevScopeRef = useRef(`${folder}:${filter}`);
  // Reset bulk selection whenever folder or filter changes to prevent accidental cross-folder actions
  useEffect(() => {
    const scope = `${folder}:${filter}`;
    if (prevScopeRef.current !== scope) {
      prevScopeRef.current = scope;
      setCheckedIds(new Set());
      setSelectMode(false);
      setCtxMenu(null);
    }
  }, [folder, filter]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [ctxMenu]);

  const folderLabel = useMemo(() => {
    if (folder === "flagged") return "С флажком";
    if (folder === "all") return "Все письма";
    return folders.find((f) => f.id === folder)?.name ?? "Входящие";
  }, [folder, folders]);

  const threadGroups = useMemo(
    () => groupMailMessagesIntoThreads(messages, sort),
    [messages, sort],
  );

  const listItems = useMemo<MailMessageRowItem[]>(() => {
    if (mailSettings.groupByConversation) {
      return threadGroups.map((g) => ({
        key: g.threadKey,
        msg: g.latest,
        memberIds: g.messages.map((m) => m.id),
        threadKey: g.threadKey,
        count:
          folder === "flagged" || filter !== "all" || searchQuery.trim()
            ? g.messages.length
            : Math.max(g.messages.length, threadCounts[g.threadKey] ?? g.messages.length),
        hasUnread: g.unreadCount > 0,
        isFlagged: g.isFlagged,
        hasAtt: g.hasAttachments,
        isHigh: g.hasHighImportance,
        selected:
          selectedThreadKey === g.threadKey || g.messages.some((m) => m.id === selectedMessageId),
        counterpart:
          folder === "sentitems" || folder === "drafts"
            ? g.latest.toRecipients.map((r) => r.name || r.email).join(", ") || "Без получателя"
            : g.participantsSummary,
      }));
    }
    const sortedMessages = [...messages].sort((a, b) => {
      const diff = (Date.parse(a.receivedAt) || 0) - (Date.parse(b.receivedAt) || 0);
      return sort === "oldest" ? diff : -diff;
    });
    return sortedMessages.map((m) => ({
      key: m.id,
      msg: m,
      memberIds: [m.id],
      threadKey: undefined,
      count: 1,
      hasUnread: !m.isRead,
      isFlagged: m.isFlagged,
      hasAtt: m.hasAttachments,
      isHigh: m.importance === "high",
      selected: selectedMessageId === m.id,
      counterpart:
        folder === "sentitems" || folder === "drafts"
          ? m.toRecipients.map((r) => r.name || r.email).join(", ") || "Без получателя"
          : m.fromName || m.fromEmail || "Отправитель",
    }));
  }, [
    mailSettings.groupByConversation,
    threadGroups,
    threadCounts,
    messages,
    sort,
    selectedThreadKey,
    selectedMessageId,
    folder,
    filter,
    searchQuery,
  ]);

  const canLoadMore = hasMore || hasMoreOnServer;

  // Automatic infinite-scroll for cached DB pages; remote server fetch remains explicit click
  useEffect(() => {
    const el = loadSentinelRef.current;
    if (!el || !hasMore || loadingMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !autoLoadLockRef.current) {
          autoLoadLockRef.current = true;
          void onLoadMore().finally(() => {
            window.setTimeout(() => {
              autoLoadLockRef.current = false;
            }, 600);
          });
        }
      },
      { rootMargin: "120px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadingMore, onLoadMore]);

  const toggleChecked = (ids: string[]) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      const allIn = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allIn) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const runBulk = async (action: BulkExchangeMailAction, targetFolder?: ExchangeMailFolder) => {
    if (checkedIds.size === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const selectedKeys = mailSettings.groupByConversation
        ? listItems
            .filter((it) => it.threadKey && it.memberIds.some((id) => checkedIds.has(id)))
            .map((it) => it.threadKey!)
        : undefined;
      await onRowBulkAction(
        Array.from(checkedIds),
        action,
        targetFolder,
        selectedKeys && selectedKeys.length > 0 ? selectedKeys : undefined,
      );
      setCheckedIds(new Set());
      setSelectMode(false);
    } finally {
      setBulkBusy(false);
    }
  };

  const currentFolderMeta = useMemo(
    () => folders.find((f) => f.id === folder) ?? null,
    [folders, folder],
  );
  const effectiveTotal = Math.max(totalCount, remoteTotalCount ?? 0, messages.length);
  const remainingCount = Math.max(0, effectiveTotal - messages.length);
  const unreadVisibleCount = useMemo(() => messages.filter((m) => !m.isRead).length, [messages]);
  const hasUnreadInFolder = unreadVisibleCount > 0 || (currentFolderMeta?.unreadCount ?? 0) > 0;
  const canEmptyFolder =
    (folder === "deleteditems" || folder === "junkemail") && messages.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="shrink-0 border-b border-white/[0.06] px-3 pt-3 pb-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {onOpenMobileFolders && (
              <button
                type="button"
                data-testid="mail-mobile-folders-btn"
                onClick={onOpenMobileFolders}
                aria-label="Открыть папки"
                className="lg:hidden inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-surface-elevated text-slate-200 hover:text-white"
              >
                <Menu className="h-4 w-4" />
              </button>
            )}
            {onToggleFolderRail && (
              <button
                type="button"
                onClick={onToggleFolderRail}
                title={folderRailCollapsed ? "Показать панель папок" : "Скрыть панель папок"}
                className="hidden lg:inline-flex rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
              >
                {folderRailCollapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            )}
            <div className="min-w-0 flex items-center gap-1.5">
              <h2 className="truncate text-[15px] font-semibold tracking-tight text-white">
                {folderLabel}
              </h2>
              <span className="rounded-full bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-slate-300 tabular-nums">
                {effectiveTotal}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {onOpenMobileFolders && (
              <button
                type="button"
                onClick={onOpenCompose}
                title="Написать письмо"
                className="lg:hidden inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-semibold text-white"
              >
                <PenSquare className="h-3.5 w-3.5" />
                <span>Написать</span>
              </button>
            )}
            {canEmptyFolder && (
              <button
                type="button"
                data-testid="mail-empty-folder-btn"
                onClick={() => setConfirmKind("empty-folder")}
                title={`Очистить папку «${folderLabel}»`}
                className="hidden lg:inline-flex rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 transition"
              >
                Очистить
              </button>
            )}
            <button
              type="button"
              data-testid="mail-bulk-select-toggle"
              onClick={() => {
                setSelectMode((v) => !v);
                setCheckedIds(new Set());
              }}
              title="Массовый выбор писем"
              className={`hidden lg:inline-flex rounded-lg p-1.5 transition ${selectMode ? "bg-accent/20 text-sky-300" : "text-slate-400 hover:bg-white/[0.06] hover:text-white"}`}
            >
              <CheckSquare className="h-4 w-4" />
            </button>
            {hasUnreadInFolder && (
              <button
                type="button"
                data-testid="mail-mark-all-read-btn"
                onClick={() => setConfirmKind("read-all")}
                title="Отметить всю папку прочитанной"
                className="hidden lg:inline-flex rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
              >
                <CheckCheck className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onSyncMail}
              disabled={syncing}
              title="Обновить почту"
              className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin text-sky-400" : ""}`} />
            </button>
            <MailMobileListMenu
              selectMode={selectMode}
              hasUnreadInFolder={hasUnreadInFolder}
              canEmptyFolder={canEmptyFolder}
              onToggleSelectMode={() => {
                setSelectMode((v) => !v);
                setCheckedIds(new Set());
              }}
              onMarkAllRead={() => setConfirmKind("read-all")}
              onEmptyFolder={() => setConfirmKind("empty-folder")}
            />
            {onOpenShortcuts && (
              <button
                type="button"
                data-testid="mail-shortcuts-btn"
                onClick={onOpenShortcuts}
                title="Горячие клавиши (?)"
                className="hidden lg:inline-flex rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
              >
                <Keyboard className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <MailListSearchBar
          folder={folder}
          searchQuery={searchQuery}
          searchAllFolders={searchAllFolders}
          filter={filter}
          sort={sort}
          groupByConversation={mailSettings.groupByConversation}
          searchInputRef={searchInputRef}
          onSearchChange={onSearchChange}
          onToggleSearchAllFolders={onToggleSearchAllFolders}
          onFilterChange={onFilterChange}
          onSortChange={onSortChange}
          onToggleGroupByConversation={onToggleGroupByConversation}
        />

        {selectMode && (
          <MailBulkActionBar
            folder={folder}
            folders={folders}
            selectedCount={checkedIds.size}
            allVisibleSelected={
              listItems.length > 0 &&
              checkedIds.size >= listItems.flatMap((i) => i.memberIds).length
            }
            busy={bulkBusy}
            onToggleSelectAll={() => {
              const all = listItems.flatMap((i) => i.memberIds);
              setCheckedIds(checkedIds.size >= all.length ? new Set() : new Set(all));
            }}
            onRunBulk={(action, target) => void runBulk(action, target)}
          />
        )}
      </div>

      <div
        data-testid="mail-sidebar-list"
        className="lsm-scroll flex-1 min-h-0 overflow-y-auto px-1.5 py-1 space-y-0.5"
      >
        {loadError && (
          <div
            data-testid="mail-load-error-banner"
            className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span className="truncate">{loadError}</span>
            </span>
            {onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                className="shrink-0 rounded-lg border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-100 hover:bg-rose-500/30 transition"
              >
                Повторить
              </button>
            )}
          </div>
        )}
        {loading && messages.length === 0 ? (
          <MailListSkeleton />
        ) : listItems.length === 0 ? (
          <MailListEmptyState
            folder={folder}
            filter={filter}
            searchQuery={searchQuery}
            searchingServer={searchingServer}
            onResetFilters={() => {
              onSearchChange("");
              onFilterChange("all");
            }}
            onSearchServer={onSearchServer ? () => void onSearchServer() : undefined}
            onOpenCompose={onOpenCompose}
          />
        ) : (
          <>
            {listItems.map((it, idx) => {
              const tKeys = it.threadKey ? [it.threadKey] : undefined;
              return (
                <MailMessageRow
                  key={it.key}
                  item={it}
                  folder={folder}
                  searchQuery={searchQuery}
                  density={mailSettings.listDensity ?? "comfortable"}
                  selectMode={selectMode}
                  isChecked={it.memberIds.every((id) => checkedIds.has(id))}
                  onToggleChecked={(e) => {
                    if (e.shiftKey && lastCheckedIdxRef.current !== null) {
                      const [from, to] =
                        lastCheckedIdxRef.current < idx
                          ? [lastCheckedIdxRef.current, idx]
                          : [idx, lastCheckedIdxRef.current];
                      const rangeIds = listItems.slice(from, to + 1).flatMap((r) => r.memberIds);
                      setCheckedIds((prev) => {
                        const next = new Set(prev);
                        for (const id of rangeIds) next.add(id);
                        return next;
                      });
                    } else {
                      toggleChecked(it.memberIds);
                    }
                    lastCheckedIdxRef.current = idx;
                  }}
                  onSelect={() => onSelectMessage(it.msg)}
                  onToggleFlag={() =>
                    void onRowBulkAction(
                      it.memberIds,
                      it.isFlagged ? "unflag" : "flag",
                      undefined,
                      tKeys,
                    )
                  }
                  onToggleRead={() =>
                    void onRowBulkAction(
                      it.memberIds,
                      it.hasUnread ? "read" : "unread",
                      undefined,
                      tKeys,
                    )
                  }
                  onArchive={() => void onRowBulkAction(it.memberIds, "move", "archive", tKeys)}
                  onDelete={() => void onRowBulkAction(it.memberIds, "delete", undefined, tKeys)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({ x: e.clientX, y: e.clientY, item: it });
                  }}
                />
              );
            })}

            <div ref={loadSentinelRef} className="h-1" />

            <MailPaginationFooter
              loadedCount={messages.length}
              threadRowCount={listItems.length}
              grouped={mailSettings.groupByConversation}
              effectiveTotal={effectiveTotal}
              remainingCount={remainingCount}
              hasMore={hasMore}
              canLoadMore={canLoadMore}
              loadingMore={loadingMore}
              isFiltered={filter !== "all" || Boolean(searchQuery.trim())}
              searchQuery={searchQuery}
              searchingServer={searchingServer}
              onLoadMore={() => void onLoadMore()}
              onSearchServer={onSearchServer ? () => void onSearchServer() : undefined}
            />
          </>
        )}
      </div>

      {ctxMenu && (
        <MailMessageContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          item={ctxMenu.item}
          folder={folder}
          folders={folders}
          onReply={onReplyMessage}
          onAction={(ids, action, target, tKeys) =>
            void onRowBulkAction(ids, action, target, tKeys)
          }
        />
      )}

      <MailListConfirmModal
        confirmKind={confirmKind}
        folderLabel={folderLabel}
        onClose={() => setConfirmKind(null)}
        onConfirm={(k) => {
          setConfirmKind(null);
          if (k === "read-all") void onMarkFolderAllRead();
          else if (k === "empty-folder" && (folder === "deleteditems" || folder === "junkemail"))
            void onEmptyFolder(folder);
        }}
      />
    </div>
  );
}
