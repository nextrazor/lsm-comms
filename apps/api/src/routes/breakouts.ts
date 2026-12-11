import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  addBreakoutRoomSchema,
  assignBreakoutParticipantsSchema,
  autoAssignBreakoutSchema,
  broadcastBreakoutSchema,
  closeBreakoutSessionSchema,
  createBreakoutSessionSchema,
  joinBreakoutRoomSchema,
  renameBreakoutRoomSchema,
  requestBreakoutHelpSchema,
  updateBreakoutOptionsSchema,
} from "@lsm/shared";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  meetingParticipants,
} from "../db/schema.js";
import { recordAuditLog } from "../services/audit.js";
import {
  extractBearerToken,
  verifyAuthToken,
  type GuestTokenPayload,
  type UserTokenPayload,
} from "../services/auth.js";
import {
  addBreakoutRoom,
  assignBreakoutParticipants,
  autoAssignBreakoutParticipants,
  BreakoutServiceError,
  broadcastToBreakoutRooms,
  closeBreakoutSession,
  createBreakoutSession,
  deleteBreakoutRoom,
  getBreakoutSessionState,
  joinBreakoutRoom,
  openBreakoutSession,
  renameBreakoutRoom,
  requestBreakoutHelp,
  resolveBreakoutHelp,
  setBreakoutRoomsEnabled,
  updateBreakoutOptions,
  type CallSessionRow,
} from "../services/breakout-rooms.js";
import { getCallModerationRights } from "../services/meeting-security.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toggleBreakoutsEnabledSchema = z.object({
  enabled: z.boolean(),
});

interface ResolvedCallAccess {
  auth: UserTokenPayload | GuestTokenPayload;
  callSession: CallSessionRow;
}

async function resolveCallSessionAccess(
  request: FastifyRequest,
  reply: FastifyReply,
  meetingId: string,
  options?: { requireManager?: boolean },
): Promise<ResolvedCallAccess | null> {
  if (!UUID_REGEX.test(meetingId)) {
    await reply.code(404).send({ error: "Встреча не найдена" });
    return null;
  }

  const token = extractBearerToken(request.headers.authorization);
  if (!token) {
    await reply.code(401).send({ error: "Unauthorized" });
    return null;
  }

  const auth = await verifyAuthToken(token);
  if (!auth) {
    await reply.code(401).send({ error: "Invalid token" });
    return null;
  }

  if (auth.kind === "connector") {
    await reply.code(403).send({ error: "Connector token is not allowed for breakout endpoints" });
    return null;
  }

  const [callSession] = await db
    .select()
    .from(callSessions)
    .where(eq(callSessions.id, meetingId))
    .limit(1);

  if (!callSession) {
    await reply.code(404).send({ error: "Встреча не найдена" });
    return null;
  }

  if (auth.kind === "guest") {
    if (auth.meetingId !== callSession.id) {
      await reply.code(403).send({ error: "Нет доступа к этой встрече" });
      return null;
    }
    if (options?.requireManager) {
      await reply.code(403).send({
        error: "Управление сессионными залами доступно только организатору или модератору",
      });
      return null;
    }
    return { auth, callSession };
  }

  let hasAccess =
    auth.role === "admin" ||
    (Boolean(callSession.createdById) && callSession.createdById === auth.sub);

  if (!hasAccess) {
    const [memberRow, participantRow, inviteRow] = await Promise.all([
      db
        .select({ id: conversationMembers.id })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, callSession.conversationId),
            eq(conversationMembers.userId, auth.sub),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]),
      db
        .select({ id: meetingParticipants.id })
        .from(meetingParticipants)
        .where(
          and(
            eq(meetingParticipants.callSessionId, callSession.id),
            eq(meetingParticipants.userId, auth.sub),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]),
      db
        .select({ id: callInvites.id })
        .from(callInvites)
        .where(
          and(
            eq(callInvites.callSessionId, callSession.id),
            eq(callInvites.inviteeId, auth.sub),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]),
    ]);

    hasAccess = Boolean(memberRow || participantRow || inviteRow);
  }

  if (!hasAccess) {
    await reply.code(403).send({ error: "Нет доступа к этой встрече" });
    return null;
  }

  if (options?.requireManager) {
    const rights = await getCallModerationRights(auth, callSession);
    if (!rights.canModerate) {
      await reply.code(403).send({
        error: "Управление сессионными залами доступно только организатору или модератору",
      });
      return null;
    }
  }

  return { auth, callSession };
}

function handleBreakoutError(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof BreakoutServiceError) {
    return reply.code(err.statusCode).send({ error: err.message });
  }
  throw err;
}

