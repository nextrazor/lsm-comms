import type { ExchangeMailFolder, ExchangeMailMessageDTO } from "@lsm/shared/client";
import {
  AlertCircle,
  Archive,
  Check,
  Flag,
  Mail,
  MailOpen,
  Paperclip,
  Square,
  Trash2,
} from "lucide-react";
import type { MouseEvent, ReactNode, TouchEvent } from "react";
import { useRef, useState } from "react";
import { formatMailListDate } from "./mailThreading";

export interface MailMessageRowItem {
  key: string;
  msg: ExchangeMailMessageDTO;
  memberIds: string[];
  threadKey?: string;
  count: number;
  hasUnread: boolean;
  isFlagged: boolean;
  hasAtt: boolean;
  isHigh: boolean;
  selected: boolean;
  counterpart: string;
}

export interface MailMessageRowProps {
  item: MailMessageRowItem;
  folder: ExchangeMailFolder;
  searchQuery?: string;
  density?: "comfortable" | "compact";
  selectMode: boolean;
  isChecked: boolean;
  onToggleChecked: (e: MouseEvent<HTMLButtonElement>) => void;
  onSelect: () => void;
  onToggleFlag: () => void;
  onToggleRead: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
}

function extractHighlightTerms(query?: string): string[] {
  if (!query?.trim()) return [];
  const terms: string[] = [];
  for (const m of query.matchAll(/\b(?:from|subject):(?:"([^"]+)"|(\S+))/gi)) {
    const val = (m[1] || m[2] || "").trim();
    if (val.length >= 2) terms.push(val);
  }
  const stripped = query
    .replace(/\b(?:from|to|subject|filename|before|after|has|is):(?:"[^"]*"|\S+)/gi, " ")
    .trim();
  if (stripped) {
    for (const t of stripped.split(/\s+/)) {
      const clean = t.replace(/^["']|["']$/g, "");
      if (clean.length >= 2) terms.push(clean);
    }
  }
  return Array.from(new Set(terms)).slice(0, 5);
}

function highlightMatch(text: string, query?: string): ReactNode {
  const terms = extractHighlightTerms(query);
  if (terms.length === 0) return text;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(re);
  if (parts.length <= 1) return text;
  let offset = 0;
  return (
    <>
      {parts.map((part, i) => {
        const key = `${offset}-${part}`;
        offset += part.length;
        return i % 2 === 1 ? (
          <mark key={key} className="rounded bg-amber-400/25 px-0.5 text-inherit">
            {part}
          </mark>
        ) : (
          part
        );
      })}
    </>
  );
}

export function MailMessageRow({
  item: it,
  folder,
  searchQuery,
  density = "comfortable",
  selectMode,
  isChecked,
  onToggleChecked,
  onSelect,
  onToggleFlag,
  onToggleRead,
  onArchive,
  onDelete,
  onContextMenu,
}: MailMessageRowProps) {
  const [swipeDx, setSwipeDx] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number; locked: "h" | "v" | null } | null>(null);
  const compact = density === "compact";

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY, locked: null };
  };
  const onTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const st = touchStartRef.current;
    const t = e.touches[0];
    if (!st || !t) return;
    const dx = t.clientX - st.x;
    const dy = t.clientY - st.y;
    if (!st.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      st.locked = Math.abs(dx) > Math.abs(dy) * 1.4 ? "h" : "v";
    }
    if (st.locked === "h") {
      setSwipeDx(Math.max(-96, Math.min(96, dx)));
    }
  };
  const onTouchEnd = () => {
    const dx = swipeDx;
    touchStartRef.current = null;
    setSwipeDx(0);
    if (dx >= 72) onToggleRead();
    else if (dx <= -72) {
      if (folder !== "archive") onArchive();
      else onToggleFlag();
    }
  };

  return (
    <div className="relative overflow-hidden rounded-xl">
      {swipeDx !== 0 && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 flex items-center px-4 text-xs font-semibold text-white ${
            swipeDx > 0
              ? "justify-start bg-sky-600/85"
              : folder !== "archive"
                ? "justify-end bg-emerald-600/85"
                : "justify-end bg-amber-600/85"
          }`}
        >
          {swipeDx > 0 ? (
            <span className="inline-flex items-center gap-1.5">
              {it.hasUnread ? <MailOpen className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
              <span>{it.hasUnread ? "Прочитано" : "Непрочитано"}</span>
            </span>
          ) : folder !== "archive" ? (
            <span className="inline-flex items-center gap-1.5">
              <span>В архив</span>
              <Archive className="h-4 w-4" />
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <span>Флажок</span>
              <Flag className="h-4 w-4" />
            </span>
          )}
        </div>
      )}
      <article
        data-testid={`mail-row-${it.msg.id}`}
        draggable
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={() => {
          touchStartRef.current = null;
          setSwipeDx(0);
        }}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(
            "application/x-lsm-mail-ids",
            JSON.stringify({
              ids: it.memberIds,
              threadKeys: it.threadKey ? [it.threadKey] : undefined,
            }),
          );
        }}
        onContextMenu={onContextMenu}
        style={swipeDx !== 0 ? { transform: `translateX(${swipeDx}px)` } : undefined}
        className={`group relative flex touch-pan-y items-stretch rounded-xl transition ${
          it.selected
            ? "bg-selection text-white ring-1 ring-inset ring-accent/45 shadow-xs"
            : it.hasUnread
              ? "bg-surface-elevated/75 text-white hover:bg-surface-hover after:pointer-events-none after:absolute after:bottom-0 after:left-3 after:right-3 after:h-px after:bg-white/[0.06] hover:after:opacity-0"
              : "bg-surface text-slate-300 hover:bg-white/[0.04] after:pointer-events-none after:absolute after:bottom-0 after:left-3 after:right-3 after:h-px after:bg-white/[0.05] hover:after:opacity-0"
        }`}
      >
        {selectMode && (
          <button
            type="button"
            aria-label="Выбрать письмо"
            onClick={(e) => onToggleChecked(e)}
            className="flex shrink-0 items-center pl-2.5 pr-1 text-slate-400 hover:text-white"
          >
            {isChecked ? (
              <span className="flex h-4 w-4 items-center justify-center rounded bg-accent text-white">
                <Check className="h-3 w-3" />
              </span>
            ) : (
              <Square className="h-4 w-4" />
            )}
          </button>
        )}

        <button
          type="button"
          data-testid={`mail-item-${it.msg.id}`}
          data-thread-key={it.threadKey}
          onClick={onSelect}
          className={`min-w-0 flex-1 ${compact ? "py-1.5" : "py-2.5"} pl-3 pr-1 text-left`}
        >
          <div className="flex items-center justify-between gap-2 sm:group-hover:pr-[92px]">
            <div className="flex min-w-0 items-center gap-1.5">
              {it.hasUnread && (
                <span
                  data-testid={`mail-unread-dot-${it.msg.id}`}
                  title="Непрочитанное"
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full bg-sky-400"
                />
              )}
              <span
                className={`truncate text-[13px] ${
                  it.hasUnread ? "font-semibold text-white" : "font-medium text-slate-300"
                }`}
              >
                {highlightMatch(it.counterpart, searchQuery)}
              </span>
              {it.count > 1 && (
                <span
                  data-testid="mail-thread-count"
                  className="shrink-0 rounded-md bg-white/[0.12] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-sky-200 tabular-nums"
                >
                  {it.count}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1 text-[11px] text-slate-400 tabular-nums sm:group-hover:hidden">
              {it.isHigh && <AlertCircle className="h-3 w-3 text-rose-400" aria-label="Важное" />}
              {it.hasAtt && <Paperclip className="h-3 w-3 text-slate-400" />}
              <span className={it.hasUnread ? "font-medium text-sky-300" : ""}>
                {formatMailListDate(it.msg.receivedAt)}
              </span>
            </div>
          </div>

          <div
            className={`mt-0.5 truncate text-xs ${
              it.hasUnread ? "font-semibold text-slate-100" : "font-normal text-slate-300"
            }`}
          >
            {highlightMatch(it.msg.subject, searchQuery)}
          </div>

          {it.msg.bodyPreview && (
            <div
              className={`mt-0.5 ${compact ? "line-clamp-1" : "line-clamp-2"} text-[11px] leading-snug text-slate-400`}
            >
              {highlightMatch(it.msg.bodyPreview, searchQuery)}
            </div>
          )}
          {it.msg.categories && it.msg.categories.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {it.msg.categories.slice(0, 3).map((cat) => (
                <span
                  key={cat}
                  className="rounded-md border border-sky-500/30 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-sky-300"
                >
                  {cat}
                </span>
              ))}
            </div>
          )}
        </button>

        {/* Top-right hover triage overlay strictly on row 1 (zero layout shift on subject/preview!) */}
        <div
          className={`hidden sm:group-hover:flex items-center gap-0.5 absolute right-8 ${
            compact ? "top-1" : "top-1.5"
          } z-10 rounded-lg px-1 py-0.5 shadow-sm backdrop-blur-sm ${
            it.selected
              ? "bg-selection/95 border border-accent/30"
              : "bg-surface-elevated/95 border border-white/10"
          }`}
        >
          <button
            type="button"
            onClick={onToggleRead}
            title={it.hasUnread ? "Отметить прочитанным" : "Отметить непрочитанным"}
            className="flex h-6 w-6 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white transition"
          >
            {it.hasUnread ? <MailOpen className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
          </button>
          {folder !== "archive" && (
            <button
              type="button"
              onClick={onArchive}
              title="В архив"
              className="flex h-6 w-6 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white transition"
            >
              <Archive className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onDelete}
            title="Удалить"
            className="flex h-6 w-6 items-center justify-center rounded-md text-slate-300 hover:bg-rose-500/20 hover:text-rose-300 transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Flag button: amber always visible, inactive ghost flag appears cleanly on row hover */}
        <div className={`flex shrink-0 items-start ${compact ? "pt-1" : "pt-1.5"} pr-1`}>
          <button
            type="button"
            data-testid={`mail-flag-btn-${it.msg.id}`}
            aria-label={it.isFlagged ? "Снять флажок" : "Поставить флажок"}
            aria-pressed={it.isFlagged}
            title={it.isFlagged ? "Снять флажок (S)" : "Поставить флажок (S)"}
            onClick={onToggleFlag}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              it.isFlagged
                ? "text-amber-400 hover:bg-amber-500/15"
                : "text-slate-500/40 sm:text-slate-500 sm:opacity-0 sm:group-hover:opacity-70 hover:opacity-100! hover:bg-white/10 hover:text-amber-300"
            }`}
          >
            <Flag className={`h-3.5 w-3.5 ${it.isFlagged ? "fill-amber-400" : ""}`} />
          </button>
        </div>
      </article>
    </div>
  );
}
