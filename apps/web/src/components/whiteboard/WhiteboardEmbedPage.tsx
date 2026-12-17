import type {
  WhiteboardEmbedToNativeMessage,
  WhiteboardEmbedToWebMessage,
  WhiteboardSummaryDTO,
  WhiteboardTemplateId,
} from "@lsm/shared/client";
import { Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useTheme } from "../../lib/theme";
import { useWhiteboardRoom } from "./useWhiteboardRoom";
import { WhiteboardCanvas, type WhiteboardCanvasHandle } from "./WhiteboardCanvas";
import { WhiteboardToolbar } from "./WhiteboardToolbar";

declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage: (data: string) => void;
    };
  }
}

function postToNative(msg: WhiteboardEmbedToNativeMessage): void {
  const serialized = JSON.stringify(msg);
  if (window.ReactNativeWebView?.postMessage) {
    window.ReactNativeWebView.postMessage(serialized);
  } else if (window.parent && window.parent !== window) {
    window.parent.postMessage(msg, window.location.origin);
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error("Read error"));
    reader.readAsDataURL(blob);
  });
}

export default function WhiteboardEmbedPage() {
  const { theme, setTheme } = useTheme();
  const [auth, setAuth] = useState<{
    token: string;
    boardId: string | null;
    meetingId: string | null;
    breakoutRoomId: string | null;
    readonly: boolean;
  } | null>(null);
  const [meetingBoards, setMeetingBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);

  useEffect(() => {
    const handleRawMessage = (raw: unknown, origin?: string) => {
      const isRnWebView = Boolean(window.ReactNativeWebView);
      if (origin && origin !== window.location.origin && !(isRnWebView && origin === "null")) {
        return;
      }
      let msg: WhiteboardEmbedToWebMessage | null = null;
      if (typeof raw === "string") {
        try {
          msg = JSON.parse(raw) as WhiteboardEmbedToWebMessage;
        } catch {
          return;
        }
      } else if (raw && typeof raw === "object") {
        msg = raw as WhiteboardEmbedToWebMessage;
      }
      if (!msg || typeof msg !== "object" || !("type" in msg)) return;
      if (msg.type === "AUTH" && msg.payload?.token) {
        if (msg.payload.theme) setTheme(msg.payload.theme);
        setAuth({
          token: msg.payload.token,
          boardId: msg.payload.boardId ?? null,
          meetingId: msg.payload.meetingId ?? null,
          breakoutRoomId: msg.payload.breakoutRoomId ?? null,
          readonly: Boolean(msg.payload.readonly),
        });
      } else if (msg.type === "SET_THEME" && msg.payload?.theme) {
        setTheme(msg.payload.theme);
      } else if (msg.type === "SET_SCOPE" && msg.payload) {
        setAuth((prev) =>
          prev
            ? {
                ...prev,
                boardId: msg.payload.boardId ?? prev.boardId,
                meetingId: msg.payload.meetingId ?? prev.meetingId,
                breakoutRoomId:
                  msg.payload.breakoutRoomId !== undefined
                    ? msg.payload.breakoutRoomId
                    : prev.breakoutRoomId,
              }
            : prev,
        );
      }
    };

    const onWindowMsg = (ev: MessageEvent) => handleRawMessage(ev.data, ev.origin);
    const onDocMsg = (ev: Event) => {
      const msgEv = ev as MessageEvent;
      handleRawMessage(msgEv.data, msgEv.origin);
    };
    window.addEventListener("message", onWindowMsg);
    document.addEventListener("message", onDocMsg);
    postToNative({ type: "READY" });
    return () => {
      window.removeEventListener("message", onWindowMsg);
      document.removeEventListener("message", onDocMsg);
    };
  }, [setTheme]);

  useEffect(() => {
    if (!auth?.token || !auth.meetingId) return;
    let active = true;
    void api
      .listMeetingWhiteboards(auth.token, auth.meetingId, {
        breakoutRoomId: auth.breakoutRoomId,
      })
      .then((res) => {
        if (!active) return;
        setMeetingBoards(res.whiteboards);
        if (!auth.boardId && (res.activeWhiteboardId || res.whiteboards[0]?.id)) {
          setAuth((prev) =>
            prev ? { ...prev, boardId: res.activeWhiteboardId ?? res.whiteboards[0]!.id } : prev,
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth?.boardId, auth?.breakoutRoomId, auth?.meetingId, auth?.token]);

  const room = useWhiteboardRoom({
    token: auth?.token ?? "",
    boardId: auth?.boardId ?? null,
    meetingId: auth?.meetingId ?? null,
    breakoutRoomId: auth?.breakoutRoomId ?? null,
    forceReadOnly: Boolean(auth?.readonly),
    onError: (message) => postToNative({ type: "TOAST", payload: { tone: "error", message } }),
  });

  useEffect(() => {
    if (room.board) {
      postToNative({
        type: "BOARD_CHANGED",
        payload: { boardId: room.board.id, title: room.board.title },
      });
    }
  }, [room.board]);

  const handleExport = useCallback(
    async (kind: "png" | "svg") => {
      if (!canvasRef.current || !room.board) return;
      try {
        const blob =
          kind === "png"
            ? await canvasRef.current.exportPngBlob()
            : await canvasRef.current.exportSvgBlob();
        const base64Data = await blobToBase64(blob);
        postToNative({
          type: "EXPORT_FILE",
          payload: {
            filename: `${room.board.slug}.${kind}`,
            mimeType: kind === "png" ? "image/png" : "image/svg+xml",
            base64Data,
          },
        });
      } catch (err) {
        postToNative({
          type: "TOAST",
          payload: {
            tone: "error",
            message: err instanceof Error ? err.message : "Ошибка экспорта доски",
          },
        });
      }
    },
    [room.board],
  );

  const handleCreateTab = useCallback(
    async (templateId?: WhiteboardTemplateId) => {
      if (!auth?.token || !auth.meetingId) return;
      try {
        const res = await api.createOrAttachMeetingWhiteboard(auth.token, auth.meetingId, {
          templateId,
          breakoutRoomId: auth.breakoutRoomId,
          openOnStage: true,
        });
        setMeetingBoards(res.whiteboards);
        setAuth((prev) => (prev ? { ...prev, boardId: res.whiteboard.id } : prev));
      } catch (err) {
        postToNative({
          type: "TOAST",
          payload: {
            tone: "error",
            message: err instanceof Error ? err.message : "Не удалось создать доску",
          },
        });
      }
    },
    [auth?.breakoutRoomId, auth?.meetingId, auth?.token],
  );

  if (!auth) {
    return (
      <div className="flex h-[var(--lsm-vh,100dvh)] w-screen items-center justify-center gap-2 bg-canvas text-xs text-fg-muted">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Инициализация доски...</span>
      </div>
    );
  }

  return (
    <div
      data-testid="whiteboard-embed-page"
      className="flex h-[var(--lsm-vh,100dvh)] w-screen flex-col overflow-hidden bg-canvas"
    >
      {room.loading && !room.board ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Загрузка доски...</span>
        </div>
      ) : room.board ? (
        <>
          <WhiteboardToolbar
            board={room.board}
            tabs={auth.meetingId ? meetingBoards : undefined}
            activeTabId={auth.boardId}
            onSelectTab={(id) => {
              setAuth((prev) => (prev ? { ...prev, boardId: id } : prev));
              if (auth.meetingId) {
                void api
                  .setMeetingWhiteboardStage(auth.token, auth.meetingId, {
                    whiteboardId: id,
                    breakoutRoomId: auth.breakoutRoomId,
                  })
                  .catch(() => {});
              }
            }}
            onCreateTab={auth.meetingId ? (tpl) => void handleCreateTab(tpl) : undefined}
            onToggleEditPolicy={
              room.board.permissions.canModerate
                ? () => {
                    const next =
                      room.board!.editPolicy === "moderators_only"
                        ? "all_participants"
                        : "moderators_only";
                    void api.updateWhiteboard(auth.token, room.board!.id, { editPolicy: next });
                  }
                : undefined
            }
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
            onExportPng={() => void handleExport("png")}
            onExportSvg={() => void handleExport("svg")}
            compact
          />
          <div className="relative flex-1 min-h-0">
            <WhiteboardCanvas
              ref={canvasRef}
              board={room.board}
              theme={theme}
              readOnly={auth.readonly || !room.board.permissions.canEdit}
              onApiReady={room.attachExcalidrawApi}
              onSceneChange={room.handleSceneChange}
              onPointerUpdate={room.handlePointerUpdate}
              onScrollChange={room.handleScrollChange}
            />
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
          <p className="text-xs text-rose-400">{room.error || "Доска недоступна"}</p>
          <button
            type="button"
            onClick={() => postToNative({ type: "CLOSE_REQUESTED" })}
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white"
          >
            <X className="h-3.5 w-3.5" /> Закрыть
          </button>
        </div>
      )}
    </div>
  );
}
