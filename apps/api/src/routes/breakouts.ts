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
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  meetingParticipants,
} from "../db/schema.js";
import { HttpError, isValidUuid, parseBody, requireAnyAuth } from "../lib/http.js";
import { recordAuditLog } from "../services/audit.js";
import type { GuestTokenPayload, UserTokenPayload } from "../services/auth.js";
import {
  addBreakoutRoom,
  assignBreakoutParticipants,
  autoAssignBreakoutParticipants,
  BreakoutServiceError,
  broadcastToBreakoutRooms,
  type CallSessionRow,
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
} from "../services/breakout-rooms.js";
import { getCallModerationRights } from "../services/meeting-security.js";

const toggleBreakoutsEnabledSchema = z.object({ enabled: z.boolean() });
type Access = { auth: UserTokenPayload | GuestTokenPayload; callSession: CallSessionRow };

async function resolveCallSessionAccess(
  request: FastifyRequest,
  meetingId: string,
  requireManager = false,
): Promise<Access> {
  if (!isValidUuid(meetingId)) throw new HttpError(404, "Встреча не найдена");
  const auth = await requireAnyAuth(request);
  if (auth.kind === "connector")
    throw new HttpError(403, "Connector token is not allowed for breakout endpoints");
  const [callSession] = await db
    .select()
    .from(callSessions)
    .where(eq(callSessions.id, meetingId))
    .limit(1);
  if (!callSession) throw new HttpError(404, "Встреча не найдена");

  if (auth.kind === "guest") {
    if (auth.meetingId !== callSession.id) throw new HttpError(403, "Нет доступа к этой встрече");
    if (requireManager)
      throw new HttpError(
        403,
        "Управление сессионными залами доступно только организатору или модератору",
      );
    return { auth, callSession };
  }

  let hasAccess =
    auth.role === "admin" ||
    (Boolean(callSession.createdById) && callSession.createdById === auth.sub);
  if (!hasAccess) {
    const [m, p, i] = await Promise.all([
      db
        .select({ id: conversationMembers.id })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, callSession.conversationId),
            eq(conversationMembers.userId, auth.sub),
          ),
        )
        .limit(1),
      db
        .select({ id: meetingParticipants.id })
        .from(meetingParticipants)
        .where(
          and(
            eq(meetingParticipants.callSessionId, callSession.id),
            eq(meetingParticipants.userId, auth.sub),
          ),
        )
        .limit(1),
      db
        .select({ id: callInvites.id })
        .from(callInvites)
        .where(
          and(eq(callInvites.callSessionId, callSession.id), eq(callInvites.inviteeId, auth.sub)),
        )
        .limit(1),
    ]);
    hasAccess = Boolean(m[0] || p[0] || i[0]);
  }
  if (!hasAccess) throw new HttpError(403, "Нет доступа к этой встрече");
  if (requireManager && !(await getCallModerationRights(auth, callSession)).canModerate) {
    throw new HttpError(
      403,
      "Управление сессионными залами доступно только организатору или модератору",
    );
  }
  return { auth, callSession };
}

function auditBreakout(
  auth: UserTokenPayload | GuestTokenPayload,
  callSession: CallSessionRow,
  action: string,
  summary: string,
  metadata: Record<string, unknown>,
  ip: string,
) {
  if (auth.kind !== "user") return;
  void recordAuditLog({
    actorId: auth.sub,
    actorName: auth.displayName,
    actorRole: auth.role,
    action,
    targetType: callSession.kind === "meeting" ? "meeting" : "call",
    targetId: callSession.id,
    summary,
    metadata,
    ipAddress: ip,
  });
}

