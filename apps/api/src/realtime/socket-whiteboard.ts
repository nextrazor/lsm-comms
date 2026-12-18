import {
  type ClientToServerEvents,
  type ServerToClientEvents,
  WHITEBOARD_MAX_DELTA_BYTES,
  whiteboardDeltaPayloadSchema,
  whiteboardFollowPayloadSchema,
  whiteboardPointerPayloadSchema,
  whiteboardViewportPayloadSchema,
} from "@lsm/shared";
import { eq } from "drizzle-orm";
import type { Server, Socket } from "socket.io";
import { db } from "../db/index.js";
import { users, whiteboards } from "../db/schema.js";
import { isValidUuid } from "../lib/http.js";
import type { AnyAuthToken } from "../services/auth.js";
import { resolveWhiteboardAccess } from "../services/whiteboard-access.js";
import { buildWhiteboardDetailDto } from "../services/whiteboard-queries.js";
import {
  addWhiteboardCollaborator,
  applyWhiteboardDelta,
  flushWhiteboardNow,
  getLiveWhiteboardSnapshot,
  getOrCreateWhiteboardRuntime,
  getWhiteboardFollowState,
  listWhiteboardCollaborators,
  removeWhiteboardCollaborator,
  setWhiteboardFollowState,
  updateWhiteboardFollowViewport,
} from "../services/whiteboard-state.js";

type SocketAuth = AnyAuthToken | { kind: "lobby"; requestId: string };
type AppSocketServer = Server<ClientToServerEvents, ServerToClientEvents>;
type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const isSilentEgressViewer = (auth: AnyAuthToken): boolean =>
  auth.kind === "guest" && auth.readonly === true && auth.sub === "egress-recorder";

