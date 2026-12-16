import { randomBytes } from "node:crypto";
import { type ActiveGroupVideoChatDTO, startGroupVideoChatSchema } from "@lsm/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { callSessions, meetingParticipants } from "../db/schema.js";
import { conversationVideoChats } from "../db/schema-chat-telegram.js";
import {
  assertUuid,
  extractCookieToken,
  HttpError,
  parseBody,
  requireEmployee,
} from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import { extractBearerToken, type UserTokenPayload } from "../services/auth.js";
import {
  buildParticipantJoinResponse,
  getMemberUserIds,
} from "../services/call-lifecycle-helpers.js";
import {
  assertConversationAccess,
  type ConversationAccessMode,
} from "../services/conversation-access.js";
import {
  emitGroupVideoChatUpdated,
  endGroupVideoChatCall,
  getActiveVideoChatsBatch,
  markRecentVideoChatParticipant,
  toActiveVideoChatDTO,
} from "../services/group-video-chat.js";
import { nudgeStaleCallReaper, setCallWithVideo } from "../services/meeting-ops.js";
import { chatRateLimits } from "../services/rate-limit.js";
import {
  createAndEmitUserNotificationsBatch,
  postSystemMessage,
} from "../services/system-message.js";

type VideoChatRow = typeof conversationVideoChats.$inferSelect;
type CallRow = typeof callSessions.$inferSelect;

const DEFAULT_VIDEO_CHAT_TITLE = "Видеочат";

const getToken = (h: { authorization?: string; cookie?: string }): string =>
  extractBearerToken(h.authorization) ?? extractCookieToken(h.cookie) ?? "";

async function loadActiveVideoChat(
  conversationId: string,
): Promise<{ chat: VideoChatRow; call: CallRow } | null> {
  const [row] = await db
    .select({ chat: conversationVideoChats, call: callSessions })
    .from(conversationVideoChats)
    .innerJoin(callSessions, eq(callSessions.id, conversationVideoChats.callSessionId))
    .where(
      and(
        eq(conversationVideoChats.conversationId, conversationId),
        eq(conversationVideoChats.status, "active"),
        inArray(callSessions.status, ["ringing", "active"]),
      ),
    )
    .orderBy(desc(conversationVideoChats.startedAt))
    .limit(1);
  return row ?? null;
}

async function requireGroupAccess(
  auth: UserTokenPayload,
  rawConversationId: string,
  mode: ConversationAccessMode,
  options?: { groupOnly?: boolean },
) {
  const conversationId = assertUuid(rawConversationId, 404, "Чат не найден");
  const access = await assertConversationAccess(auth, conversationId, mode);
  if (!access.ok) throw new HttpError(access.status, access.error);
  if (options?.groupOnly && access.conversation.type !== "group")
    throw new HttpError(400, "Видеочаты доступны только в группах");
  return access;
}

async function ensureParticipantRow(callSessionId: string, userId: string): Promise<void> {
  await db
    .insert(meetingParticipants)
    .values({ callSessionId, userId, role: "participant", rsvpStatus: "accepted" })
    .onConflictDoNothing();
}

async function currentVideoChatDto(chat: VideoChatRow): Promise<ActiveGroupVideoChatDTO> {
  const batch = await getActiveVideoChatsBatch([chat.conversationId]);
  return batch.get(chat.conversationId) ?? toActiveVideoChatDTO(chat, []);
}

