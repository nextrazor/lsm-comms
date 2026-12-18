import {
  buildWhiteboardShareUrl,
  type ConversationSummaryDTO,
  type MeetingSummary,
} from "@lsm/shared/client";
import { ArrowLeft, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../../api";
import { useTheme } from "../../lib/theme";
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

export interface WhiteboardEditorViewProps {
  token: string;
  boardId: string;
  conversations: ConversationSummaryDTO[];
  initialShareOpen?: boolean;
  onBack: () => void;
  onJoinCreatedMeeting: (meeting: MeetingSummary) => void;
  onNotify?: (tone: "info" | "success" | "error", msg: string) => void;
}

export function WhiteboardEditorView({
  token,
  boardId,
  conversations,
  initialShareOpen = false,
  onBack,
  onJoinCreatedMeeting,
  onNotify,
}: WhiteboardEditorViewProps) {
  const { theme } = useTheme();
  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(initialShareOpen);
  const [copiedLink, setCopiedLink] = useState(false);

  const room = useWhiteboardRoom({
    token,
    boardId,
    onError: (msg) => onNotify?.("error", msg),
    onDeleted: onBack,
  });

  const handleStartMeeting = async (id: string) => {
    try {
      const res = await api.createMeetingFromWhiteboard(token, id, {});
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

  return (
    <div
      className="flex flex-1 min-w-0 min-h-0 flex-col bg-canvas"
      data-testid="whiteboard-editor-view"
    >
      <div className="flex items-center gap-2 border-b border-line bg-surface-subtle px-3 py-1.5">
        <button
          type="button"
          data-testid="wb-back-to-list-btn"
          onClick={onBack}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2.5 text-xs text-fg-secondary hover:bg-white/[0.06] hover:text-fg cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Все доски
        </button>
        {room.board?.meetingTitle && (
          <span className="truncate text-xs text-fg-muted">Встреча: {room.board.meetingTitle}</span>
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
            onClick={onBack}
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
