import {
  type ChatMessageDTO,
  cleanMessagesSchema,
  createPollSchema,
  createScheduledMessageSchema,
  editMessageSchema,
  extractUrlsFromText,
  forwardMessagesSchema,
  normalizeMessageFormat,
  normalizeReplyQuote,
  type PinScope,
  pinMessageSchema,
  sendMessageSchema,
  toggleReactionSchema,
  updateScheduledMessageSchema,
  uuidSchema,
  votePollSchema,
} from "@lsm/shared";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import {
  aiAgentSessions,
  aiAgents,
  attachments,
  conversationMembers,
  conversations,
  messages,
  personalMessagePins,
  pollOptions,
  polls,
  pollVotes,
  reactions,
  scheduledMessages,
  users,
} from "../db/schema.js";
import { conversationTopics } from "../db/schema-chat-telegram.js";
import { fireAndForget } from "../lib/async-helpers.js";
import {
  assertUuid,
  escapeLikePattern,
  HttpError,
  isValidUuid,
  parseBody,
  requireAnyAuth,
  requireUser,
  resolveAgentSecretAuth,
} from "../lib/http.js";
import { toAttachmentDto, toIso, toIsoOrNull, toScheduledMessageDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import {
  type AnyAuthToken,
  extractBearerToken,
  type UserTokenPayload,
  verifyAuthToken,
} from "../services/auth.js";
import { dispatchConnectedChatBots } from "../services/chat-bot-dispatch.js";
import { canPlushkinReplyInConversation } from "../services/chat-bot-registry.js";
import {
  assertTopicWritable,
  canModerateTopics,
  touchTopicLastMessage,
} from "../services/chat-topics.js";
import {
  assertConversationAccess,
  assertConversationsAccessBatch,
  evaluateConversationAccess,
} from "../services/conversation-access.js";
import {
  buildCursorFilter,
  buildPollsMap,
  buildReactionsSummary,
  emitThreadSummaryUpdate,
  exactIsoSql,
  findProtectedTargets,
  isActorOwnerOrAdmin,
  type ParsedCursor,
  parseCursor,
  parseFutureScheduleDate,
  softDeleteMessages,
  stripMessageViewerState,
  stripPollViewerState,
  validateMessageParentReferences,
} from "../services/conversation-messages.js";
import {
  handleFeedbackChannelComment,
  handleFeedbackChannelReaction,
} from "../services/feedback-channel.js";
import { handleFeedbackBotDmMessage } from "../services/feedback-dm.js";
import {
  extractPreviewCandidateUrls,
  scheduleLinkPreviewUnfurl,
} from "../services/link-preview.js";
import { emitMeetingUpdatedByConversation } from "../services/meeting-artifacts-meta.js";
import { markSenderReadAndNotifyNewMessage } from "../services/message-events.js";
import { hydrateMessages } from "../services/message-hydration.js";
import { isPlushkinDmConversation } from "../services/plushkin-bot.js";
import { invalidateGlobalStorageUsageCache } from "../services/quotas.js";
import { dispatchScheduledMessageById, nudgeScheduler } from "../services/scheduler.js";
import { canAuthAccessMeetingTranscriptByConversation } from "./meetings.js";
import { dispatchPlushkinChatTurn, PLUSHKIN_MENTION_RE } from "./plushkin-chat.js";

const requireAuthedUser = (request: FastifyRequest, msg: string) =>
  requireUser(request).catch((e) => {
    if (e instanceof HttpError && e.message === "Invalid user token") throw new HttpError(403, msg);
    throw e;
  });
const shouldHideAiSummary = async (auth: AnyAuthToken, conv: { id: string; type: string }) =>
  conv.type === "meeting" && !(await canAuthAccessMeetingTranscriptByConversation(auth, conv.id));

async function emitConvUpdatedForMembers(conversationId: string): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  (
    await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId))
  ).forEach((r) => {
    io.to(`user:${r.userId}`).emit("conversation:updated", { conversationId });
  });
}

async function findPendingScheduledOrThrow(
  conversationId: string,
  scheduledId: string,
  userId: string,
) {
  const [row] = await db
    .select()
    .from(scheduledMessages)
    .where(
      and(
        eq(scheduledMessages.id, scheduledId),
        eq(scheduledMessages.conversationId, conversationId),
        eq(scheduledMessages.senderId, userId),
        eq(scheduledMessages.status, "pending"),
      ),
    )
    .limit(1);
  if (!row) throw new HttpError(404, "Отложенное сообщение не найдено");
  return row;
}