export async function registerGroupVideoChatRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>("/api/v1/conversations/:id/video-chat", async (request) => {
    const auth = await requireEmployee(request);
    const { conversation } = await requireGroupAccess(auth, request.params.id, "read");
    const batch = await getActiveVideoChatsBatch([conversation.id]);
    return { videoChat: batch.get(conversation.id) ?? null };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/video-chat/start",
    async (request, reply) => {
      const auth = await requireEmployee(request);
      // "post" access: muted and read-only members cannot start (or ring) a video chat.
      const { conversation } = await requireGroupAccess(auth, request.params.id, "post", {
        groupOnly: true,
      });
      const data = parseBody(startGroupVideoChatSchema, request.body ?? {});
      const title = data.title?.trim() || conversation.title?.trim() || DEFAULT_VIDEO_CHAT_TITLE;
      const inviteSlug = randomBytes(5).toString("hex");

      const outcome = await db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`video-chat:${conversation.id}`}))`,
        );
        const [existing] = await tx
          .select({ chat: conversationVideoChats, call: callSessions })
          .from(conversationVideoChats)
          .innerJoin(callSessions, eq(callSessions.id, conversationVideoChats.callSessionId))
          .where(
            and(
              eq(conversationVideoChats.conversationId, conversation.id),
              eq(conversationVideoChats.status, "active"),
              inArray(callSessions.status, ["ringing", "active"]),
            ),
          )
          .orderBy(desc(conversationVideoChats.startedAt))
          .limit(1);
        if (existing) return { ...existing, created: false };
        // A regular group call already rings/runs here: never open a parallel LiveKit session.
        const [otherCall] = await tx
          .select({ id: callSessions.id })
          .from(callSessions)
          .where(
            and(
              eq(callSessions.conversationId, conversation.id),
              eq(callSessions.kind, "direct_call"),
              inArray(callSessions.status, ["ringing", "active"]),
            ),
          )
          .limit(1);
        if (otherCall) throw new HttpError(409, "В группе уже идёт звонок");
        if (
          !chatRateLimits.videoChatStart.tryConsume(`user:${auth.sub}`) ||
          !chatRateLimits.videoChatStart.tryConsume(`conversation:${conversation.id}`)
        )
          throw new HttpError(429, "Слишком часто запускаются видеочаты, попробуйте позже");

        await tx
          .update(conversationVideoChats)
          .set({ status: "ended", endedAt: new Date() })
          .where(
            and(
              eq(conversationVideoChats.conversationId, conversation.id),
              eq(conversationVideoChats.status, "active"),
            ),
          );
        const [call] = await tx
          .insert(callSessions)
          .values({
            kind: "direct_call",
            conversationId: conversation.id,
            title,
            inviteSlug,
            livekitRoomName: `lsm-vc-${inviteSlug}`,
            status: "active",
            lobbyEnabled: false,
            allowExternalGuests: false,
            createdById: auth.sub,
          })
          .returning();
        const [chat] = await tx
          .insert(conversationVideoChats)
          .values({
            conversationId: conversation.id,
            callSessionId: call!.id,
            title,
            startedById: auth.sub,
            startedByName: auth.displayName,
            withVideo: data.withVideo,
            status: "active",
          })
          .returning();
        await tx
          .insert(meetingParticipants)
          .values({
            callSessionId: call!.id,
            userId: auth.sub,
            role: "organizer",
            rsvpStatus: "accepted",
          })
          .onConflictDoNothing();
        return { chat: chat!, call: call!, created: true };
      });

      const chatToken = getToken(request.headers);
      markRecentVideoChatParticipant(outcome.call.id, auth.sub);
      if (!outcome.created) {
        if (outcome.call.createdById !== auth.sub)
          await ensureParticipantRow(outcome.call.id, auth.sub);
        const [videoChat, session] = await Promise.all([
          currentVideoChatDto(outcome.chat),
          buildParticipantJoinResponse(outcome.call, auth, chatToken),
        ]);
        await emitGroupVideoChatUpdated(conversation.id);
        return { videoChat, session };
      }

      setCallWithVideo(outcome.call.id, data.withVideo);
      nudgeStaleCallReaper();
      await postSystemMessage(conversation.id, "Видеочат в группе запущен", {
        type: "call_log",
        notifyMembers: true,
      });
      await emitGroupVideoChatUpdated(conversation.id);
      if (data.notifyMembers) {
        const memberIds = (await getMemberUserIds(conversation.id)).filter((u) => u !== auth.sub);
        await createAndEmitUserNotificationsBatch(
          getSocketServer(),
          memberIds.map((userId) => ({
            userId,
            type: "system" as const,
            title: "Видеочат в группе",
            body: `${auth.displayName} запустил(а) видеочат «${title}»`,
            payload: {
              kind: "group_video_chat",
              conversationId: conversation.id,
              callSessionId: outcome.call.id,
            },
          })),
        );
      }
      const [videoChat, session] = await Promise.all([
        currentVideoChatDto(outcome.chat),
        buildParticipantJoinResponse(outcome.call, auth, chatToken),
      ]);
      return reply.code(201).send({ videoChat, session });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/video-chat/join",
    async (request) => {
      const auth = await requireEmployee(request);
      const { conversation } = await requireGroupAccess(auth, request.params.id, "post", {
        groupOnly: true,
      });
      const active = await loadActiveVideoChat(conversation.id);
      if (!active) throw new HttpError(404, "Активного видеочата нет");
      if (active.call.createdById !== auth.sub)
        await ensureParticipantRow(active.call.id, auth.sub);
      markRecentVideoChatParticipant(active.call.id, auth.sub);
      const [videoChat, session] = await Promise.all([
        currentVideoChatDto(active.chat),
        buildParticipantJoinResponse(active.call, auth, getToken(request.headers)),
      ]);
      await emitGroupVideoChatUpdated(conversation.id);
      return { videoChat, session };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/video-chat/end",
    async (request) => {
      const auth = await requireEmployee(request);
      const { conversation } = await requireGroupAccess(auth, request.params.id, "post", {
        groupOnly: true,
      });
      const active = await loadActiveVideoChat(conversation.id);
      if (!active) throw new HttpError(404, "Активного видеочата нет");
      if (active.chat.startedById !== auth.sub) {
        const manage = await assertConversationAccess(auth, conversation.id, "manage");
        if (!manage.ok) throw new HttpError(403, "Завершить видеочат может только его организатор");
      }
      await endGroupVideoChatCall({
        chat: active.chat,
        call: active.call,
        actor: { id: auth.sub, name: auth.displayName, role: auth.role },
      });
      return { ok: true };
    },
  );
}
