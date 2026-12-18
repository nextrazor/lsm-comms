import {
  buildWhiteboardShareUrl,
  WHITEBOARD_TRASH_RETENTION_DAYS,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { Loader2, PenTool } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useTheme } from "../../lib/theme";
import { Modal } from "../ui/Primitives";
import { useWhiteboardRoom } from "./useWhiteboardRoom";
import { WhiteboardCanvas, type WhiteboardCanvasHandle } from "./WhiteboardCanvas";
import { WhiteboardConfirmDialog } from "./WhiteboardConfirmDialog";
import { WhiteboardToolbar } from "./WhiteboardToolbar";

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface MeetingWhiteboardStageProps {
  token: string;
  meetingId: string;
  conversationId: string;
  breakoutRoomId: string | null;
  breakoutRoomName: string | null;
  boards: WhiteboardSummaryDTO[];
  activeBoardId: string | null;
  canModerateMeeting: boolean;
  isEmployee: boolean;
  onSelectTab: (boardId: string) => void;
  onCreateBoard: (templateId?: WhiteboardTemplateId) => void;
  onAttachExisting: (boardId: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => void;
  onHideStage: () => void;
  onCloseStageForAll: () => void;
  onNotify?: (tone: "info" | "success" | "error", message: string) => void;
}

export function MeetingWhiteboardStage(p: MeetingWhiteboardStageProps) {
  const { theme } = useTheme();
  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [standaloneBoards, setStandaloneBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [loadingStandalone, setLoadingStandalone] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [pendingDeleteBoard, setPendingDeleteBoard] = useState<WhiteboardSummaryDTO | null>(null);

  const room = useWhiteboardRoom({
    token: p.token,
    boardId: p.activeBoardId,
    meetingId: p.meetingId,
    breakoutRoomId: p.breakoutRoomId,
    onError: (msg) => p.onNotify?.("error", msg),
  });

  useEffect(() => {
    if (!attachOpen || !p.isEmployee) return;
    let active = true;
    setLoadingStandalone(true);
    void api
      .listWhiteboards(p.token, { scope: "standalone" })
      .then((res) => {
        if (active) setStandaloneBoards(res.whiteboards);
      })
      .catch(() => {
        if (active) setStandaloneBoards([]);
      })
      .finally(() => {
        if (active) setLoadingStandalone(false);
      });
    return () => {
      active = false;
    };
  }, [attachOpen, p.isEmployee, p.token]);

  const handleRename = useCallback(
    async (title: string) => {
      if (!room.board) return;
      try {
        await api.updateWhiteboard(p.token, room.board.id, { title });
      } catch (err) {
        p.onNotify?.("error", err instanceof Error ? err.message : "Не удалось переименовать");
      }
    },
    [p, room.board],
  );

  const handleToggleLock = useCallback(async () => {
    if (!room.board) return;
    const next =
      room.board.editPolicy === "moderators_only" ? "all_participants" : "moderators_only";
    try {
      await api.updateWhiteboard(p.token, room.board.id, { editPolicy: next });
    } catch (err) {
      p.onNotify?.("error", err instanceof Error ? err.message : "Не удалось изменить доступ");
    }
  }, [p, room.board]);

  const handleExportPng = useCallback(async () => {
    if (!canvasRef.current || !room.board) return;
    try {
      const blob = await canvasRef.current.exportPngBlob();
      triggerBlobDownload(blob, `${room.board.slug}.png`);
    } catch (err) {
      p.onNotify?.("error", err instanceof Error ? err.message : "Ошибка экспорта PNG");
    }
  }, [p, room.board]);

  const handleExportSvg = useCallback(async () => {
    if (!canvasRef.current || !room.board) return;
    try {
      const blob = await canvasRef.current.exportSvgBlob();
      triggerBlobDownload(blob, `${room.board.slug}.svg`);
    } catch (err) {
      p.onNotify?.("error", err instanceof Error ? err.message : "Ошибка экспорта SVG");
    }
  }, [p, room.board]);

  const handleSnapshotToChat = useCallback(async () => {
    if (!canvasRef.current || !room.board) return;
    try {
      const blob = await canvasRef.current.exportPngBlob();
      const file = new File([blob], `${room.board.slug}-snapshot.png`, { type: "image/png" });
      await api.sendWhiteboardSnapshotToChat(p.token, room.board.id, {
        conversationId: p.conversationId,
        file,
      });
      p.onNotify?.("success", "Снимок доски отправлен в чат встречи");
    } catch (err) {
      p.onNotify?.(
        "error",
        err instanceof Error ? err.message : "Не удалось отправить снимок в чат",
      );
    }
  }, [p, room.board]);

  const handleCopyLink = useCallback(() => {
    if (!room.board) return;
    const url = buildWhiteboardShareUrl(window.location.origin, room.board.slug);
    void navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  }, [room.board]);

  return (
    <div
      data-testid="meeting-whiteboard-stage"
      className="relative flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden rounded-2xl bg-canvas ring-1 ring-white/10"
    >
      {room.loading && !room.board && (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Подключение к доске...</span>
        </div>
      )}

      {room.error && !room.board && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-rose-400">{room.error}</p>
          <button
            type="button"
            onClick={p.onHideStage}
            className="rounded-xl bg-white/10 px-4 py-2 text-xs text-white hover:bg-white/20 cursor-pointer"
          >
            Вернуться к видео
          </button>
        </div>
      )}

      {room.board && (
        <>
          <WhiteboardToolbar
            board={room.board}
            tabs={p.boards}
            activeTabId={p.activeBoardId}
            onSelectTab={p.onSelectTab}
            onCreateTab={p.onCreateBoard}
            onOpenAttachExisting={
              p.isEmployee && p.breakoutRoomId === null ? () => setAttachOpen(true) : undefined
            }
            onDeleteTab={(boardId) => {
              const target = p.boards.find((b) => b.id === boardId);
              if (target) setPendingDeleteBoard(target);
            }}
            onRenameBoard={handleRename}
            onToggleEditPolicy={() => void handleToggleLock()}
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
            onExportPng={() => void handleExportPng()}
            onExportSvg={() => void handleExportSvg()}
            onSendSnapshotToChat={
              p.breakoutRoomId === null ? () => void handleSnapshotToChat() : undefined
            }
            onCopyLink={p.breakoutRoomId === null ? handleCopyLink : undefined}
            copiedLink={copiedLink}
            onHideStage={p.onHideStage}
            onCloseStageForAll={p.canModerateMeeting ? p.onCloseStageForAll : undefined}
            breakoutBadgeName={p.breakoutRoomId ? p.breakoutRoomName || "Сессионный зал" : null}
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
        </>
      )}

      <Modal
        open={attachOpen}
        onClose={() => setAttachOpen(false)}
        title="Прикрепить существующую доску"
        size="md"
        cinemaDark
        testId="wb-attach-modal"
      >
        {loadingStandalone ? (
          <div className="flex items-center justify-center py-8 text-xs text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Загрузка досок...
          </div>
        ) : standaloneBoards.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-400">
            У вас пока нет самостоятельных досок. Создайте новую вкладку доски или доску в разделе
            «Доски».
          </div>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto lsm-scroll">
            {standaloneBoards.map((sb) => (
              <button
                key={sb.id}
                type="button"
                data-testid={`wb-attach-option-${sb.id}`}
                onClick={() => {
                  setAttachOpen(false);
                  void p.onAttachExisting(sb.id);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/10 bg-surface px-3 py-2.5 text-left hover:bg-white/[0.08] cursor-pointer"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <PenTool className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="truncate text-xs font-medium text-white">{sb.title}</span>
                </span>
                <span className="shrink-0 text-[11px] text-zinc-400">{sb.elementCount} элем.</span>
              </button>
            ))}
          </div>
        )}
      </Modal>

      <WhiteboardConfirmDialog
        open={Boolean(pendingDeleteBoard)}
        cinemaDark
        tone={pendingDeleteBoard?.scope === "breakout" ? "danger" : "warning"}
        title={
          pendingDeleteBoard?.scope === "standalone" ? "Убрать доску со встречи?" : "Удалить доску?"
        }
        message={
          pendingDeleteBoard?.scope === "standalone"
            ? `Доска «${pendingDeleteBoard.title}» будет откреплена от встречи, но сохранится в разделе «Доски».`
            : pendingDeleteBoard?.scope === "meeting"
              ? `Доска «${pendingDeleteBoard.title}» будет перемещена в корзину и удалена окончательно через ${WHITEBOARD_TRASH_RETENTION_DAYS} дней.`
              : `Доска «${pendingDeleteBoard?.title ?? ""}» сессионного зала будет удалена.`
        }
        confirmLabel={pendingDeleteBoard?.scope === "standalone" ? "Убрать" : "Удалить"}
        onCancel={() => setPendingDeleteBoard(null)}
        onConfirm={() => {
          if (!pendingDeleteBoard) return;
          const id = pendingDeleteBoard.id;
          setPendingDeleteBoard(null);
          p.onDeleteBoard(id);
        }}
      />
    </div>
  );
}
