import {
  type ConversationTopicDTO,
  createTopicSchema,
  updateTopicPreferencesSchema,
  updateTopicSchema,
} from "@lsm/shared";
import { and, count, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  conversationTopicPreferences,
  conversationTopicReads,
  conversationTopics,
} from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireAnyAuth, requireUser } from "../lib/http.js";
import { toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import type { AnyAuthToken } from "../services/auth.js";
import {
  deleteTopicSafely,
  ensureGeneralTopic,
  isCosmeticTopicPatch,
  loadTopicDtos,
  MAX_TOPICS_PER_CONVERSATION,
  topicsLockSql,
  toTopicDto,
} from "../services/chat-topics.js";
import {
  activeMuteDate,
  assertConversationAccess,
  type ConversationAccessMode,
} from "../services/conversation-access.js";
import { notifyConversationMembers } from "../services/message-events.js";
import { chatRateLimits } from "../services/rate-limit.js";

type TopicRow = typeof conversationTopics.$inferSelect;

async function requireAccess(
  auth: AnyAuthToken,
  conversationId: string,
  mode: ConversationAccessMode,
) {
  const access = await assertConversationAccess(auth, conversationId, mode);
  if (!access.ok) throw new HttpError(access.status, access.error);
  return access;
}

async function loadTopicOrThrow(conversationId: string, topicId: string): Promise<TopicRow> {
  const [topic] = await db
    .select()
    .from(conversationTopics)
    .where(
      and(
        eq(conversationTopics.id, topicId),
        eq(conversationTopics.conversationId, conversationId),
      ),
    )
    .limit(1);
  if (!topic) throw new HttpError(404, "Тема не найдена");
  return topic;
}

/** Broadcast variant: unread and mute state are per-user, so they are reset for the shared room. */
const toBroadcastTopic = (dto: ConversationTopicDTO): ConversationTopicDTO => ({
  ...dto,
  unreadCount: 0,
  mutedUntil: null,
});

async function requireDto(
  conversationId: string,
  userId: string | null,
  topicId: string,
): Promise<ConversationTopicDTO> {
  const [dto] = await loadTopicDtos(conversationId, userId, topicId);
  if (!dto) throw new HttpError(404, "Тема не найдена");
  return dto;
}

export async function registerChatTopicsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>("/api/v1/conversations/:id/topics", async (request) => {
    const auth = await requireAnyAuth(request);
    const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
    const access = await requireAccess(auth, conversationId, "read");
    const userId = auth.kind === "user" ? auth.sub : null;
    const conv = access.conversation;
    if (conv.type !== "group" || !conv.topicsEnabled) return { topics: [] };

    let topics = await loadTopicDtos(conversationId, userId);
    if (!topics.some((t) => t.isGeneral)) {
      const general = await ensureGeneralTopic(conversationId, conv.createdById);
      if (general) topics = await loadTopicDtos(conversationId, userId);
    }
    return { topics };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/topics",
    async (request, reply) => {
      const auth = await requireUser(request);
      const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
      const access = await requireAccess(auth, conversationId, "post");
      if (access.conversation.type !== "group" || !access.conversation.topicsEnabled) {
        throw new HttpError(400, "Включите режим тем в настройках группы");
      }
      const input = parseBody(createTopicSchema, request.body);
      chatRateLimits.topicCreate.consumeOrThrow(auth.sub, "Слишком часто создаются темы");

      const created = await db.transaction(async (tx) => {
        await tx.execute(topicsLockSql(conversationId));
        await ensureGeneralTopic(conversationId, access.conversation.createdById, tx);
        const [existing] = await tx
          .select({ total: count() })
          .from(conversationTopics)
          .where(eq(conversationTopics.conversationId, conversationId));
        if ((existing?.total ?? 0) >= MAX_TOPICS_PER_CONVERSATION) {
          throw new HttpError(400, `Достигнут лимит тем (${MAX_TOPICS_PER_CONVERSATION})`);
        }
        const [row] = await tx
          .insert(conversationTopics)
          .values({
            conversationId,
            title: input.title,
            iconEmoji: input.iconEmoji,
            iconColor: input.iconColor,
            createdById: auth.sub,
          })
          .returning();
        return row!;
      });
      const topic = toTopicDto(created);
      getSocketServer()
        ?.to(`conversation:${conversationId}`)
        .emit("topic:created", { conversationId, topic });
      await notifyConversationMembers(conversationId);
      return reply.code(201).send({ topic });
    },
  );

  app.patch<{ Params: { id: string; topicId: string } }>(
    "/api/v1/conversations/:id/topics/:topicId",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
      const topicId = assertUuid(request.params.topicId, 404, "Тема не найдена");
      const patch = parseBody(updateTopicSchema, request.body);

      const moderate = await assertConversationAccess(auth, conversationId, "moderate");
      if (!moderate.ok) {
        const post = await assertConversationAccess(auth, conversationId, "post");
        if (!post.ok) throw new HttpError(moderate.status, moderate.error);
      }
      const topic = await loadTopicOrThrow(conversationId, topicId);
      if (
        !moderate.ok &&
        (topic.isGeneral || !(isCosmeticTopicPatch(patch) && topic.createdById === auth.sub))
      ) {
        throw new HttpError(moderate.status, moderate.error);
      }

      await db
        .update(conversationTopics)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(conversationTopics.id, topicId));
      const dto = await requireDto(conversationId, auth.sub, topicId);
      getSocketServer()
        ?.to(`conversation:${conversationId}`)
        .emit("topic:updated", { conversationId, topic: toBroadcastTopic(dto) });
      return { topic: dto };
    },
  );

  app.delete<{ Params: { id: string; topicId: string } }>(
    "/api/v1/conversations/:id/topics/:topicId",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
      const topicId = assertUuid(request.params.topicId, 404, "Тема не найдена");
      await requireAccess(auth, conversationId, "manage");
      const topic = await loadTopicOrThrow(conversationId, topicId);
      if (topic.isGeneral) throw new HttpError(400, "Нельзя удалить основную тему");

      const result = await deleteTopicSafely(conversationId, topicId, auth.sub);
      getSocketServer()
        ?.to(`conversation:${conversationId}`)
        .emit("topic:deleted", { conversationId, topicId });
      await notifyConversationMembers(conversationId);
      await recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "topic.delete",
        targetType: "conversation",
        targetId: conversationId,
        summary: `Удалена тема «${topic.title}»`,
        metadata: {
          topicId,
          topicTitle: topic.title,
          deletedMessages: result.deletedMessages,
          cancelledScheduled: result.cancelledScheduled,
        },
        ipAddress: request.ip,
      });
      return { ok: true, topicId, ...result };
    },
  );

  app.post<{ Params: { id: string; topicId: string } }>(
    "/api/v1/conversations/:id/topics/:topicId/read",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
      const topicId = assertUuid(request.params.topicId, 404, "Тема не найдена");
      await requireAccess(auth, conversationId, "read");
      await loadTopicOrThrow(conversationId, topicId);

      const lastReadAt = new Date();
      await db
        .insert(conversationTopicReads)
        .values({ topicId, userId: auth.sub, lastReadAt })
        .onConflictDoUpdate({
          target: [conversationTopicReads.topicId, conversationTopicReads.userId],
          set: { lastReadAt },
        });
      getSocketServer()?.to(`user:${auth.sub}`).emit("conversation:updated", { conversationId });
      return { ok: true, lastReadAt: lastReadAt.toISOString() };
    },
  );

  app.patch<{ Params: { id: string; topicId: string } }>(
    "/api/v1/conversations/:id/topics/:topicId/preferences",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
      const topicId = assertUuid(request.params.topicId, 404, "Тема не найдена");
      const access = await requireAccess(auth, conversationId, "read");
      if (access.conversation.type !== "group" || !access.conversation.topicsEnabled) {
        throw new HttpError(400, "Включите режим тем в настройках группы");
      }
      await loadTopicOrThrow(conversationId, topicId);
      const data = parseBody(updateTopicPreferencesSchema, request.body ?? {});
      const nextMuted = data.mutedUntil === null ? null : new Date(data.mutedUntil);
      if (nextMuted && Number.isNaN(nextMuted.getTime())) {
        throw new HttpError(400, "Некорректная дата mutedUntil");
      }
      const now = new Date();
      await db
        .insert(conversationTopicPreferences)
        .values({ topicId, userId: auth.sub, mutedUntil: nextMuted, updatedAt: now })
        .onConflictDoUpdate({
          target: [conversationTopicPreferences.topicId, conversationTopicPreferences.userId],
          set: { mutedUntil: nextMuted, updatedAt: now },
        });
      const mutedUntil = toIsoOrNull(activeMuteDate(nextMuted, now.getTime()));
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("topic:preferences_updated", { conversationId, topicId, mutedUntil });
      return { ok: true, preferences: { mutedUntil } };
    },
  );
}