export function registerWhiteboardSocketHandlers(
  io: AppSocketServer,
  socket: AppSocket,
  auth: SocketAuth,
): () => void {
  if (auth.kind !== "user" && auth.kind !== "guest") {
    return () => {};
  }
  const joinedBoards = new Map<
    string,
    { meetingId: string | null; breakoutRoomId: string | null }
  >();

  const leaveBoard = (boardId: string) => {
    if (!joinedBoards.delete(boardId)) return;
    void socket.leave(`wb:${boardId}`);
    const res = removeWhiteboardCollaborator(boardId, socket.id);
    if (res.removed) {
      io.to(`wb:${boardId}`).emit("whiteboard:presence", {
        boardId,
        collaborators: res.collaborators,
      });
    }
    if (res.followCleared) {
      io.to(`wb:${boardId}`).emit("whiteboard:follow_state", {
        boardId,
        followState: res.followState,
      });
    }
    if (res.shouldFlush) {
      void flushWhiteboardNow(boardId);
    }
  };

  socket.on("whiteboard:join", async (payload, ack) => {
    try {
      if (!payload || typeof payload.boardId !== "string" || !isValidUuid(payload.boardId)) {
        ack?.({ ok: false, error: "Некорректный идентификатор доски" });
        return;
      }
      const meetingId =
        typeof payload.meetingId === "string" && isValidUuid(payload.meetingId)
          ? payload.meetingId
          : null;
      const breakoutRoomId =
        typeof payload.breakoutRoomId === "string" && isValidUuid(payload.breakoutRoomId)
          ? payload.breakoutRoomId
          : payload.breakoutRoomId === null
            ? null
            : undefined;
      const [board] = await db
        .select()
        .from(whiteboards)
        .where(eq(whiteboards.id, payload.boardId))
        .limit(1);
      if (!board || board.deletedAt) {
        ack?.({ ok: false, error: "Доска не найдена" });
        return;
      }
      const { permissions } = await resolveWhiteboardAccess(auth, board, {
        ...(meetingId ? { meetingId } : {}),
        ...(breakoutRoomId !== undefined ? { breakoutRoomId } : {}),
      });
      if (!permissions.canView) {
        ack?.({ ok: false, error: "Нет доступа к этой доске" });
        return;
      }

      let avatarUrl: string | null = null;
      if (auth.kind === "user") {
        const [u] = await db
          .select({ avatarUrl: users.avatarUrl })
          .from(users)
          .where(eq(users.id, auth.sub))
          .limit(1);
        avatarUrl = u?.avatarUrl ?? null;
      }

      joinedBoards.set(board.id, {
        meetingId,
        breakoutRoomId: breakoutRoomId ?? null,
      });
      void socket.join(`wb:${board.id}`);

      let collaborators = listWhiteboardCollaborators(board.id);
      let followState = getWhiteboardFollowState(board.id);
      if (isSilentEgressViewer(auth)) {
        getOrCreateWhiteboardRuntime(board);
        followState = getWhiteboardFollowState(board.id);
      } else {
        const joined = addWhiteboardCollaborator(board, {
          socketId: socket.id,
          userId: auth.sub,
          displayName: auth.displayName,
          avatarUrl,
          isExternal: auth.kind === "guest" || (auth.kind === "user" && auth.role === "guest"),
          canEdit: permissions.canEdit,
        });
        collaborators = joined.collaborators;
        followState = joined.followState;
        socket.to(`wb:${board.id}`).emit("whiteboard:presence", {
          boardId: board.id,
          collaborators,
        });
      }

      const live = getLiveWhiteboardSnapshot(board.id);
      const detail = await buildWhiteboardDetailDto(board, permissions, live ?? undefined);
      ack?.({ ok: true, board: detail, collaborators, followState });
    } catch (err) {
      ack?.({
        ok: false,
        error: err instanceof Error ? err.message : "Не удалось подключиться к доске",
      });
    }
  });

  socket.on("whiteboard:leave", (payload) => {
    if (payload && typeof payload.boardId === "string") {
      leaveBoard(payload.boardId);
    }
  });

  socket.on("whiteboard:delta", async (payload, ack) => {
    try {
      const approxBytes = Buffer.byteLength(JSON.stringify(payload ?? {}), "utf8");
      if (approxBytes > WHITEBOARD_MAX_DELTA_BYTES) {
        ack?.({ ok: false, error: "Пакет изменений доски превышает допустимый размер" });
        return;
      }
      const parsed = whiteboardDeltaPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: "Некорректный формат изменений доски" });
        return;
      }
      const scope = joinedBoards.get(parsed.data.boardId);
      if (!scope) {
        ack?.({ ok: false, error: "Вы не подключены к этой доске" });
        return;
      }
      const [board] = await db
        .select()
        .from(whiteboards)
        .where(eq(whiteboards.id, parsed.data.boardId))
        .limit(1);
      if (!board || board.deletedAt) {
        ack?.({ ok: false, error: "Доска удалена" });
        return;
      }
      const { permissions } = await resolveWhiteboardAccess(auth, board, {
        ...(scope.meetingId
          ? { meetingId: scope.meetingId, breakoutRoomId: scope.breakoutRoomId }
          : {}),
      });
      if (!permissions.canEdit) {
        ack?.({ ok: false, error: "Редактирование доски сейчас доступно только ведущим" });
        return;
      }
      const applied = applyWhiteboardDelta(board, {
        actorUserId: auth.kind === "user" ? auth.sub : null,
        actorName: auth.displayName,
        elements: parsed.data.elements,
        appState: parsed.data.appState,
      });
      if (applied.changedElements.length > 0 || applied.appStateChanged) {
        socket.to(`wb:${board.id}`).emit("whiteboard:delta", {
          boardId: board.id,
          revision: applied.revision,
          senderSocketId: socket.id,
          senderUserId: auth.sub,
          elements: applied.changedElements,
          ...(applied.appStateChanged ? { appState: applied.appState } : {}),
        });
      }
      ack?.({ ok: true, revision: applied.revision });
    } catch (err) {
      ack?.({
        ok: false,
        error: err instanceof Error ? err.message : "Ошибка синхронизации доски",
      });
    }
  });

  socket.on("whiteboard:pointer", (payload) => {
    const parsed = whiteboardPointerPayloadSchema.safeParse(payload);
    if (!parsed.success || !joinedBoards.has(parsed.data.boardId)) return;
    const collab = listWhiteboardCollaborators(parsed.data.boardId).find(
      (c) => c.socketId === socket.id,
    );
    if (!collab) return;
    socket.to(`wb:${parsed.data.boardId}`).volatile.emit("whiteboard:pointer", {
      boardId: parsed.data.boardId,
      pointer: {
        socketId: socket.id,
        userId: auth.sub,
        displayName: auth.displayName,
        color: collab.color,
        x: parsed.data.x,
        y: parsed.data.y,
        button: parsed.data.button,
        tool: parsed.data.tool,
      },
    });
  });

  socket.on("whiteboard:follow_set", async (payload) => {
    const parsed = whiteboardFollowPayloadSchema.safeParse(payload);
    if (!parsed.success) return;
    const scope = joinedBoards.get(parsed.data.boardId);
    if (!scope) return;
    const [board] = await db
      .select()
      .from(whiteboards)
      .where(eq(whiteboards.id, parsed.data.boardId))
      .limit(1);
    if (!board || board.deletedAt) return;
    const { permissions } = await resolveWhiteboardAccess(auth, board, {
      ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
      ...(scope.breakoutRoomId ? { breakoutRoomId: scope.breakoutRoomId } : {}),
    });
    if (!permissions.canModerate) return;
    const followState = setWhiteboardFollowState(board.id, {
      active: parsed.data.active,
      socketId: socket.id,
      userId: auth.sub,
      displayName: auth.displayName,
      viewport: parsed.data.viewport,
    });
    io.to(`wb:${board.id}`).emit("whiteboard:follow_state", {
      boardId: board.id,
      followState,
    });
  });

  socket.on("whiteboard:viewport", (payload) => {
    const parsed = whiteboardViewportPayloadSchema.safeParse(payload);
    if (!parsed.success || !joinedBoards.has(parsed.data.boardId)) return;
    const updated = updateWhiteboardFollowViewport(
      parsed.data.boardId,
      socket.id,
      parsed.data.viewport,
    );
    if (!updated) return;
    socket.to(`wb:${parsed.data.boardId}`).volatile.emit("whiteboard:follow_state", {
      boardId: parsed.data.boardId,
      followState: updated,
    });
  });

  return () => {
    for (const boardId of Array.from(joinedBoards.keys())) {
      leaveBoard(boardId);
    }
  };
}
