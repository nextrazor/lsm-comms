import {
  formatWhiteboardTrashCountdown,
  type WhiteboardFolderDTO,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import {
  Calendar,
  Check,
  Clock,
  FolderInput,
  FolderPlus,
  RotateCcw,
  Share2,
  Trash2,
  Video,
} from "lucide-react";
import { useRef, useState } from "react";
import { useDismissible } from "../ui/Primitives";
import { WHITEBOARD_FOLDER_COLOR_META } from "./whiteboardFolderColors";

export interface WhiteboardCardProps {
  board: WhiteboardSummaryDTO;
  folders: WhiteboardFolderDTO[];
  isTrash: boolean;
  onOpen: (boardId: string) => void;
  onStartMeeting: (boardId: string) => void;
  onShare: (boardId: string) => void;
  onMoveToFolder: (boardId: string, folderId: string | null) => void;
  onCreateFolderForBoard: (boardId: string) => void;
  onRequestDelete: (board: WhiteboardSummaryDTO) => void;
  onRestore: (board: WhiteboardSummaryDTO) => void;
  onRequestPermanentDelete: (board: WhiteboardSummaryDTO) => void;
}

export function WhiteboardCard({
  board,
  folders,
  isTrash,
  onOpen,
  onStartMeeting,
  onShare,
  onMoveToFolder,
  onCreateFolderForBoard,
  onRequestDelete,
  onRestore,
  onRequestPermanentDelete,
}: WhiteboardCardProps) {
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismissible(folderMenuOpen, () => setFolderMenuOpen(false), [menuRef]);

  const folderMeta = board.folderColor
    ? (WHITEBOARD_FOLDER_COLOR_META[board.folderColor] ?? WHITEBOARD_FOLDER_COLOR_META.sky)
    : null;

  if (isTrash) {
    const countdown = formatWhiteboardTrashCountdown(board.daysUntilPurge ?? 0);
    const urgent = (board.daysUntilPurge ?? 0) <= 3;
    return (
      <div
        data-testid={`wb-trash-card-${board.id}`}
        className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface p-4"
      >
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-left text-sm font-semibold text-fg-secondary line-clamp-2">
              {board.title}
            </span>
            <span className="shrink-0 rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-fg-muted">
              {board.scope === "meeting" ? "Встреча" : "Доска"}
            </span>
          </div>
          {board.folderName && folderMeta && (
            <div className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-medium opacity-80">
              <span className={`h-1.5 w-1.5 rounded-full ${folderMeta.dot}`} />
              <span className="max-w-[160px] truncate text-fg-secondary">{board.folderName}</span>
            </div>
          )}
          <div
            data-testid={`wb-trash-countdown-${board.id}`}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${urgent ? "bg-rose-500/15 text-rose-300" : "bg-amber-500/12 text-amber-300"}`}
          >
            <Clock className="h-3 w-3 shrink-0" />
            <span>{countdown}</span>
          </div>
          <div className="text-[11px] text-fg-muted">
            Элементов: {board.elementCount}
            {board.deletedAt
              ? ` · В корзине с ${new Date(board.deletedAt).toLocaleDateString("ru-RU")}`
              : ""}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
          <button
            type="button"
            data-testid={`wb-restore-${board.id}`}
            onClick={() => onRestore(board)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Восстановить
          </button>
          <button
            type="button"
            data-testid={`wb-delete-permanent-${board.id}`}
            onClick={() => onRequestPermanentDelete(board)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Удалить сейчас
          </button>
        </div>
      </div>
    );
  }

  return (
    <article
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/lsm-whiteboard-id", board.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      data-testid={`wb-card-${board.id}`}
      className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface p-4 transition hover:border-accent/40"
    >
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            data-testid={`wb-open-${board.id}`}
            onClick={() => onOpen(board.id)}
            className="text-left text-sm font-semibold text-fg hover:text-accent cursor-pointer line-clamp-2"
          >
            {board.title}
          </button>
          <span className="shrink-0 rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-fg-muted">
            {board.scope === "meeting" ? "Встреча" : "Доска"}
          </span>
        </div>

        {board.folderName && folderMeta && (
          <div
            data-testid={`wb-card-folder-${board.id}`}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-medium ${folderMeta.badge}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${folderMeta.dot}`} />
            <span className="max-w-[160px] truncate">{board.folderName}</span>
          </div>
        )}

        {board.meetingTitle && (
          <div className="flex items-center gap-1 text-[11px] text-fg-muted">
            <Calendar className="h-3 w-3 shrink-0" />
            <span className="truncate">{board.meetingTitle}</span>
          </div>
        )}
        <div className="text-[11px] text-fg-muted">
          Элементов: {board.elementCount} · Обновлена{" "}
          {new Date(board.updatedAt).toLocaleDateString("ru-RU")}
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5 border-t border-line pt-2.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onOpen(board.id)}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent/15 px-2.5 text-xs font-medium text-accent hover:bg-accent/25 cursor-pointer"
          >
            Открыть
          </button>
          <button
            type="button"
            onClick={() => onStartMeeting(board.id)}
            title="Запустить встречу с этой доской"
            aria-label="Запустить встречу с этой доской"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-xs text-fg-secondary hover:bg-white/[0.06] cursor-pointer"
          >
            <Video className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onShare(board.id)}
            title="Поделиться в чате"
            aria-label="Поделиться в чате"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-xs text-fg-secondary hover:bg-white/[0.06] cursor-pointer"
          >
            <Share2 className="h-3.5 w-3.5" />
          </button>
          <div ref={menuRef} className="relative">
            <button
              type="button"
              data-testid={`wb-move-folder-btn-${board.id}`}
              onClick={() => setFolderMenuOpen((v) => !v)}
              title="Переместить в папку"
              aria-label="Переместить в папку"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-xs text-fg-secondary hover:bg-white/[0.06] cursor-pointer"
            >
              <FolderInput className="h-3.5 w-3.5" />
            </button>
            {folderMenuOpen && (
              <div
                data-testid={`wb-move-folder-menu-${board.id}`}
                className="absolute bottom-full left-0 z-40 mb-1.5 w-52 rounded-xl border border-line-strong bg-surface-elevated p-1.5 shadow-xl"
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  Переместить в папку
                </div>
                <button
                  type="button"
                  data-testid={`wb-move-folder-none-${board.id}`}
                  onClick={() => {
                    setFolderMenuOpen(false);
                    onMoveToFolder(board.id, null);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-fg-secondary hover:bg-white/[0.07] hover:text-fg cursor-pointer"
                >
                  <span>Без папки</span>
                  {!board.folderId && <Check className="h-3.5 w-3.5 text-accent" />}
                </button>
                {folders.map((f) => {
                  const meta =
                    WHITEBOARD_FOLDER_COLOR_META[f.color] ?? WHITEBOARD_FOLDER_COLOR_META.sky;
                  const selected = board.folderId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      data-testid={`wb-move-folder-opt-${board.id}-${f.id}`}
                      onClick={() => {
                        setFolderMenuOpen(false);
                        onMoveToFolder(board.id, f.id);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-fg-secondary hover:bg-white/[0.07] hover:text-fg cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />
                        <span className="truncate">{f.name}</span>
                      </span>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                    </button>
                  );
                })}
                <div className="mt-1 border-t border-line pt-1">
                  <button
                    type="button"
                    data-testid={`wb-move-folder-create-${board.id}`}
                    onClick={() => {
                      setFolderMenuOpen(false);
                      onCreateFolderForBoard(board.id);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-accent hover:bg-accent/10 cursor-pointer"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    Новая папка…
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        {board.permissions.canDelete && (
          <button
            type="button"
            data-testid={`wb-delete-${board.id}`}
            onClick={() => onRequestDelete(board)}
            title="Переместить в корзину"
            aria-label={`Удалить доску ${board.title}`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </article>
  );
}
