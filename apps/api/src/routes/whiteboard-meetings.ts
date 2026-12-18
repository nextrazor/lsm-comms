import { randomBytes } from "node:crypto";
import {
  attachMeetingWhiteboardSchema,
  countVisibleElements,
  createWhiteboardTemplateElements,
  egressWhiteboardAuthSchema,
  setMeetingWhiteboardStageSchema,
} from "@lsm/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { jwtVerify } from "jose";
import { db } from "../db/index.js";
import { callSessions, meetingWhiteboards, whiteboardFiles, whiteboards } from "../db/schema.js";
import { env } from "../env.js";
import { assertUuid, HttpError, parseBody, requireAnyAuth, requireEmployee } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import { signGuestToken } from "../services/auth.js";
import { emitToRooms } from "../services/meeting-ops.js";
import { emitMeetingUpdatedForParticipants } from "../services/recording-control.js";
import { deleteObjectFromS3 } from "../services/s3.js";
import {
  canActorAccessBreakoutRoom,
  resolveMeetingRightsForActor,
  resolveWhiteboardAccess,
  type WhiteboardRow,
} from "../services/whiteboard-access.js";
import {
  buildWhiteboardDetailDto,
  listMeetingWhiteboardsForAuth,
} from "../services/whiteboard-queries.js";
import {
  evictWhiteboardCache,
  flushWhiteboardNow,
  getLiveWhiteboardSnapshot,
} from "../services/whiteboard-state.js";

const generateBoardSlug = () => `wb-${randomBytes(5).toString("hex")}`;

async function loadBoardOrThrow(rawId: string): Promise<WhiteboardRow> {
  const id = assertUuid(rawId, 404, "Доска не найдена");
  const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, id)).limit(1);
  if (!board || board.deletedAt) throw new HttpError(404, "Доска не найдена");
  return board;
}

export async function registerWhiteboardMeetingRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string }; Querystring: { breakoutRoomId?: string } }>(
    "/api/v1/meetings/:id/whiteboards",
    async (request) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
      const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
      const breakoutRoomId = request.query.breakoutRoomId
        ? assertUuid(request.query.breakoutRoomId, 400, "Некорректный идентификатор зала")
        : null;
      const rights = await resolveMeetingRightsForActor(auth, meetingId);
      if (!rights.meeting || !rights.canViewMeeting) {
        throw new HttpError(403, "Нет доступа к этой встрече");
      }
      const res = await listMeetingWhiteboardsForAuth(auth, meetingId, breakoutRoomId);
      return { whiteboards: res.whiteboards, activeWhiteboardId: res.activeWhiteboardId };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/whiteboards",
    async (request, reply) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
      if (auth.kind === "guest" && auth.readonly) {
        throw new HttpError(403, "Просмотр завершённой встречи доступен только для чтения");
      }
      const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
      const data = parseBody(attachMeetingWhiteboardSchema, request.body ?? {});
      const breakoutRoomId = data.breakoutRoomId ?? null;
      const rights = await resolveMeetingRightsForActor(auth, meetingId);
      if (!rights.meeting || !rights.canViewMeeting) {
        throw new HttpError(403, "Нет доступа к этой встрече");
      }
      if (breakoutRoomId !== null) {
        const canEnter = await canActorAccessBreakoutRoom(
          auth,
          rights.meeting,
          breakoutRoomId,
          rights.canModerateMeeting,
        );
        if (!canEnter) throw new HttpError(403, "Нет доступа к доске этого сессионного зала");
      }

      let board: WhiteboardRow;
      if (data.whiteboardId) {
        if (auth.kind !== "user") {
          throw new HttpError(403, "Прикреплять существующие доски могут только сотрудники");
        }
        if (breakoutRoomId !== null) {
          throw new HttpError(400, "В сессионных залах создаются отдельные изолированные доски");
        }
        board = await loadBoardOrThrow(data.whiteboardId);
        const { permissions } = await resolveWhiteboardAccess(auth, board);
        if (!permissions.canView) throw new HttpError(403, "Нет доступа к выбранной доске");
      } else {
        const elements = createWhiteboardTemplateElements(data.templateId ?? "blank");
        const [inserted] = await db
          .insert(whiteboards)
          .values({
            slug: generateBoardSlug(),
            title: data.title?.trim() || (breakoutRoomId ? "Доска зала" : "Доска встречи"),
            scope: breakoutRoomId ? "breakout" : "meeting",
            ownerId: auth.kind === "user" ? auth.sub : null,
            editPolicy: data.editPolicy ?? "all_participants",
            accessPolicy: "meeting_participants",
            elementsJson: elements,
            appStateJson: {},
            revision: elements.length > 0 ? 1 : 0,
            elementCount: countVisibleElements(elements),
            lastEditedById: auth.kind === "user" ? auth.sub : null,
            lastEditedByName: auth.displayName,
            lastEditedAt: new Date(),
          })
          .returning();
        board = inserted!;
      }

      const existingLinks = await db
        .select()
        .from(meetingWhiteboards)
        .where(
          and(
            eq(meetingWhiteboards.callSessionId, meetingId),
            breakoutRoomId === null
              ? isNull(meetingWhiteboards.breakoutRoomId)
              : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
          ),
        );
      const alreadyLinked = existingLinks.find((l) => l.whiteboardId === board.id);
      const nextSort = existingLinks.reduce((m, l) => Math.max(m, l.sortOrder), -1) + 1;
      const shouldOpen = data.openOnStage !== false;

      if (shouldOpen) {
        await db
          .update(meetingWhiteboards)
          .set({ isActiveOnStage: false })
          .where(
            and(
              eq(meetingWhiteboards.callSessionId, meetingId),
              breakoutRoomId === null
                ? isNull(meetingWhiteboards.breakoutRoomId)
                : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
            ),
          );
      }

      if (alreadyLinked) {
        if (shouldOpen) {
          await db
            .update(meetingWhiteboards)
            .set({ isActiveOnStage: true })
            .where(eq(meetingWhiteboards.id, alreadyLinked.id));
        }
      } else {
        await db.insert(meetingWhiteboards).values({
          callSessionId: meetingId,
          breakoutRoomId,
          whiteboardId: board.id,
          sortOrder: nextSort,
          isActiveOnStage: shouldOpen,
          createdById: auth.kind === "user" ? auth.sub : null,
        });
      }

      const listRes = await listMeetingWhiteboardsForAuth(auth, meetingId, breakoutRoomId);
      const summary = listRes.whiteboards.find((b) => b.id === board.id) ?? null;
      const { permissions } = await resolveWhiteboardAccess(auth, board, {
        meetingId,
        breakoutRoomId,
      });
      const detail = await buildWhiteboardDetailDto(
        board,
        permissions,
        getLiveWhiteboardSnapshot(board.id) ?? undefined,
      );

      emitToRooms([`meeting:${meetingId}`], "whiteboard:list_updated", {
        meetingId,
        breakoutRoomId,
        boards: listRes.whiteboards,
        activeWhiteboardId: listRes.activeWhiteboardId,
      });
      void emitMeetingUpdatedForParticipants({
        id: meetingId,
        createdById: rights.meeting.createdById,
        conversationId: rights.meeting.conversationId,
      }).catch(() => {});
      if (shouldOpen) {
        emitToRooms([`meeting:${meetingId}`], "whiteboard:stage_changed", {
          meetingId,
          breakoutRoomId,
          activeWhiteboardId: board.id,
          board: summary,
          actorUserId: auth.kind === "user" ? auth.sub : null,
          actorName: auth.displayName,
        });
      }

      return reply.code(201).send({
        whiteboard: detail,
        whiteboards: listRes.whiteboards,
        activeWhiteboardId: listRes.activeWhiteboardId,
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/whiteboards/stage",
    async (request) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
      if (auth.kind === "guest" && auth.readonly) {
        throw new HttpError(403, "Просмотр завершённой встречи доступен только для чтения");
      }
      const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
      const data = parseBody(setMeetingWhiteboardStageSchema, request.body);
      const breakoutRoomId = data.breakoutRoomId ?? null;
      const rights = await resolveMeetingRightsForActor(auth, meetingId);
      if (!rights.meeting || !rights.canViewMeeting) {
        throw new HttpError(403, "Нет доступа к этой встрече");
      }
      if (breakoutRoomId !== null) {
        const canEnter = await canActorAccessBreakoutRoom(
          auth,
          rights.meeting,
          breakoutRoomId,
          rights.canModerateMeeting,
        );
        if (!canEnter) throw new HttpError(403, "Нет доступа к этому сессионному залу");
      }

      await db
        .update(meetingWhiteboards)
        .set({ isActiveOnStage: false })
        .where(
          and(
            eq(meetingWhiteboards.callSessionId, meetingId),
            breakoutRoomId === null
              ? isNull(meetingWhiteboards.breakoutRoomId)
              : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
          ),
        );

      if (data.whiteboardId) {
        const [updated] = await db
          .update(meetingWhiteboards)
          .set({ isActiveOnStage: true })
          .where(
            and(
              eq(meetingWhiteboards.callSessionId, meetingId),
              eq(meetingWhiteboards.whiteboardId, data.whiteboardId),
              breakoutRoomId === null
                ? isNull(meetingWhiteboards.breakoutRoomId)
                : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
            ),
          )
          .returning();
        if (!updated) throw new HttpError(404, "Доска не привязана к этой встрече/залу");
      }

      const listRes = await listMeetingWhiteboardsForAuth(auth, meetingId, breakoutRoomId);
      const activeBoard = listRes.activeWhiteboardId
        ? (listRes.whiteboards.find((b) => b.id === listRes.activeWhiteboardId) ?? null)
        : null;

      emitToRooms([`meeting:${meetingId}`], "whiteboard:stage_changed", {
        meetingId,
        breakoutRoomId,
        activeWhiteboardId: listRes.activeWhiteboardId,
        board: activeBoard,
        actorUserId: auth.kind === "user" ? auth.sub : null,
        actorName: auth.displayName,
      });
      emitToRooms([`meeting:${meetingId}`], "whiteboard:list_updated", {
        meetingId,
        breakoutRoomId,
        boards: listRes.whiteboards,
        activeWhiteboardId: listRes.activeWhiteboardId,
      });
      void emitMeetingUpdatedForParticipants({
        id: meetingId,
        createdById: rights.meeting.createdById,
        conversationId: rights.meeting.conversationId,
      }).catch(() => {});

      return {
        ok: true,
        activeWhiteboardId: listRes.activeWhiteboardId,
        board: activeBoard,
      };
    },
  );

  app.delete<{
    Params: { id: string; boardId: string };
    Querystring: { breakoutRoomId?: string };
  }>("/api/v1/meetings/:id/whiteboards/:boardId", async (request) => {
    const auth = await requireEmployee(request);
    const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
    const boardId = assertUuid(request.params.boardId, 404, "Доска не найдена");
    const breakoutRoomId = request.query.breakoutRoomId
      ? assertUuid(request.query.breakoutRoomId, 400)
      : null;
    const rights = await resolveMeetingRightsForActor(auth, meetingId);
    if (!rights.meeting || !rights.canViewMeeting) {
      throw new HttpError(403, "Нет доступа к встрече");
    }
    const board = await loadBoardOrThrow(boardId);
    const { permissions } = await resolveWhiteboardAccess(auth, board, {
      meetingId,
      breakoutRoomId,
    });
    if (!permissions.canDelete && !rights.canModerateMeeting) {
      throw new HttpError(403, "Убирать доску со встречи могут только ведущие или владелец");
    }

    let trashedBoardId: string | null = null;
    let detachedStandalone = false;

    if (board.scope === "meeting") {
      const allLinks = await db
        .select({ id: meetingWhiteboards.id })
        .from(meetingWhiteboards)
        .where(eq(meetingWhiteboards.whiteboardId, board.id));
      if (allLinks.length <= 1) {
        await flushWhiteboardNow(board.id);
        evictWhiteboardCache(board.id);
        const now = new Date();
        await db
          .update(whiteboards)
          .set({ deletedAt: now, deletedById: auth.sub, updatedAt: now })
          .where(eq(whiteboards.id, board.id));
        await db
          .update(meetingWhiteboards)
          .set({ isActiveOnStage: false })
          .where(eq(meetingWhiteboards.whiteboardId, board.id));
        getSocketServer()?.to(`wb:${board.id}`).emit("whiteboard:deleted", { boardId: board.id });
        trashedBoardId = board.id;
      } else {
        await db
          .delete(meetingWhiteboards)
          .where(
            and(
              eq(meetingWhiteboards.callSessionId, meetingId),
              eq(meetingWhiteboards.whiteboardId, boardId),
              breakoutRoomId === null
                ? isNull(meetingWhiteboards.breakoutRoomId)
                : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
            ),
          );
      }
    } else {
      await db
        .delete(meetingWhiteboards)
        .where(
          and(
            eq(meetingWhiteboards.callSessionId, meetingId),
            eq(meetingWhiteboards.whiteboardId, boardId),
            breakoutRoomId === null
              ? isNull(meetingWhiteboards.breakoutRoomId)
              : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
          ),
        );
      if (board.scope === "standalone") {
        detachedStandalone = true;
      } else {
        const remaining = await db
          .select({ id: meetingWhiteboards.id })
          .from(meetingWhiteboards)
          .where(eq(meetingWhiteboards.whiteboardId, board.id))
          .limit(1);
        if (remaining.length === 0) {
          const files = await db
            .select({ s3Key: whiteboardFiles.s3Key })
            .from(whiteboardFiles)
            .where(eq(whiteboardFiles.whiteboardId, board.id));
          evictWhiteboardCache(board.id);
          await db.delete(whiteboards).where(eq(whiteboards.id, board.id));
          for (const f of files) void deleteObjectFromS3(f.s3Key).catch(() => {});
          getSocketServer()?.to(`wb:${board.id}`).emit("whiteboard:deleted", { boardId: board.id });
        }
      }
    }

    const listRes = await listMeetingWhiteboardsForAuth(auth, meetingId, breakoutRoomId);
    emitToRooms([`meeting:${meetingId}`], "whiteboard:list_updated", {
      meetingId,
      breakoutRoomId,
      boards: listRes.whiteboards,
      activeWhiteboardId: listRes.activeWhiteboardId,
    });
    void emitMeetingUpdatedForParticipants({
      id: meetingId,
      createdById: rights.meeting.createdById,
      conversationId: rights.meeting.conversationId,
    }).catch(() => {});
    emitToRooms([`meeting:${meetingId}`], "whiteboard:stage_changed", {
      meetingId,
      breakoutRoomId,
      activeWhiteboardId: listRes.activeWhiteboardId,
      board: listRes.activeWhiteboardId
        ? (listRes.whiteboards.find((b) => b.id === listRes.activeWhiteboardId) ?? null)
        : null,
      actorUserId: auth.sub,
      actorName: auth.displayName,
    });

    return {
      ok: true,
      trashedBoardId,
      detachedStandalone,
      whiteboards: listRes.whiteboards,
      activeWhiteboardId: listRes.activeWhiteboardId,
    };
  });

  app.post("/api/v1/whiteboards/egress-auth", async (request) => {
    const data = parseBody(egressWhiteboardAuthSchema, request.body);
    let payload: Record<string, unknown>;
    try {
      ({ payload } = await jwtVerify(
        data.livekitToken,
        new TextEncoder().encode(env.LIVEKIT_API_SECRET),
      ));
    } catch {
      throw new HttpError(401, "Invalid LiveKit recorder token");
    }
    const video =
      payload.video && typeof payload.video === "object"
        ? (payload.video as Record<string, unknown>)
        : null;
    const sub = typeof payload.sub === "string" ? payload.sub : "";
    const roomName = typeof video?.room === "string" ? video.room : "";
    const isRecorder = video?.recorder === true || sub.startsWith("EG_");
    if (!roomName || !isRecorder) {
      throw new HttpError(403, "LiveKit token is not authorized as an Egress recorder");
    }
    const [meeting] = await db
      .select()
      .from(callSessions)
      .where(eq(callSessions.livekitRoomName, roomName))
      .orderBy(desc(callSessions.createdAt))
      .limit(1);
    if (!meeting) throw new HttpError(404, "Meeting for LiveKit room not found");

    const [activeLink] = await db
      .select({ whiteboardId: meetingWhiteboards.whiteboardId })
      .from(meetingWhiteboards)
      .innerJoin(whiteboards, eq(meetingWhiteboards.whiteboardId, whiteboards.id))
      .where(
        and(
          eq(meetingWhiteboards.callSessionId, meeting.id),
          isNull(meetingWhiteboards.breakoutRoomId),
          isNull(whiteboards.deletedAt),
          eq(meetingWhiteboards.isActiveOnStage, true),
        ),
      )
      .limit(1);

    const token = await signGuestToken({
      identity: "egress-recorder",
      displayName: "Запись встречи",
      meetingId: meeting.id,
      conversationId: meeting.conversationId,
      readonly: true,
    });
    return {
      token,
      meetingId: meeting.id,
      conversationId: meeting.conversationId,
      activeWhiteboardId: activeLink?.whiteboardId ?? null,
    };
  });
}
