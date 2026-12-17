import {
  STICKY_NOTE_COLORS,
  WHITEBOARD_TEMPLATES_META,
  type WhiteboardCollaboratorDTO,
  type WhiteboardDetailDTO,
  type WhiteboardFollowStateDTO,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import {
  Check,
  Copy,
  Download,
  Eye,
  LayoutTemplate,
  Link2,
  Lock,
  Pencil,
  Plus,
  Send,
  Share2,
  Sparkles,
  StickyNote,
  Trash2,
  Unlock,
  Users,
  Video,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { useDismissible } from "../ui/Primitives";

export interface WhiteboardToolbarProps {
  board: WhiteboardDetailDTO;
  tabs?: WhiteboardSummaryDTO[];
  activeTabId?: string | null;
  onSelectTab?: (boardId: string) => void;
  onCreateTab?: (templateId?: WhiteboardTemplateId) => void;
  onOpenAttachExisting?: () => void;
  onDeleteTab?: (boardId: string) => void;
  onRenameBoard?: (title: string) => Promise<void> | void;
  onToggleEditPolicy?: () => void;
  collaborators: WhiteboardCollaboratorDTO[];
  followState: WhiteboardFollowStateDTO;
  isFollowLeader: boolean;
  isFollowingLeader: boolean;
  followDetached: boolean;
  onToggleFollowMe: (active: boolean) => void;
  onDetachFollow: () => void;
  onReattachFollow: () => void;
  onInsertStickyNote: (color: { background: string; stroke: string }) => void;
  onInsertTemplate: (templateId: WhiteboardTemplateId) => void;
  onSelectLaserTool: () => void;
  onExportPng: () => void;
  onExportSvg: () => void;
  onSendSnapshotToChat?: () => void;
  onOpenShareModal?: () => void;
  onStartMeetingWithBoard?: () => void;
  onCopyLink?: () => void;
  copiedLink?: boolean;
  onHideStage?: () => void;
  onCloseStageForAll?: () => void;
  breakoutBadgeName?: string | null;
  compact?: boolean;
}

export function WhiteboardToolbar(p: WhiteboardToolbarProps) {
  const { board, collaborators } = p;
  const [stickyOpen, setStickyOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(board.title);

  const stickyRef = useRef<HTMLDivElement>(null);
  const tplRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  useDismissible(stickyOpen, () => setStickyOpen(false), [stickyRef]);
  useDismissible(tplOpen, () => setTplOpen(false), [tplRef]);
  useDismissible(exportOpen, () => setExportOpen(false), [exportRef]);

  const canEdit = board.permissions.canEdit;
  const canModerate = board.permissions.canModerate;
  const isLocked = board.editPolicy === "moderators_only";

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== board.title) void p.onRenameBoard?.(trimmed);
  };

  return (
    <div className="shrink-0 border-b border-white/[0.08] bg-surface-subtle">
      {p.tabs && p.tabs.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.06] px-2.5 py-1.5 lsm-scroll">
          {p.breakoutBadgeName && (
            <span className="shrink-0 rounded-md border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
              Зал: {p.breakoutBadgeName}
            </span>
          )}
          {p.tabs.map((tab) => {
            const active = tab.id === (p.activeTabId ?? board.id);
            return (
              <div
                key={tab.id}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition ${active ? "border-sky-400/40 bg-sky-500/20 text-white font-medium" : "border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]"}`}
              >
                <button
                  type="button"
                  data-testid={`wb-tab-${tab.id}`}
                  onClick={() => p.onSelectTab?.(tab.id)}
                  className="max-w-[160px] truncate cursor-pointer"
                >
                  {tab.title}
                </button>
                {p.onDeleteTab && tab.permissions.canDelete && p.tabs && p.tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Удалить доску ${tab.title}`}
                    data-testid={`wb-tab-delete-${tab.id}`}
                    onClick={() => p.onDeleteTab?.(tab.id)}
                    className="rounded p-0.5 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          {p.onCreateTab && (
            <button
              type="button"
              data-testid="wb-new-tab-btn"
              onClick={() => p.onCreateTab?.("blank")}
              title="Новая доска"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-dashed border-white/20 px-2 text-xs text-zinc-300 hover:bg-white/[0.08] hover:text-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Новая</span>
            </button>
          )}
          {p.onOpenAttachExisting && (
            <button
              type="button"
              data-testid="wb-attach-existing-btn"
              onClick={p.onOpenAttachExisting}
              title="Прикрепить существующую доску"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-xs text-zinc-300 hover:bg-white/[0.08] hover:text-white cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Из моих досок</span>
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {editingTitle && canModerate && p.onRenameBoard ? (
            <input
              autoFocus
              data-testid="wb-rename-input"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitle();
                if (e.key === "Escape") {
                  setTitleDraft(board.title);
                  setEditingTitle(false);
                }
              }}
              className="h-7 w-44 rounded-lg border border-sky-400/50 bg-canvas px-2 text-xs text-white focus:outline-none"
            />
          ) : (
            <button
              type="button"
              disabled={!canModerate || !p.onRenameBoard}
              onClick={() => {
                setTitleDraft(board.title);
                setEditingTitle(true);
              }}
              data-testid="wb-title-btn"
              className="inline-flex items-center gap-1 truncate max-w-[200px] rounded-md px-1.5 py-0.5 text-xs font-semibold text-white hover:bg-white/[0.06] disabled:hover:bg-transparent cursor-pointer disabled:cursor-default"
              title={canModerate ? "Нажмите, чтобы переименовать" : board.title}
            >
              <span className="truncate">{board.title}</span>
              {canModerate && p.onRenameBoard && (
                <Pencil className="h-3 w-3 shrink-0 text-zinc-400" />
              )}
            </button>
          )}

          {!canEdit && (
            <span
              data-testid="wb-readonly-badge"
              className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300"
            >
              <Lock className="h-3 w-3" />
              Только просмотр
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canEdit && (
            <>
              <div ref={stickyRef} className="relative">
                <button
                  type="button"
                  data-testid="wb-sticky-btn"
                  onClick={() => setStickyOpen((v) => !v)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
                >
                  <StickyNote className="h-3.5 w-3.5 text-amber-300" />
                  <span className="hidden sm:inline">Стикер</span>
                </button>
                {stickyOpen && (
                  <div className="absolute left-0 top-full z-40 mt-1.5 flex items-center gap-1.5 rounded-xl border border-white/15 bg-surface-elevated p-2 shadow-xl">
                    {STICKY_NOTE_COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        data-testid={`wb-sticky-color-${c.id}`}
                        title={c.label}
                        onClick={() => {
                          p.onInsertStickyNote({ background: c.background, stroke: c.stroke });
                          setStickyOpen(false);
                        }}
                        style={{ backgroundColor: c.background, borderColor: c.stroke }}
                        className="h-6 w-6 rounded-md border-2 transition hover:scale-110 cursor-pointer"
                      />
                    ))}
                  </div>
                )}
              </div>

              <div ref={tplRef} className="relative">
                <button
                  type="button"
                  data-testid="wb-templates-btn"
                  onClick={() => setTplOpen((v) => !v)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
                >
                  <LayoutTemplate className="h-3.5 w-3.5 text-sky-400" />
                  <span className="hidden sm:inline">Шаблоны</span>
                </button>
                {tplOpen && (
                  <div className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-white/15 bg-surface-elevated p-1.5 shadow-xl">
                    {WHITEBOARD_TEMPLATES_META.filter((t) => t.id !== "blank").map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`wb-tpl-${tpl.id}`}
                        onClick={() => {
                          p.onInsertTemplate(tpl.id);
                          setTplOpen(false);
                        }}
                        className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-white/[0.08] cursor-pointer"
                      >
                        <span className="text-xs font-medium text-white">{tpl.title}</span>
                        <span className="text-[10px] text-zinc-400">{tpl.description}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                data-testid="wb-laser-btn"
                onClick={p.onSelectLaserTool}
                title="Лазерная указка"
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-rose-400" />
                {!p.compact && <span className="hidden md:inline">Указка</span>}
              </button>
            </>
          )}

          {canModerate && p.onToggleEditPolicy && (
            <button
              type="button"
              data-testid="wb-lock-toggle-btn"
              onClick={p.onToggleEditPolicy}
              title={
                isLocked
                  ? "Разрешить рисование всем участникам"
                  : "Ограничить рисование только ведущими"
              }
              className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs transition cursor-pointer ${isLocked ? "border-amber-400/40 bg-amber-500/20 text-amber-200" : "border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]"}`}
            >
              {isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              <span className="hidden lg:inline">{isLocked ? "Только ведущие" : "Рисуют все"}</span>
            </button>
          )}

          {canModerate && (
            <button
              type="button"
              data-testid="wb-follow-toggle-btn"
              onClick={() => p.onToggleFollowMe(!p.isFollowLeader)}
              title="Синхронизировать область просмотра участников с вашим экраном"
              className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs transition cursor-pointer ${p.isFollowLeader ? "border-emerald-400/45 bg-emerald-500/20 text-emerald-200" : "border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]"}`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">
                {p.isFollowLeader ? "Веду за собой" : "Следовать за мной"}
              </span>
            </button>
          )}

          <div ref={exportRef} className="relative">
            <button
              type="button"
              data-testid="wb-export-menu-btn"
              onClick={() => setExportOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Экспорт</span>
            </button>
            {exportOpen && (
              <div className="absolute right-0 top-full z-40 mt-1.5 w-56 rounded-xl border border-white/15 bg-surface-elevated p-1.5 shadow-xl">
                <button
                  type="button"
                  data-testid="wb-export-png-btn"
                  onClick={() => {
                    setExportOpen(false);
                    p.onExportPng();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" />
                  Скачать PNG
                </button>
                <button
                  type="button"
                  data-testid="wb-export-svg-btn"
                  onClick={() => {
                    setExportOpen(false);
                    p.onExportSvg();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-violet-400" />
                  Скачать SVG
                </button>
                {p.onSendSnapshotToChat && (
                  <button
                    type="button"
                    data-testid="wb-snapshot-chat-btn"
                    onClick={() => {
                      setExportOpen(false);
                      p.onSendSnapshotToChat?.();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5 text-emerald-400" />
                    Отправить снимок в чат
                  </button>
                )}
              </div>
            )}
          </div>

          {p.onOpenShareModal && (
            <button
              type="button"
              data-testid="wb-share-chat-btn"
              onClick={p.onOpenShareModal}
              title="Поделиться доской в чате"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
            >
              <Share2 className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden md:inline">В чат</span>
            </button>
          )}

          {p.onStartMeetingWithBoard && (
            <button
              type="button"
              data-testid="wb-start-meeting-btn"
              onClick={p.onStartMeetingWithBoard}
              title="Создать и открыть встречу с этой доской"
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-sky-600 px-2.5 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
            >
              <Video className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Созвон</span>
            </button>
          )}

          {p.onCopyLink && (
            <button
              type="button"
              data-testid="wb-copy-link-btn"
              onClick={p.onCopyLink}
              title="Скопировать ссылку на доску"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
            >
              {p.copiedLink ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <div
            data-testid="wb-collaborators-count"
            title={collaborators.map((c) => c.displayName).join(", ") || "Участники"}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-xs text-zinc-300"
          >
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span>{collaborators.length}</span>
          </div>

          {p.onCloseStageForAll && (
            <button
              type="button"
              data-testid="wb-close-all-btn"
              onClick={p.onCloseStageForAll}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2 text-xs text-rose-200 hover:bg-rose-500/25 cursor-pointer"
            >
              Закрыть для всех
            </button>
          )}

          {p.onHideStage && (
            <button
              type="button"
              data-testid="wb-hide-btn"
              onClick={p.onHideStage}
              aria-label="Свернуть доску"
              title="Свернуть доску (для себя)"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/[0.12] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {(p.isFollowingLeader || (p.followState.active && p.followDetached)) && (
        <div
          data-testid="wb-follow-banner"
          className="flex items-center justify-between gap-2 border-t border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-200"
        >
          <span>
            {p.isFollowingLeader
              ? `Вы следуете за ${p.followState.leaderName || "ведущим"}`
              : `Ведущий ${p.followState.leaderName || ""} включил режим «Следовать за мной»`}
          </span>
          {p.isFollowingLeader ? (
            <button
              type="button"
              data-testid="wb-follow-detach-btn"
              onClick={p.onDetachFollow}
              className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-medium hover:bg-white/20 cursor-pointer"
            >
              Отвязаться
            </button>
          ) : (
            <button
              type="button"
              data-testid="wb-follow-reattach-btn"
              onClick={p.onReattachFollow}
              className="rounded-md bg-emerald-500/25 px-2 py-0.5 text-[11px] font-medium hover:bg-emerald-500/35 cursor-pointer"
            >
              Следовать
            </button>
          )}
        </div>
      )}
    </div>
  );
}
