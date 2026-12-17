import { randomBytes } from "node:crypto";
import {
  type DirectCallDTO,
  inviteToCallSchema,
  mergeCallsSchema,
  startDirectCallSchema,
} from "@lsm/shared";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  conversations,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { conversationVideoChats } from "../db/schema-chat-telegram.js";
import {
  assertUuid,
  extractCookieToken,
  HttpError,
  parseBody,
  requireEmployee,
  requireUser,
} from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { clearCallPresence, getSocketServer, isUserInActiveCall } from "../realtime/socket.js";
import { extractBearerToken, type UserTokenPayload } from "../services/auth.js";
import {
  acceptPendingCallInvitesForUser,
  buildParticipantJoinResponse,
  clearGroupRingStopTimer,
  getMemberUserIds,
  isConversationMember,
  leaveOrEndDirectCall,
  stopCallLifecycleHelpers,
  transitionRingingDirectCallToActive,
} from "../services/call-lifecycle-helpers.js";
import { mergeCallIntoTarget } from "../services/call-merge.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { hasActiveGroupVideoChat } from "../services/group-video-chat.js";
import {
  callWithVideoMap,
  cancelAllRingingInvitesForCall,
  clearInviteMissedTimer,
  clearMissedTimer,
  dispatchMeetingCallInvites,
  emitCallInviteUpdated,
  emitToRooms,
  hydrateCallInvites,
  invitePulseKey,
  MISSED_CALL_TIMEOUT_MS,
  missedTimers,
  nudgeStaleCallReaper,
  setCallWithVideo,
  startStaleCallReaper,
  stopMeetingOpsTimers,
} from "../services/meeting-ops.js";
import {
  createAndEmitUserNotificationsBatch,
  postSystemMessage,
} from "../services/system-message.js";
import { ensureSignedAvatarUrl } from "../services/user-profile.js";
import {
  sendCallEndedPush,
  sendCallMissedPush,
  startIncomingCallPushPulse,
} from "../services/web-push.js";

export function stopCallTimers(): void {
  stopMeetingOpsTimers();
  stopCallLifecycleHelpers();
}

const getToken = (h: { authorization?: string; cookie?: string }) =>
  extractBearerToken(h.authorization) ?? extractCookieToken(h.cookie) ?? "";

async function canUserAccessCallSession(
  call: typeof callSessions.$inferSelect,
  auth: UserTokenPayload,
): Promise<{ allowed: boolean; isConversationMember: boolean }> {
  if (await isConversationMember(call.conversationId, auth.sub))
    return { allowed: true, isConversationMember: true };
  if (auth.role === "admin" || call.createdById === auth.sub)
    return { allowed: true, isConversationMember: false };
  const [p] = await db
    .select({ id: meetingParticipants.id })
    .from(meetingParticipants)
    .where(
      and(eq(meetingParticipants.callSessionId, call.id), eq(meetingParticipants.userId, auth.sub)),
    )
    .limit(1);
  if (p) return { allowed: true, isConversationMember: false };
  const [inv] = await db
    .select({ id: callInvites.id })
    .from(callInvites)
    .where(and(eq(callInvites.callSessionId, call.id), eq(callInvites.inviteeId, auth.sub)))
    .limit(1);
  return { allowed: Boolean(inv), isConversationMember: false };
}

async function resolveCallForUser(rawCallId: string, auth: UserTokenPayload, kind?: "direct_call") {
  const callId = assertUuid(rawCallId, 404, "Звонок не найден");
  const [call] = await db
    .select()
    .from(callSessions)
    .where(
      kind
        ? and(eq(callSessions.id, callId), eq(callSessions.kind, kind))
        : eq(callSessions.id, callId),
    )
    .limit(1);
  if (!call) throw new HttpError(404, "Звонок не найден");
  const access = await canUserAccessCallSession(call, auth);
  if (!access.allowed) throw new HttpError(403, "Вы не являетесь участником этого звонка");
  return { call, access };
}

async function assertGroupVideoChatJoinAllowed(
  call: typeof callSessions.$inferSelect,
  auth: UserTokenPayload,
): Promise<void> {
  if (!(await hasActiveGroupVideoChat(call.id))) return;
  if (auth.role === "guest")
    throw new HttpError(403, "Внешние гости не могут присоединяться к групповому видеочату");
  const postAccess = await assertConversationAccess(auth, call.conversationId, "post");
  if (!postAccess.ok) throw new HttpError(postAccess.status, postAccess.error);
}

