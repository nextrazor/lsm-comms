import type {
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
} from "@lsm/shared/client";
import {
  Archive,
  ArrowLeft,
  CalendarPlus,
  ChevronDown,
  ChevronUp,
  Flag,
  FolderInput,
  Forward,
  Layers,
  Loader2,
  Mail,
  MailOpen,
  MoreHorizontal,
  Printer,
  Reply,
  ReplyAll,
  ShieldAlert,
  Tag,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const PRESET_CATEGORIES = ["Срочно", "В работе", "Финансы", "Клиенты", "Личное"] as const;

export interface MailThreadHeaderProps {
  latestInThread: ExchangeMailMessageDTO;
  displayedCount: number;
  threadLoading: boolean;
  threadHasUnread: boolean;
  threadFlagged: boolean;
  allExpanded: boolean;
  folders: ExchangeMailFolderDTO[];
  mailSettings: ExchangeMailSettingsDTO;
  onMobileBack?: () => void;
  onToggleExpandAll: () => void;
  onToggleThreadFlag: () => void;
  onMarkThreadRead: () => void;
  onReply: (mode: "reply" | "reply_all" | "forward") => void;
  onScheduleMeeting: () => void;
  onMoveThread: (targetFolder: ExchangeMailFolder) => void;
  onDeleteThread: () => void;
  onPrintThread: () => void;
  onSetCategories?: (categories: string[]) => void;
  onOpenDraftInCompose?: () => void;
}

export function MailThreadHeader({
  latestInThread,
  displayedCount,
  threadLoading,
  threadHasUnread,
  threadFlagged,
  allExpanded,
  folders,
  mailSettings,
  onMobileBack,
  onToggleExpandAll,
  onToggleThreadFlag,
  onMarkThreadRead,
  onReply,
  onScheduleMeeting,
  onMoveThread,
  onDeleteThread,
  onPrintThread,
  onSetCategories,
  onOpenDraftInCompose,
}: MailThreadHeaderProps) {
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const mobileMoreMenuRef = useRef<HTMLDivElement | null>(null);
  const desktopMoreMenuRef = useRef<HTMLDivElement | null>(null);
  const moveTargets = folders.filter((f) => f.id !== latestInThread.folder);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      const inMobile = mobileMoreMenuRef.current?.contains(t) ?? false;
      const inDesktop = desktopMoreMenuRef.current?.contains(t) ?? false;
      if (!inMobile && !inDesktop) setMoreMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  const renderMoreDropdown = () =>
    moreMenuOpen && (
      <div
        data-testid="mail-reader-more-menu"
        className="lsm-scroll absolute right-0 top-10 z-30 max-h-80 w-56 overflow-y-auto rounded-xl border border-white/10 bg-surface-elevated p-1.5 shadow-2xl space-y-0.5 text-xs"
      >
        <button
          type="button"
          onClick={() => {
            setMoreMenuOpen(false);
            onScheduleMeeting();
          }}
          className="flex md:hidden w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sky-300 hover:bg-white/10"
        >
          <CalendarPlus className="h-3.5 w-3.5" />
          Назначить встречу
        </button>
        <button
          type="button"
          onClick={() => {
            setMoreMenuOpen(false);
            onMarkThreadRead();
          }}
          className="flex md:hidden w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/10"
        >
          {threadHasUnread ? (
            <MailOpen className="h-3.5 w-3.5" />
          ) : (
            <Mail className="h-3.5 w-3.5" />
          )}
          {threadHasUnread ? "Отметить прочитанной" : "Отметить непрочитанным"}
        </button>
        <button
          type="button"
          onClick={() => {
            setMoreMenuOpen(false);
            onMoveThread(latestInThread.folder === "junkemail" ? "inbox" : "junkemail");
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/10"
        >
          <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
          {latestInThread.folder === "junkemail" ? "Не спам (во Входящие)" : "В спам"}
        </button>
        <button
          type="button"
          onClick={() => {
            setMoreMenuOpen(false);
            onPrintThread();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/10"
        >
          <Printer className="h-3.5 w-3.5 text-slate-400" />
          Печать переписки
        </button>

        {onSetCategories && (
          <div className="border-t border-white/[0.08] pt-1.5 mt-1 px-1.5 pb-1 space-y-1.5">
            <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <Tag className="h-3 w-3" />
              Метки Exchange
            </div>
            <div className="flex flex-wrap gap-1">
              {PRESET_CATEGORIES.map((cat) => {
                const cur = latestInThread.categories ?? [];
                const active = cur.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      onSetCategories(active ? cur.filter((c) => c !== cat) : [...cur, cat])
                    }
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                      active
                        ? "border-sky-400/50 bg-sky-500/25 text-sky-200"
                        : "border-white/10 bg-canvas/70 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {moveTargets.length > 0 && (
          <div className="md:hidden border-t border-white/[0.08] pt-1 mt-1">
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Переместить в папку
            </div>
            {moveTargets.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onMoveThread(f.id);
                }}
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

  return (
    <div className="shrink-0 border-b border-white/[0.06] bg-surface px-3 sm:px-5 py-2 sm:py-2.5 space-y-1.5 sm:space-y-2">
      {/* Mobile compact single-bar navigation (Apple Mail / Gmail iOS pattern) */}
      <div className="flex md:hidden items-center justify-between gap-1.5">
        {onMobileBack ? (
          <button
            type="button"
            data-testid="mobile-mail-back-btn"
            onClick={onMobileBack}
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-sky-300 hover:bg-white/[0.06]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Назад</span>
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleThreadFlag}
            aria-label={threadFlagged ? "Снять флажок" : "Поставить флажок"}
            className={`rounded-lg p-1.5 transition ${
              threadFlagged ? "bg-amber-500/15 text-amber-400" : "text-slate-300 hover:bg-white/10"
            }`}
          >
            <Flag className={`h-4 w-4 ${threadFlagged ? "fill-amber-400" : ""}`} />
          </button>
          {latestInThread.folder !== "archive" && (
            <button
              type="button"
              onClick={() => onMoveThread("archive")}
              aria-label="В архив"
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"
            >
              <Archive className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onDeleteThread}
            aria-label="Удалить"
            className="rounded-lg p-1.5 text-slate-300 hover:text-rose-300"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          {displayedCount > 1 && (
            <button
              type="button"
              onClick={onToggleExpandAll}
              className="inline-flex items-center gap-0.5 rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-[11px] font-medium text-slate-300"
            >
              {allExpanded ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
              <span>{allExpanded ? "Свернуть" : `Все (${displayedCount})`}</span>
            </button>
          )}
          <div ref={mobileMoreMenuRef} className="relative">
            <button
              type="button"
              aria-label="Ещё"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {renderMoreDropdown()}
          </div>
        </div>
      </div>

      {/* Subject row (compact on mobile, full with Flag on desktop) */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <h1 className="text-[14px] sm:text-base font-semibold leading-snug text-white break-words">
              {latestInThread.subject}
            </h1>
            {mailSettings.groupByConversation && displayedCount > 1 && (
              <span
                data-testid="mail-reader-thread-badge"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[10px] sm:text-[11px] font-medium text-sky-300"
              >
                <Layers className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
                {displayedCount} в переписке
              </span>
            )}
            {latestInThread.folder === "drafts" && onOpenDraftInCompose && (
              <button
                type="button"
                data-testid="mail-edit-draft-btn"
                onClick={onOpenDraftInCompose}
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/30 transition"
              >
                Продолжить черновик
              </button>
            )}
            {threadLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />}
          </div>
        </div>

        <button
          type="button"
          data-testid="mail-reader-flag-btn"
          onClick={onToggleThreadFlag}
          title={threadFlagged ? "Снять флажок со всей переписки (S)" : "Поставить флажок (S)"}
          aria-pressed={threadFlagged}
          className={`hidden md:inline-flex shrink-0 rounded-xl border p-2 transition ${
            threadFlagged
              ? "border-amber-500/40 bg-amber-500/15 text-amber-400"
              : "border-white/10 bg-surface-elevated text-slate-400 hover:text-amber-300"
          }`}
        >
          <Flag className={`h-4 w-4 ${threadFlagged ? "fill-amber-400" : ""}`} />
        </button>
      </div>

      {/* Desktop single-row action toolbar — uniform h-8 rounded-lg geometry */}
      <div className="hidden md:flex flex-wrap items-center gap-1 min-w-0">
        <button
          type="button"
          data-testid="mail-reply-btn"
          onClick={() => onReply("reply")}
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
            mailSettings.defaultReplyAction === "reply"
              ? "bg-accent text-white hover:bg-accent-hover"
              : "border border-white/10 bg-surface-elevated text-slate-200 hover:bg-surface-hover"
          }`}
        >
          <Reply className="h-3.5 w-3.5" />
          <span>Ответить</span>
        </button>
        <button
          type="button"
          data-testid="mail-reply-all-btn"
          onClick={() => onReply("reply_all")}
          title="Ответить всем (A)"
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition ${
            mailSettings.defaultReplyAction === "reply_all"
              ? "bg-accent text-white hover:bg-accent-hover"
              : "border border-white/10 bg-surface-elevated text-slate-200 hover:bg-surface-hover"
          }`}
        >
          <ReplyAll className="h-3.5 w-3.5" />
          <span className="hidden 2xl:inline">Ответить всем</span>
          <span className="2xl:hidden">Всем</span>
        </button>
        <button
          type="button"
          data-testid="mail-forward-btn"
          onClick={() => onReply("forward")}
          title="Переслать (F)"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2 text-xs font-medium text-slate-200 hover:bg-surface-hover transition"
        >
          <Forward className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Переслать</span>
        </button>

        <div className="h-5 w-px shrink-0 bg-white/[0.08] mx-0.5" />

        <button
          type="button"
          data-testid="mail-schedule-meeting-btn"
          onClick={onScheduleMeeting}
          title="Назначить встречу по письму"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition"
        >
          <CalendarPlus className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Встреча</span>
        </button>

        {latestInThread.folder !== "archive" && (
          <button
            type="button"
            data-testid="mail-archive-btn"
            onClick={() => onMoveThread("archive")}
            title="В архив (E)"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-surface-elevated text-slate-300 hover:bg-surface-hover hover:text-white transition"
          >
            <Archive className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="relative inline-flex shrink-0 items-center">
          <FolderInput className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
          <select
            data-testid="mail-move-folder-select"
            value=""
            onChange={(e) => {
              if (e.target.value) onMoveThread(e.target.value);
            }}
            title="Переместить переписку в папку"
            className="min-h-0! h-8! w-[84px] rounded-lg! border-white/10! bg-surface-elevated! py-0! pl-6! pr-5! text-xs text-slate-200 focus:outline-none cursor-pointer"
          >
            <option value="">Папка</option>
            {moveTargets.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          data-testid="mail-reader-toggle-read-btn"
          onClick={onMarkThreadRead}
          title={
            threadHasUnread ? "Отметить переписку прочитанной (U)" : "Отметить непрочитанным (U)"
          }
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-surface-elevated text-slate-300 hover:text-white transition"
        >
          {threadHasUnread ? (
            <MailOpen className="h-3.5 w-3.5" />
          ) : (
            <Mail className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          data-testid="mail-delete-btn"
          onClick={onDeleteThread}
          title={
            latestInThread.folder === "deleteditems"
              ? "Удалить навсегда"
              : "Удалить (переместить в Удалённые)"
          }
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-surface-elevated text-slate-300 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 transition"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {displayedCount > 1 && (
            <button
              type="button"
              data-testid="mail-toggle-expand-all-btn"
              onClick={onToggleExpandAll}
              title={allExpanded ? "Свернуть ранние письма" : "Развернуть всю переписку"}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2 text-xs font-medium text-slate-300 hover:text-white transition"
            >
              {allExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Свернуть</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Все ({displayedCount})</span>
                </>
              )}
            </button>
          )}

          <div ref={desktopMoreMenuRef} className="relative">
            <button
              type="button"
              data-testid="mail-reader-more-btn"
              aria-label="Дополнительные действия"
              onClick={() => setMoreMenuOpen((v) => !v)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-surface-elevated text-slate-300 hover:text-white transition"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {renderMoreDropdown()}
          </div>
        </div>
      </div>
    </div>
  );
}
