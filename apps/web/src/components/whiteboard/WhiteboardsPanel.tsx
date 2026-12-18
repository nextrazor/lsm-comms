import {
  type ConversationSummaryDTO,
  type MeetingSummary,
  WHITEBOARD_TRASH_RETENTION_DAYS,
  type WhiteboardFolderColor,
  type WhiteboardFolderDTO,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { Loader2, PenTool, Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { EmptyState } from "../EmptyState";
import { WhiteboardCard } from "./WhiteboardCard";
import { WhiteboardConfirmDialog } from "./WhiteboardConfirmDialog";
import { WhiteboardCreateModal } from "./WhiteboardCreateModal";
import { WhiteboardEditorView } from "./WhiteboardEditorView";
import { WhiteboardFolderModal } from "./WhiteboardFolderModal";
import { WhiteboardFoldersSidebar, type WhiteboardNavTarget } from "./WhiteboardFoldersSidebar";

interface WhiteboardNotifyOptions {
  action?: { label: string; onClick: () => void };
  durationMs?: number;
}

export interface WhiteboardsPanelProps {
  token: string;
  conversations: ConversationSummaryDTO[];
  initialSlug?: string | null;
  onClearInitialSlug?: () => void;
  onJoinCreatedMeeting: (meeting: MeetingSummary) => void;
  onOpenConversation?: (conversationId: string) => void;
  onNotify?: (
    tone: "info" | "success" | "error",
    msg: string,
    opts?: WhiteboardNotifyOptions,
  ) => void;
}

type ConfirmAction =
  | { kind: "soft-delete"; board: WhiteboardSummaryDTO }
  | { kind: "permanent-delete"; board: WhiteboardSummaryDTO }
  | { kind: "empty-trash" }
  | { kind: "delete-folder"; folder: WhiteboardFolderDTO };

export function WhiteboardsPanel({
  token,
  conversations,
  initialSlug,
  onClearInitialSlug,
  onJoinCreatedMeeting,
  onNotify,
}: WhiteboardsPanelProps) {
  const [scope, setScope] = useState<"all" | "standalone" | "meeting">("all");
  const [activeNav, setActiveNav] = useState<WhiteboardNavTarget>({ kind: "all" });
  const [query, setQuery] = useState("");
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [folders, setFolders] = useState<WhiteboardFolderDTO[]>([]);
  const [trashCount, setTrashCount] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);
  const [openShareOnEnter, setOpenShareOnEnter] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<WhiteboardFolderDTO | null>(null);
  const [pendingMoveBoardId, setPendingMoveBoardId] = useState<string | null>(null);
  const [savingFolder, setSavingFolder] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const onClearInitialSlugRef = useRef(onClearInitialSlug);
  onClearInitialSlugRef.current = onClearInitialSlug;
  const loadListRequestIdRef = useRef(0);

  const isTrashView = activeNav.kind === "trash";
  const activeFolder =
    activeNav.kind === "folder" ? (folders.find((f) => f.id === activeNav.folderId) ?? null) : null;

  const loadFolders = useCallback(async () => {
    try {
      const res = await api.listWhiteboardFolders(token);
      setFolders(res.folders);
      setTrashCount(res.trashCount);
    } catch {
      // keep existing folder state on transient error
    }
  }, [token]);

  const loadList = useCallback(
    async (opts?: { silent?: boolean }) => {
      const requestId = ++loadListRequestIdRef.current;
      if (!opts?.silent) setLoadingList(true);
      try {
        const listScope = activeNav.kind === "trash" ? "trash" : scope;
        const folderId =
          activeNav.kind === "folder"
            ? activeNav.folderId
            : activeNav.kind === "unfiled"
              ? "unfiled"
              : undefined;
        const res = await api.listWhiteboards(token, { scope: listScope, folderId, q: query });
        if (requestId !== loadListRequestIdRef.current) return;
        setBoards(res.whiteboards);
        if (typeof res.trashCount === "number") setTrashCount(res.trashCount);
      } catch (err) {
        if (requestId !== loadListRequestIdRef.current) return;
        onNotifyRef.current?.(
          "error",
          err instanceof Error ? err.message : "Не удалось загрузить доски",
        );
      } finally {
        if (requestId === loadListRequestIdRef.current) {
          setLoadingList(false);
        }
      }
    },
    [activeNav, query, scope, token],
  );

  const refreshAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      await Promise.all([loadList(opts), loadFolders()]);
    },
    [loadFolders, loadList],
  );

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!initialSlug) return;
    let active = true;
    void api
      .getWhiteboardBySlug(token, initialSlug)
      .then((res) => {
        if (!active) return;
        setOpenShareOnEnter(false);
        setSelectedBoardId(res.whiteboard.id);
        onClearInitialSlugRef.current?.();
      })
      .catch((err) => {
        if (active) {
          onNotifyRef.current?.("error", err instanceof Error ? err.message : "Доска не найдена");
          onClearInitialSlugRef.current?.();
        }
      });
    return () => {
      active = false;
    };
  }, [initialSlug, token]);

  const handleCreate = async (input: {
    title: string;
    templateId: WhiteboardTemplateId;
    folderId: string | null;
  }) => {
    setCreating(true);
    try {
      const res = await api.createWhiteboard(token, input);
      setCreateOpen(false);
      setOpenShareOnEnter(false);
      setSelectedBoardId(res.whiteboard.id);
      void refreshAll({ silent: true });
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось создать доску");
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = useCallback(
    async (boardId: string, boardTitle: string) => {
      try {
        await api.restoreWhiteboard(token, boardId);
        await refreshAll({ silent: true });
        onNotifyRef.current?.("success", `Доска «${boardTitle}» восстановлена`);
      } catch (err) {
        onNotifyRef.current?.(
          "error",
          err instanceof Error ? err.message : "Не удалось восстановить доску",
        );
      }
    },
    [refreshAll, token],
  );

  const handleMoveToFolder = useCallback(
    async (boardId: string, folderId: string | null) => {
      try {
        await api.moveWhiteboardToFolder(token, boardId, { folderId });
        await refreshAll({ silent: true });
        const target = folderId ? folders.find((f) => f.id === folderId)?.name : null;
        onNotifyRef.current?.(
          "success",
          target ? `Доска перемещена в папку «${target}»` : "Доска убрана из папки",
        );
      } catch (err) {
        onNotifyRef.current?.(
          "error",
          err instanceof Error ? err.message : "Не удалось переместить доску",
        );
      }
    },
    [folders, refreshAll, token],
  );

  const handleSaveFolder = async (input: { name: string; color: WhiteboardFolderColor }) => {
    setSavingFolder(true);
    try {
      if (editingFolder) {
        const res = await api.updateWhiteboardFolder(token, editingFolder.id, input);
        setFolders(res.folders);
        setFolderModalOpen(false);
        setEditingFolder(null);
        await loadList({ silent: true });
        onNotify?.("success", `Папка «${input.name}» обновлена`);
      } else {
        const res = await api.createWhiteboardFolder(token, input);
        setFolders(res.folders);
        setFolderModalOpen(false);
        if (pendingMoveBoardId) {
          const targetBoardId = pendingMoveBoardId;
          setPendingMoveBoardId(null);
          await api.moveWhiteboardToFolder(token, targetBoardId, { folderId: res.folder.id });
          await refreshAll({ silent: true });
          onNotify?.("success", `Папка «${res.folder.name}» создана, доска перемещена`);
        } else {
          onNotify?.("success", `Папка «${res.folder.name}» создана`);
        }
      }
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось сохранить папку");
    } finally {
      setSavingFolder(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction || confirmBusy) return;
    setConfirmBusy(true);
    const action = confirmAction;
    try {
      if (action.kind === "soft-delete") {
        await api.deleteWhiteboard(token, action.board.id);
        if (selectedBoardId === action.board.id) setSelectedBoardId(null);
        setConfirmAction(null);
        await refreshAll({ silent: true });
        onNotify?.("info", `Доска «${action.board.title}» перемещена в корзину`, {
          durationMs: 10_000,
          action: {
            label: "Отменить",
            onClick: () => {
              void handleRestore(action.board.id, action.board.title);
            },
          },
        });
      } else if (action.kind === "permanent-delete") {
        await api.permanentlyDeleteWhiteboard(token, action.board.id);
        setConfirmAction(null);
        await refreshAll({ silent: true });
        onNotify?.("success", `Доска «${action.board.title}» удалена навсегда`);
      } else if (action.kind === "empty-trash") {
        const res = await api.emptyWhiteboardTrash(token);
        setConfirmAction(null);
        await refreshAll({ silent: true });
        onNotify?.(
          "success",
          res.deletedCount > 0 ? `Корзина очищена (${res.deletedCount})` : "Корзина пуста",
        );
      } else if (action.kind === "delete-folder") {
        const res = await api.deleteWhiteboardFolder(token, action.folder.id);
        setFolders(res.folders);
        if (activeNav.kind === "folder" && activeNav.folderId === action.folder.id) {
          setActiveNav({ kind: "all" });
        }
        setConfirmAction(null);
        await loadList({ silent: true });
        onNotify?.("success", `Папка «${action.folder.name}» удалена`);
      }
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось выполнить действие");
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleStartMeeting = async (boardId: string) => {
    try {
      const res = await api.createMeetingFromWhiteboard(token, boardId, {});
      onJoinCreatedMeeting(res.meeting);
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось создать встречу");
    }
  };

  if (selectedBoardId) {
    return (
      <WhiteboardEditorView
        token={token}
        boardId={selectedBoardId}
        conversations={conversations}
        initialShareOpen={openShareOnEnter}
        onBack={() => {
          setSelectedBoardId(null);
          setOpenShareOnEnter(false);
          void refreshAll({ silent: true });
        }}
        onJoinCreatedMeeting={onJoinCreatedMeeting}
        onNotify={(tone, msg) => onNotify?.(tone, msg)}
      />
    );
  }

  const confirmDialogProps = (() => {
    if (!confirmAction) return null;
    switch (confirmAction.kind) {
      case "soft-delete":
        return {
          title: "Переместить доску в корзину?",
          message: `Доска «${confirmAction.board.title}» будет перемещена в корзину и окончательно удалена через ${WHITEBOARD_TRASH_RETENTION_DAYS} дней. Её можно восстановить в любой момент.`,
          confirmLabel: "В корзину",
          tone: "warning" as const,
        };
      case "permanent-delete":
        return {
          title: "Удалить доску навсегда?",
          message: `Доска «${confirmAction.board.title}» и все её файлы будут удалены безвозвратно. Отменить это действие нельзя.`,
          confirmLabel: "Удалить навсегда",
          tone: "danger" as const,
        };
      case "empty-trash":
        return {
          title: "Очистить корзину?",
          message: `Все доски в корзине (${trashCount || boards.length}) будут удалены безвозвратно. Отменить это действие нельзя.`,
          confirmLabel: "Очистить корзину",
          tone: "danger" as const,
        };
      case "delete-folder":
        return {
          title: `Удалить папку «${confirmAction.folder.name}»?`,
          message: "Сами доски не удалятся — они останутся доступными в разделе «Все доски».",
          confirmLabel: "Удалить папку",
          tone: "warning" as const,
        };
    }
  })();

  const headingTitle = isTrashView
    ? "Корзина досок"
    : activeFolder
      ? activeFolder.name
      : activeNav.kind === "unfiled"
        ? "Доски без папки"
        : "Доски для рисования";

  return (
    <div className="flex flex-1 min-w-0 min-h-0 flex-col bg-canvas" data-testid="whiteboards-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-subtle px-4 sm:px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl ${isTrashView ? "bg-rose-500/15 text-rose-400" : "bg-sky-500/15 text-sky-400"}`}
          >
            {isTrashView ? <Trash2 className="h-4.5 w-4.5" /> : <PenTool className="h-4.5 w-4.5" />}
          </div>
          <div>
            <h2 className="text-base font-semibold text-fg">{headingTitle}</h2>
            <p className="text-xs text-fg-muted">
              {isTrashView
                ? `Удалённые доски хранятся ${WHITEBOARD_TRASH_RETENTION_DAYS} дней, затем удаляются автоматически`
                : "Совместные схемы, стикеры и макеты для встреч и чатов"}
            </p>
          </div>
        </div>
        {isTrashView ? (
          boards.length > 0 && (
            <button
              type="button"
              data-testid="wb-trash-empty-btn"
              onClick={() => setConfirmAction({ kind: "empty-trash" })}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              Очистить корзину
            </button>
          )
        ) : (
          <button
            type="button"
            data-testid="wb-create-btn"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-medium text-white hover:bg-accent/90 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Создать доску
          </button>
        )}
      </div>

      <div className="flex flex-1 min-h-0 flex-col md:flex-row">
        <WhiteboardFoldersSidebar
          folders={folders}
          trashCount={trashCount}
          activeNav={activeNav}
          onSelectNav={setActiveNav}
          onCreateFolder={() => {
            setEditingFolder(null);
            setPendingMoveBoardId(null);
            setFolderModalOpen(true);
          }}
          onEditFolder={(folder) => {
            setEditingFolder(folder);
            setPendingMoveBoardId(null);
            setFolderModalOpen(true);
          }}
          onDeleteFolder={(folder) => setConfirmAction({ kind: "delete-folder", folder })}
          onDropBoardToFolder={(boardId, folderId) => void handleMoveToFolder(boardId, folderId)}
        />

        <div className="flex flex-1 min-w-0 min-h-0 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 sm:px-6 py-2.5">
            {isTrashView ? (
              <div className="text-xs text-fg-muted">
                Восстановите нужную доску или удалите её навсегда прямо сейчас
              </div>
            ) : (
              <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
                {(
                  [
                    ["all", "Все"],
                    ["standalone", "Самостоятельные"],
                    ["meeting", "Из встреч"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`wb-filter-${id}`}
                    onClick={() => setScope(id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${scope === id ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-fg-muted hover:text-fg"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isTrashView ? "Поиск в корзине..." : "Поиск по названию..."}
                data-testid="wb-search-input"
                className="h-8 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-fg placeholder-fg-muted focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 lsm-scroll">
            {loadingList ? (
              <div className="flex items-center justify-center py-12 text-xs text-fg-muted">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Загрузка досок...
              </div>
            ) : boards.length === 0 ? (
              isTrashView ? (
                <EmptyState
                  icon={<Trash2 className="h-6 w-6 text-rose-400" />}
                  title="Корзина пуста"
                  description={`Удалённые доски попадают сюда и автоматически удаляются через ${WHITEBOARD_TRASH_RETENTION_DAYS} дней`}
                />
              ) : (
                <EmptyState
                  icon={<PenTool className="h-6 w-6 text-sky-400" />}
                  title={
                    activeFolder
                      ? `В папке «${activeFolder.name}» пока нет досок`
                      : "Пока нет досок"
                  }
                  description={
                    activeFolder
                      ? "Создайте новую доску в этой папке или перетащите сюда существующую"
                      : "Создайте первую интерактивную доску со стикерами, блок-схемами или канбаном"
                  }
                  primaryAction={{ label: "Создать доску", onClick: () => setCreateOpen(true) }}
                />
              )
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {boards.map((b) => (
                  <WhiteboardCard
                    key={b.id}
                    board={b}
                    folders={folders}
                    isTrash={isTrashView}
                    onOpen={(id) => {
                      setOpenShareOnEnter(false);
                      setSelectedBoardId(id);
                    }}
                    onStartMeeting={(id) => void handleStartMeeting(id)}
                    onShare={(id) => {
                      setOpenShareOnEnter(true);
                      setSelectedBoardId(id);
                    }}
                    onMoveToFolder={(id, folderId) => void handleMoveToFolder(id, folderId)}
                    onCreateFolderForBoard={(id) => {
                      setEditingFolder(null);
                      setPendingMoveBoardId(id);
                      setFolderModalOpen(true);
                    }}
                    onRequestDelete={(board) => setConfirmAction({ kind: "soft-delete", board })}
                    onRestore={(board) => void handleRestore(board.id, board.title)}
                    onRequestPermanentDelete={(board) =>
                      setConfirmAction({ kind: "permanent-delete", board })
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <WhiteboardCreateModal
        open={createOpen}
        folders={folders}
        defaultFolderId={activeNav.kind === "folder" ? activeNav.folderId : ""}
        creating={creating}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
      />

      <WhiteboardFolderModal
        open={folderModalOpen}
        folder={editingFolder}
        saving={savingFolder}
        onClose={() => {
          setFolderModalOpen(false);
          setEditingFolder(null);
          setPendingMoveBoardId(null);
        }}
        onSubmit={handleSaveFolder}
      />

      <WhiteboardConfirmDialog
        open={Boolean(confirmDialogProps)}
        title={confirmDialogProps?.title ?? ""}
        message={confirmDialogProps?.message ?? ""}
        confirmLabel={confirmDialogProps?.confirmLabel ?? "Удалить"}
        tone={confirmDialogProps?.tone ?? "danger"}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmAction(null);
        }}
        onConfirm={() => void executeConfirmedAction()}
      />
    </div>
  );
}
