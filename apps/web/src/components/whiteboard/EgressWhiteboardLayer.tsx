import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  createWhiteboardTemplateElements,
  type WhiteboardDetailDTO,
  type WhiteboardElementRecord,
} from "@lsm/shared/client";
import { PenTool } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { acquireSharedSocket } from "../../lib/sharedSocket";
import {
  type ExcalidrawModule,
  loadExcalidrawModule,
  toExcalidrawAppState,
  toOrderedElements,
} from "./excalidrawRuntime";
import { useWhiteboardRoom } from "./useWhiteboardRoom";

export interface EgressWhiteboardLayerProps {
  livekitToken: string;
  demoMode: boolean;
  onActiveChange: (active: boolean, title?: string | null) => void;
}

export function EgressWhiteboardLayer({
  livekitToken,
  demoMode,
  onActiveChange,
}: EgressWhiteboardLayerProps) {
  const [authState, setAuthState] = useState<{
    token: string;
    meetingId: string;
    activeBoardId: string | null;
  } | null>(null);
  const [mod, setMod] = useState<ExcalidrawModule | null>(null);
  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;

  const demoBoard = useMemo<WhiteboardDetailDTO | null>(() => {
    if (!demoMode) return null;
    const elements: WhiteboardElementRecord[] = createWhiteboardTemplateElements("kanban", {
      originX: 60,
      originY: 60,
      idPrefix: "demo-wb",
      now: 1700000000000,
    });
    return {
      id: "demo-whiteboard",
      slug: "demo-wb",
      title: "Доска команды (Демо)",
      scope: "meeting",
      ownerId: null,
      ownerName: null,
      editPolicy: "all_participants",
      accessPolicy: "meeting_participants",
      revision: 1,
      elementCount: elements.length,
      lastEditedById: null,
      lastEditedByName: null,
      lastEditedAt: null,
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T00:00:00.000Z",
      permissions: { canView: true, canEdit: false, canModerate: false, canDelete: false },
      elements,
      appState: {},
      files: [],
    };
  }, [demoMode]);

  useEffect(() => {
    if (demoMode) {
      onActiveChangeRef.current(true, "Доска команды (Демо)");
      void loadExcalidrawModule()
        .then(setMod)
        .catch(() => {});
      return;
    }
    if (!livekitToken) return;
    let cancelled = false;
    void api
      .authenticateEgressWhiteboard(livekitToken)
      .then((res) => {
        if (cancelled) return;
        setAuthState({
          token: res.token,
          meetingId: res.meetingId,
          activeBoardId: res.activeWhiteboardId,
        });
        onActiveChangeRef.current(Boolean(res.activeWhiteboardId));
      })
      .catch(() => {
        if (!cancelled) onActiveChangeRef.current(false);
      });
    return () => {
      cancelled = true;
    };
  }, [demoMode, livekitToken]);

  useEffect(() => {
    if (demoMode || !authState?.token || !authState.meetingId) return;
    const { socket, release } = acquireSharedSocket(authState.token);
    const joinCall = () => {
      socket.emit("call:join", authState.meetingId);
    };
    const onStageChanged = (payload: {
      meetingId: string;
      breakoutRoomId: string | null;
      activeWhiteboardId: string | null;
      board: { title: string } | null;
    }) => {
      if (payload.meetingId !== authState.meetingId || payload.breakoutRoomId !== null) return;
      setAuthState((prev) =>
        prev ? { ...prev, activeBoardId: payload.activeWhiteboardId } : prev,
      );
      onActiveChangeRef.current(Boolean(payload.activeWhiteboardId), payload.board?.title ?? null);
    };
    socket.on("connect", joinCall);
    socket.on("whiteboard:stage_changed", onStageChanged);
    if (socket.connected) joinCall();
    return () => {
      socket.off("connect", joinCall);
      socket.off("whiteboard:stage_changed", onStageChanged);
      if (socket.connected) socket.emit("call:leave", authState.meetingId);
      release();
    };
  }, [authState?.meetingId, authState?.token, demoMode]);

  const room = useWhiteboardRoom({
    token: authState?.token ?? "",
    boardId: demoMode ? null : (authState?.activeBoardId ?? null),
    meetingId: authState?.meetingId ?? null,
    forceReadOnly: true,
  });

  useEffect(() => {
    if (!demoMode && room.board) {
      onActiveChangeRef.current(true, room.board.title);
    }
  }, [demoMode, room.board]);

  useEffect(() => {
    if (!demoMode && authState?.activeBoardId && !mod) {
      void loadExcalidrawModule()
        .then(setMod)
        .catch(() => {});
    }
  }, [authState?.activeBoardId, demoMode, mod]);

  const activeBoard = demoMode ? demoBoard : room.board;
  if (!activeBoard || !mod) return null;

  const ExcalidrawComp = mod.Excalidraw;

  return (
    <div
      data-testid="egress-whiteboard-stage"
      className="relative h-full w-full overflow-hidden rounded-2xl bg-[#111318] ring-1 ring-white/12"
    >
      <div className="lsm-excalidraw-host">
        <ExcalidrawComp
          key={activeBoard.id}
          excalidrawAPI={(apiHandle) => {
            excalidrawApiRef.current = apiHandle;
            if (!demoMode) room.attachExcalidrawApi(apiHandle);
            window.requestAnimationFrame(() => {
              apiHandle.scrollToContent(undefined, { fitToContent: true, animate: false });
            });
          }}
          initialData={{
            elements: toOrderedElements(activeBoard.elements),
            appState: toExcalidrawAppState(activeBoard.appState, "dark"),
            scrollToContent: true,
          }}
          theme="dark"
          langCode="ru-RU"
          viewModeEnabled
          isCollaborating={!demoMode}
          aiEnabled={false}
        />
      </div>
      <div className="pointer-events-none absolute left-4 top-3 z-20 inline-flex items-center gap-2 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md">
        <PenTool className="h-3.5 w-3.5 text-sky-400" />
        <span>Доска: {activeBoard.title}</span>
      </div>
    </div>
  );
}