async function handleMissedCallTimeout(
  callId: string,
  conversationId: string,
  callerName: string,
): Promise<void> {
  missedTimers.delete(callId);
  try {
    const [updated] = await db
      .update(callSessions)
      .set({ status: "ended", endedAt: new Date() })
      .where(and(eq(callSessions.id, callId), eq(callSessions.status, "ringing")))
      .returning();
    if (!updated) return;
    callWithVideoMap.delete(callId);
    clearCallPresence(callId);
    await postSystemMessage(conversationId, `Пропущенный звонок от ${callerName}`, {
      type: "call_log",
      notifyMembers: true,
    });
    const memberIds = await getMemberUserIds(conversationId);
    emitToRooms(
      [...memberIds.map((u) => `user:${u}`), `conversation:${conversationId}`],
      "call:ended",
      { callId, reason: "missed" },
    );
    const missedRecipients = memberIds.filter((u) => u !== updated.createdById);
    const io = getSocketServer();
    if (missedRecipients.length > 0) {
      await createAndEmitUserNotificationsBatch(
        io,
        missedRecipients.map((userId) => ({
          userId,
          type: "missed_call",
          title: "Пропущенный звонок",
          body: `Пропущенный звонок от ${callerName}`,
          payload: { callId, callerId: updated.createdById, callerName, conversationId },
        })),
      );
    }
    void sendCallMissedPush({
      recipientUserIds: missedRecipients,
      callId,
      conversationId,
      callerName,
    });
  } catch {
    /* ignore background timeout error */
  }
}