export async function registerConversationRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { id: string };
    Querystring: {
      pinnedOnly?: string;
      q?: string;
      before?: string;
      after?: string;
      limit?: string;
      threadRootId?: string;
      topicId?: string;
    };
  }>("/api/v1/conversations/:id/messages", async (request) => {
    const auth = await requireAnyAuth(request);
    const access = await assertConversationAccess(auth, request.params.id, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const q = request.query.q?.trim();
    const rootRaw = request.query.threadRootId?.trim() || null;
    const topicRaw = request.query.topicId?.trim() || null;
    const uid = auth.kind === "user" ? auth.sub : null;
    const conds = [eq(messages.conversationId, request.params.id)];
    const hideAiSummary = await shouldHideAiSummary(auth, access.conversation);
    if (hideAiSummary) conds.push(ne(messages.type, "ai_summary"));
    if (topicRaw && !rootRaw) {
      const topicId = assertUuid(topicRaw, 400, "Некорректный topicId");
      const [topic] = await db
        .select({ id: conversationTopics.id, isGeneral: conversationTopics.isGeneral })
        .from(conversationTopics)
        .where(
          and(
            eq(conversationTopics.id, topicId),
            eq(conversationTopics.conversationId, request.params.id),
          ),
        )
        .limit(1);
      if (!topic) throw new HttpError(404, "Тема не найдена");
      conds.push(
        topic.isGeneral
          ? or(
              eq(messages.topicId, topicId),
              and(isNull(messages.topicId), isNull(messages.threadRootId)),
            )!
          : eq(messages.topicId, topicId),
      );
    }
    const includeThreadSummaries =
      access.conversation.type === "channel" && access.conversation.commentsEnabled;
    let hydratedRootMessage: ChatMessageDTO | null = null;
    if (rootRaw) {
      const rootId = assertUuid(rootRaw, 400, "Некорректный threadRootId");
      const [rootRow] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, rootId),
            eq(messages.conversationId, request.params.id),
            isNull(messages.threadRootId),
            ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
          ),
        )
        .limit(1);
      if (!rootRow) throw new HttpError(404, "Исходное сообщение не найдено");
      hydratedRootMessage =
        (await hydrateMessages([rootRow], uid, { hideAiSummary, includeThreadSummaries }))[0] ??
        null;
      conds.push(eq(messages.threadRootId, rootId));
    } else if (!q) conds.push(isNull(messages.threadRootId));
    if (request.query.pinnedOnly === "true") {
      conds.push(isNull(messages.deletedAt));
      const pinIds = uid
        ? (
            await db
              .select({ messageId: personalMessagePins.messageId })
              .from(personalMessagePins)
              .where(
                and(
                  eq(personalMessagePins.conversationId, request.params.id),
                  eq(personalMessagePins.userId, uid),
                ),
              )
          ).map((r) => r.messageId)
        : [];
      conds.push(
        pinIds.length > 0
          ? or(isNotNull(messages.pinnedAt), inArray(messages.id, pinIds))!
          : isNotNull(messages.pinnedAt),
      );
    }
    if (q)
      conds.push(isNull(messages.deletedAt), ilike(messages.content, `%${escapeLikePattern(q)}%`));
    const beforeCursor = parseCursor(request.query.before);
    const afterCursor = !beforeCursor ? parseCursor(request.query.after) : null;
    if (beforeCursor)
      conds.push(
        buildCursorFilter({
          conversationId: request.params.id,
          cursor: beforeCursor,
          direction: "before",
        }),
      );
    else if (afterCursor)
      conds.push(
        buildCursorFilter({
          conversationId: request.params.id,
          cursor: afterCursor,
          direction: "after",
        }),
      );
    const reqLimit = Number(request.query.limit);
    const pageLimit =
      Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(Math.floor(reqLimit), 200) : 200;
    const rawRows = await db
      .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
      .from(messages)
      .where(and(...conds))
      .orderBy(
        afterCursor ? asc(messages.createdAt) : desc(messages.createdAt),
        afterCursor ? asc(messages.id) : desc(messages.id),
      )
      .limit(pageLimit + 1);
    const hasMore = rawRows.length > pageLimit;
    const sliced = afterCursor
      ? hasMore
        ? rawRows.slice(0, pageLimit)
        : rawRows
      : (hasMore ? rawRows.slice(0, pageLimit) : rawRows).reverse();
    const hydrated = await hydrateMessages(
      sliced.map((r) => r.message),
      uid,
      { hideAiSummary, includeThreadSummaries },
    );
    const edge = afterCursor ? sliced[sliced.length - 1] : sliced[0];
    const nextCursor = hasMore && edge ? `${edge.exactCreatedAt}|${edge.message.id}` : null;
    return rootRaw
      ? { messages: hydrated, hasMore, nextCursor, rootMessage: hydratedRootMessage }
      : { messages: hydrated, hasMore, nextCursor };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages",
    async (request, reply) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(401, "Unauthorized");
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      const data = parseBody(sendMessageSchema, request.body);
      const access = evaluateConversationAccess(
        auth,
        readAccess.context,
        data.threadRootId ? "comment" : "post",
      );
      if (!access.ok) throw new HttpError(access.status, access.error);
      const refs = await validateMessageParentReferences({
        conversationId: request.params.id,
        threadRootId: data.threadRootId ?? null,
        replyToId: data.replyToId ?? null,
      });
      if (!refs.ok) throw new HttpError(refs.status, refs.error);
      const resolvedTopicId = refs.threadRootId
        ? refs.threadRootTopicId
        : await assertTopicWritable(request.params.id, data.topicId, {
            canModerate: canModerateTopics(auth, readAccess.memberRole),
          });
      const senderId = auth.kind === "user" ? auth.sub : null;
      const normalizedQuote = refs.replyToId ? normalizeReplyQuote(data.replyQuote) : null;
      const normalizedFormatting = normalizeMessageFormat(data.formatting);
      const inserted = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(messages)
          .values({
            conversationId: request.params.id,
            senderId,
            senderName: auth.displayName,
            senderRole: auth.kind === "user" ? auth.role : "guest",
            type: data.type,
            content: data.content,
            replyToId: refs.replyToId,
            replyQuote: normalizedQuote,
            formatting: normalizedFormatting,
            threadRootId: refs.threadRootId,
            topicId: resolvedTopicId,
          })
          .returning();
        if (resolvedTopicId && !refs.threadRootId)
          await touchTopicLastMessage(resolvedTopicId, row!.createdAt, row!.id, tx);
        return row!;
      });
      const logMeta = { conversationId: request.params.id };
      const [dto] = await hydrateMessages([inserted], senderId, { includeThreadSummaries: false });
      getSocketServer()?.to(`conversation:${request.params.id}`).emit("message:new", dto!);
      if (refs.threadRootId)
        fireAndForget(
          emitThreadSummaryUpdate(request.params.id, refs.threadRootId),
          app.log,
          "emitThreadSummaryUpdate",
          logMeta,
        );
      else
        fireAndForget(
          markSenderReadAndNotifyNewMessage(request.params.id, dto!),
          app.log,
          "markSenderReadAndNotifyNewMessage",
          logMeta,
        );
      if (data.type === "text")
        scheduleLinkPreviewUnfurl({
          messageId: inserted.id,
          conversationId: request.params.id,
          content: data.content,
        });
      if (
        refs.threadRootId &&
        auth.kind === "user" &&
        auth.role !== "ai_agent" &&
        auth.role !== "guest"
      ) {
        fireAndForget(
          handleFeedbackChannelComment({
            conversationId: request.params.id,
            threadRootId: refs.threadRootId,
            message: inserted,
            actorName: auth.displayName,
            actorUserId: auth.sub,
          }),
          app.log,
          "feedback channel comment mirror",
          logMeta,
        );
      }
      if (
        !refs.threadRootId &&
        auth.kind === "user" &&
        auth.role !== "guest" &&
        auth.role !== "ai_agent" &&
        data.type === "text"
      ) {
        if (access.conversation.type === "dm") {
          fireAndForget(
            handleFeedbackBotDmMessage({
              auth,
              conversation: access.conversation,
              message: inserted,
            }),
            app.log,
            "feedback bot dm dispatch",
            logMeta,
          );
        }
        const directBot = await isPlushkinDmConversation(access.conversation);
        const handledPlushkin = directBot || PLUSHKIN_MENTION_RE.test(data.content);
        if (
          handledPlushkin &&
          (directBot || (await canPlushkinReplyInConversation(access.conversation.id)))
        ) {
          fireAndForget(
            dispatchPlushkinChatTurn({
              auth,
              conversation: access.conversation,
              message: inserted,
              aiMode: data.aiMode,
              isDirectBotChat: directBot,
            }),
            app.log,
            "chat.mention webhook",
            logMeta,
          );
        }
        fireAndForget(
          dispatchConnectedChatBots({
            auth,
            conversation: access.conversation,
            message: inserted,
            aiMode: data.aiMode,
            skipPlushkin: handledPlushkin,
            dispatchBuiltinAi: dispatchPlushkinChatTurn,
          }).then((res) => {
            if (res.failed.length > 0)
              app.log.warn({ failed: res.failed, ...logMeta }, "Chat bot dispatch partial failure");
          }),
          app.log,
          "connected chat bot dispatch",
          logMeta,
        );
      }
      if (access.conversation.type === "meeting") {
        fireAndForget(
          emitMeetingUpdatedByConversation(access.conversation.id),
          app.log,
          "emitMeetingUpdatedByConversation",
        );
      }
      return reply.code(201).send({ message: dto });
    },
  );

  app.patch<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Редактирование сообщений доступно только авторизованным пользователям",
      );
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const data = parseBody(editMessageSchema, request.body);
      const [existing] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, request.params.id)))
        .limit(1);
      if (!existing) throw new HttpError(404, "Сообщение не найдено");
      if (existing.deletedAt) throw new HttpError(400, "Нельзя редактировать удалённое сообщение");
      if (existing.type !== "text")
        throw new HttpError(400, "Редактировать можно только текстовые сообщения");
      if (!existing.senderId || existing.senderId !== auth.sub)
        throw new HttpError(403, "Можно редактировать только собственные сообщения");
      const writeAccess = evaluateConversationAccess(
        auth,
        readAccess.context,
        existing.threadRootId ? "comment" : "post",
      );
      if (!writeAccess.ok) throw new HttpError(writeAccess.status, writeAccess.error);
      if (!existing.threadRootId) {
        await assertTopicWritable(request.params.id, existing.topicId, {
          canModerate: canModerateTopics(auth, readAccess.memberRole),
        });
      }
      const includeThreadSummaries =
        readAccess.conversation.type === "channel" && readAccess.conversation.commentsEnabled;
      const nextFormatting =
        data.formatting !== undefined
          ? normalizeMessageFormat(data.formatting)
          : existing.formatting;
      const formattingUnchanged =
        JSON.stringify(existing.formatting ?? null) === JSON.stringify(nextFormatting ?? null);
      if (existing.content === data.content && formattingUnchanged)
        return {
          message: (await hydrateMessages([existing], auth.sub, { includeThreadSummaries }))[0],
        };
      const prevUrls = extractPreviewCandidateUrls(existing.content);
      const nextUrls = extractPreviewCandidateUrls(data.content);
      const urlsChanged =
        prevUrls.length !== nextUrls.length || prevUrls.some((u, i) => u !== nextUrls[i]);
      const [updated] = await db
        .update(messages)
        .set({
          content: data.content,
          ...(data.formatting !== undefined ? { formatting: nextFormatting } : {}),
          editedAt: new Date(),
          ...(urlsChanged ? { linkPreviews: [] } : {}),
        })
        .where(
          and(
            eq(messages.id, existing.id),
            eq(messages.conversationId, request.params.id),
            isNull(messages.deletedAt),
          ),
        )
        .returning();
      if (!updated) throw new HttpError(404, "Сообщение не найдено");
      const [userDto] = await hydrateMessages([updated], auth.sub, { includeThreadSummaries });
      getSocketServer()
        ?.to(`conversation:${request.params.id}`)
        .emit("message:updated", userDto ? stripMessageViewerState(userDto) : userDto!);
      if (!updated.threadRootId)
        fireAndForget(emitConvUpdatedForMembers(request.params.id), app.log, "emitConvUpdated");
      if (urlsChanged && nextUrls.length > 0)
        scheduleLinkPreviewUnfurl({
          messageId: updated.id,
          conversationId: request.params.id,
          content: updated.content,
        });
      return { message: userDto };
    },
  );

  app.delete<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Удаление сообщений доступно только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const [existing] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, assertUuid(request.params.messageId, 404, "Сообщение не найдено")),
            eq(messages.conversationId, request.params.id),
          ),
        )
        .limit(1);
      if (!existing) throw new HttpError(404, "Сообщение не найдено");
      let canDelete = existing.senderId === auth.sub;
      if (!canDelete) {
        const mod = evaluateConversationAccess(auth, access.context, "moderate");
        if (mod.ok) {
          if (
            existing.senderId &&
            existing.senderId !== auth.sub &&
            !(await isActorOwnerOrAdmin(auth, mod.conversation, mod.memberRole)) &&
            (await findProtectedTargets(mod.conversation, [existing.senderId])).has(
              existing.senderId,
            )
          ) {
            throw new HttpError(
              403,
              "Модератор не может удалять сообщения владельца, администратора или другого модератора",
            );
          }
          canDelete = true;
        }
      }
      if (!canDelete) throw new HttpError(403, "Недостаточно прав для удаления этого сообщения");
      if (existing.deletedAt)
        return { ok: true, messageId: existing.id, deletedAt: toIso(existing.deletedAt) };
      const deletedAt = (
        await softDeleteMessages({
          conversationId: request.params.id,
          messageIds: [existing.id],
          deletedById: auth.sub,
        })
      ).deletedAt.toISOString();
      getSocketServer()
        ?.to(`conversation:${request.params.id}`)
        .emit("message:deleted", {
          conversationId: request.params.id,
          messageId: existing.id,
          deletedAt,
          threadRootId: existing.threadRootId ?? null,
        });
      if (existing.threadRootId)
        fireAndForget(
          emitThreadSummaryUpdate(request.params.id, existing.threadRootId),
          app.log,
          "emitThreadSummaryUpdate",
        );
      else fireAndForget(emitConvUpdatedForMembers(request.params.id), app.log, "emitConvUpdated");
      if (access.conversation.type === "meeting") {
        fireAndForget(
          emitMeetingUpdatedByConversation(request.params.id),
          app.log,
          "emitMeetingUpdatedByConversation",
        );
      }
      return { ok: true, messageId: existing.id, deletedAt };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages/clean",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Очистка сообщений доступна только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "moderate");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(cleanMessagesSchema, request.body ?? {});
      const ownerOrAdmin = await isActorOwnerOrAdmin(auth, access.conversation, access.memberRole);
      if (data.mode === "all" && !ownerOrAdmin)
        throw new HttpError(
          403,
          "Полная очистка истории доступна только владельцу или администратору",
        );
      if (
        data.mode === "by_user" &&
        !ownerOrAdmin &&
        data.targetUserId &&
        data.targetUserId !== auth.sub &&
        (await findProtectedTargets(access.conversation, [data.targetUserId])).has(
          data.targetUserId,
        )
      ) {
        throw new HttpError(
          403,
          "Модератор не может очищать сообщения владельца, администратора или другого модератора",
        );
      }
      const baseConds = [
        eq(messages.conversationId, request.params.id),
        isNull(messages.deletedAt),
        ne(messages.type, "system"),
      ];
      if (data.threadRootId) baseConds.push(eq(messages.threadRootId, data.threadRootId));
      else if (data.threadRootId === null || data.mode === "all")
        baseConds.push(isNull(messages.threadRootId));
      const qBase = (extra?: ReturnType<typeof inArray> | ReturnType<typeof eq>) =>
        db
          .select({ id: messages.id, senderId: messages.senderId })
          .from(messages)
          .where(extra ? and(...baseConds, extra) : and(...baseConds));
      const CLEAN_BATCH_SIZE = 500;
      let deletedIds: string[] = [];
      const affectedThreadRoots = new Set<string>();
      let deletedAt = new Date().toISOString();
      if (data.mode === "all") {
        for (;;) {
          const batch = await qBase().limit(CLEAN_BATCH_SIZE);
          if (batch.length === 0) break;
          const res = await softDeleteMessages({
            conversationId: request.params.id,
            messageIds: batch.map((r) => r.id),
            deletedById: auth.sub,
          });
          deletedAt = res.deletedAt.toISOString();
          if (res.deletedIds.length === 0) break;
          deletedIds.push(...res.deletedIds);
          for (const rootId of res.affectedThreadRootIds) affectedThreadRoots.add(rootId);
          getSocketServer()
            ?.to(`conversation:${request.params.id}`)
            .emit("message:bulk_deleted", {
              conversationId: request.params.id,
              messageIds: res.deletedIds,
              deletedAt,
              threadRootId: data.threadRootId ?? null,
            });
          if (batch.length < CLEAN_BATCH_SIZE) break;
        }
      } else {
        const targetRows =
          data.mode === "selected"
            ? await qBase(inArray(messages.id, Array.from(new Set(data.messageIds ?? []))))
            : data.mode === "by_user"
              ? await qBase(eq(messages.senderId, data.targetUserId!))
                  .orderBy(desc(messages.createdAt), desc(messages.id))
                  .limit(500)
              : await qBase()
                  .orderBy(desc(messages.createdAt), desc(messages.id))
                  .limit(Math.min(Math.max(1, data.count ?? 1), 200));
        if (!ownerOrAdmin && (data.mode === "selected" || data.mode === "last_n")) {
          const others = Array.from(
            new Set(
              targetRows
                .map((r) => r.senderId)
                .filter((s): s is string => Boolean(s) && s !== auth.sub),
            ),
          );
          if (
            others.length > 0 &&
            (await findProtectedTargets(access.conversation, others)).size > 0
          )
            throw new HttpError(
              403,
              "Модератор не может удалять сообщения владельца, администратора или другого модератора",
            );
        }
        const targetIds = targetRows.map((r) => r.id);
        if (targetIds.length === 0) return { ok: true, deletedCount: 0, messageIds: [], deletedAt };
        const result = await softDeleteMessages({
          conversationId: request.params.id,
          messageIds: targetIds,
          deletedById: auth.sub,
        });
        deletedAt = result.deletedAt.toISOString();
        deletedIds = result.deletedIds;
        for (const rootId of result.affectedThreadRootIds) affectedThreadRoots.add(rootId);
        if (deletedIds.length > 0) {
          getSocketServer()
            ?.to(`conversation:${request.params.id}`)
            .emit("message:bulk_deleted", {
              conversationId: request.params.id,
              messageIds: deletedIds,
              deletedAt,
              threadRootId: data.threadRootId ?? null,
            });
        }
      }
      if (deletedIds.length > 0) {
        for (const rootId of affectedThreadRoots)
          fireAndForget(
            emitThreadSummaryUpdate(request.params.id, rootId),
            app.log,
            "emitThreadSummaryUpdate",
          );
        fireAndForget(emitConvUpdatedForMembers(request.params.id), app.log, "emitConvUpdated");
        if (access.conversation.type === "meeting") {
          fireAndForget(
            emitMeetingUpdatedByConversation(request.params.id),
            app.log,
            "emitMeetingUpdatedByConversation",
          );
        }
        const auditTask = recordAuditLog({
          actorId: auth.sub,
          actorName: auth.displayName,
          actorRole: auth.role,
          action: "conversation.messages_cleaned",
          targetType: "conversation",
          targetId: request.params.id,
          summary: `Очищено сообщений (${deletedIds.length}) в чате`,
          metadata: {
            mode: data.mode,
            deletedCount: deletedIds.length,
            targetUserId: data.targetUserId ?? null,
            threadRootId: data.threadRootId ?? null,
          },
          ipAddress: request.ip,
        });
        fireAndForget(auditTask, app.log, "recordAuditLog");
      }
      return {
        ok: true,
        deletedCount: deletedIds.length,
        messageIds: deletedIds,
        deletedAt,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages/forward",
    async (request, reply) => {
      const auth = await requireAuthedUser(
        request,
        "Пересылка сообщений доступна только авторизованным пользователям",
      );
      const srcAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!srcAccess.ok) throw new HttpError(srcAccess.status, srcAccess.error);
      const data = parseBody(forwardMessagesSchema, request.body);
      if (auth.role === "guest" && !srcAccess.conversation.isExternalAllowed)
        throw new HttpError(
          403,
          "Внешним пользователям запрещено пересылать сообщения из внутренних чатов",
        );
      const targetIds = Array.from(new Set(data.targetConversationIds));
      const targetAccessMap = await assertConversationsAccessBatch(auth, targetIds, "post");
      for (const tid of targetIds) {
        const ta = targetAccessMap.get(tid)!;
        if (!ta.ok) throw new HttpError(ta.status, ta.error);
        if (auth.role === "guest" && !ta.conversation.isExternalAllowed)
          throw new HttpError(
            403,
            "Внешним пользователям запрещено пересылать сообщения во внутренние чаты",
          );
      }
      // Forwarded posts land in each target's General topic; skip closed targets unless all are closed.
      const writableTargetIds: string[] = [];
      const targetTopicIds = new Map<string, string | null>();
      let closedErr: HttpError | null = null;
      for (const tid of targetIds) {
        const ta = targetAccessMap.get(tid)!;
        try {
          targetTopicIds.set(
            tid,
            await assertTopicWritable(tid, null, {
              canModerate: ta.ok && canModerateTopics(auth, ta.memberRole),
            }),
          );
          writableTargetIds.push(tid);
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 403) {
            closedErr = err;
            continue;
          }
          throw err;
        }
      }
      if (writableTargetIds.length === 0) {
        throw closedErr ?? new HttpError(403, "Тема закрыта для новых сообщений");
      }
      const hideAiSummary = await shouldHideAiSummary(auth, srcAccess.conversation);
      const srcMsgs = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, request.params.id),
            inArray(messages.id, Array.from(new Set(data.messageIds))),
            isNull(messages.deletedAt),
            ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
          ),
        )
        .orderBy(asc(messages.createdAt), asc(messages.id));
      if (srcMsgs.length === 0) throw new HttpError(404, "Сообщения для пересылки не найдены");
      const attsByMsg = new Map<string, Array<typeof attachments.$inferSelect>>();
      (
        await db
          .select()
          .from(attachments)
          .where(
            inArray(
              attachments.messageId,
              srcMsgs.map((m) => m.id),
            ),
          )
          .orderBy(asc(attachments.createdAt))
      ).forEach((a) => {
        (attsByMsg.get(a.messageId) ?? attsByMsg.set(a.messageId, []).get(a.messageId)!).push(a);
      });
      const srcTitle =
        srcAccess.conversation.type === "dm" ? null : srcAccess.conversation.title || null;
      const pendingMsgs: Array<{
        targetId: string;
        src: typeof messages.$inferSelect;
        nextType: typeof messages.$inferSelect.type;
      }> = [];
      for (const targetId of writableTargetIds)
        for (const src of srcMsgs)
          pendingMsgs.push({
            targetId,
            src,
            nextType: (["poll", "system", "call_log", "ai_summary"].includes(src.type)
              ? "text"
              : src.type) as typeof messages.$inferSelect.type,
          });
      const createdPairs = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(messages)
          .values(
            pendingMsgs.map(({ targetId, src, nextType }) => ({
              conversationId: targetId,
              senderId: auth.sub,
              senderName: auth.displayName,
              senderRole: auth.role,
              topicId: targetTopicIds.get(targetId) ?? null,
              type: nextType,
              content: src.content,
              formatting: src.formatting ?? null,
              forwardedFromMessageId: src.forwardedFromMessageId ?? src.id,
              forwardedFromSenderName: src.forwardedFromSenderName ?? src.senderName,
              forwardedFromChatTitle: src.forwardedFromChatTitle ?? srcTitle,
              linkPreviews: Array.isArray(src.linkPreviews) ? src.linkPreviews : [],
            })),
          )
          .returning();
        const attValues: Array<typeof attachments.$inferInsert> = [];
        const out: Array<{ targetId: string; message: typeof messages.$inferSelect }> = [];
        inserted.forEach((msg, idx) => {
          const meta = pendingMsgs[idx]!;
          out.push({ targetId: meta.targetId, message: msg });
          if (meta.nextType !== "text") {
            for (const a of attsByMsg.get(meta.src.id) ?? []) {
              attValues.push({
                messageId: msg.id,
                conversationId: meta.targetId,
                s3Key: a.s3Key,
                fileName: a.fileName,
                mimeType: a.mimeType,
                sizeBytes: a.sizeBytes,
                kind: a.kind,
                durationSec: a.durationSec,
                waveform: a.waveform,
                transcript: a.transcript,
                transcriptStatus: a.transcriptStatus,
                transcriptError: a.transcriptError,
                transcriptUpdatedAt: a.transcriptUpdatedAt,
              });
            }
          }
        });
        if (attValues.length > 0) await tx.insert(attachments).values(attValues);
        for (const pair of out) {
          if (pair.message.topicId) {
            await touchTopicLastMessage(
              pair.message.topicId,
              pair.message.createdAt,
              pair.message.id,
              tx,
            );
          }
        }
        return out;
      });
      if (createdPairs.some((p) => attsByMsg.size > 0 && p.message.type !== "text"))
        invalidateGlobalStorageUsageCache();
      const hydratedAll = await hydrateMessages(
        createdPairs.map((p) => p.message),
        auth.sub,
        { includeThreadSummaries: false },
      );
      const io = getSocketServer();
      createdPairs.forEach((p, i) => {
        const dto = hydratedAll[i]!;
        io?.to(`conversation:${p.targetId}`).emit("message:new", dto);
        void emitMeetingUpdatedByConversation(p.targetId).catch(() => {});
        fireAndForget(
          markSenderReadAndNotifyNewMessage(p.targetId, dto),
          app.log,
          "markSenderReadAndNotifyNewMessage",
          { conversationId: p.targetId },
        );
      });
      return reply.code(201).send({ messages: hydratedAll });
    },
  );

  app.get<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/around/:messageId",
    async (request) => {
      const auth = await requireAnyAuth(request);
      const access = await assertConversationAccess(auth, request.params.id, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const hideAiSummary = await shouldHideAiSummary(auth, access.conversation);
      const [anchor] = await db
        .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
        .from(messages)
        .where(
          and(
            eq(messages.id, msgId),
            eq(messages.conversationId, request.params.id),
            ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
          ),
        )
        .limit(1);
      if (!anchor) throw new HttpError(404, "Сообщение не найдено");
      const anchorCursor: ParsedCursor = {
        ts: anchor.message.createdAt,
        tsIso: anchor.exactCreatedAt,
        id: anchor.message.id,
      };
      const half = 20;
      // Scope by topic ONLY while forum mode is enabled; topic-less anchors fall into General.
      const anchorTopic = !access.conversation.topicsEnabled
        ? undefined
        : anchor.message.topicId
          ? (
              await db
                .select({ id: conversationTopics.id, isGeneral: conversationTopics.isGeneral })
                .from(conversationTopics)
                .where(eq(conversationTopics.id, anchor.message.topicId))
                .limit(1)
            )[0]
          : !anchor.message.threadRootId
            ? (
                await db
                  .select({ id: conversationTopics.id, isGeneral: conversationTopics.isGeneral })
                  .from(conversationTopics)
                  .where(
                    and(
                      eq(conversationTopics.conversationId, request.params.id),
                      eq(conversationTopics.isGeneral, true),
                    ),
                  )
                  .limit(1)
              )[0]
            : undefined;
      const scopeTopicId = access.conversation.topicsEnabled
        ? (anchor.message.topicId ?? anchorTopic?.id ?? null)
        : null;
      const base = [
        eq(messages.conversationId, request.params.id),
        anchor.message.threadRootId
          ? eq(messages.threadRootId, anchor.message.threadRootId)
          : isNull(messages.threadRootId),
        ...(scopeTopicId
          ? [
              anchorTopic?.isGeneral
                ? or(eq(messages.topicId, scopeTopicId), isNull(messages.topicId))!
                : eq(messages.topicId, scopeTopicId),
            ]
          : []),
        ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
      ];
      const [olderRaw, newerRaw] = await Promise.all([
        db
          .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
          .from(messages)
          .where(
            and(
              ...base,
              buildCursorFilter({
                conversationId: request.params.id,
                cursor: anchorCursor,
                direction: "before",
                resolveIdTimestamp: false,
              }),
            ),
          )
          .orderBy(desc(messages.createdAt), desc(messages.id))
          .limit(half + 1),
        db
          .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
          .from(messages)
          .where(
            and(
              ...base,
              buildCursorFilter({
                conversationId: request.params.id,
                cursor: anchorCursor,
                direction: "after",
                resolveIdTimestamp: false,
              }),
            ),
          )
          .orderBy(asc(messages.createdAt), asc(messages.id))
          .limit(half + 1),
      ]);
      const hasMoreOlder = olderRaw.length > half;
      const hasMoreNewer = newerRaw.length > half;
      const win = [
        ...(hasMoreOlder ? olderRaw.slice(0, half) : olderRaw).reverse(),
        anchor,
        ...(hasMoreNewer ? newerRaw.slice(0, half) : newerRaw),
      ];
      const first = win[0];
      const last = win[win.length - 1];
      return {
        messages: await hydrateMessages(
          win.map((r) => r.message),
          auth.kind === "user" ? auth.sub : null,
          {
            hideAiSummary,
            includeThreadSummaries:
              access.conversation.type === "channel" && access.conversation.commentsEnabled,
          },
        ),
        anchorMessageId: anchor.message.id,
        hasMoreOlder,
        hasMoreNewer,
        olderCursor: hasMoreOlder && first ? `${first.exactCreatedAt}|${first.message.id}` : null,
        newerCursor: hasMoreNewer && last ? `${last.exactCreatedAt}|${last.message.id}` : null,
      };
    },
  );

  app.get<{
    Querystring: { q?: string; conversationId?: string; hasAttachment?: string; limit?: string };
  }>("/api/v1/messages/search", async (request) => {
    const auth = await requireAuthedUser(
      request,
      "Глобальный поиск сообщений доступен только авторизованным пользователям",
    );
    const q = request.query.q?.trim() ?? "";
    const hasAtt = request.query.hasAttachment === "true" || request.query.hasAttachment === "1";
    const convFilter = request.query.conversationId?.trim();
    if (convFilter && !isValidUuid(convFilter))
      throw new HttpError(400, "Некорректный conversationId");
    if (!q && !hasAtt) return { messages: [] };
    const reqLimit = Number(request.query.limit);
    const limit =
      Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(Math.floor(reqLimit), 100) : 30;
    const conds = [
      eq(conversationMembers.userId, auth.sub),
      isNull(messages.deletedAt),
      ne(messages.type, "ai_summary"),
    ];
    if (convFilter) conds.push(eq(messages.conversationId, convFilter));
    if (q) {
      const p = `%${escapeLikePattern(q)}%`;
      conds.push(
        or(
          ilike(messages.content, p),
          sql`EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = ${messages.id} AND a.file_name ILIKE ${p} ESCAPE '\\')`,
        )!,
      );
    }
    if (hasAtt)
      conds.push(sql`EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = ${messages.id})`);
    const rows = await db
      .select({
        message: messages,
        conversationTitle: conversations.title,
        conversationType: conversations.type,
      })
      .from(messages)
      .innerJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, messages.conversationId),
          eq(conversationMembers.userId, auth.sub),
        ),
      )
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(...conds))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit);
    const dmConvIds = Array.from(
      new Set(rows.filter((r) => r.conversationType === "dm").map((r) => r.message.conversationId)),
    );
    const dmTitles = new Map<string, string>();
    if (dmConvIds.length > 0) {
      (
        await db
          .select({
            conversationId: conversationMembers.conversationId,
            displayName: users.displayName,
          })
          .from(conversationMembers)
          .innerJoin(users, eq(conversationMembers.userId, users.id))
          .where(
            and(
              inArray(conversationMembers.conversationId, dmConvIds),
              ne(conversationMembers.userId, auth.sub),
            ),
          )
      ).forEach((p) => {
        if (!dmTitles.has(p.conversationId)) dmTitles.set(p.conversationId, p.displayName);
      });
    }
    const hydrated = await hydrateMessages(
      rows.map((r) => r.message),
      auth.sub,
      { hideAiSummary: true },
    );
    return {
      messages: hydrated.map((msg, i) => {
        const r = rows[i]!;
        const title =
          r.conversationType === "dm"
            ? dmTitles.get(msg.conversationId) || r.conversationTitle || "Личный чат"
            : r.conversationTitle ||
              (r.conversationType === "channel"
                ? "Канал"
                : r.conversationType === "group"
                  ? "Группа"
                  : "Встреча");
        return { ...msg, conversationTitle: title, conversationType: r.conversationType };
      }),
    };
  });

  app.get<{
    Params: { id: string };
    Querystring: { kind?: string; limit?: string; before?: string };
  }>("/api/v1/conversations/:id/attachments", async (request) => {
    const auth = await requireAnyAuth(request);
    const access = await assertConversationAccess(auth, request.params.id, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const rawKind = (request.query.kind ?? "media").trim().toLowerCase();
    if (!["media", "files", "links"].includes(rawKind))
      throw new HttpError(400, "kind должен быть media, files или links");
    const reqLimit = Number(request.query.limit);
    const limit =
      Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(Math.floor(reqLimit), 100) : 40;
    const beforeCursor = parseCursor(request.query.before);
    if (rawKind === "links") {
      const conds = [
        eq(messages.conversationId, request.params.id),
        isNull(messages.deletedAt),
        ne(messages.type, "ai_summary"),
        sql`${messages.content} ~* 'https?://'`,
      ];
      if (beforeCursor)
        conds.push(
          buildCursorFilter({
            conversationId: request.params.id,
            cursor: beforeCursor,
            direction: "before",
          }),
        );
      return {
        kind: "links" as const,
        items: (
          await db
            .select()
            .from(messages)
            .where(and(...conds))
            .orderBy(desc(messages.createdAt), desc(messages.id))
            .limit(limit)
        )
          .map((r) => ({
            id: r.id,
            messageId: r.id,
            urls: extractUrlsFromText(r.content),
            linkPreviews: Array.isArray(r.linkPreviews) ? r.linkPreviews : [],
            content: r.content,
            senderId: r.senderId,
            senderName: r.senderName,
            createdAt: toIso(r.createdAt),
          }))
          .filter((i) => i.urls.length > 0),
      };
    }
    const conds = [
      eq(attachments.conversationId, request.params.id),
      isNull(messages.deletedAt),
      inArray(attachments.kind, rawKind === "media" ? ["image", "video"] : ["file", "audio"]),
    ];
    if (beforeCursor) {
      const tsExpr = beforeCursor.id
        ? sql`COALESCE((SELECT m_ref.created_at FROM attachments a_ref INNER JOIN messages m_ref ON m_ref.id = a_ref.message_id WHERE a_ref.id = ${beforeCursor.id} AND a_ref.conversation_id = ${request.params.id}), ${beforeCursor.tsIso}::timestamptz)`
        : sql`${beforeCursor.tsIso}::timestamptz`;
      conds.push(
        beforeCursor.id
          ? and(
              ne(attachments.id, beforeCursor.id),
              or(
                lt(messages.createdAt, tsExpr),
                and(eq(messages.createdAt, tsExpr), lt(attachments.id, beforeCursor.id)),
              )!,
            )!
          : lt(messages.createdAt, tsExpr),
      );
    }
    const rows = await db
      .select({
        att: attachments,
        senderId: messages.senderId,
        senderName: messages.senderName,
        messageCreatedAt: messages.createdAt,
      })
      .from(attachments)
      .innerJoin(messages, eq(attachments.messageId, messages.id))
      .where(and(...conds))
      .orderBy(desc(messages.createdAt), desc(attachments.id))
      .limit(limit);
    return {
      kind: rawKind as "media" | "files",
      items: rows.map(({ att, senderId, senderName, messageCreatedAt }) => ({
        ...toAttachmentDto(att),
        senderId,
        senderName,
        createdAt: toIso(messageCreatedAt),
      })),
    };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/polls",
    async (request, reply) => {
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const token = extractBearerToken(request.headers.authorization);
      const auth = token ? await verifyAuthToken(token) : null;
      let senderId: string | null = null;
      let senderName = "Плюшкин (ИИ)";
      let canModerate = false;
      let senderRole: UserTokenPayload["role"] | "ai_agent" = "ai_agent";
      if (auth) {
        if (auth.kind === "user") {
          if (auth.role === "guest")
            throw new HttpError(403, "Внешним пользователям запрещено создавать опросы");
          const access = await assertConversationAccess(auth, convId, "post");
          if (!access.ok) throw new HttpError(access.status, access.error);
          senderId = auth.sub;
          senderName = auth.displayName;
          senderRole = auth.role;
          canModerate = canModerateTopics(auth, access.memberRole);
        } else if (auth.kind === "connector") {
          const reqTier = request.headers["x-lsm-requester-tier"];
          if ((Array.isArray(reqTier) ? reqTier[0] : reqTier) === "external")
            throw new HttpError(403, "Внешним гостям запрещено создавать опросы");
          if (
            auth.conversationId !== convId ||
            (!auth.capabilities.includes("chat_write") &&
              !auth.capabilities.includes("room_control"))
          )
            throw new HttpError(403, "Forbidden for this agent session");
          if (
            !(
              await db
                .select({ id: aiAgents.id })
                .from(aiAgents)
                .where(and(eq(aiAgents.id, auth.agentId), eq(aiAgents.enabled, true)))
                .limit(1)
            )[0]
          )
            throw new HttpError(401, "Agent is disabled or not found");
          if (auth.scope !== "chat_mention") {
            const [s] = await db
              .select({ status: aiAgentSessions.status, endedAt: aiAgentSessions.endedAt })
              .from(aiAgentSessions)
              .where(eq(aiAgentSessions.id, auth.sessionId))
              .limit(1);
            if (
              !s ||
              s.status === "error" ||
              (s.status === "disconnected" &&
                !(s.endedAt && Date.now() - s.endedAt.getTime() <= 5_000))
            )
              throw new HttpError(401, "Agent session is no longer active");
          }
          senderName = auth.agentName;
        } else throw new HttpError(403, "Внешним гостям запрещено создавать опросы");
      } else {
        const agent = await resolveAgentSecretAuth(request);
        if (!agent) throw new HttpError(401, "Unauthorized");
        if (
          !agent.capabilities.includes("chat_write") &&
          !agent.capabilities.includes("room_control")
        )
          throw new HttpError(403, "Agent lacks chat_write capability");
        if (
          !(
            await db
              .select({ id: conversations.id })
              .from(conversations)
              .where(eq(conversations.id, convId))
              .limit(1)
          )[0]
        )
          throw new HttpError(404, "Чат не найден");
        senderName = agent.displayName;
      }
      const data = parseBody(createPollSchema, request.body ?? {});
      const resolvedTopicId = await assertTopicWritable(convId, data.topicId, { canModerate });
      const inserted = await db.transaction(async (tx) => {
        const [cp] = await tx
          .insert(polls)
          .values({
            conversationId: convId,
            createdById: senderId,
            question: data.question,
            allowMultiple: data.allowMultiple,
            isAnonymous: data.isAnonymous,
          })
          .returning();
        await tx
          .insert(pollOptions)
          .values(data.options.map((text, idx) => ({ pollId: cp!.id, position: idx, text })));
        const [msg] = await tx
          .insert(messages)
          .values({
            conversationId: convId,
            senderId,
            senderName,
            senderRole,
            type: "poll",
            content: data.question,
            pollId: cp!.id,
            topicId: resolvedTopicId,
          })
          .returning();
        if (resolvedTopicId)
          await touchTopicLastMessage(resolvedTopicId, msg!.createdAt, msg!.id, tx);
        return msg!;
      });
      const [dto] = await hydrateMessages([inserted], senderId, { includeThreadSummaries: false });
      getSocketServer()?.to(`conversation:${convId}`).emit("message:new", dto!);
      void emitMeetingUpdatedByConversation(convId).catch(() => {});
      fireAndForget(
        markSenderReadAndNotifyNewMessage(convId, dto!),
        app.log,
        "markSenderReadAndNotifyNewMessage",
      );
      return reply.code(201).send({ message: dto, poll: dto!.poll ?? null });
    },
  );

  app.post<{ Params: { pollId: string } }>("/api/v1/polls/:pollId/vote", async (request) => {
    const auth = await requireAuthedUser(
      request,
      "Голосование доступно только авторизованным пользователям",
    );
    const pollId = assertUuid(request.params.pollId, 404, "Опрос не найден");
    const data = parseBody(votePollSchema, request.body ?? {});
    const [poll] = await db.select().from(polls).where(eq(polls.id, pollId)).limit(1);
    if (!poll) throw new HttpError(404, "Опрос не найден");
    if (poll.closedAt) throw new HttpError(400, "Опрос уже закрыт");
    const [pollMsg] = await db
      .select({ id: messages.id, deletedAt: messages.deletedAt })
      .from(messages)
      .where(eq(messages.pollId, poll.id))
      .limit(1);
    if (!pollMsg || pollMsg.deletedAt) throw new HttpError(404, "Опрос не найден или удалён");
    const access = await assertConversationAccess(auth, poll.conversationId, "react");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const uniqueOpts = Array.from(new Set(data.optionIds));
    if (!poll.allowMultiple && uniqueOpts.length > 1)
      throw new HttpError(400, "В этом опросе можно выбрать только один вариант");
    if (
      uniqueOpts.length > 0 &&
      (
        await db
          .select({ id: pollOptions.id })
          .from(pollOptions)
          .where(and(eq(pollOptions.pollId, poll.id), inArray(pollOptions.id, uniqueOpts)))
      ).length !== uniqueOpts.length
    ) {
      throw new HttpError(400, "Указан несуществующий вариант ответа");
    }
    await db.transaction(async (tx) => {
      if (!poll.allowMultiple || data.mode === "replace" || uniqueOpts.length === 0) {
        await tx
          .delete(pollVotes)
          .where(and(eq(pollVotes.pollId, poll.id), eq(pollVotes.userId, auth.sub)));
        if (uniqueOpts.length > 0)
          await tx
            .insert(pollVotes)
            .values(uniqueOpts.map((optionId) => ({ pollId: poll.id, optionId, userId: auth.sub })))
            .onConflictDoNothing();
        return;
      }
      const existing = await tx
        .select({ id: pollVotes.id, optionId: pollVotes.optionId })
        .from(pollVotes)
        .where(
          and(
            eq(pollVotes.pollId, poll.id),
            eq(pollVotes.userId, auth.sub),
            inArray(pollVotes.optionId, uniqueOpts),
          ),
        );
      const exSet = new Set(existing.map((v) => v.optionId));
      const toAdd = uniqueOpts.filter((id) => !exSet.has(id));
      if (existing.length > 0)
        await tx.delete(pollVotes).where(
          inArray(
            pollVotes.id,
            existing.map((v) => v.id),
          ),
        );
      if (toAdd.length > 0)
        await tx
          .insert(pollVotes)
          .values(toAdd.map((optionId) => ({ pollId: poll.id, optionId, userId: auth.sub })))
          .onConflictDoNothing();
    });
    const userPoll = (await buildPollsMap([poll.id], auth.sub)).get(poll.id) ?? null;
    const broadcastPoll = userPoll ? stripPollViewerState(userPoll) : null;
    if (broadcastPoll)
      getSocketServer()
        ?.to(`conversation:${poll.conversationId}`)
        .emit("poll:updated", { conversationId: poll.conversationId, poll: broadcastPoll });
    return { poll: userPoll };
  });

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/reactions",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Реакции доступны только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "react");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const { emoji } = parseBody(toggleReactionSchema, request.body);
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const [msg] = await db
        .select({ id: messages.id, deletedAt: messages.deletedAt })
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, request.params.id)))
        .limit(1);
      if (!msg) throw new HttpError(404, "Сообщение не найдено");
      if (msg.deletedAt)
        throw new HttpError(400, "Нельзя оставлять реакции на удалённое сообщение");
      const [ex] = await db
        .select({ id: reactions.id })
        .from(reactions)
        .where(
          and(
            eq(reactions.messageId, msg.id),
            eq(reactions.userId, auth.sub),
            eq(reactions.emoji, emoji),
          ),
        )
        .limit(1);
      if (ex) await db.delete(reactions).where(eq(reactions.id, ex.id));
      else
        await db
          .insert(reactions)
          .values({ messageId: msg.id, userId: auth.sub, emoji })
          .onConflictDoNothing();
      const summary = await buildReactionsSummary(msg.id, auth.sub);
      getSocketServer()
        ?.to(`conversation:${request.params.id}`)
        .emit("message:reaction", {
          conversationId: request.params.id,
          messageId: msg.id,
          reactions: summary.map((r) => ({ ...r, reactedByMe: false })),
        });
      fireAndForget(
        handleFeedbackChannelReaction({
          conversationId: request.params.id,
          messageId: msg.id,
          emoji,
          added: !ex,
          actorUserId: auth.sub,
          actorName: auth.displayName,
        }),
        app.log,
        "feedback channel reaction sync",
        { conversationId: request.params.id, messageId: msg.id },
      );
      return { messageId: msg.id, reactions: summary };
    },
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/pin",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Закрепление сообщений доступно только авторизованным пользователям",
      );
      const data = parseBody(pinMessageSchema, request.body ?? {});
      const scope: PinScope = data.scope;
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      let access =
        scope === "self"
          ? readAccess
          : evaluateConversationAccess(auth, readAccess.context, "post");
      if (!access.ok && scope === "all") {
        const mod = evaluateConversationAccess(auth, readAccess.context, "moderate");
        if (mod.ok) access = mod;
      }
      if (!access.ok) throw new HttpError(access.status, access.error);
      const [msg] = await db
        .select({
          id: messages.id,
          pinnedAt: messages.pinnedAt,
          deletedAt: messages.deletedAt,
          topicId: messages.topicId,
          threadRootId: messages.threadRootId,
        })
        .from(messages)
        .where(
          and(
            eq(messages.id, assertUuid(request.params.messageId, 404, "Сообщение не найдено")),
            eq(messages.conversationId, request.params.id),
          ),
        )
        .limit(1);
      if (!msg) throw new HttpError(404, "Сообщение не найдено");
      if (msg.deletedAt) throw new HttpError(400, "Нельзя закреплять удалённое сообщение");
      if (scope === "self") {
        const [exPin] = await db
          .select({ id: personalMessagePins.id })
          .from(personalMessagePins)
          .where(
            and(
              eq(personalMessagePins.messageId, msg.id),
              eq(personalMessagePins.userId, auth.sub),
            ),
          )
          .limit(1);
        const shouldPin = data.pinned !== undefined ? data.pinned : !exPin;
        let personalPinnedAt: string | null = null;
        if (shouldPin) {
          const now = new Date();
          if (exPin)
            await db
              .update(personalMessagePins)
              .set({ pinnedAt: now })
              .where(eq(personalMessagePins.id, exPin.id));
          else
            await db
              .insert(personalMessagePins)
              .values({
                conversationId: request.params.id,
                messageId: msg.id,
                userId: auth.sub,
                pinnedAt: now,
              })
              .onConflictDoUpdate({
                target: [personalMessagePins.messageId, personalMessagePins.userId],
                set: { pinnedAt: now },
              });
          personalPinnedAt = now.toISOString();
        } else if (exPin)
          await db.delete(personalMessagePins).where(eq(personalMessagePins.id, exPin.id));
        getSocketServer()?.to(`user:${auth.sub}`).emit("message:pinned", {
          conversationId: request.params.id,
          messageId: msg.id,
          pinnedAt: personalPinnedAt,
          scope: "self",
        });
        return {
          messageId: msg.id,
          scope: "self" as PinScope,
          pinnedAt: toIsoOrNull(msg.pinnedAt),
          personalPinnedAt,
        };
      }
      if (!msg.threadRootId) {
        await assertTopicWritable(request.params.id, msg.topicId, {
          canModerate: canModerateTopics(auth, access.memberRole),
        });
      }
      const nextPinnedAt = (data.pinned !== undefined ? data.pinned : msg.pinnedAt === null)
        ? new Date()
        : null;
      await db.update(messages).set({ pinnedAt: nextPinnedAt }).where(eq(messages.id, msg.id));
      const [exPin] = await db
        .select({ pinnedAt: personalMessagePins.pinnedAt })
        .from(personalMessagePins)
        .where(
          and(eq(personalMessagePins.messageId, msg.id), eq(personalMessagePins.userId, auth.sub)),
        )
        .limit(1);
      const pinnedAt = toIsoOrNull(nextPinnedAt);
      getSocketServer()?.to(`conversation:${request.params.id}`).emit("message:pinned", {
        conversationId: request.params.id,
        messageId: msg.id,
        pinnedAt,
        scope: "all",
      });
      return {
        messageId: msg.id,
        scope: "all" as PinScope,
        pinnedAt,
        personalPinnedAt: toIsoOrNull(exPin?.pinnedAt),
      };
    },
  );

  app.get<{ Params: { id: string }; Querystring: { topicId?: string } }>(
    "/api/v1/conversations/:id/scheduled-messages",
    async (request) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind !== "user") return { scheduledMessages: [] };
      const access = await assertConversationAccess(auth, request.params.id, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const parsedTopic = uuidSchema
        .optional()
        .safeParse(request.query.topicId === undefined ? undefined : request.query.topicId.trim());
      if (!parsedTopic.success) throw new HttpError(400, "Некорректный topicId");
      const topicId = parsedTopic.data;
      const conds = [
        eq(scheduledMessages.conversationId, request.params.id),
        eq(scheduledMessages.senderId, auth.sub),
        eq(scheduledMessages.status, "pending"),
      ];
      if (access.conversation.topicsEnabled && topicId) {
        const [topic] = await db
          .select({ isGeneral: conversationTopics.isGeneral })
          .from(conversationTopics)
          .where(
            and(
              eq(conversationTopics.id, topicId),
              eq(conversationTopics.conversationId, request.params.id),
            ),
          )
          .limit(1);
        conds.push(
          topic?.isGeneral
            ? or(eq(scheduledMessages.topicId, topicId), isNull(scheduledMessages.topicId))!
            : eq(scheduledMessages.topicId, topicId),
        );
      }
      return {
        scheduledMessages: (
          await db
            .select()
            .from(scheduledMessages)
            .where(and(...conds))
            .orderBy(asc(scheduledMessages.scheduledFor))
            .limit(100)
        ).map(toScheduledMessageDto),
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/scheduled-messages",
    async (request, reply) => {
      const auth = await requireAuthedUser(
        request,
        "Отложенные сообщения доступны только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(createScheduledMessageSchema, request.body);
      const scheduledFor = parseFutureScheduleDate(data.scheduledFor);
      const resolvedTopicId = await assertTopicWritable(request.params.id, data.topicId, {
        canModerate: canModerateTopics(auth, access.memberRole),
      });
      const parent = data.replyToId
        ? (
            await db
              .select({ id: messages.id })
              .from(messages)
              .where(
                and(
                  eq(messages.id, data.replyToId),
                  eq(messages.conversationId, request.params.id),
                ),
              )
              .limit(1)
          )[0]
        : null;
      const [inserted] = await db
        .insert(scheduledMessages)
        .values({
          conversationId: request.params.id,
          senderId: auth.sub,
          senderName: auth.displayName,
          senderRole: auth.role,
          type: data.type,
          content: data.content,
          replyToId: parent?.id ?? null,
          replyQuote: parent?.id ? normalizeReplyQuote(data.replyQuote) : null,
          formatting: normalizeMessageFormat(data.formatting),
          topicId: resolvedTopicId,
          scheduledFor,
          status: "pending",
        })
        .returning();
      nudgeScheduler(inserted!.scheduledFor);
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("scheduled:updated", { conversationId: request.params.id });
      return reply.code(201).send({ scheduledMessage: toScheduledMessageDto(inserted!) });
    },
  );

  app.patch<{ Params: { id: string; scheduledId: string } }>(
    "/api/v1/conversations/:id/scheduled-messages/:scheduledId",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Отложенное сообщение не найдено");
      const scheduledId = assertUuid(
        request.params.scheduledId,
        404,
        "Отложенное сообщение не найдено",
      );
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(updateScheduledMessageSchema, request.body);
      const existing = await findPendingScheduledOrThrow(convId, scheduledId, auth.sub);
      const nextDate =
        data.scheduledFor !== undefined ? parseFutureScheduleDate(data.scheduledFor) : undefined;
      const [updated] = await db
        .update(scheduledMessages)
        .set({
          ...(data.content !== undefined ? { content: data.content } : {}),
          ...(nextDate ? { scheduledFor: nextDate } : {}),
        })
        .where(eq(scheduledMessages.id, existing.id))
        .returning();
      if (nextDate && updated) nudgeScheduler(updated.scheduledFor);
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("scheduled:updated", { conversationId: convId });
      return { scheduledMessage: toScheduledMessageDto(updated!) };
    },
  );

  app.post<{ Params: { id: string; scheduledId: string } }>(
    "/api/v1/conversations/:id/scheduled-messages/:scheduledId/send-now",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Отложенное сообщение не найдено");
      const scheduledId = assertUuid(
        request.params.scheduledId,
        404,
        "Отложенное сообщение не найдено",
      );
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const existing = await findPendingScheduledOrThrow(convId, scheduledId, auth.sub);
      const message = await dispatchScheduledMessageById(existing.id);
      if (!message) throw new HttpError(409, "Сообщение уже было отправлено");
      return { message };
    },
  );

  app.delete<{ Params: { id: string; scheduledId: string } }>(
    "/api/v1/conversations/:id/scheduled-messages/:scheduledId",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Отложенное сообщение не найдено");
      const scheduledId = assertUuid(
        request.params.scheduledId,
        404,
        "Отложенное сообщение не найдено",
      );
      const [deleted] = await db
        .update(scheduledMessages)
        .set({ status: "cancelled" })
        .where(
          and(
            eq(scheduledMessages.id, scheduledId),
            eq(scheduledMessages.conversationId, convId),
            eq(scheduledMessages.senderId, auth.sub),
            eq(scheduledMessages.status, "pending"),
          ),
        )
        .returning({ id: scheduledMessages.id });
      if (!deleted) throw new HttpError(404, "Отложенное сообщение не найдено");
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("scheduled:updated", { conversationId: convId });
      return { ok: true, id: deleted.id };
    },
  );
}
