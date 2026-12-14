import type { ExchangeMailFilter, ExchangeMailFolder, ExchangeMailSort } from "@lsm/shared/client";
import {
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  CheckCheck,
  CheckSquare,
  Globe,
  Layers,
  MoreHorizontal,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";

const FILTER_OPTIONS: Array<{ id: ExchangeMailFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "unread", label: "Непрочитанные" },
  { id: "flagged", label: "С флажком" },
  { id: "attachments", label: "Вложения" },
];

const SEARCH_OPERATORS: Array<{ token: string; label: string }> = [
  { token: "from:", label: "from:" },
  { token: "to:", label: "to:" },
  { token: "subject:", label: "subject:" },
  { token: "filename:", label: "filename:" },
  { token: "has:attachment", label: "has:attachment" },
  { token: "is:unread", label: "is:unread" },
  { token: "is:flagged", label: "is:flagged" },
  { token: "after:", label: "after:" },
  { token: "before:", label: "before:" },
];

export function MailListSearchBar({
  folder,
  searchQuery,
  searchAllFolders,
  filter,
  sort,
  groupByConversation,
  searchInputRef,
  onSearchChange,
  onToggleSearchAllFolders,
  onFilterChange,
  onSortChange,
  onToggleGroupByConversation,
}: {
  folder: ExchangeMailFolder;
  searchQuery: string;
  searchAllFolders: boolean;
  filter: ExchangeMailFilter;
  sort: ExchangeMailSort;
  groupByConversation: boolean;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onSearchChange: (q: string) => void;
  onToggleSearchAllFolders: () => void;
  onFilterChange: (f: ExchangeMailFilter) => void;
  onSortChange: (s: ExchangeMailSort) => void;
  onToggleGroupByConversation: () => void;
}) {
  const [searchFocused, setSearchFocused] = useState(false);
  const visibleFilters =
    folder === "flagged" ? FILTER_OPTIONS.filter((o) => o.id !== "flagged") : FILTER_OPTIONS;

  const insertOperator = (token: string) => {
    const trimmed = searchQuery.trimEnd();
    if (trimmed.toLowerCase().includes(token.toLowerCase())) return;
    const next = trimmed ? `${trimmed} ${token}` : token;
    onSearchChange(token.endsWith(":") ? next : `${next} `);
    searchInputRef?.current?.focus();
  };

  return (
    <>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchInputRef}
            type="text"
            data-testid="mail-search-input"
            value={searchQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onChange={(e) => onSearchChange(e.target.value)}
            title='Операторы: from:, to:, subject:, filename:, has:attachment, is:unread, is:flagged, after:YYYY-MM-DD, before:YYYY-MM-DD (поддерживаются "кавычки")'
            placeholder="Поиск писем..."
            className="w-full rounded-xl border border-white/[0.06] bg-surface-elevated py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500/50 transition"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Очистить поиск"
              onClick={() => onSearchChange("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          data-testid="mail-group-toggle-btn"
          onClick={onToggleGroupByConversation}
          title={groupByConversation ? "Группировка по цепочкам включена" : "Плоский список писем"}
          className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] font-medium transition ${
            groupByConversation
              ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
              : "border-white/10 bg-surface-elevated text-slate-400 hover:text-slate-200"
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Цепочки</span>
        </button>
        <button
          type="button"
          data-testid="mail-sort-toggle-btn"
          onClick={() => onSortChange(sort === "newest" ? "oldest" : "newest")}
          title={sort === "newest" ? "Сортировка: сначала новые" : "Сортировка: сначала старые"}
          className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] font-medium transition ${
            sort === "oldest"
              ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
              : "border-white/10 bg-surface-elevated text-slate-300 hover:text-white"
          }`}
        >
          {sort === "newest" ? (
            <ArrowDownNarrowWide className="h-3.5 w-3.5" />
          ) : (
            <ArrowUpNarrowWide className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {(searchFocused || searchQuery.trim().length > 0) && (
        <div
          data-testid="mail-search-operator-chips"
          className="lsm-scroll flex items-center gap-1 overflow-x-auto pb-0.5"
        >
          {SEARCH_OPERATORS.map((op) => {
            const active = searchQuery.toLowerCase().includes(op.token.toLowerCase());
            return (
              <button
                key={op.token}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertOperator(op.token)}
                className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition ${
                  active
                    ? "border-sky-500/45 bg-sky-500/15 text-sky-300"
                    : "border-white/[0.08] bg-surface-elevated/80 text-slate-400 hover:border-white/20 hover:text-slate-200"
                }`}
              >
                {op.label}
              </button>
            );
          })}
          {searchQuery.trim().length > 0 && folder !== "all" && (
            <button
              type="button"
              data-testid="mail-search-scope-toggle"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onToggleSearchAllFolders}
              className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                searchAllFolders
                  ? "border-sky-500/45 bg-sky-500/15 text-sky-300"
                  : "border-white/[0.08] bg-surface-elevated text-slate-400 hover:text-white"
              }`}
            >
              <Globe className="h-2.5 w-2.5" />
              <span>{searchAllFolders ? "Все папки" : "Везде"}</span>
            </button>
          )}
        </div>
      )}

      <div className="lsm-scroll flex items-center gap-1 overflow-x-auto pb-0.5">
        {visibleFilters.map((opt) => (
          <button
            key={opt.id}
            type="button"
            data-testid={`mail-filter-${opt.id}`}
            onClick={() => onFilterChange(opt.id)}
            className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
              filter === opt.id
                ? "bg-accent text-white shadow-xs"
                : "bg-surface-elevated/80 text-slate-300 hover:bg-surface-hover hover:text-white"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </>
  );
}

export function MailMobileListMenu({
  selectMode,
  hasUnreadInFolder,
  canEmptyFolder,
  onToggleSelectMode,
  onMarkAllRead,
  onEmptyFolder,
}: {
  selectMode: boolean;
  hasUnreadInFolder: boolean;
  canEmptyFolder: boolean;
  onToggleSelectMode: () => void;
  onMarkAllRead: () => void;
  onEmptyFolder: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative lg:hidden">
      <button
        type="button"
        aria-label="Действия со списком"
        onClick={() => setOpen((v) => !v)}
        className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-30 w-52 rounded-xl border border-white/10 bg-surface-elevated p-1.5 shadow-2xl space-y-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onToggleSelectMode();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/10"
          >
            <CheckSquare className="h-3.5 w-3.5 text-slate-400" />
            {selectMode ? "Отменить выбор" : "Выбрать несколько"}
          </button>
          {hasUnreadInFolder && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onMarkAllRead();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/10"
            >
              <CheckCheck className="h-3.5 w-3.5 text-slate-400" />
              Отметить всё прочитанным
            </button>
          )}
          {canEmptyFolder && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onEmptyFolder();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-rose-300 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Очистить папку
            </button>
          )}
        </div>
      )}
    </div>
  );
}