export async function registerCallRoutes(app: FastifyInstance): Promise<void> {
  startStaleCallReaper();

  app.post<{ Params: { id: string } }>("/api/v1/conversations/:id/call", async (request, reply) => {
    const auth = await requireUser(request);
    const convId = assertUuid(request.params.id, 404, "Чат не найден");
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, convId))
      .limit(1);
    if (!conv) throw new HttpError(404, "Чат не найден");
    if (conv.type !== "dm" && conv.type !== "group")
      throw new HttpError(400, "Прямые звонки доступны только в личных и групповых чатах");
    const postAccess = await assertConversationAccess(auth, conv.id, "post");
    if (!postAccess.ok) throw new HttpError(postAccess.status, postAccess.error);

    const { withVideo } = parseBody(startDirectCallSchema, request.body ?? {});
    const chatToken = getToken(request.headers);
    const conversationTitle =
      conv.title?.trim() || (conv.type === "dm" ? auth.displayName : "Групповой звонок");
    const inviteSlug = randomBytes(5).toString("hex");

    const createNewCall = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
      const [row] = await tx
        .insert(callSessions)
        .values({
          kind: "direct_call",
          conversationId: conv.id,
          title: conversationTitle,
          inviteSlug,
          livekitRoomName: `lsm-call-${inviteSlug}`,
          status: "ringing",
          lobbyEnabled: false,
          allowExternalGuests: false,
          createdById: auth.sub,
        })
        .returning();
      await tx
        .insert(meetingParticipants)
        .values({
          callSessionId: row!.id,
          userId: auth.sub,
          role: "organizer",
          rsvpStatus: "accepted",
        })
        .onConflictDoNothing();
      return row!;
    };

    const callOutcome = await db.transaction(async (tx) => {
      if (conv.type === "group") {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`video-chat:${conv.id}`}))`);
        const [activeVideo] = await tx
          .select({ id: conversationVideoChats.id })
          .from(conversationVideoChats)
          .innerJoin(callSessions, eq(callSessions.id, conversationVideoChats.callSessionId))
          .where(
            and(
              eq(conversationVideoChats.conversationId, conv.id),
              eq(conversationVideoChats.status, "active"),
              inArray(callSessions.status, ["ringing", "active"]),
            ),
          )
          .limit(1);
        if (activeVideo) {
          if (auth.role === "guest")
            throw new HttpError(
              403,
              "Внешние гости не могут присоединяться к групповому видеочату",
            );
          throw new HttpError(
            409,
            "В группе уже идёт видеочат — присоединитесь через баннер видеочата",
          );
        }
      }
      const [existingCall] = await tx
        .select()
        .from(callSessions)
        .where(
          and(
            eq(callSessions.conversationId, conv.id),
            eq(callSessions.kind, "direct_call"),
            inArray(callSessions.status, ["ringing", "active"]),
          ),
        )
        .orderBy(desc(callSessions.createdAt))
        .limit(1);
      if (existingCall) return { existingCall, created: null };
      return { existingCall: null, created: await createNewCall(tx) };
    });

    if (callOutcome.existingCall) {
      const existingCall = callOutcome.existingCall;
      let effectiveCall = existingCall;
      if (existingCall.status === "ringing" && existingCall.createdById !== auth.sub) {
        const memberIds = await getMemberUserIds(conv.id);
        effectiveCall = await transitionRingingDirectCallToActive(
          existingCall,
          auth,
          memberIds,
          true,
        );
      } else if (existingCall.status === "active" && existingCall.createdById !== auth.sub) {
        await db
          .insert(meetingParticipants)
          .values({
            callSessionId: existingCall.id,
            userId: auth.sub,
            role: "participant",
            rsvpStatus: "accepted",
          })
          .onConflictDoNothing();
        getSocketServer()
          ?.to(`user:${auth.sub}`)
          .emit("call:answered_elsewhere", { callId: existingCall.id });
        void sendCallEndedPush([auth.sub], existingCall.id, existingCall.conversationId, {
          stopPulse: false,
        });
      }
      let callerName = auth.displayName;
      if (effectiveCall.createdById && effectiveCall.createdById !== auth.sub) {
        const [callerRow] = await db
          .select({ displayName: users.displayName })
          .from(users)
          .where(eq(users.id, effectiveCall.createdById))
          .limit(1);
        if (callerRow) callerName = callerRow.displayName;
      }
      const session = await buildParticipantJoinResponse(effectiveCall, auth, chatToken);
      const call: DirectCallDTO = {
        callId: effectiveCall.id,
        conversationId: effectiveCall.conversationId,
        conversationTitle: conv.title?.trim() || effectiveCall.title,
        callerId: effectiveCall.createdById ?? auth.sub,
        callerName,
        withVideo: callWithVideoMap.get(effectiveCall.id) ?? withVideo,
        status: effectiveCall.status,
        createdAt: toIso(effectiveCall.createdAt),
      };
      return reply.code(201).send({ call, session });
    }

    const created = callOutcome.created!;

    setCallWithVideo(created.id, withVideo);
    nudgeStaleCallReaper(created.createdAt);
    const [session, memberIds, [callerAvatarRow]] = await Promise.all([
      buildParticipantJoinResponse(created, auth, chatToken),
      getMemberUserIds(conv.id),
      db.select({ avatarUrl: users.avatarUrl }).from(users).where(eq(users.id, auth.sub)).limit(1),
    ]);
    const otherMemberIds = memberIds.filter((u) => u !== auth.sub);
    const callerAvatarUrl = ensureSignedAvatarUrl("user", auth.sub, callerAvatarRow?.avatarUrl);
    for (const u of otherMemberIds) {
      emitToRooms([`user:${u}`], "call:incoming", {
        callId: created.id,
        conversationId: conv.id,
        conversationTitle,
        callerId: auth.sub,
        callerName: auth.displayName,
        callerAvatarUrl,
        withVideo,
        isCallWaiting: isUserInActiveCall(u),
      });
    }
    startIncomingCallPushPulse({
      callId: created.id,
      conversationId: conv.id,
      conversationTitle,
      callerName: auth.displayName,
      withVideo,
      recipientUserIds: otherMemberIds,
    });
    const timer = setTimeout(
      () => void handleMissedCallTimeout(created.id, conv.id, auth.displayName),
      MISSED_CALL_TIMEOUT_MS,
    );
    timer.unref();
    missedTimers.set(created.id, timer);

    const call: DirectCallDTO = {
      callId: created.id,
      conversationId: created.conversationId,
      conversationTitle,
      callerId: auth.sub,
      callerName: auth.displayName,
      callerAvatarUrl,
      withVideo,
      status: created.status,
      createdAt: toIso(created.createdAt),
    };
    return reply.code(201).send({ call, session });
  });

  app.post<{ Params: { callId: string } }>("/api/v1/calls/:callId/accept", async (request) => {
    const auth = await requireUser(request);
    const { call, access } = await resolveCallForUser(request.params.callId, auth);
    if (call.status === "ended") throw new HttpError(409, "Звонок уже завершен");
    await assertGroupVideoChatJoinAllowed(call, auth);

    let activeCall = call;
    if (call.status === "ringing") {
      const [updated] = await db
        .update(callSessions)
        .set({ status: "active" })
        .where(and(eq(callSessions.id, call.id), eq(callSessions.status, "ringing")))
        .returning();
      if (updated) activeCall = updated;
      else {
        const [latest] = await db
          .select()
          .from(callSessions)
          .where(eq(callSessions.id, call.id))
          .limit(1);
        if (!latest || latest.status === "ended") throw new HttpError(409, "Звонок уже завершен");
        activeCall = latest;
      }
    }

    await acceptPendingCallInvitesForUser(activeCall, auth.sub);

    const io = getSocketServer();
    io?.to(`user:${auth.sub}`).emit("call:answered_elsewhere", { callId: activeCall.id });
    const chatToken = getToken(request.headers);
    const role = activeCall.createdById === auth.sub ? "organizer" : "participant";

    if (activeCall.kind === "meeting") {
      await Promise.all([
        db
          .insert(conversationMembers)
          .values({ conversationId: activeCall.conversationId, userId: auth.sub, role: "member" })
          .onConflictDoNothing(),
        db
          .insert(meetingParticipants)
          .values({ callSessionId: activeCall.id, userId: auth.sub, role, rsvpStatus: "accepted" })
          .onConflictDoUpdate({
            target: [meetingParticipants.callSessionId, meetingParticipants.userId],
            set: { rsvpStatus: "accepted" },
          }),
      ]);
      const session = await buildParticipantJoinResponse(activeCall, auth, chatToken);
      io?.to(`user:${auth.sub}`).emit("meeting:updated", { meetingId: activeCall.id });
      return { session, callKind: "meeting" as const, isInvitedParticipant: true };
    }

    const memberIds = await getMemberUserIds(activeCall.conversationId);
    const [updatedCall, session] = await Promise.all([
      transitionRingingDirectCallToActive(activeCall, auth, memberIds, access.isConversationMember),
      buildParticipantJoinResponse(activeCall, auth, chatToken),
    ]);
    void updatedCall;
    return {
      session,
      callKind: "direct_call" as const,
      isInvitedParticipant: !access.isConversationMember,
    };
  });

  app.post<{ Params: { callId: string } }>("/api/v1/calls/:callId/rejoin", async (request) => {
    const auth = await requireUser(request);
    const { call } = await resolveCallForUser(request.params.callId, auth, "direct_call");
    if (call.status === "ended") throw new HttpError(409, "Звонок уже завершен");
    await assertGroupVideoChatJoinAllowed(call, auth);
    return {
      session: await buildParticipantJoinResponse(call, auth, getToken(request.headers)),
      status: call.status,
    };
  });

  app.post<{ Params: { callId: string } }>("/api/v1/calls/:callId/decline", async (request) => {
    const auth = await requireUser(request);
    const { call } = await resolveCallForUser(request.params.callId, auth);
    const declinedInvites = await db
      .update(callInvites)
      .set({ status: "declined", respondedAt: new Date() })
      .where(
        and(
          eq(callInvites.callSessionId, call.id),
          eq(callInvites.inviteeId, auth.sub),
          eq(callInvites.status, "ringing"),
        ),
      )
      .returning();
    if (declinedInvites.length > 0) {
      for (const dto of await hydrateCallInvites(declinedInvites)) {
        clearInviteMissedTimer(dto.id);
        emitCallInviteUpdated(call, dto);
        void sendCallEndedPush([auth.sub], call.id, call.conversationId, {
          pulseKey: invitePulseKey(dto.id),
        });
      }
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("call:answered_elsewhere", { callId: call.id });
      return { ok: true };
    }
    if (call.kind !== "direct_call") {
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("call:answered_elsewhere", { callId: call.id });
      return { ok: true };
    }
    const memberIds = await getMemberUserIds(call.conversationId);
    if (memberIds.length > 2 && call.createdById !== auth.sub) {
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("call:answered_elsewhere", { callId: call.id });
      void sendCallEndedPush([auth.sub], call.id, call.conversationId, { stopPulse: false });
      return { ok: true };
    }
    clearMissedTimer(call.id);
    clearGroupRingStopTimer(call.id);
    if (call.status === "ringing") {
      const [updated] = await db
        .update(callSessions)
        .set({ status: "ended", endedAt: new Date() })
        .where(and(eq(callSessions.id, call.id), eq(callSessions.status, "ringing")))
        .returning();
      if (updated) {
        callWithVideoMap.delete(call.id);
        clearCallPresence(call.id);
        await cancelAllRingingInvitesForCall(call);
        await postSystemMessage(call.conversationId, `Звонок отклонен (${auth.displayName})`, {
          type: "call_log",
          notifyMembers: true,
        });
        emitToRooms(
          [...memberIds.map((u) => `user:${u}`), `conversation:${call.conversationId}`],
          "call:ended",
          { callId: call.id, reason: "declined" },
        );
        void sendCallEndedPush(memberIds, call.id, call.conversationId);
      }
    }
    return { ok: true };
  });

  app.post<{ Params: { callId: string } }>("/api/v1/calls/:callId/end", async (request) => {
    const auth = await requireUser(request);
    const { call, access } = await resolveCallForUser(request.params.callId, auth, "direct_call");
    if (!access.isConversationMember || call.status === "ended") return { ok: true };
    return leaveOrEndDirectCall(call, auth.sub);
  });

  app.post<{ Params: { callId: string } }>("/api/v1/calls/:callId/merge", async (request) => {
    const auth = await requireUser(request);
    const { targetCallId } = parseBody(mergeCallsSchema, request.body ?? {});
    const [{ call: sourceCall }, { call: targetCall }] = await Promise.all([
      resolveCallForUser(request.params.callId, auth),
      resolveCallForUser(targetCallId, auth),
    ]);
    await assertGroupVideoChatJoinAllowed(targetCall, auth);
    return mergeCallIntoTarget({
      sourceCall,
      targetCall,
      auth,
      chatToken: getToken(request.headers),
    });
  });

  app.post<{ Params: { callId: string } }>(
    "/api/v1/calls/:callId/invite",
    async (request, reply) => {
      const auth = await requireEmployee(request, "Доступно только сотрудникам");
      const data = parseBody(inviteToCallSchema, request.body ?? {});
      const { call } = await resolveCallForUser(request.params.callId, auth);
      if (call.status === "ended") throw new HttpError(409, "Созвон уже завершен");
      if (await hasActiveGroupVideoChat(call.id))
        throw new HttpError(400, "В видеочат группы участники присоединяются самостоятельно");
      const requestedIds = Array.from(new Set(data.userIds.filter((u) => u !== auth.sub)));
      if (requestedIds.length === 0) throw new HttpError(400, "Выберите хотя бы одного коллегу");
      const targetUsers = await db
        .select({ id: users.id, role: users.role, isBlocked: users.isBlocked })
        .from(users)
        .where(inArray(users.id, requestedIds));
      const validUsers = targetUsers.filter(
        (u) => !u.isBlocked && (call.allowExternalGuests || u.role !== "guest"),
      );
      if (validUsers.length === 0) throw new HttpError(404, "Указанные сотрудники не найдены");
      return reply.code(201).send({
        invites: await dispatchMeetingCallInvites({
          call,
          inviterId: auth.sub,
          inviterName: auth.displayName,
          targetUsers: validUsers,
          withVideo: data.withVideo,
        }),
      });
    },
  );

  app.get<{ Params: { callId: string } }>("/api/v1/calls/:callId/invites", async (request) => {
    const auth = await requireUser(request);
    const { call } = await resolveCallForUser(request.params.callId, auth);
    return {
      invites: await hydrateCallInvites(
        await db
          .select()
          .from(callInvites)
          .where(eq(callInvites.callSessionId, call.id))
          .orderBy(desc(callInvites.createdAt))
          .limit(50),
      ),
    };
  });

  app.post<{ Params: { callId: string; inviteId: string } }>(
    "/api/v1/calls/:callId/invites/:inviteId/cancel",
    async (request) => {
      const auth = await requireEmployee(request, "Доступно только сотрудникам");
      const inviteId = assertUuid(request.params.inviteId, 404, "Приглашение не найдено");
      const { call } = await resolveCallForUser(request.params.callId, auth);
      const [updated] = await db
        .update(callInvites)
        .set({ status: "cancelled", respondedAt: new Date() })
        .where(
          and(
            eq(callInvites.id, inviteId),
            eq(callInvites.callSessionId, call.id),
            eq(callInvites.status, "ringing"),
          ),
        )
        .returning();
      if (!updated) return { ok: true };
      clearInviteMissedTimer(updated.id);
      const [dto] = await hydrateCallInvites([updated]);
      if (dto) emitCallInviteUpdated(call, dto);
      emitToRooms([`user:${updated.inviteeId}`], "call:ended", {
        callId: call.id,
        reason: "cancelled",
      });
      void sendCallEndedPush([updated.inviteeId], call.id, call.conversationId, {
        pulseKey: invitePulseKey(updated.id),
      });
      return { ok: true, invite: dto ?? null };
    },
  );

  app.get("/api/v1/calls/active", async (request) => {
    const auth = await requireUser(request);
    const activeCutoff = new Date(Date.now() - MISSED_CALL_TIMEOUT_MS - 20_000);
    const isCallWaiting = isUserInActiveCall(auth.sub);
    const [directRows, inviteRows] = await Promise.all([
      db
        .select({
          callId: callSessions.id,
          conversationId: callSessions.conversationId,
          callTitle: callSessions.title,
          conversationTitle: conversations.title,
          callerId: users.id,
          callerName: users.displayName,
          callerAvatarUrl: users.avatarUrl,
          status: callSessions.status,
          createdAt: callSessions.createdAt,
        })
        .from(callSessions)
        .innerJoin(
          conversationMembers,
          and(
            eq(conversationMembers.conversationId, callSessions.conversationId),
            eq(conversationMembers.userId, auth.sub),
          ),
        )
        .innerJoin(conversations, eq(conversations.id, callSessions.conversationId))
        .innerJoin(users, eq(users.id, callSessions.createdById))
        .where(
          and(
            eq(callSessions.kind, "direct_call"),
            eq(callSessions.status, "ringing"),
            ne(callSessions.createdById, auth.sub),
            gte(callSessions.createdAt, activeCutoff),
          ),
        )
        .orderBy(desc(callSessions.createdAt)),
      db
        .select({
          inviteId: callInvites.id,
          callId: callSessions.id,
          callKind: callSessions.kind,
          conversationId: callSessions.conversationId,
          callTitle: callSessions.title,
          callerId: users.id,
          callerName: users.displayName,
          callerAvatarUrl: users.avatarUrl,
          withVideo: callInvites.withVideo,
          createdAt: callInvites.createdAt,
        })
        .from(callInvites)
        .innerJoin(callSessions, eq(callSessions.id, callInvites.callSessionId))
        .innerJoin(users, eq(users.id, callInvites.inviterId))
        .where(
          and(
            eq(callInvites.inviteeId, auth.sub),
            eq(callInvites.status, "ringing"),
            ne(callSessions.status, "ended"),
            gte(callInvites.createdAt, activeCutoff),
          ),
        )
        .orderBy(desc(callInvites.createdAt)),
    ]);

    const byCallId = new Map<string, DirectCallDTO>();
    for (const r of inviteRows) {
      byCallId.set(r.callId, {
        callId: r.callId,
        conversationId: r.conversationId,
        conversationTitle: r.callTitle?.trim() || r.callerName,
        callerId: r.callerId,
        callerName: r.callerName,
        callerAvatarUrl: ensureSignedAvatarUrl("user", r.callerId, r.callerAvatarUrl),
        withVideo: r.withVideo,
        status: "ringing",
        createdAt: toIso(r.createdAt),
        callKind: r.callKind,
        inviteId: r.inviteId,
        isCallWaiting,
      });
    }
    for (const r of directRows) {
      if (byCallId.has(r.callId)) continue;
      byCallId.set(r.callId, {
        callId: r.callId,
        conversationId: r.conversationId,
        conversationTitle: r.conversationTitle?.trim() || r.callTitle || r.callerName,
        callerId: r.callerId,
        callerName: r.callerName,
        callerAvatarUrl: ensureSignedAvatarUrl("user", r.callerId, r.callerAvatarUrl),
        withVideo: callWithVideoMap.get(r.callId) ?? true,
        status: r.status,
        createdAt: toIso(r.createdAt),
        callKind: "direct_call",
        inviteId: null,
        isCallWaiting,
      });
    }
    return {
      incomingCalls: Array.from(byCallId.values()).sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      ),
    };
  });
}