export async function registerBreakoutRoutes(app: FastifyInstance): Promise<void> {
  // Текущее состояние сессионных залов встречи/звонка
  app.get<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id);
      if (!access) return;

      try {
        const state = await getBreakoutSessionState(access.callSession, access.auth);
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Включение/выключение возможности сессионных залов во время встречи
  app.patch<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/enabled",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = toggleBreakoutsEnabledSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const result = await setBreakoutRoomsEnabled(
          access.callSession,
          access.auth,
          parsed.data.enabled,
        );
        return reply.send(result);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Создание новой сессии залов (черновик или немедленный запуск)
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = createBreakoutSessionSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await createBreakoutSession(access.callSession, access.auth, parsed.data);

        if (parsed.data.openImmediately && access.auth.kind === "user") {
          void recordAuditLog({
            actorId: access.auth.sub,
            actorName: access.auth.displayName,
            actorRole: access.auth.role,
            action: "breakouts.opened",
            targetType: access.callSession.kind === "meeting" ? "meeting" : "call",
            targetId: access.callSession.id,
            summary: `Открыты сессионные залы (${state.session?.rooms.length ?? 0}) в «${access.callSession.title}»`,
            metadata: {
              breakoutSessionId: state.session?.id ?? null,
              roomCount: state.session?.rooms.length ?? 0,
              assignmentMode: state.session?.assignmentMode ?? null,
              durationMinutes: state.session?.durationMinutes ?? null,
            },
            ipAddress: request.ip,
          });
        }

        return reply.code(201).send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Обновление параметров текущей сессии залов
  app.patch<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/options",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = updateBreakoutOptionsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await updateBreakoutOptions(access.callSession, access.auth, parsed.data);
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Добавление нового сессионного зала
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/rooms",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = addBreakoutRoomSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await addBreakoutRoom(access.callSession, access.auth, parsed.data);
        return reply.code(201).send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Переименование сессионного зала
  app.patch<{ Params: { id: string; roomId: string } }>(
    "/api/v1/meetings/:id/breakouts/rooms/:roomId",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = renameBreakoutRoomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await renameBreakoutRoom(
          access.callSession,
          access.auth,
          request.params.roomId,
          parsed.data.name,
        );
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Удаление сессионного зала
  app.delete<{ Params: { id: string; roomId: string } }>(
    "/api/v1/meetings/:id/breakouts/rooms/:roomId",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      try {
        const state = await deleteBreakoutRoom(
          access.callSession,
          access.auth,
          request.params.roomId,
        );
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Ручное назначение или перемещение участников по залам
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/assign",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = assignBreakoutParticipantsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await assignBreakoutParticipants(
          access.callSession,
          access.auth,
          parsed.data,
        );
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Автоматическое распределение участников по залам
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/auto-assign",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = autoAssignBreakoutSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await autoAssignBreakoutParticipants(
          access.callSession,
          access.auth,
          parsed.data,
        );
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Открытие черновика сессионных залов
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/open",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      try {
        const state = await openBreakoutSession(access.callSession, access.auth);
        if (access.auth.kind === "user") {
          void recordAuditLog({
            actorId: access.auth.sub,
            actorName: access.auth.displayName,
            actorRole: access.auth.role,
            action: "breakouts.opened",
            targetType: access.callSession.kind === "meeting" ? "meeting" : "call",
            targetId: access.callSession.id,
            summary: `Открыты сессионные залы (${state.session?.rooms.length ?? 0}) в «${access.callSession.title}»`,
            metadata: {
              breakoutSessionId: state.session?.id ?? null,
              roomCount: state.session?.rooms.length ?? 0,
              assignmentMode: state.session?.assignmentMode ?? null,
              durationMinutes: state.session?.durationMinutes ?? null,
            },
            ipAddress: request.ip,
          });
        }
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Закрытие сессионных залов (с обратным отсчётом или немедленно)
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/close",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = closeBreakoutSessionSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const state = await closeBreakoutSession(access.callSession, access.auth, parsed.data);
        if (access.auth.kind === "user") {
          void recordAuditLog({
            actorId: access.auth.sub,
            actorName: access.auth.displayName,
            actorRole: access.auth.role,
            action: "breakouts.closed",
            targetType: access.callSession.kind === "meeting" ? "meeting" : "call",
            targetId: access.callSession.id,
            summary:
              state.session?.status === "closing"
                ? `Запущено закрытие сессионных залов (${state.session.countdownSeconds} сек) в «${access.callSession.title}»`
                : `Закрыты сессионные залы в «${access.callSession.title}»`,
            metadata: {
              immediate: parsed.data.immediate,
              resultingStatus: state.session?.status ?? "closed",
            },
            ipAddress: request.ip,
          });
        }
        return reply.send(state);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Получение LiveKit-токена для перехода в сессионный зал или возврата в общий зал
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/join",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id);
      if (!access) return;

      const parsed = joinBreakoutRoomSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const joinResponse = await joinBreakoutRoom(
          access.callSession,
          access.auth,
          parsed.data.roomId,
        );
        return reply.send(joinResponse);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Широковещательное объявление во все сессионные залы
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/broadcast",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      const parsed = broadcastBreakoutSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const result = await broadcastToBreakoutRooms(
          access.callSession,
          access.auth,
          parsed.data.message,
        );
        if (access.auth.kind === "user") {
          void recordAuditLog({
            actorId: access.auth.sub,
            actorName: access.auth.displayName,
            actorRole: access.auth.role,
            action: "breakouts.broadcast",
            targetType: access.callSession.kind === "meeting" ? "meeting" : "call",
            targetId: access.callSession.id,
            summary: `Объявление в сессионные залы «${access.callSession.title}»: ${result.broadcast.message.slice(0, 80)}`,
            metadata: {
              broadcastId: result.broadcast.id,
              messageLength: result.broadcast.message.length,
            },
            ipAddress: request.ip,
          });
        }
        return reply.send(result);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Запрос помощи организатора из сессионного зала
  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/breakouts/help",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id);
      if (!access) return;

      const parsed = requestBreakoutHelpSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation error", details: parsed.error.flatten() });
      }

      try {
        const helpRequest = await requestBreakoutHelp(
          access.callSession,
          access.auth,
          parsed.data.roomId,
        );
        return reply.send({ request: helpRequest });
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );

  // Отметка запроса о помощи как решённого
  app.post<{ Params: { id: string; requestId: string } }>(
    "/api/v1/meetings/:id/breakouts/help/:requestId/resolve",
    async (request, reply) => {
      const access = await resolveCallSessionAccess(request, reply, request.params.id, {
        requireManager: true,
      });
      if (!access) return;

      try {
        const result = await resolveBreakoutHelp(
          access.callSession,
          access.auth,
          request.params.requestId,
        );
        return reply.send(result);
      } catch (err) {
        return handleBreakoutError(reply, err);
      }
    },
  );
}
