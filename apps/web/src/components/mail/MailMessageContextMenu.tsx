import type {
  BulkExchangeMailAction,
  ExchangeMailFilter,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailMessageDTO,
} from "@lsm/shared/client";
import {
  Archive,
  ChevronDown,
  CloudDownload,
  Flag,
  FlagOff,
  FolderInput,
  Forward,
  Loader2,
  Mail,
  MailOpen,
  PenSquare,
  Reply,
  ReplyAll,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { EmptyState } from "../EmptyState";
import { Modal } from "../ui/Primitives";
import type { MailMessageRowItem } from "./MailMessageRow";

export function MailBulkActionBar({
  folder,
  folders,
  selectedCount,
  allVisibleSelected,
  busy,
  onToggleSelectAll,
  onRunBulk,
}: {
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  selectedCount: number;
  allVisibleSelected: boolean;
  busy: boolean;
  onToggleSelectAll: () => void;
  onRunBulk: (action: BulkExchangeMailAction, targetFolder?: ExchangeMailFolder) => void;
}) {
  const moveTargets = folders.filter((f) => f.id !== folder);
  return (
    <div
      data-testid="mail-bulk-bar"
      className="space-y-1.5 rounded-xl border border-sky-500/25 bg-sky-500/10 px-2.5 py-1.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleSelectAll}
            className="text-[11px] font-medium text-sky-300 hover:underline"
          >
            {allVisibleSelected ? "Снять все" : "Выбрать все"}
          </button>
          <span className="text-[11px] text-slate-400">({selectedCount})</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={selectedCount === 0 || busy}
            onClick={() => onRunBulk("read")}
            title="Прочитано"
            className="rounded-md bg-white/10 p-1 text-slate-200 hover:bg-white/20 disabled:opacity-40"
          >
            <MailOpen className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || busy}
            onClick={() => onRunBulk("unread")}
            title="Непрочитано"
            className="rounded-md bg-white/10 p-1 text-slate-200 hover:bg-white/20 disabled:opacity-40"
          >
            <Mail className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || busy}
            onClick={() => onRunBulk("flag")}
            title="Поставить флажок"
            className="rounded-md bg-white/10 p-1 text-amber-300 hover:bg-white/20 disabled:opacity-40"
          >
            <Flag className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || busy}
            onClick={() => onRunBulk("unflag")}
            title="Снять флажок"
            className="rounded-md bg-white/10 p-1 text-slate-300 hover:bg-white/20 disabled:opacity-40"
          >
            <FlagOff className="h-3.5 w-3.5" />
          </button>
          {folder !== "archive" && (
            <button
              type="button"
              disabled={selectedCount === 0 || busy}
              onClick={() => onRunBulk("move", "archive")}
              title="В архив"
              className="rounded-md bg-white/10 p-1 text-slate-200 hover:bg-white/20 disabled:opacity-40"
            >
              <Archive className="h-3.5 w-3.5" />
            </button>
          )}
          {folder !== "junkemail" && (
            <button
              type="button"
              disabled={selectedCount === 0 || busy}
              onClick={() => onRunBulk("move", "junkemail")}
              title="В спам"
              className="rounded-md bg-white/10 p-1 text-amber-300 hover:bg-white/20 disabled:opacity-40"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={selectedCount === 0 || busy}
            onClick={() => onRunBulk("delete")}
            title="Удалить"
            className="rounded-md bg-rose-500/20 p-1 text-rose-300 hover:bg-rose-500/30 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {moveTargets.length > 0 && selectedCount > 0 && (
        <div className="relative flex items-center">
          <FolderInput className="pointer-events-none absolute left-2 h-3 w-3 text-slate-400" />
          <select
            data-testid="mail-bulk-move-select"
            value=""
            disabled={busy}
            onChange={(e) => {
              if (e.target.value) onRunBulk("move", e.target.value);
            }}
            className="min-h-0! h-7! w-full rounded-lg! border-white/10! bg-surface-elevated! py-0! pl-6! pr-6! text-[11px] text-slate-200 focus:outline-none cursor-pointer"
          >
            <option value="">Переместить выбранные в папку...</option>
            {moveTargets.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

export function MailMessageContextMenu({
  x,
  y,
  item,
  folder,
  folders,
  onReply,
  onAction,
}: {
  x: number;
  y: number;
  item: MailMessageRowItem;
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  onReply: (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => void;
  onAction: (
    ids: string[],
    action: BulkExchangeMailAction,
    targetFolder?: ExchangeMailFolder,
    threadKeys?: string[],
  ) => void;
}) {
  const tKeys = item.threadKey ? [item.threadKey] : undefined;
  const moveTargets = folders.filter((f) => f.id !== folder && f.id !== item.msg.folder);
  return (
    <div
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - 236)),
        top: Math.max(8, Math.min(y, window.innerHeight - 368)),
      }}
      className="lsm-scroll fixed z-50 max-h-[360px] w-56 overflow-y-auto rounded-xl border border-white/10 bg-surface-elevated p-1.5 shadow-2xl space-y-0.5 text-xs"
    >
      <button
        type="button"
        onClick={() => onReply(item.msg, "reply")}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
      >
        <Reply className="h-3.5 w-3.5" />
        Ответить
      </button>
      <button
        type="button"
        onClick={() => onReply(item.msg, "reply_all")}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
      >
        <ReplyAll className="h-3.5 w-3.5" />
        Ответить всем
      </button>
      <button
        type="button"
        onClick={() => onReply(item.msg, "forward")}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
      >
        <Forward className="h-3.5 w-3.5" />
        Переслать
      </button>
      <div className="my-1 border-t border-white/[0.08]" />
      <button
        type="button"
        onClick={() =>
          onAction(item.memberIds, item.isFlagged ? "unflag" : "flag", undefined, tKeys)
        }
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-amber-300 hover:bg-white/10"
      >
        <Flag className="h-3.5 w-3.5" />
        {item.isFlagged ? "Снять флажок" : "Поставить флажок"}
      </button>
      <button
        type="button"
        onClick={() =>
          onAction(item.memberIds, item.hasUnread ? "read" : "unread", undefined, tKeys)
        }
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
      >
        {item.hasUnread ? <MailOpen className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
        {item.hasUnread ? "Отметить прочитанным" : "Отметить непрочитанным"}
      </button>
      {folder !== "archive" && (
        <button
          type="button"
          onClick={() => onAction(item.memberIds, "move", "archive", tKeys)}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
        >
          <Archive className="h-3.5 w-3.5" />В архив
        </button>
      )}
      {folder !== "junkemail" && (
        <button
          type="button"
          onClick={() => onAction(item.memberIds, "move", "junkemail", tKeys)}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-amber-300 hover:bg-white/10"
        >
          <ShieldAlert className="h-3.5 w-3.5" />В спам
        </button>
      )}
      <button
        type="button"
        onClick={() => onAction(item.memberIds, "delete", undefined, tKeys)}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/20"
      >
        <Trash2 className="h-3.5 w-3.5" />
        Удалить
      </button>
      {moveTargets.length > 0 && (
        <div className="mt-1 border-t border-white/[0.08] pt-1">
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            В папку
          </div>
          {moveTargets.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onAction(item.memberIds, "move", f.id, tKeys)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
            >
              <FolderInput className="h-3.5 w-3.5 text-slate-400" />
              <span className="truncate">{f.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function MailListConfirmModal({
  confirmKind,
  folderLabel,
  onClose,
  onConfirm,
}: {
  confirmKind: null | "read-all" | "empty-folder";
  folderLabel: string;
  onClose: () => void;
  onConfirm: (kind: "read-all" | "empty-folder") => void;
}) {
  return (
    <Modal
      open={confirmKind !== null}
      onClose={onClose}
      testId="mail-list-confirm-modal"
      ariaLabel="Подтверждение действия"
      size="sm"
      title={
        confirmKind === "empty-folder"
          ? `Очистить папку «${folderLabel}»?`
          : `Отметить все письма в «${folderLabel}» прочитанными?`
      }
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-slate-200"
          >
            Отмена
          </button>
          <button
            type="button"
            data-testid="mail-list-confirm-submit"
            onClick={() => {
              if (confirmKind) onConfirm(confirmKind);
            }}
            className={`rounded-xl px-4 py-1.5 text-xs font-semibold text-white transition ${
              confirmKind === "empty-folder"
                ? "bg-rose-600 hover:bg-rose-500"
                : "bg-accent hover:bg-accent-hover"
            }`}
          >
            {confirmKind === "empty-folder" ? "Удалить навсегда" : "Отметить все"}
          </button>
        </>
      }
    >
      <p className="text-xs leading-relaxed text-slate-300">
        {confirmKind === "empty-folder"
          ? "Все письма в этой папке будут безвозвратно удалены. Это действие нельзя отменить."
          : "Все непрочитанные письма в этой папке получат статус «Прочитано»."}
      </p>
    </Modal>
  );
}

function pluralizeThreads(n: number): string {
  const m100 = Math.abs(n) % 100;
  const m10 = m100 % 10;
  if (m100 >= 11 && m100 <= 19) return `${n} цепочек`;
  if (m10 === 1) return `${n} цепочка`;
  if (m10 >= 2 && m10 <= 4) return `${n} цепочки`;
  return `${n} цепочек`;
}

export function MailPaginationFooter({
  loadedCount,
  threadRowCount,
  grouped,
  effectiveTotal,
  remainingCount,
  hasMore,
  canLoadMore,
  loadingMore,
  isFiltered = false,
  searchQuery,
  searchingServer,
  onLoadMore,
  onSearchServer,
}: {
  loadedCount: number;
  threadRowCount: number;
  grouped: boolean;
  effectiveTotal: number;
  remainingCount: number;
  hasMore: boolean;
  canLoadMore: boolean;
  loadingMore: boolean;
  isFiltered?: boolean;
  searchQuery: string;
  searchingServer?: boolean;
  onLoadMore: () => void;
  onSearchServer?: () => void;
}) {
  const showThreadNote = grouped && threadRowCount > 0 && threadRowCount !== loadedCount;
  return (
    <div
      data-testid="mail-pagination-footer"
      className="mt-2 rounded-xl border border-white/[0.06] bg-canvas/70 p-2.5 text-center space-y-2"
    >
      <div className="text-[11px] text-slate-400 tabular-nums">
        {isFiltered ? (
          <>
            Найдено <span className="font-semibold text-slate-200">{loadedCount}</span>
            {effectiveTotal > loadedCount && (
              <>
                {" "}
                из <span className="font-semibold text-slate-200">{effectiveTotal}</span>
              </>
            )}
          </>
        ) : (
          <>
            Показано <span className="font-semibold text-slate-200">{loadedCount}</span> из{" "}
            <span className="font-semibold text-slate-200">{effectiveTotal}</span>
          </>
        )}
        {showThreadNote && (
          <span className="text-slate-500"> · {pluralizeThreads(threadRowCount)}</span>
        )}
      </div>
      {searchQuery.trim() && onSearchServer && (
        <button
          type="button"
          data-testid="mail-search-server-btn"
          disabled={searchingServer}
          onClick={onSearchServer}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-60 transition"
        >
          {searchingServer ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CloudDownload className="h-3.5 w-3.5" />
          )}
          <span className="truncate">Искать «{searchQuery.trim()}» на сервере</span>
        </button>
      )}
      {canLoadMore ? (
        <button
          type="button"
          data-testid="mail-load-more-btn"
          disabled={loadingMore}
          onClick={onLoadMore}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-60 transition"
        >
          {loadingMore ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Загружаем письма...</span>
            </>
          ) : hasMore ? (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Загрузить ещё{remainingCount > 0 ? ` (осталось ${remainingCount})` : ""}</span>
            </>
          ) : (
            <>
              <CloudDownload className="h-3.5 w-3.5" />
              <span>
                Загрузить более ранние с сервера
                {remainingCount > 0 ? ` (+${remainingCount})` : ""}
              </span>
            </>
          )}
        </button>
      ) : (
        <div className="text-[11px] text-slate-400">
          {isFiltered ? "Все совпадения по фильтру загружены" : "Все письма в папке загружены"}
        </div>
      )}
    </div>
  );
}

export function MailListEmptyState({
  folder,
  filter,
  searchQuery,
  searchingServer,
  onResetFilters,
  onSearchServer,
  onOpenCompose,
}: {
  folder: ExchangeMailFolder;
  filter: ExchangeMailFilter;
  searchQuery: string;
  searchingServer?: boolean;
  onResetFilters: () => void;
  onSearchServer?: () => void;
  onOpenCompose: () => void;
}) {
  const hasFilter = Boolean(searchQuery) || filter !== "all";
  return (
    <EmptyState
      compact
      tone={hasFilter ? "slate" : "sky"}
      icon={
        filter === "flagged" || folder === "flagged" ? (
          <Flag className="h-5 w-5" />
        ) : searchQuery ? (
          <Search className="h-5 w-5" />
        ) : (
          <MailOpen className="h-5 w-5" />
        )
      }
      title={
        searchQuery
          ? "Письма не найдены"
          : filter !== "all"
            ? "Нет писем по фильтру"
            : folder === "flagged"
              ? "Нет отмеченных писем"
              : "Папка пуста"
      }
      description={
        hasFilter
          ? searchQuery
            ? "В локальном кеше совпадений нет — можно выполнить поиск на сервере Exchange."
            : "Попробуйте сбросить фильтр или изменить запрос."
          : folder === "flagged"
            ? "Нажмите на значок флажка у важного письма, чтобы быстро вернуться к нему позже."
            : "В этой папке пока нет писем."
      }
      primaryAction={
        searchQuery.trim() && onSearchServer
          ? {
              label: searchingServer ? "Ищем на сервере..." : "Искать на сервере Exchange",
              icon: <CloudDownload className="h-3.5 w-3.5" />,
              disabled: searchingServer,
              onClick: onSearchServer,
            }
          : hasFilter
            ? { label: "Сбросить фильтры", onClick: onResetFilters }
            : {
                label: "Написать письмо",
                icon: <PenSquare className="h-3.5 w-3.5" />,
                onClick: onOpenCompose,
              }
      }
      secondaryAction={
        searchQuery.trim() && onSearchServer
          ? { label: "Сбросить", onClick: onResetFilters }
          : undefined
      }
    />
  );
}
