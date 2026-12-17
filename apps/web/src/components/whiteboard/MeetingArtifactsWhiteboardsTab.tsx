import type { WhiteboardSummaryDTO } from "@lsm/shared/client";
import { Download, Loader2, Lock, PenTool } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useTheme } from "../../lib/theme";
import { useWhiteboardRoom } from "./useWhiteboardRoom";
import { WhiteboardCanvas, type WhiteboardCanvasHandle } from "./WhiteboardCanvas";

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface MeetingArtifactsWhiteboardsTabProps {
  token: string;
  meetingId: string;
  initialWhiteboards?: WhiteboardSummaryDTO[];
  readOnly?: boolean;
}

export function MeetingArtifactsWhiteboardsTab({
  token,
  meetingId,
  initialWhiteboards,
  readOnly = false,
}: MeetingArtifactsWhiteboardsTabProps) {
  const { theme } = useTheme();
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>(initialWhiteboards ?? []);
  const [loading, setLoading] = useState(!initialWhiteboards);
  const [selectedId, setSelectedId] = useState<string | null>(initialWhiteboards?.[0]?.id ?? null);
  const canvasRef = useRef<WhiteboardCanvasHandle | null>(null);

  useEffect(() => {
    if (initialWhiteboards) {
      setBoards(initialWhiteboards);
      setSelectedId((prev) => prev ?? initialWhiteboards[0]?.id ?? null);
      setLoading(false);
      return;
    }
    if (!token) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void api
      .listMeetingWhiteboards(token, meetingId)
      .then((res) => {
        if (!active) return;
        setBoards(res.whiteboards);
        setSelectedId(res.activeWhiteboardId ?? res.whiteboards[0]?.id ?? null);
      })
      .catch(() => {
        if (active) setBoards([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialWhiteboards, meetingId, token]);

  const room = useWhiteboardRoom({
    token,
    boardId: selectedId,
    meetingId,
    forceReadOnly: readOnly,
  });

  const handleExportPng = useCallback(async () => {
    if (!canvasRef.current || !room.board) return;
    triggerBlobDownload(await canvasRef.current.exportPngBlob(), `${room.board.slug}.png`);
  }, [room.board]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Загрузка досок встречи...
      </div>
    );
  }

  if (boards.length === 0) {
    return (
      <div
        data-testid="artifacts-whiteboards-empty"
        className="rounded-xl border border-white/[0.08] bg-surface p-6 text-center text-xs text-slate-400"
      >
        На этой встрече доски не использовались
      </div>
    );
  }

  return (
    <div
      data-testid="artifacts-whiteboards-tab"
      className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-surface-subtle px-3 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {boards.map((b) => {
            const active = b.id === selectedId;
            return (
              <button
                key={b.id}
                type="button"
                data-testid={`artifacts-wb-tab-${b.id}`}
                onClick={() => setSelectedId(b.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition cursor-pointer ${active ? "border-sky-400/40 bg-sky-500/20 text-white font-medium" : "border-white/[0.08] text-slate-300 hover:bg-white/[0.06]"}`}
              >
                <PenTool className="h-3 w-3 text-sky-400" />
                <span className="max-w-[160px] truncate">{b.title}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          {(readOnly || (room.board && !room.board.permissions.canEdit)) && (
            <span
              data-testid="artifacts-wb-readonly"
              className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300"
            >
              <Lock className="h-3 w-3" /> Только просмотр
            </span>
          )}
          <button
            type="button"
            data-testid="artifacts-wb-export-png"
            onClick={() => void handleExportPng()}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-xs text-slate-200 hover:bg-white/[0.1] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> PNG
          </button>
        </div>
      </div>
      <div className="relative flex-1 min-h-0">
        {room.loading && !room.board ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Загрузка доски...
          </div>
        ) : room.board ? (
          <WhiteboardCanvas
            ref={canvasRef}
            board={room.board}
            theme={theme}
            readOnly={readOnly || !room.board.permissions.canEdit}
            isCollaborating={false}
            onApiReady={room.attachExcalidrawApi}
            onSceneChange={room.handleSceneChange}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-rose-400">
            {room.error || "Не удалось открыть доску"}
          </div>
        )}
      </div>
    </div>
  );
}
