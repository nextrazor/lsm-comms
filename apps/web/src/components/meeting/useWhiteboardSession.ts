import type { WhiteboardSummaryDTO, WhiteboardTemplateId } from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { acquireSharedSocket } from "../../lib/sharedSocket";
import type { PushToastFn } from "./meetingTypes";

export interface UseWhiteboardSessionOptions {
  authToken: string | null;
  meetingId: string;
  conversationId: string;
  breakoutRoomId: string | null;
  breakoutRoomName: string | null;
  canModerateMeeting: boolean;
  isEmployee: boolean;
  pushToast: PushToastFn;
}

export function useWhiteboardSession({
  authToken,
  meetingId,
  breakoutRoomId,
  breakoutRoomName,
  canModerateMeeting,
  pushToast,
}: UseWhiteboardSessionOptions) {
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [stageOpen, setStageOpen] = useState(false);
  const [stageDismissedLocally, setStageDismissedLocally] = useState(false);
  const [loading, setLoading] = useState(false);
  const [remoteBanner, setRemoteBanner] = useState<string | null>(null);

  const stageOpenRef = useRef(stageOpen);
  stageOpenRef.current = stageOpen;
  const dismissedRef = useRef(stageDismissedLocally);
  dismissedRef.current = stageDismissedLocally;
  const breakoutRoomIdRef = useRef(breakoutRoomId);
  breakoutRoomIdRef.current = breakoutRoomId;
  const boardsRef = useRef(boards);
  boardsRef.current = boards;

  const refreshBoards = useCallback(async () => {
    if (!authToken || !meetingId) return null;
    setLoading(true);
    try {
      const res = await api.listMeetingWhiteboards(authToken, meetingId, { breakoutRoomId });
      setBoards(res.whiteboards);
      if (res.activeWhiteboardId) {
        setActiveBoardId(res.activeWhiteboardId);
        if (!dismissedRef.current) setStageOpen(true);
      } else {
        setActiveBoardId((prev) =>
          prev && res.whiteboards.some((b) => b.id === prev)
            ? prev
            : (res.whiteboards[0]?.id ?? null),
        );
      }
      return res;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, [authToken, meetingId, breakoutRoomId]);

  useEffect(() => {
    setBoards([]);
    setActiveBoardId(null);
    setStageOpen(false);
    setStageDismissedLocally(false);
    setRemoteBanner(null);
    void refreshBoards();
  }, [refreshBoards]);

  useEffect(() => {
    if (!authToken || !meetingId) return;
    const { socket, release } = acquireSharedSocket(authToken);
    const scopeMatches = (payload: { meetingId?: string; breakoutRoomId?: string | null }) =>
      payload.meetingId === meetingId &&
      (payload.breakoutRoomId ?? null) === (breakoutRoomIdRef.current ?? null);

    const onStageChanged = (p: {
      meetingId: string;
      breakoutRoomId?: string | null;
      activeWhiteboardId: string | null;
      actorName?: string | null;
    }) => {
      if (!scopeMatches(p)) return;
      if (!p.activeWhiteboardId) {
        setStageOpen(false);
        setRemoteBanner(null);
        return;
      }
      setActiveBoardId(p.activeWhiteboardId);
      const exists = boardsRef.current.some((b) => b.id === p.activeWhiteboardId);
      if (!exists) void refreshBoards();
      if (dismissedRef.current && !stageOpenRef.current) {
        setRemoteBanner(
          p.actorName ? `${p.actorName} открыл(а) доску` : "Открыта совместная доска",
        );
      } else {
        setStageOpen(true);
        setRemoteBanner(null);
      }
    };

    const onListUpdated = (p: {
      meetingId: string;
      breakoutRoomId?: string | null;
      boards: WhiteboardSummaryDTO[];
      activeWhiteboardId?: string | null;
    }) => {
      if (!scopeMatches(p)) return;
      setBoards(p.boards);
      if (p.activeWhiteboardId) {
        setActiveBoardId(p.activeWhiteboardId);
        if (!dismissedRef.current) setStageOpen(true);
      } else {
        setActiveBoardId((prev) =>
          prev && p.boards.some((b) => b.id === prev) ? prev : (p.boards[0]?.id ?? null),
        );
      }
    };

    const onDeleted = (p: { boardId: string }) => {
      setBoards((prev) => {
        const next = prev.filter((b) => b.id !== p.boardId);
        setActiveBoardId((cur) => (cur === p.boardId ? (next[0]?.id ?? null) : cur));
        if (next.length === 0) setStageOpen(false);
        return next;
      });
    };

    socket.on("whiteboard:stage_changed", onStageChanged);
    socket.on("whiteboard:list_updated", onListUpdated);
    socket.on("whiteboard:deleted", onDeleted);
    return () => {
      socket.off("whiteboard:stage_changed", onStageChanged);
      socket.off("whiteboard:list_updated", onListUpdated);
      socket.off("whiteboard:deleted", onDeleted);
      release();
    };
  }, [authToken, meetingId, refreshBoards]);

  const syncStageWithServer = useCallback(
    async (boardId: string | null) => {
      if (!authToken || !meetingId || !canModerateMeeting) return;
      try {
        await api.setMeetingWhiteboardStage(authToken, meetingId, {
          whiteboardId: boardId,
          breakoutRoomId,
        });
      } catch (err) {
        pushToast({
          message: err instanceof Error ? err.message : "Не удалось переключить доску",
          tone: "warning",
        });
      }
    },
    [authToken, meetingId, breakoutRoomId, canModerateMeeting, pushToast],
  );

  const createBoard = useCallback(
    async (templateId?: WhiteboardTemplateId) => {
      if (!authToken || !meetingId) return;
      try {
        const defaultTitle = breakoutRoomName ? `Доска (${breakoutRoomName})` : undefined;
        const res = await api.createOrAttachMeetingWhiteboard(authToken, meetingId, {
          title: defaultTitle,
          templateId,
          breakoutRoomId,
        });
        const next = [
          ...boardsRef.current.filter((b) => b.id !== res.whiteboard.id),
          res.whiteboard,
        ];
        setBoards(next);
        setActiveBoardId(res.whiteboard.id);
        setStageDismissedLocally(false);
        setStageOpen(true);
        setRemoteBanner(null);
        if (canModerateMeeting) await syncStageWithServer(res.whiteboard.id);
      } catch (err) {
        pushToast({
          message: err instanceof Error ? err.message : "Не удалось создать доску",
          tone: "warning",
        });
      }
    },
    [
      authToken,
      meetingId,
      breakoutRoomId,
      breakoutRoomName,
      canModerateMeeting,
      syncStageWithServer,
      pushToast,
    ],
  );

  const attachExisting = useCallback(
    async (boardId: string) => {
      if (!authToken || !meetingId) return;
      try {
        const res = await api.createOrAttachMeetingWhiteboard(authToken, meetingId, {
          whiteboardId: boardId,
          breakoutRoomId,
        });
        setBoards((prev) =>
          prev.some((b) => b.id === res.whiteboard.id) ? prev : [...prev, res.whiteboard],
        );
        setActiveBoardId(res.whiteboard.id);
        setStageDismissedLocally(false);
        setStageOpen(true);
        setRemoteBanner(null);
        if (canModerateMeeting) await syncStageWithServer(res.whiteboard.id);
      } catch (err) {
        pushToast({
          message: err instanceof Error ? err.message : "Не удалось прикрепить доску",
          tone: "warning",
        });
      }
    },
    [authToken, meetingId, breakoutRoomId, canModerateMeeting, syncStageWithServer, pushToast],
  );

  const selectTab = useCallback(
    (boardId: string) => {
      setActiveBoardId(boardId);
      setStageDismissedLocally(false);
      setStageOpen(true);
      setRemoteBanner(null);
      if (canModerateMeeting) void syncStageWithServer(boardId);
    },
    [canModerateMeeting, syncStageWithServer],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      if (!authToken || !meetingId) return;
      const targetBoard = boardsRef.current.find((b) => b.id === boardId);
      try {
        const res = await api.removeMeetingWhiteboard(authToken, meetingId, boardId, {
          breakoutRoomId,
        });
        const next = boardsRef.current.filter((b) => b.id !== boardId);
        setBoards(next);
        if (activeBoardId === boardId) {
          const fallback = next[0]?.id ?? null;
          setActiveBoardId(fallback);
          if (!fallback) setStageOpen(false);
          if (canModerateMeeting) await syncStageWithServer(fallback);
        }
        const label = targetBoard?.title ? `«${targetBoard.title}»` : "";
        if (res.trashedBoardId) {
          const trashedId = res.trashedBoardId;
          pushToast(
            {
              tone: "info",
              message: `Доска ${label} перемещена в корзину`,
              action: {
                label: "Отменить",
                onClick: () => {
                  void api
                    .restoreWhiteboard(authToken, trashedId)
                    .then(() => refreshBoards())
                    .then(() => {
                      pushToast({ tone: "success", message: `Доска ${label} восстановлена` });
                    })
                    .catch((err) => {
                      pushToast({
                        tone: "warning",
                        message:
                          err instanceof Error ? err.message : "Не удалось восстановить доску",
                      });
                    });
                },
              },
            },
            10_000,
          );
        } else if (res.detachedStandalone) {
          pushToast(
            {
              tone: "info",
              message: `Доска ${label} убрана со встречи`,
              action: {
                label: "Отменить",
                onClick: () => {
                  void attachExisting(boardId);
                },
              },
            },
            10_000,
          );
        }
      } catch (err) {
        pushToast({
          message: err instanceof Error ? err.message : "Не удалось удалить доску",
          tone: "warning",
        });
      }
    },
    [
      authToken,
      meetingId,
      breakoutRoomId,
      activeBoardId,
      canModerateMeeting,
      syncStageWithServer,
      refreshBoards,
      attachExisting,
      pushToast,
    ],
  );

  const hideStageLocally = useCallback(() => {
    setStageOpen(false);
    setStageDismissedLocally(true);
  }, []);

  const closeStageForAll = useCallback(() => {
    setStageOpen(false);
    setStageDismissedLocally(false);
    setRemoteBanner(null);
    void syncStageWithServer(null);
  }, [syncStageWithServer]);

  const toggleWhiteboardStage = useCallback(() => {
    if (stageOpenRef.current) {
      hideStageLocally();
      return;
    }
    setStageDismissedLocally(false);
    setRemoteBanner(null);
    const list = boardsRef.current;
    if (list.length > 0) {
      const targetId =
        activeBoardId && list.some((b) => b.id === activeBoardId) ? activeBoardId : list[0]!.id;
      setActiveBoardId(targetId);
      setStageOpen(true);
      if (canModerateMeeting) void syncStageWithServer(targetId);
    } else {
      void createBoard();
    }
  }, [activeBoardId, canModerateMeeting, createBoard, hideStageLocally, syncStageWithServer]);

  const notify = useCallback(
    (tone: "info" | "success" | "error", message: string) => {
      pushToast({ tone: tone === "error" ? "warning" : tone, message });
    },
    [pushToast],
  );

  return {
    boards,
    activeBoardId,
    stageOpen,
    loading,
    remoteBanner,
    notify,
    openStage: () => {
      setStageDismissedLocally(false);
      setRemoteBanner(null);
      setStageOpen(true);
    },
    toggleWhiteboardStage,
    selectTab,
    createBoard,
    attachExisting,
    deleteBoard,
    hideStageLocally,
    closeStageForAll,
  };
}
