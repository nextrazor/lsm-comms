import {
  buildWhiteboardShareUrl,
  type ConversationSummaryDTO,
  type MeetingSummary,
  WHITEBOARD_TEMPLATES_META,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import {
  ArrowLeft,
  Calendar,
  Loader2,
  PenTool,
  Plus,
  Search,
  Share2,
  Trash2,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useTheme } from "../../lib/theme";
import { EmptyState } from "../EmptyState";
import { Modal } from "../ui/Primitives";
import { useWhiteboardRoom } from "./useWhiteboardRoom";
import { WhiteboardCanvas, type WhiteboardCanvasHandle } from "./WhiteboardCanvas";
import { WhiteboardShareModal } from "./WhiteboardShareModal";
import { WhiteboardToolbar } from "./WhiteboardToolbar";

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface WhiteboardsPanelProps {
  token: string;
  conversations: ConversationSummaryDTO[];
  initialSlug?: string | null;
  onClearInitialSlug?: () => void;
  onJoinCreatedMeeting: (meeting: MeetingSummary) => void;
  onOpenConversation?: (conversationId: string) => void;
  onNotify?: (tone: "info" | "success" | "error", msg: string) => void;
}

export function WhiteboardsPanel({
  token,
  conversations,
  initialSlug,
  onClearInitialSlug,
  onJoinCreatedMeeting,
  onNotify,
}: WhiteboardsPanelProps) {
  const { theme } = useTheme();
  const [scope, setScope] = useState<"all" | "standalone" | "meeting">("all");
  const [query, setQuery] = useState("");
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newTemplate, setNewTemplate] = useState<WhiteboardTemplateId>("blank");
  const [creating, setCreating] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const onClearInitialSlugRef = useRef(onClearInitialSlug);
  onClearInitialSlugRef.current = onClearInitialSlug;
  const loadListRequestIdRef = useRef(0);

  const loadList = useCallback(
    async (opts?: { silent?: boolean }) => {
      const requestId = ++loadListRequestIdRef.current;
      if (!opts?.silent) setLoadingList(true);
      try {
        const res = await api.listWhiteboards(token, { scope, q: query });
        if (requestId !== loadListRequestIdRef.current) return;
        setBoards(res.whiteboards);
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
    [query, scope, token],
  );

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

  const room = useWhiteboardRoom({
    token,
    boardId: selectedBoardId,
    onError: (msg) => onNotifyRef.current?.("error", msg),
    onDeleted: () => {
      setSelectedBoardId(null);
      void loadList({ silent: true });
    },
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await api.createWhiteboard(token, {
        title: newTitle.trim() || "Новая доска",
        templateId: newTemplate,
      });
      setCreateOpen(false);
      setNewTitle("");
      setNewTemplate("blank");
      setSelectedBoardId(res.whiteboard.id);
      void loadList({ silent: true });
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось создать доску");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteWhiteboard(token, id);
      if (selectedBoardId === id) setSelectedBoardId(null);
      await loadList({ silent: true });
      onNotify?.("success", "Доска удалена");
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось удалить доску");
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

  const handleSnapshotToChat = async () => {
    if (!canvasRef.current || !room.board) return;
    const convId = conversations[0]?.id;
    if (!convId) {
      setShareModalOpen(true);
      return;
    }
    try {
      const blob = await canvasRef.current.exportPngBlob();
      const file = new File([blob], `${room.board.slug}-snapshot.png`, { type: "image/png" });
      await api.sendWhiteboardSnapshotToChat(token, room.board.id, {
        conversationId: convId,
        file,
      });
      onNotify?.("success", `Снимок отправлен в чат «${conversations[0]!.title}»`);
    } catch (err) {
      onNotify?.("error", err instanceof Error ? err.message : "Не удалось отправить снимок");
    }
  };

  if (selectedBoardId) {
    return (
      <div
        className="flex flex-1 min-w-0 min-h-0 flex-col bg-canvas"
        data-testid="whiteboard-editor-view"
      >
        <div className="flex items-center gap-2 border-b border-line bg-surface-subtle px-3 py-1.5">
          <button
            type="button"
            data-testid="wb-back-to-list-btn"
            onClick={() => {
              setSelectedBoardId(null);
              void loadList({ silent: true });
            }}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2.5 text-xs text-fg-secondary hover:bg-white/[0.06] hover:text-fg cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Все доски
          </button>
          {room.board?.meetingTitle && (
            <span className="truncate text-xs text-fg-muted">
              Встреча: {room.board.meetingTitle}
            </span>
          )}
        </div>

        {room.loading && !room.board ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Открытие доски...</span>
          </div>
        ) : room.error && !room.board ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
            <p className="text-sm text-rose-400">{room.error}</p>
            <button
              type="button"
              onClick={() => setSelectedBoardId(null)}
              className="rounded-xl bg-accent px-4 py-2 text-xs text-white cursor-pointer"
            >
              Назад к списку
            </button>
          </div>
        ) : room.board ? (
          <>
            <WhiteboardToolbar
              board={room.board}
              onRenameBoard={async (title) => {
                await api.updateWhiteboard(token, room.board!.id, { title });
              }}
              onToggleEditPolicy={async () => {
                const next =
                  room.board!.editPolicy === "moderators_only"
                    ? "all_participants"
                    : "moderators_only";
                await api.updateWhiteboard(token, room.board!.id, { editPolicy: next });
              }}
              collaborators={room.collaborators}
              followState={room.followState}
              isFollowLeader={room.isFollowLeader}
              isFollowingLeader={room.isFollowingLeader}
              followDetached={room.followDetached}
              onToggleFollowMe={room.toggleFollowMe}
              onDetachFollow={room.detachFollow}
              onReattachFollow={room.reattachFollow}
              onInsertStickyNote={(c) => canvasRef.current?.insertStickyNote(c)}
              onInsertTemplate={(tpl) => canvasRef.current?.insertTemplate(tpl)}
              onSelectLaserTool={() => canvasRef.current?.setLaserTool()}
              onExportPng={async () => {
                if (!canvasRef.current || !room.board) return;
                triggerBlobDownload(
                  await canvasRef.current.exportPngBlob(),
                  `${room.board.slug}.png`,
                );
              }}
              onExportSvg={async () => {
                if (!canvasRef.current || !room.board) return;
                triggerBlobDownload(
                  await canvasRef.current.exportSvgBlob(),
                  `${room.board.slug}.svg`,
                );
              }}
              onSendSnapshotToChat={() => void handleSnapshotToChat()}
              onOpenShareModal={() => setShareModalOpen(true)}
              onStartMeetingWithBoard={() => void handleStartMeeting(room.board!.id)}
              onCopyLink={() => {
                const url = buildWhiteboardShareUrl(window.location.origin, room.board!.slug);
                void navigator.clipboard?.writeText(url).catch(() => {});
                setCopiedLink(true);
                window.setTimeout(() => setCopiedLink(false), 1800);
              }}
              copiedLink={copiedLink}
            />
            <div className="relative flex-1 min-h-0">
              <WhiteboardCanvas
                ref={canvasRef}
                board={room.board}
                theme={theme}
                readOnly={!room.board.permissions.canEdit}
                onApiReady={room.attachExcalidrawApi}
                onSceneChange={room.handleSceneChange}
                onPointerUpdate={room.handlePointerUpdate}
                onScrollChange={room.handleScrollChange}
              />
            </div>
            <WhiteboardShareModal
              open={shareModalOpen}
              onClose={() => setShareModalOpen(false)}
              token={token}
              boardId={room.board.id}
              boardTitle={room.board.title}
              conversations={conversations}
              onShared={() => onNotify?.("success", "Ссылка на доску отправлена в чат")}
            />
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-w-0 min-h-0 flex-col bg-canvas" data-testid="whiteboards-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-subtle px-4 sm:px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
            <PenTool className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-fg">Доски для рисования</h2>
            <p className="text-xs text-fg-muted">
              Совместные схемы, стикеры и макеты для встреч и чатов
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="wb-create-btn"
          onClick={() => setCreateOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-medium text-white hover:bg-accent/90 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Создать доску
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 sm:px-6 py-2.5">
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
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию..."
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
          <EmptyState
            icon={<PenTool className="h-6 w-6 text-sky-400" />}
            title="Пока нет досок"
            description="Создайте первую интерактивную доску со стикерами, блок-схемами или канбаном"
            primaryAction={{ label: "Создать доску", onClick: () => setCreateOpen(true) }}
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {boards.map((b) => (
              <div
                key={b.id}
                data-testid={`wb-card-${b.id}`}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface p-4 transition hover:border-accent/40"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      data-testid={`wb-open-${b.id}`}
                      onClick={() => setSelectedBoardId(b.id)}
                      className="text-left text-sm font-semibold text-fg hover:text-accent cursor-pointer line-clamp-2"
                    >
                      {b.title}
                    </button>
                    <span className="shrink-0 rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-fg-muted">
                      {b.scope === "meeting" ? "Встреча" : "Доска"}
                    </span>
                  </div>
                  {b.meetingTitle && (
                    <div className="flex items-center gap-1 text-[11px] text-fg-muted">
                      <Calendar className="h-3 w-3 shrink-0" />
                      <span className="truncate">{b.meetingTitle}</span>
                    </div>
                  )}
                  <div className="text-[11px] text-fg-muted">
                    Элементов: {b.elementCount} · Обновлена{" "}
                    {new Date(b.updatedAt).toLocaleDateString("ru-RU")}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-1.5 border-t border-line pt-2.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedBoardId(b.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent/15 px-2.5 text-xs font-medium text-accent hover:bg-accent/25 cursor-pointer"
                    >
                      Открыть
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStartMeeting(b.id)}
                      title="Запустить встречу с этой доской"
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-xs text-fg-secondary hover:bg-white/[0.06] cursor-pointer"
                    >
                      <Video className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBoardId(b.id);
                        setShareModalOpen(true);
                      }}
                      title="Поделиться в чате"
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-xs text-fg-secondary hover:bg-white/[0.06] cursor-pointer"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {b.permissions.canDelete && (
                    <button
                      type="button"
                      data-testid={`wb-delete-${b.id}`}
                      onClick={() => void handleDelete(b.id)}
                      title="Удалить доску"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Новая доска"
        size="md"
        testId="wb-create-modal"
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="wb-create-title"
              className="block text-xs font-medium text-fg-secondary"
            >
              Название
            </label>
            <input
              id="wb-create-title"
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Например: Архитектура релиза"
              data-testid="wb-create-title-input"
              className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <div className="block text-xs font-medium text-fg-secondary">Шаблон</div>
            <div className="grid grid-cols-1 gap-1.5">
              {WHITEBOARD_TEMPLATES_META.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`wb-create-tpl-${tpl.id}`}
                  onClick={() => setNewTemplate(tpl.id)}
                  className={`flex flex-col rounded-xl border px-3 py-2 text-left transition cursor-pointer ${newTemplate === tpl.id ? "border-accent bg-accent/15" : "border-line bg-canvas hover:bg-white/[0.04]"}`}
                >
                  <span className="text-xs font-medium text-fg">{tpl.title}</span>
                  <span className="text-[11px] text-fg-muted">{tpl.description}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-line px-3.5 py-2 text-xs text-fg-secondary cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={creating}
              data-testid="wb-create-submit-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 cursor-pointer"
            >
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Создать
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
