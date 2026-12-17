import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  buildElementVersionMap,
  diffChangedElements,
  type ElementVersionToken,
  mergeWhiteboardElements,
  type WhiteboardAppStateSnapshot,
  type WhiteboardCollaboratorDTO,
  type WhiteboardDetailDTO,
  type WhiteboardElementRecord,
  type WhiteboardFollowStateDTO,
  type WhiteboardPointerDTO,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { acquireSharedSocket, type SharedSocket } from "../../lib/sharedSocket";
import {
  buildExcalidrawCollaboratorMap,
  loadExcalidrawModule,
  toBinaryMimeType,
  toDataUrl,
  toExcalidrawUpdateAppState,
  toNormalizedZoom,
  toOrderedElements,
  toWhiteboardRecords,
} from "./excalidrawRuntime";

const DELTA_THROTTLE_MS = 60;
const POINTER_THROTTLE_MS = 50;
const VIEWPORT_THROTTLE_MS = 60;

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Не удалось прочитать файл изображения"));
    };
    reader.onerror = () => reject(new Error("Ошибка чтения изображения"));
    reader.readAsDataURL(blob);
  });
}

export interface UseWhiteboardRoomOptions {
  token: string;
  boardId: string | null;
  meetingId?: string | null;
  breakoutRoomId?: string | null;
  forceReadOnly?: boolean;
  onError?: (msg: string) => void;
  onDeleted?: (boardId: string) => void;
}

