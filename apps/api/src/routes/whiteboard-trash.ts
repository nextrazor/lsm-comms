import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { callSessions, meetingWhiteboards, whiteboards } from "../db/schema.js";
import { assertUuid, HttpError, requireEmployee } from "../lib/http.js";
import type { UserTokenPayload } from "../services/auth.js";
import { emitToRooms } from "../services/meeting-ops.js";
import { emitMeetingUpdatedForParticipants } from "../services/recording-control.js";
import { resolveWhiteboardAccess } from "../services/whiteboard-access.js";
import {
  listMeetingWhiteboardsForAuth,
  serializeWhiteboardSummaries,
} from "../services/whiteboard-queries.js";
import {
  emptyWhiteboardTrashForUser,
  permanentlyDeleteWhiteboardRow,
} from "../services/whiteboard-trash.js";

export async function notifyLinkedMeetingsOfBoardChange(
  auth: UserTokenPayload,
  boardId: string,
  emitStageReset: boolean,
): Promise<void> {
  const links = await db
    .select({
      callSessionId: meetingWhiteboards.callSessionId,
      breakoutRoomId: meetingWhiteboards.breakoutRoomId,
      isActiveOnStage: meetingWhiteboards.isActiveOnStage,
      createdById: callSessions.createdById,
      conversationId: callSessions.conversationId,
    })
    .from(meetingWhiteboards)
    .innerJoin(callSessions, eq(meetingWhiteboards.callSessionId, callSessions.id))
    .where(eq(meetingWhiteboards.whiteboardId, boardId));

  for (const link of links) {
    const listRes = await listMeetingWhiteboardsForAuth(
      auth,
      link.callSessionId,
      link.breakoutRoomId ?? null,
    );
    emitToRooms([`meeting:${link.callSessionId}`], "whiteboard:list_updated", {
      meetingId: link.callSessionId,
      breakoutRoomId: link.breakoutRoomId ?? null,
      boards: listRes.whiteboards,
      activeWhiteboardId: listRes.activeWhiteboardId,
    });
    if (emitStageReset && link.isActiveOnStage) {
      emitToRooms([`meeting:${link.callSessionId}`], "whiteboard:stage_changed", {
        meetingId: link.callSessionId,
        breakoutRoomId: link.breakoutRoomId ?? null,
        activeWhiteboardId: listRes.activeWhiteboardId,
        board: listRes.activeWhiteboardId
          ? (listRes.whiteboards.find((b) => b.id === listRes.activeWhiteboardId) ?? null)
          : null,
        actorUserId: auth.sub,
        actorName: auth.displayName,
      });
    }
    void emitMeetingUpdatedForParticipants({
      id: link.callSessionId,
      createdById: link.createdById,
      conversationId: link.conversationId,
    }).catch(() => {});
  }
}

export async function registerWhiteboardTrashRoutes(app: FastifyInstance): Promise<void> {
  app.delete("/api/v1/whiteboards/trash", async (request) => {
    const auth = await requireEmployee(request);
    const deletedCount = await emptyWhiteboardTrashForUser(auth);
    return { ok: true, deletedCount };
  });

  app.post<{ Params: { id: string } }>("/api/v1/whiteboards/:id/restore", async (request) => {
    const auth = await requireEmployee(request);
    const id = assertUuid(request.params.id, 404, "Доска не найдена");
    const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, id)).limit(1);
    if (!board) throw new HttpError(404, "Доска не найдена");
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    const canRestore = permissions.canDelete || board.deletedById === auth.sub;
    if (!canRestore) {
      throw new HttpError(403, "Восстановить доску могут только владелец или администратор");
    }
    const now = new Date();
    const [restored] = await db
      .update(whiteboards)
      .set({ deletedAt: null, deletedById: null, updatedAt: now })
      .where(eq(whiteboards.id, board.id))
      .returning();
    await notifyLinkedMeetingsOfBoardChange(auth, board.id, false);
    const [summary] = await serializeWhiteboardSummaries(
      [restored!],
      new Map([[restored!.id, permissions]]),
    );
    return { ok: true, whiteboard: summary! };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/whiteboards/:id/permanent", async (request) => {
    const auth = await requireEmployee(request);
    const id = assertUuid(request.params.id, 404, "Доска не найдена");
    const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, id)).limit(1);
    if (!board) throw new HttpError(404, "Доска не найдена");
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    const canPurge = permissions.canDelete || board.deletedById === auth.sub;
    if (!canPurge) {
      throw new HttpError(
        403,
        "Окончательно удалить доску могут только владелец или администратор",
      );
    }
    if (!board.deletedAt) {
      throw new HttpError(400, "Сначала переместите доску в корзину");
    }
    await permanentlyDeleteWhiteboardRow(board.id);
    return { ok: true };
  });
}