export async function registerBreakoutRoutes(app: FastifyInstance): Promise<void> {
  function breakoutRoute<TParams extends { id: string } = { id: string }>(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    opts: { manager?: boolean; status?: number },
    handler: (
      ctx: Access & { request: FastifyRequest<{ Params: TParams }>; reply: FastifyReply },
    ) => Promise<unknown>,
  ) {
    app.route<{ Params: TParams }>({
      method,
      url: path,
      handler: async (request, reply) => {
        const req = request as unknown as FastifyRequest<{ Params: TParams }>;
        const access = await resolveCallSessionAccess(
          req,
          (req.params as TParams).id,
          opts.manager,
        );
        try {
          const result = await handler({ ...access, request: req, reply });
          return opts.status ? reply.code(opts.status).send(result) : result;
        } catch (err) {
          if (err instanceof BreakoutServiceError) throw new HttpError(err.statusCode, err.message);
          throw err;
        }
      },
    });
  }

  breakoutRoute("get", "/api/v1/meetings/:id/breakouts", {}, ({ callSession, auth }) =>
    getBreakoutSessionState(callSession, auth),
  );
  breakoutRoute(
    "patch",
    "/api/v1/meetings/:id/breakouts/enabled",
    { manager: true },
    ({ callSession, auth, request }) =>
      setBreakoutRoomsEnabled(
        callSession,
        auth,
        parseBody(toggleBreakoutsEnabledSchema, request.body).enabled,
        { verifiedModerator: true },
      ),
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts",
    { manager: true, status: 201 },
    async ({ callSession, auth, request }) => {
      const data = parseBody(createBreakoutSessionSchema, request.body ?? {});
      const state = await createBreakoutSession(callSession, auth, data, {
        verifiedModerator: true,
      });
      if (data.openImmediately)
        auditBreakout(
          auth,
          callSession,
          "breakouts.opened",
          `Открыты сессионные залы (${state.session?.rooms.length ?? 0}) в «${callSession.title}»`,
          {
            breakoutSessionId: state.session?.id ?? null,
            roomCount: state.session?.rooms.length ?? 0,
            assignmentMode: state.session?.assignmentMode ?? null,
            durationMinutes: state.session?.durationMinutes ?? null,
          },
          request.ip,
        );
      return state;
    },
  );
  breakoutRoute(
    "patch",
    "/api/v1/meetings/:id/breakouts/options",
    { manager: true },
    ({ callSession, auth, request }) =>
      updateBreakoutOptions(
        callSession,
        auth,
        parseBody(updateBreakoutOptionsSchema, request.body),
        { verifiedModerator: true },
      ),
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/rooms",
    { manager: true, status: 201 },
    ({ callSession, auth, request }) =>
      addBreakoutRoom(callSession, auth, parseBody(addBreakoutRoomSchema, request.body ?? {}), {
        verifiedModerator: true,
      }),
  );
  breakoutRoute<{ id: string; roomId: string }>(
    "patch",
    "/api/v1/meetings/:id/breakouts/rooms/:roomId",
    { manager: true },
    ({ callSession, auth, request }) =>
      renameBreakoutRoom(
        callSession,
        auth,
        request.params.roomId,
        parseBody(renameBreakoutRoomSchema, request.body).name,
        { verifiedModerator: true },
      ),
  );
  breakoutRoute<{ id: string; roomId: string }>(
    "delete",
    "/api/v1/meetings/:id/breakouts/rooms/:roomId",
    { manager: true },
    ({ callSession, auth, request }) =>
      deleteBreakoutRoom(callSession, auth, request.params.roomId, { verifiedModerator: true }),
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/assign",
    { manager: true },
    ({ callSession, auth, request }) =>
      assignBreakoutParticipants(
        callSession,
        auth,
        parseBody(assignBreakoutParticipantsSchema, request.body),
        { verifiedModerator: true },
      ),
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/auto-assign",
    { manager: true },
    ({ callSession, auth, request }) =>
      autoAssignBreakoutParticipants(
        callSession,
        auth,
        parseBody(autoAssignBreakoutSchema, request.body ?? {}),
        { verifiedModerator: true },
      ),
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/open",
    { manager: true },
    async ({ callSession, auth, request }) => {
      const state = await openBreakoutSession(callSession, auth, { verifiedModerator: true });
      auditBreakout(
        auth,
        callSession,
        "breakouts.opened",
        `Открыты сессионные залы (${state.session?.rooms.length ?? 0}) в «${callSession.title}»`,
        {
          breakoutSessionId: state.session?.id ?? null,
          roomCount: state.session?.rooms.length ?? 0,
          assignmentMode: state.session?.assignmentMode ?? null,
          durationMinutes: state.session?.durationMinutes ?? null,
        },
        request.ip,
      );
      return state;
    },
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/close",
    { manager: true },
    async ({ callSession, auth, request }) => {
      const data = parseBody(closeBreakoutSessionSchema, request.body ?? {});
      const state = await closeBreakoutSession(callSession, auth, data, {
        verifiedModerator: true,
      });
      auditBreakout(
        auth,
        callSession,
        "breakouts.closed",
        state.session?.status === "closing"
          ? `Запущено закрытие сессионных залов (${state.session.countdownSeconds} сек) в «${callSession.title}»`
          : `Закрыты сессионные залы в «${callSession.title}»`,
        { immediate: data.immediate, resultingStatus: state.session?.status ?? "closed" },
        request.ip,
      );
      return state;
    },
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/join",
    {},
    ({ callSession, auth, request }) =>
      joinBreakoutRoom(callSession, auth, parseBody(joinBreakoutRoomSchema, request.body).roomId),
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/broadcast",
    { manager: true },
    async ({ callSession, auth, request }) => {
      const result = await broadcastToBreakoutRooms(
        callSession,
        auth,
        parseBody(broadcastBreakoutSchema, request.body).message,
        { verifiedModerator: true },
      );
      auditBreakout(
        auth,
        callSession,
        "breakouts.broadcast",
        `Объявление в сессионные залы «${callSession.title}»: ${result.broadcast.message.slice(0, 80)}`,
        {
          broadcastId: result.broadcast.id,
          messageLength: result.broadcast.message.length,
        },
        request.ip,
      );
      return result;
    },
  );
  breakoutRoute(
    "post",
    "/api/v1/meetings/:id/breakouts/help",
    {},
    async ({ callSession, auth, request }) => ({
      request: await requestBreakoutHelp(
        callSession,
        auth,
        parseBody(requestBreakoutHelpSchema, request.body ?? {}).roomId,
      ),
    }),
  );
  breakoutRoute<{ id: string; requestId: string }>(
    "post",
    "/api/v1/meetings/:id/breakouts/help/:requestId/resolve",
    { manager: true },
    ({ callSession, auth, request }) =>
      resolveBreakoutHelp(callSession, auth, request.params.requestId, { verifiedModerator: true }),
  );
}