export function useWhiteboardRoom({
  token,
  boardId,
  meetingId = null,
  breakoutRoomId = null,
  forceReadOnly = false,
  onError,
  onDeleted,
}: UseWhiteboardRoomOptions) {
  const [board, setBoard] = useState<WhiteboardDetailDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collaborators, setCollaborators] = useState<WhiteboardCollaboratorDTO[]>([]);
  const [followState, setFollowState] = useState<WhiteboardFollowStateDTO>({
    active: false,
    leaderSocketId: null,
    leaderUserId: null,
    leaderName: null,
    viewport: null,
  });
  const [followDetached, setFollowDetached] = useState(false);
  const [selfSocketId, setSelfSocketId] = useState<string | null>(null);

  const socketRef = useRef<SharedSocket | null>(null);
  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const syncedVersionsRef = useRef<Map<string, ElementVersionToken>>(new Map());
  const pendingElementsRef = useRef<Map<string, WhiteboardElementRecord>>(new Map());
  const pendingAppStateRef = useRef<WhiteboardAppStateSnapshot | undefined>(undefined);
  const deltaTimerRef = useRef<number | null>(null);
  const lastPointerSentAtRef = useRef(0);
  const lastViewportSentAtRef = useRef(0);
  const suppressFollowApplyRef = useRef(false);
  const pointersRef = useRef<Map<string, WhiteboardPointerDTO>>(new Map());
  const collaboratorsRef = useRef<WhiteboardCollaboratorDTO[]>([]);
  const uploadedFilesRef = useRef<Set<string>>(new Set());
  const uploadingFilesRef = useRef<Set<string>>(new Set());
  const hydratedFilesRef = useRef<Set<string>>(new Set());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onDeletedRef = useRef(onDeleted);
  onDeletedRef.current = onDeleted;

  const syncCollaboratorsOverlay = useCallback(() => {
    const apiHandle = excalidrawApiRef.current;
    if (!apiHandle) return;
    const map = buildExcalidrawCollaboratorMap(
      collaboratorsRef.current,
      pointersRef.current,
      socketRef.current?.id ?? null,
    );
    void loadExcalidrawModule().then((mod) => {
      apiHandle.updateScene({
        collaborators: map,
        captureUpdate: mod.CaptureUpdateAction.NEVER,
      });
    });
  }, []);

  const hydrateBoardFile = useCallback(
    async (targetBoardId: string, fileId: string, mimeType: string, createdAt: string) => {
      if (hydratedFilesRef.current.has(fileId)) return;
      hydratedFilesRef.current.add(fileId);
      uploadedFilesRef.current.add(fileId);
      try {
        const url = api.getWhiteboardFileUrl(targetBoardId, fileId);
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          hydratedFilesRef.current.delete(fileId);
          return;
        }
        const blob = await res.blob();
        const dataUrl = await blobToDataUrl(blob);
        excalidrawApiRef.current?.addFiles([
          {
            id: fileId as never,
            mimeType: toBinaryMimeType(mimeType),
            dataURL: toDataUrl(dataUrl),
            created: Date.parse(createdAt) || Date.now(),
          },
        ]);
      } catch {
        hydratedFilesRef.current.delete(fileId);
      }
    },
    [token],
  );

  const applyFollowViewport = useCallback((state: WhiteboardFollowStateDTO, detached: boolean) => {
    const apiHandle = excalidrawApiRef.current;
    if (!apiHandle || !state.active || !state.viewport) return;
    if (socketRef.current?.id && state.leaderSocketId === socketRef.current.id) return;
    if (detached) return;
    suppressFollowApplyRef.current = true;
    const vp = state.viewport;
    void loadExcalidrawModule().then((mod) => {
      apiHandle.updateScene({
        appState: {
          scrollX: vp.scrollX,
          scrollY: vp.scrollY,
          zoom: { value: toNormalizedZoom(vp.zoom) },
        },
        captureUpdate: mod.CaptureUpdateAction.NEVER,
      });
      window.setTimeout(() => {
        suppressFollowApplyRef.current = false;
      }, 40);
    });
  }, []);

  const attachExcalidrawApi = useCallback(
    (apiHandle: ExcalidrawImperativeAPI | null) => {
      excalidrawApiRef.current = apiHandle;
      if (!apiHandle || !board) return;
      for (const f of board.files) {
        void hydrateBoardFile(board.id, f.id, f.mimeType, f.createdAt);
      }
      syncCollaboratorsOverlay();
      applyFollowViewport(followState, followDetached);
    },
    [
      applyFollowViewport,
      board,
      followDetached,
      followState,
      hydrateBoardFile,
      syncCollaboratorsOverlay,
    ],
  );

  const flushPendingDelta = useCallback(() => {
    if (deltaTimerRef.current !== null) {
      window.clearTimeout(deltaTimerRef.current);
      deltaTimerRef.current = null;
    }
    const sock = socketRef.current;
    if (!sock || !boardId) return;
    const elements = Array.from(pendingElementsRef.current.values());
    const appState = pendingAppStateRef.current;
    pendingElementsRef.current.clear();
    pendingAppStateRef.current = undefined;
    if (elements.length === 0 && !appState) return;
    sock.emit("whiteboard:delta", { boardId, elements, appState }, (ack) => {
      if (ack && !ack.ok && ack.error) {
        onErrorRef.current?.(ack.error);
      }
    });
  }, [boardId]);

  useEffect(() => {
    if (!token || !boardId) {
      setBoard(null);
      setCollaborators([]);
      collaboratorsRef.current = [];
      pointersRef.current.clear();
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setFollowDetached(false);
    syncedVersionsRef.current = new Map();
    pendingElementsRef.current.clear();
    pendingAppStateRef.current = undefined;
    uploadedFilesRef.current = new Set();
    uploadingFilesRef.current = new Set();
    hydratedFilesRef.current = new Set();
    pointersRef.current = new Map();

    const { socket, release } = acquireSharedSocket(token);
    socketRef.current = socket;
    setSelfSocketId(socket.id ?? null);

    const joinRoom = () => {
      setSelfSocketId(socket.id ?? null);
      socket.emit("whiteboard:join", { boardId, meetingId, breakoutRoomId }, (ack) => {
        if (cancelled) return;
        setLoading(false);
        if (!ack.ok || !ack.board) {
          const msg = ack.error || "Не удалось подключиться к доске";
          setError(msg);
          setBoard(null);
          return;
        }
        const loaded = ack.board;
        syncedVersionsRef.current = buildElementVersionMap(loaded.elements);
        for (const f of loaded.files) uploadedFilesRef.current.add(f.id);
        setBoard(loaded);
        const nextCollabs = ack.collaborators ?? [];
        collaboratorsRef.current = nextCollabs;
        setCollaborators(nextCollabs);
        const nextFollow: WhiteboardFollowStateDTO = ack.followState ?? {
          active: false,
          leaderSocketId: null,
          leaderUserId: null,
          leaderName: null,
          viewport: null,
        };
        setFollowState(nextFollow);

        if (excalidrawApiRef.current) {
          void loadExcalidrawModule().then((mod) => {
            if (cancelled) return;
            excalidrawApiRef.current?.updateScene({
              elements: toOrderedElements(loaded.elements),
              captureUpdate: mod.CaptureUpdateAction.NEVER,
            });
            for (const f of loaded.files) {
              void hydrateBoardFile(loaded.id, f.id, f.mimeType, f.createdAt);
            }
            syncCollaboratorsOverlay();
            applyFollowViewport(nextFollow, false);
          });
        }
      });
    };

    const onDelta = (payload: {
      boardId: string;
      senderSocketId: string;
      elements: WhiteboardElementRecord[];
      appState?: WhiteboardAppStateSnapshot;
    }) => {
      if (cancelled || payload.boardId !== boardId || payload.senderSocketId === socket.id) return;
      const apiHandle = excalidrawApiRef.current;
      if (!apiHandle) {
        setBoard((prev) => {
          if (!prev) return prev;
          const { merged } = mergeWhiteboardElements(prev.elements, payload.elements);
          syncedVersionsRef.current = buildElementVersionMap(merged);
          return { ...prev, elements: merged };
        });
        return;
      }
      const current = toWhiteboardRecords(apiHandle.getSceneElementsIncludingDeleted());
      const { merged, changed } = mergeWhiteboardElements(current, payload.elements);
      if (changed.length === 0 && !payload.appState) return;
      for (const el of merged) {
        syncedVersionsRef.current.set(el.id, {
          version: el.version,
          versionNonce: el.versionNonce,
        });
      }
      void loadExcalidrawModule().then((mod) => {
        if (cancelled) return;
        apiHandle.updateScene({
          elements: toOrderedElements(merged),
          ...(payload.appState ? { appState: toExcalidrawUpdateAppState(payload.appState) } : {}),
          captureUpdate: mod.CaptureUpdateAction.NEVER,
        });
      });
    };

    const onPresence = (payload: {
      boardId: string;
      collaborators: WhiteboardCollaboratorDTO[];
    }) => {
      if (cancelled || payload.boardId !== boardId) return;
      collaboratorsRef.current = payload.collaborators;
      setCollaborators(payload.collaborators);
      const activeIds = new Set(payload.collaborators.map((c) => c.socketId));
      for (const sid of Array.from(pointersRef.current.keys())) {
        if (!activeIds.has(sid)) pointersRef.current.delete(sid);
      }
      syncCollaboratorsOverlay();
    };

    const onPointer = (payload: { boardId: string; pointer: WhiteboardPointerDTO }) => {
      if (cancelled || payload.boardId !== boardId || payload.pointer.socketId === socket.id)
        return;
      pointersRef.current.set(payload.pointer.socketId, payload.pointer);
      syncCollaboratorsOverlay();
    };

    const onFollowState = (payload: { boardId: string; followState: WhiteboardFollowStateDTO }) => {
      if (cancelled || payload.boardId !== boardId) return;
      setFollowState((prev) => {
        if (!prev.active && payload.followState.active) setFollowDetached(false);
        return payload.followState;
      });
      if (!payload.followState.active) setFollowDetached(false);
      setFollowDetached((detached) => {
        applyFollowViewport(payload.followState, detached);
        return detached;
      });
    };

    const onMetaUpdated = (payload: { board: WhiteboardSummaryDTO }) => {
      if (cancelled || payload.board.id !== boardId) return;
      setBoard((prev) =>
        prev ? { ...prev, ...payload.board, permissions: prev.permissions } : prev,
      );
      // Re-fetch authoritative permissions for current actor when editPolicy changes
      void api
        .getWhiteboard(token, boardId, { meetingId })
        .then((res) => {
          if (!cancelled) {
            setBoard((prev) =>
              prev ? { ...prev, ...res.whiteboard, elements: prev.elements } : res.whiteboard,
            );
          }
        })
        .catch(() => {});
    };

    const onFileAdded = (payload: {
      boardId: string;
      file: WhiteboardDetailDTO["files"][number];
    }) => {
      if (cancelled || payload.boardId !== boardId) return;
      setBoard((prev) => {
        if (!prev) return prev;
        if (prev.files.some((f) => f.id === payload.file.id)) return prev;
        return { ...prev, files: [...prev.files, payload.file] };
      });
      void hydrateBoardFile(
        boardId,
        payload.file.id,
        payload.file.mimeType,
        payload.file.createdAt,
      );
    };

    const onDeleted = (payload: { boardId: string }) => {
      if (cancelled || payload.boardId !== boardId) return;
      onDeletedRef.current?.(boardId);
    };

    socket.on("connect", joinRoom);
    socket.on("whiteboard:delta", onDelta);
    socket.on("whiteboard:presence", onPresence);
    socket.on("whiteboard:pointer", onPointer);
    socket.on("whiteboard:follow_state", onFollowState);
    socket.on("whiteboard:meta_updated", onMetaUpdated);
    socket.on("whiteboard:file_added", onFileAdded);
    socket.on("whiteboard:deleted", onDeleted);

    if (socket.connected) joinRoom();

    return () => {
      cancelled = true;
      flushPendingDelta();
      if (deltaTimerRef.current !== null) {
        window.clearTimeout(deltaTimerRef.current);
        deltaTimerRef.current = null;
      }
      socket.off("connect", joinRoom);
      socket.off("whiteboard:delta", onDelta);
      socket.off("whiteboard:presence", onPresence);
      socket.off("whiteboard:pointer", onPointer);
      socket.off("whiteboard:follow_state", onFollowState);
      socket.off("whiteboard:meta_updated", onMetaUpdated);
      socket.off("whiteboard:file_added", onFileAdded);
      socket.off("whiteboard:deleted", onDeleted);
      if (socket.connected) socket.emit("whiteboard:leave", { boardId });
      socketRef.current = null;
      release();
    };
  }, [
    applyFollowViewport,
    boardId,
    breakoutRoomId,
    flushPendingDelta,
    hydrateBoardFile,
    meetingId,
    syncCollaboratorsOverlay,
    token,
  ]);

  const handleSceneChange = useCallback(
    (
      elements: readonly WhiteboardElementRecord[],
      files: Record<string, { id: string; mimeType: string; dataURL: string }>,
    ) => {
      if (!boardId || forceReadOnly || !board?.permissions.canEdit) return;
      for (const file of Object.values(files)) {
        if (
          file?.id &&
          file.dataURL &&
          !uploadedFilesRef.current.has(file.id) &&
          !uploadingFilesRef.current.has(file.id)
        ) {
          uploadingFilesRef.current.add(file.id);
          void api
            .uploadWhiteboardFile(token, boardId, {
              id: file.id,
              mimeType: file.mimeType,
              dataUrl: file.dataURL,
            })
            .then(() => {
              uploadedFilesRef.current.add(file.id);
              hydratedFilesRef.current.add(file.id);
            })
            .catch((err) => {
              onErrorRef.current?.(
                err instanceof Error ? err.message : "Не удалось загрузить изображение на доску",
              );
            })
            .finally(() => {
              uploadingFilesRef.current.delete(file.id);
            });
        }
      }

      const changed = diffChangedElements(syncedVersionsRef.current, elements);
      if (changed.length === 0) return;
      for (const el of changed) {
        syncedVersionsRef.current.set(el.id, {
          version: el.version,
          versionNonce: el.versionNonce,
        });
        pendingElementsRef.current.set(el.id, el);
      }
      if (deltaTimerRef.current === null) {
        deltaTimerRef.current = window.setTimeout(flushPendingDelta, DELTA_THROTTLE_MS);
      }
    },
    [board?.permissions.canEdit, boardId, flushPendingDelta, forceReadOnly, token],
  );

  const handlePointerUpdate = useCallback(
    (x: number, y: number, button: "up" | "down", tool: "pointer" | "laser") => {
      const sock = socketRef.current;
      if (!sock?.connected || !boardId) return;
      const now = Date.now();
      if (button === "up" && now - lastPointerSentAtRef.current < POINTER_THROTTLE_MS) return;
      lastPointerSentAtRef.current = now;
      sock.emit("whiteboard:pointer", { boardId, x, y, button, tool });
    },
    [boardId],
  );

  const handleScrollChange = useCallback(
    (scrollX: number, scrollY: number, zoom: number) => {
      if (suppressFollowApplyRef.current) return;
      const sock = socketRef.current;
      if (!sock?.connected || !boardId) return;
      if (!followState.active || followState.leaderSocketId !== sock.id) return;
      const now = Date.now();
      if (now - lastViewportSentAtRef.current < VIEWPORT_THROTTLE_MS) return;
      lastViewportSentAtRef.current = now;
      sock.emit("whiteboard:viewport", { boardId, viewport: { scrollX, scrollY, zoom } });
    },
    [boardId, followState.active, followState.leaderSocketId],
  );

  const toggleFollowMe = useCallback(
    (active: boolean) => {
      const sock = socketRef.current;
      if (!sock?.connected || !boardId) return;
      const appState = excalidrawApiRef.current?.getAppState();
      sock.emit("whiteboard:follow_set", {
        boardId,
        active,
        viewport: appState
          ? {
              scrollX: appState.scrollX,
              scrollY: appState.scrollY,
              zoom: appState.zoom.value,
            }
          : null,
      });
    },
    [boardId],
  );

  const isFollowingLeader = Boolean(
    followState.active &&
      selfSocketId &&
      followState.leaderSocketId !== selfSocketId &&
      !followDetached,
  );
  const isFollowLeader = Boolean(
    followState.active && selfSocketId && followState.leaderSocketId === selfSocketId,
  );

  const reattachFollow = useCallback(() => {
    setFollowDetached(false);
    applyFollowViewport(followState, false);
  }, [applyFollowViewport, followState]);

  return {
    board,
    loading,
    error,
    collaborators,
    followState,
    followDetached,
    isFollowingLeader,
    isFollowLeader,
    attachExcalidrawApi,
    handleSceneChange,
    handlePointerUpdate,
    handleScrollChange,
    toggleFollowMe,
    detachFollow: () => setFollowDetached(true),
    reattachFollow,
  };
}
