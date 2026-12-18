import type { WhiteboardFolderDTO } from "@lsm/shared/client";
import { Folder, FolderPlus, Inbox, Layers, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { WHITEBOARD_FOLDER_COLOR_META } from "./whiteboardFolderColors";

export type WhiteboardNavTarget =
  | { kind: "all" }
  | { kind: "unfiled" }
  | { kind: "folder"; folderId: string }
  | { kind: "trash" };

export interface WhiteboardFoldersSidebarProps {
  folders: WhiteboardFolderDTO[];
  trashCount: number;
  activeNav: WhiteboardNavTarget;
  onSelectNav: (target: WhiteboardNavTarget) => void;
  onCreateFolder: () => void;
  onEditFolder: (folder: WhiteboardFolderDTO) => void;
  onDeleteFolder: (folder: WhiteboardFolderDTO) => void;
  onDropBoardToFolder: (boardId: string, folderId: string | null) => void;
}

const DRAG_MIME = "text/lsm-whiteboard-id";

export function WhiteboardFoldersSidebar({
  folders,
  trashCount,
  activeNav,
  onSelectNav,
  onCreateFolder,
  onEditFolder,
  onDeleteFolder,
  onDropBoardToFolder,
}: WhiteboardFoldersSidebarProps) {
  const [dragTarget, setDragTarget] = useState<string | null>(null);

  const handleDragOver = (e: React.DragEvent, targetKey: string) => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragTarget !== targetKey) setDragTarget(targetKey);
  };

  const handleDrop = (e: React.DragEvent, folderId: string | null) => {
    e.preventDefault();
    setDragTarget(null);
    const boardId = e.dataTransfer.getData(DRAG_MIME);
    if (boardId) onDropBoardToFolder(boardId, folderId);
  };

  const navItemCls = (selected: boolean, isDropTarget = false) =>
    `flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition cursor-pointer ${
      isDropTarget
        ? "bg-accent/20 text-fg ring-1 ring-accent"
        : selected
          ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
          : "text-fg-secondary hover:bg-white/[0.05] hover:text-fg"
    }`;

  return (
    <>
      {/* Compact horizontal navigation bar on small viewports */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line bg-surface-subtle/60 px-4 py-2 md:hidden lsm-scroll">
        <button
          type="button"
          onClick={() => onSelectNav({ kind: "all" })}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${activeNav.kind === "all" ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "border border-line bg-surface text-fg-secondary"}`}
        >
          <Layers className="h-3.5 w-3.5" />
          Все
        </button>
        {folders.length > 0 && (
          <button
            type="button"
            onClick={() => onSelectNav({ kind: "unfiled" })}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${activeNav.kind === "unfiled" ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "border border-line bg-surface text-fg-secondary"}`}
          >
            <Inbox className="h-3.5 w-3.5" />
            Без папки
          </button>
        )}
        {folders.map((f) => {
          const active = activeNav.kind === "folder" && activeNav.folderId === f.id;
          const colorMeta =
            WHITEBOARD_FOLDER_COLOR_META[f.color] ?? WHITEBOARD_FOLDER_COLOR_META.sky;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => onSelectNav({ kind: "folder", folderId: f.id })}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${active ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "border border-line bg-surface text-fg-secondary"}`}
            >
              <span className={`h-2 w-2 rounded-full ${colorMeta.dot}`} />
              <span className="max-w-[120px] truncate">{f.name}</span>
              <span className="text-[10px] opacity-70">{f.boardCount}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={onCreateFolder}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dashed border-line-strong px-2 py-1 text-xs text-fg-muted hover:text-fg cursor-pointer"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          Папка
        </button>
        <button
          type="button"
          onClick={() => onSelectNav({ kind: "trash" })}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${activeNav.kind === "trash" ? "bg-rose-500/20 text-rose-300" : "border border-line bg-surface text-fg-secondary"}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
          Корзина
          {trashCount > 0 && <span className="text-[10px] font-semibold">{trashCount}</span>}
        </button>
      </div>

      {/* Desktop sidebar */}
      <aside
        aria-label="Папки и корзина досок"
        className="hidden md:flex w-56 shrink-0 flex-col border-r border-line bg-surface-subtle/50 p-3"
      >
        <div className="space-y-1">
          <button
            type="button"
            data-testid="wb-nav-all"
            onClick={() => onSelectNav({ kind: "all" })}
            className={navItemCls(activeNav.kind === "all")}
          >
            <span className="flex items-center gap-2 truncate">
              <Layers className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="truncate">Все доски</span>
            </span>
          </button>

          {folders.length > 0 && (
            <button
              type="button"
              data-testid="wb-nav-unfiled"
              onClick={() => onSelectNav({ kind: "unfiled" })}
              onDragOver={(e) => handleDragOver(e, "unfiled")}
              onDragLeave={() => setDragTarget(null)}
              onDrop={(e) => handleDrop(e, null)}
              className={navItemCls(activeNav.kind === "unfiled", dragTarget === "unfiled")}
            >
              <span className="flex items-center gap-2 truncate">
                <Inbox className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                <span className="truncate">Без папки</span>
              </span>
            </button>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between px-2 pb-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
            Папки
          </span>
          <button
            type="button"
            data-testid="wb-folder-create-btn"
            onClick={onCreateFolder}
            title="Создать папку"
            aria-label="Создать папку"
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-fg-muted transition hover:bg-white/[0.08] hover:text-fg cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto lsm-scroll">
          {folders.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] leading-relaxed text-fg-muted">
              Создайте папки, чтобы группировать доски по проектам или командам
            </div>
          ) : (
            folders.map((f) => {
              const active = activeNav.kind === "folder" && activeNav.folderId === f.id;
              const isDrop = dragTarget === f.id;
              const colorMeta =
                WHITEBOARD_FOLDER_COLOR_META[f.color] ?? WHITEBOARD_FOLDER_COLOR_META.sky;
              return (
                <div
                  key={f.id}
                  data-testid={`wb-nav-folder-row-${f.id}`}
                  className={`group flex items-center gap-1 rounded-xl pr-1 transition ${
                    isDrop
                      ? "bg-accent/20 ring-1 ring-accent"
                      : active
                        ? "bg-[var(--lsm-selection-bg)]"
                        : "hover:bg-white/[0.05]"
                  }`}
                >
                  <button
                    type="button"
                    data-testid={`wb-nav-folder-${f.id}`}
                    onClick={() => onSelectNav({ kind: "folder", folderId: f.id })}
                    onDragOver={(e) => handleDragOver(e, f.id)}
                    onDragLeave={() => setDragTarget(null)}
                    onDrop={(e) => handleDrop(e, f.id)}
                    className={`flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-2 text-left text-xs font-medium cursor-pointer ${active ? "text-[var(--lsm-selection-text)]" : "text-fg-secondary group-hover:text-fg"}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${colorMeta.dot}`} />
                      <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      <span className="truncate">{f.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-fg-muted">{f.boardCount}</span>
                  </button>
                  <div className="flex shrink-0 items-center opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      type="button"
                      data-testid={`wb-folder-edit-${f.id}`}
                      aria-label={`Переименовать папку ${f.name}`}
                      title="Редактировать папку"
                      onClick={() => onEditFolder(f)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-white/[0.08] hover:text-fg cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      data-testid={`wb-folder-delete-${f.id}`}
                      aria-label={`Удалить папку ${f.name}`}
                      title="Удалить папку"
                      onClick={() => onDeleteFolder(f)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="mt-3 border-t border-line pt-2.5">
          <button
            type="button"
            data-testid="wb-nav-trash"
            onClick={() => onSelectNav({ kind: "trash" })}
            className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition cursor-pointer ${
              activeNav.kind === "trash"
                ? "bg-rose-500/15 text-rose-300"
                : "text-fg-secondary hover:bg-white/[0.05] hover:text-fg"
            }`}
          >
            <span className="flex items-center gap-2">
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>Корзина</span>
            </span>
            {trashCount > 0 && (
              <span
                data-testid="wb-trash-count-badge"
                className="rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300"
              >
                {trashCount}
              </span>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
