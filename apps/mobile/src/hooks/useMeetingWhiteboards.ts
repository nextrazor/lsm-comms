import type { WhiteboardSummaryDTO, WhiteboardTemplateId } from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mobileApi } from "../api";
import type { MobileSocket } from "../socket";

import type { MeetingToastInput } from "./useMeetingSession";

export function useMeetingWhiteboards({
  serverUrl,
  authToken,
  meetingId,
  breakoutRoomId,
  breakoutRoomName,
  canModerate,
  socket,
  onToast,
}: {
  serverUrl: string;
  authToken: string;
  meetingId: string;
  breakoutRoomId: string | null;
  breakoutRoomName: string | null;
  canModerate: boolean;
  socket: MobileSocket | null;
  onToast?: (toast: string | MeetingToastInput) => void;
}) {
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [stageOpen, setStageOpen] = useState(false);
  const [remoteBanner, setRemoteBanner] = useState<string | null>(null);

  const stageOpenRef = useRef(stageOpen);
  stageOpenRef.current = stageOpen;
  const dismissedRef = useRef(false);
  const breakoutRoomIdRef = useRef(breakoutRoomId);
  breakoutRoomIdRef.current = breakoutRoomId;
  const boardsRef = useRef(boards);
  boardsRef.current = boards;

  const refreshBoards = useCallback(async () => {
    if (!authToken || !meetingId) return;
    try {
      const res = await mobileApi.listMeetingWhiteboards(serverUrl, authToken, meetingId, {
        breakoutRoomId,
      });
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
    } catch {
      /* ignore transient fetch failures */
    }
  }, [serverUrl, authToken, meetingId, breakoutRoomId]);

  useEffect(() => {
    setBoards([]);
    setActiveBoardId(null);
    setStageOpen(false);
    dismissedRef.current = false;
    setRemoteBanner(null);
    void refreshBoards();
  }, [refreshBoards]);

  useEffect(() => {
    if (!socket || !meetingId) return;
    const scopeMatches = (p: { meetingId?: string; breakoutRoomId?: string | null }) =>
      p.meetingId === meetingId &&
      (p.breakoutRoomId ?? null) === (breakoutRoomIdRef.current ?? null);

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
      if (!boardsRef.current.some((b) => b.id === p.activeWhiteboardId)) {
        void refreshBoards();
      }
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
    };
  }, [socket, meetingId, refreshBoards]);

  const syncStage = useCallback(
    async (boardId: string | null) => {
      if (!canModerate || !authToken || !meetingId) return;
      try {
        await mobileApi.setMeetingWhiteboardStage(serverUrl, authToken, meetingId, {
          whiteboardId: boardId,
          breakoutRoomId,
        });
      } catch (e) {
        onToast?.(e instanceof Error ? e.message : "Не удалось переключить доску");
      }
    },
    [canModerate, authToken, meetingId, serverUrl, breakoutRoomId, onToast],
  );

  const createBoard = useCallback(
    async (templateId?: WhiteboardTemplateId) => {
      if (!authToken || !meetingId) return;
      try {
        const title = breakoutRoomName ? `Доска (${breakoutRoomName})` : undefined;
        const res = await mobileApi.createOrAttachMeetingWhiteboard(
          serverUrl,
          authToken,
          meetingId,
          { title, templateId, breakoutRoomId },
        );
        setBoards((prev) => [...prev.filter((b) => b.id !== res.whiteboard.id), res.whiteboard]);
        setActiveBoardId(res.whiteboard.id);
        dismissedRef.current = false;
        setStageOpen(true);
        setRemoteBanner(null);
        if (canModerate) await syncStage(res.whiteboard.id);
      } catch (e) {
        onToast?.(e instanceof Error ? e.message : "Не удалось создать доску");
      }
    },
    [
      authToken,
      meetingId,
      breakoutRoomName,
      serverUrl,
      breakoutRoomId,
      canModerate,
      syncStage,
      onToast,
    ],
  );

  const selectTab = useCallback(
    (boardId: string) => {
      setActiveBoardId(boardId);
      dismissedRef.current = false;
      setStageOpen(true);
      setRemoteBanner(null);
      if (canModerate) void syncStage(boardId);
    },
    [canModerate, syncStage],
  );

  const deleteBoard = useCallback(
    async (boardId: string) => {
      if (!authToken || !meetingId) return;
      const targetBoard = boardsRef.current.find((b) => b.id === boardId);
      try {
        const res = await mobileApi.removeMeetingWhiteboard(
          serverUrl,
          authToken,
          meetingId,
          boardId,
          { breakoutRoomId },
        );
        const next = boardsRef.current.filter((b) => b.id !== boardId);
        setBoards(next);
        if (activeBoardId === boardId) {
          const fallback = next[0]?.id ?? null;
          setActiveBoardId(fallback);
          if (!fallback) setStageOpen(false);
          if (canModerate) await syncStage(fallback);
        }
        const label = targetBoard?.title ? `«${targetBoard.title}»` : "";
        if (res.trashedBoardId) {
          const trashedId = res.trashedBoardId;
          onToast?.({
            title: `Доска ${label} перемещена в корзину`,
            kind: "info",
            actionLabel: "Отменить",
            onAction: () => {
              void mobileApi
                .restoreWhiteboard(serverUrl, authToken, trashedId)
                .then(() => refreshBoards())
                .then(() => {
                  onToast?.({ title: `Доска ${label} восстановлена`, kind: "success" });
                })
                .catch((e) => {
                  onToast?.(e instanceof Error ? e.message : "Не удалось восстановить доску");
                });
            },
          });
        } else if (res.detachedStandalone) {
          onToast?.({
            title: `Доска ${label} убрана со встречи`,
            kind: "info",
            actionLabel: "Отменить",
            onAction: () => {
              void mobileApi
                .createOrAttachMeetingWhiteboard(serverUrl, authToken, meetingId, {
                  whiteboardId: boardId,
                  breakoutRoomId,
                })
                .then(() => refreshBoards())
                .catch((e) => {
                  onToast?.(e instanceof Error ? e.message : "Не удалось вернуть доску");
                });
            },
          });
        }
      } catch (e) {
        onToast?.(e instanceof Error ? e.message : "Не удалось удалить доску");
      }
    },
    [
      serverUrl,
      authToken,
      meetingId,
      breakoutRoomId,
      activeBoardId,
      canModerate,
      syncStage,
      refreshBoards,
      onToast,
    ],
  );

  const hideStageLocally = useCallback(() => {
    setStageOpen(false);
    dismissedRef.current = true;
  }, []);

  const closeStageForAll = useCallback(() => {
    setStageOpen(false);
    dismissedRef.current = false;
    setRemoteBanner(null);
    void syncStage(null);
  }, [syncStage]);

  const toggleWhiteboardStage = useCallback(() => {
    if (stageOpenRef.current) {
      hideStageLocally();
      return;
    }
    dismissedRef.current = false;
    setRemoteBanner(null);
    const list = boardsRef.current;
    if (list.length > 0) {
      const targetId =
        activeBoardId && list.some((b) => b.id === activeBoardId) ? activeBoardId : list[0]!.id;
      setActiveBoardId(targetId);
      setStageOpen(true);
      if (canModerate) void syncStage(targetId);
    } else {
      void createBoard();
    }
  }, [activeBoardId, canModerate, createBoard, hideStageLocally, syncStage]);

  return {
    boards,
    activeBoardId,
    stageOpen,
    remoteBanner,
    openStage: () => {
      dismissedRef.current = false;
      setRemoteBanner(null);
      setStageOpen(true);
    },
    toggleWhiteboardStage,
    selectTab,
    createBoard,
    deleteBoard,
    hideStageLocally,
    closeStageForAll,
  };
}
