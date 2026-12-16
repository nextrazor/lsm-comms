import { randomBytes } from "node:crypto";
import {
  type AgentChatMentionRecentMessageDTO,
  type AiMessageMetaDTO,
  type ConversationAiProgressEventDTO,
  connectorChatMentionProgressSchema,
  connectorChatMentionReplySchema,
  PLUSHKIN_CONTEXT_RESET_MARKER,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  parsePlushkinDirective,
  plushkinFeedbackSchema,
  type SpeakerPrivilegeTier,
  uuidSchema,
} from "@lsm/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import {
  aiAgents,
  callSessions,
  conversationMembers,
  conversations,
  messages,
} from "../db/schema.js";
import { env } from "../env.js";
import { fireAndForget } from "../lib/async-helpers.js";
import {
  assertUuid,
  HttpError,
  parseBody,
  requireEmployee,
  resolveAgentSecretAuth,
} from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { enqueueAndDispatchAgentWebhook } from "../services/ai-connector.js";
import {
  extractBearerToken,
  signConnectorToken,
  type UserTokenPayload,
  verifyAuthToken,
} from "../services/auth.js";
import { canPlushkinReplyInConversation } from "../services/chat-bot-registry.js";
import {
  assertTopicWritable,
  canModerateTopics,
  touchTopicLastMessage,
} from "../services/chat-topics.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { emitThreadSummaryUpdate } from "../services/conversation-messages.js";
import { getSummary } from "../services/conversation-summary.js";
import { resolveSpeakerTierForMeeting } from "../services/meeting-security.js";
import {
  markSenderReadAndNotifyNewMessage,
  notifyConversationMembers,
} from "../services/message-events.js";
import { hydrateMessages } from "../services/message-hydration.js";
import {
  applyVersionedReplyUpdate,
  ensurePlushkinBotUser,
  getPlushkinUserId,
  isPlushkinDmConversation,
  isPlushkinOwnedMessage,
} from "../services/plushkin-bot.js";
import { postSystemMessage } from "../services/system-message.js";
import { toPublicUser } from "../services/user-profile.js";
import { canAuthAccessMeetingTranscriptByConversation } from "./meetings.js";
import {
  clearActivePlushkinRequest,
  loadMeetingTranscriptContext,
  loadMessageAttachmentsForAi,
  loadRecentMessagesForPlushkin,
  maybeAutoTitlePlushkinThread,
  registerPlushkinExtraRoutes,
  trackActivePlushkinRequest,
} from "./plushkin-chat-extras.js";
import { maybeRememberFromPrompt } from "./plushkin-multimodal.js";

export const PLUSHKIN_MENTION_RE = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu;

export function emitConversationAiProgressInternal(payload: ConversationAiProgressEventDTO): void {
  getSocketServer()
    ?.to(`conversation:${payload.conversationId}`)
    .emit("conversation:ai_progress", payload);
}

export async function dispatchPlushkinChatTurn(p: {
  auth: UserTokenPayload;
  conversation: typeof conversations.$inferSelect;
  message: typeof messages.$inferSelect;
  aiMode?: PlushkinResponseMode;
  refinement?: PlushkinRefinementKind;
  overridePrompt?: string;
  isDirectBotChat?: boolean;
  requestId?: string;
  replaceMessageId?: string | null;
}): Promise<string | null> {
  const { auth, conversation, message } = p;
  const [agent] = await db
    .select()
    .from(aiAgents)
    .where(and(eq(aiAgents.slug, "plushkin"), eq(aiAgents.enabled, true)))
    .limit(1);
  if (!agent) return null;

  const isDirectBotChat = p.isDirectBotChat ?? (await isPlushkinDmConversation(conversation));
  if (!(await canPlushkinReplyInConversation(conversation.id))) return null;
  if (conversation.topicsEnabled && !message.threadRootId) {
    try {
      await assertTopicWritable(conversation.id, message.topicId, { canModerate: false });
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 403) return null;
      throw err;
    }
  }
  const rawText = p.overridePrompt ?? message.content;
  const strippedMention = rawText
    .replace(/(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/giu, "$1")
    .replace(/^[\s,:;—–-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const prompt = strippedMention || rawText.trim();
  const directive = parsePlushkinDirective(prompt);
  const mode: PlushkinResponseMode = directive.modeOverride ?? p.aiMode ?? "fast";
  const requestId = p.requestId ?? `req-${randomBytes(6).toString("hex")}`;
  const nowIso = new Date().toISOString();

  if (isDirectBotChat && !p.replaceMessageId) {
    fireAndForget(
      maybeAutoTitlePlushkinThread(conversation, prompt, auth.sub),
      undefined,
      "maybeAutoTitlePlushkinThread",
      { conversationId: conversation.id },
    );
  }

  trackActivePlushkinRequest({
    requestId,
    conversationId: conversation.id,
    webhookBaseUrl: agent.webhookUrl,
    webhookSecret: agent.webhookSecret,
  });

  emitConversationAiProgressInternal({
    conversationId: conversation.id,
    requestId,
    stage: "thinking",
    mode,
    label:
      mode === "deep_search"
        ? "Плюшкин готовит поиск по источникам..."
        : mode === "thinking"
          ? "Плюшкин глубоко анализирует задачу..."
          : "Плюшкин обдумывает ответ...",
    startedAt: nowIso,
    updatedAt: nowIso,
  });

  let tier: SpeakerPrivilegeTier = auth.role === "admin" ? "organizer" : "internal";
  let hideAiSummary = false;
  let meetingTranscriptMsgs: AgentChatMentionRecentMessageDTO[] = [];
  if (conversation.type === "meeting") {
    const [mtg] = await db
      .select({ id: callSessions.id, createdById: callSessions.createdById })
      .from(callSessions)
      .where(
        and(eq(callSessions.conversationId, conversation.id), eq(callSessions.kind, "meeting")),
      )
      .limit(1);
    if (mtg) tier = await resolveSpeakerTierForMeeting(auth, mtg);
    hideAiSummary = !(await canAuthAccessMeetingTranscriptByConversation(auth, conversation.id));
    if (mtg && !hideAiSummary) {
      meetingTranscriptMsgs = await loadMeetingTranscriptContext(mtg.id);
    }
  }

  const msgAttachments = await loadMessageAttachmentsForAi(message.id);
  const userPrefs = auth.role !== "guest" ? await maybeRememberFromPrompt(auth.sub, prompt) : null;

  const recentDesc = await loadRecentMessagesForPlushkin(conversation, message.topicId);

  const recentChrono = recentDesc.reverse();
  let resetIdx = -1;
  for (let i = recentChrono.length - 1; i >= 0; i -= 1) {
    const item = recentChrono[i];
    if (item && item.type === "system" && item.content.includes(PLUSHKIN_CONTEXT_RESET_MARKER)) {
      resetIdx = i;
      break;
    }
  }
  const windowed = resetIdx >= 0 ? recentChrono.slice(resetIdx + 1) : recentChrono;
  const recentMessages: AgentChatMentionRecentMessageDTO[] = [
    ...meetingTranscriptMsgs,
    ...windowed
      .filter((m) => !(hideAiSummary && m.type === "ai_summary"))
      .map((m) => ({
        id: m.id,
        senderName: m.senderName,
        senderRole: m.senderRole,
        type: m.type,
        content: m.content,
        createdAt: toIso(m.createdAt),
      })),
  ];

  const bearerToken = await signConnectorToken({
    sessionId: `chat-mention:${requestId}`,
    agentId: agent.id,
    agentName: agent.displayName,
    conversationId: conversation.id,
    capabilities: agent.capabilities,
    scope: "chat_mention",
    ttl: "15m",
  });

  await enqueueAndDispatchAgentWebhook({
    agentId: agent.id,
    callSessionId: null,
    pathSuffix: "/events",
    dedupeKey: `chat.mention:${requestId}:${agent.id}`,
    maxAttempts: 2,
    payload: {
      event: "chat.mention",
      timestamp: nowIso,
      conversationId: conversation.id,
      messageId: message.id,
      requestId,
      replaceMessageId: p.replaceMessageId ?? null,
      topicId: message.topicId ?? null,
      threadRootId: message.threadRootId ?? null,
      mode,
      refinement: p.refinement,
      isDirectBotChat,
      conversationType: conversation.type,
      conversationTitle:
        conversation.title ||
        (isDirectBotChat
          ? "Плюшкин"
          : conversation.type === "dm"
            ? "Личный чат"
            : conversation.type === "group"
              ? "Группа"
              : conversation.type === "channel"
                ? "Канал"
                : "Встреча"),
      prompt,
      rawContent: rawText,
      requester: { userId: auth.sub, displayName: auth.displayName, role: auth.role, tier },
      canAccessMeetingTranscript: !hideAiSummary,
      ...(userPrefs?.customInstructions
        ? { customInstructions: userPrefs.customInstructions }
        : {}),
      ...(userPrefs?.responseStyle ? { responseStyle: userPrefs.responseStyle } : {}),
      ...(userPrefs?.memoryNotes?.length ? { memoryNotes: userPrefs.memoryNotes } : {}),
      ...(msgAttachments.length > 0 ? { attachments: msgAttachments } : {}),
      recentMessages,
      api: { baseUrl: `${env.API_PUBLIC_URL.replace(/\/+$/, "")}/api/v1/connector`, bearerToken },
    },
  });
  return requestId;
}

async function requireConnectorChatWrite(
  request: FastifyRequest,
  conversationId: string,
): Promise<void> {
  const bearer = extractBearerToken(request.headers.authorization);
  if (bearer) {
    const auth = await verifyAuthToken(bearer);
    if (
      auth?.kind !== "connector" ||
      auth.conversationId !== conversationId ||
      !auth.capabilities.includes("chat_write")
    ) {
      throw new HttpError(403, "Forbidden for this conversation");
    }
    return;
  }
  const agent = await resolveAgentSecretAuth(request);
  if (!agent?.capabilities.includes("chat_write")) {
    throw new HttpError(401, "Unauthorized connector");
  }
}

export async function registerPlushkinChatRoutes(app: FastifyInstance): Promise<void> {
  registerPlushkinExtraRoutes(app);
  app.post("/api/v1/plushkin/chat", async (request, reply) => {
    const auth = await requireEmployee(
      request,
      "Личный чат с Плюшкиным доступен только сотрудникам",
    );
    const bot = await ensurePlushkinBotUser();
    const dmKey = [auth.sub, bot.id].sort().join(":");
    const [existing] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.type, "dm"), eq(conversations.dmKey, dmKey)))
      .limit(1);
    if (existing) {
      return {
        conversation: await getSummary(existing.id, auth.sub),
        botUser: toPublicUser(bot),
      };
    }
    const txRes = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(conversations)
        .values({ type: "dm", dmKey, isExternalAllowed: false, createdById: auth.sub })
        .onConflictDoNothing({ target: conversations.dmKey })
        .returning();
      if (created) {
        await tx.insert(conversationMembers).values([
          { conversationId: created.id, userId: auth.sub, role: "member", isPinned: true },
          { conversationId: created.id, userId: bot.id, role: "member" },
        ]);
        return { created: true as const, conversationId: created.id };
      }
      const [winner] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.dmKey, dmKey))
        .limit(1);
      return { created: false as const, conversationId: winner!.id };
    });
    if (txRes.created) await notifyConversationMembers(txRes.conversationId);
    return reply.code(txRes.created ? 201 : 200).send({
      conversation: await getSummary(txRes.conversationId, auth.sub),
      botUser: toPublicUser(bot),
    });
  });

  app.post<{ Params: { id: string }; Body?: { topicId?: string | null } }>(
    "/api/v1/plushkin/chat/:id/reset",
    async (request, reply) => {
      const auth = await requireEmployee(request, "Сброс контекста доступен только сотрудникам");
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const rawTopicId =
        request.body && typeof request.body === "object" && "topicId" in request.body
          ? (request.body as { topicId?: unknown }).topicId
          : undefined;
      const parsedTopic = uuidSchema.nullable().optional().safeParse(rawTopicId);
      if (!parsedTopic.success) throw new HttpError(400, "Некорректный topicId");
      const resolvedTopicId = await assertTopicWritable(convId, parsedTopic.data, {
        canModerate: canModerateTopics(auth, access.memberRole),
      });
      const dto = await postSystemMessage(convId, PLUSHKIN_CONTEXT_RESET_MARKER, {
        senderName: "Плюшкин",
        senderRole: "ai_agent",
        type: "system",
        topicId: resolvedTopicId,
        notifyMembers: true,
      });
      return reply.code(201).send({ ok: true, message: dto });
    },
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/ai-feedback",
    async (request) => {
      const auth = await requireEmployee(request, "Оценка ответов ИИ доступна только сотрудникам");
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const access = await assertConversationAccess(auth, convId, "react");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(plushkinFeedbackSchema, request.body ?? {});
      const [existing] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, convId)))
        .limit(1);
      if (!existing || existing.deletedAt) throw new HttpError(404, "Сообщение не найдено");
      if (!isPlushkinOwnedMessage(existing, await getPlushkinUserId())) {
        throw new HttpError(400, "Оценка доступна только для ответов ИИ-ассистента");
      }
      const nextMeta: AiMessageMetaDTO = {
        mode: existing.aiMeta?.mode ?? "fast",
        ...(existing.aiMeta ?? {}),
        feedback: data.feedback,
      };
      const [updated] = await db
        .update(messages)
        .set({ aiMeta: nextMeta })
        .where(and(eq(messages.id, existing.id), eq(messages.conversationId, convId)))
        .returning();
      const [dto] = await hydrateMessages([updated!], auth.sub, { includeThreadSummaries: false });
      getSocketServer()?.to(`conversation:${convId}`).emit("message:updated", dto!);
      return { ok: true, message: dto };
    },
  );

  app.post("/api/v1/connector/chat-mention/progress", async (request) => {
    const data = parseBody(connectorChatMentionProgressSchema, request.body ?? {});
    await requireConnectorChatWrite(request, data.conversationId);
    const nowIso = new Date().toISOString();
    emitConversationAiProgressInternal({
      conversationId: data.conversationId,
      requestId: data.requestId,
      seq: data.seq,
      stage: data.stage,
      mode: data.mode,
      label: data.label,
      thinking: data.thinking ?? null,
      steps: data.steps,
      partialContent: data.partialContent ?? null,
      startedAt: data.startedAt ?? nowIso,
      updatedAt: nowIso,
    });
    return { ok: true };
  });

  app.post("/api/v1/connector/chat-mention/reply", async (request, reply) => {
    const data = parseBody(connectorChatMentionReplySchema, request.body ?? {});
    await requireConnectorChatWrite(request, data.conversationId);
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, data.conversationId))
      .limit(1);
    if (!conv) throw new HttpError(404, "Чат не найден");
    clearActivePlushkinRequest(conv.id, data.requestId);
    const nowIso = new Date().toISOString();
    const emitDone = (requestId: string, label: string) =>
      emitConversationAiProgressInternal({
        conversationId: conv.id,
        requestId,
        stage: "done",
        mode: data.aiMeta?.mode ?? "fast",
        label,
        startedAt: nowIso,
        updatedAt: nowIso,
      });

    if (!(await canPlushkinReplyInConversation(conv.id))) {
      emitDone(data.requestId || `reply-skipped-${conv.id}`, "Ответ отменён");
      return reply.code(200).send({ ok: true, skipped: true });
    }

    let threadRootId: string | null = null;
    let threadRootTopicId: string | null = null;
    if (data.threadRootId) {
      const [root] = await db
        .select({ id: messages.id, topicId: messages.topicId })
        .from(messages)
        .where(
          and(
            eq(messages.id, data.threadRootId),
            eq(messages.conversationId, conv.id),
            isNull(messages.threadRootId),
          ),
        )
        .limit(1);
      threadRootId = root?.id ?? null;
      threadRootTopicId = root?.topicId ?? null;
    }
    const replaceMeta = data.replaceMessageId
      ? (
          await db
            .select({ topicId: messages.topicId, threadRootId: messages.threadRootId })
            .from(messages)
            .where(
              and(
                eq(messages.id, data.replaceMessageId),
                eq(messages.conversationId, conv.id),
                isNull(messages.deletedAt),
              ),
            )
            .limit(1)
        )[0]
      : undefined;
    // Plushkin respects closed topics (canModerate: false); a deleted topic falls back to General.
    let topicId: string | null;
    if (threadRootId) {
      topicId = threadRootTopicId;
    } else if (replaceMeta?.threadRootId) {
      topicId = replaceMeta.topicId;
    } else {
      const targetTopicId = data.topicId ?? replaceMeta?.topicId ?? null;
      try {
        topicId = await assertTopicWritable(conv.id, targetTopicId, {
          canModerate: false,
        }).catch((err: unknown) => {
          if (err instanceof HttpError && err.statusCode === 404)
            return assertTopicWritable(conv.id, null, { canModerate: false });
          throw err;
        });
      } catch (err) {
        if (err instanceof HttpError && err.statusCode === 403) {
          emitDone(data.requestId || `reply-skipped-${conv.id}`, "Тема закрыта");
          return reply.code(200).send({ ok: true, skipped: true });
        }
        throw err;
      }
    }

    if (data.replaceMessageId) {
      const updated = await applyVersionedReplyUpdate({
        conversationId: conv.id,
        replaceMessageId: data.replaceMessageId,
        content: data.content,
        aiMeta: data.aiMeta ?? null,
      });
      if (updated) {
        const [dto] = await hydrateMessages([updated], null, { includeThreadSummaries: false });
        getSocketServer()?.to(`conversation:${conv.id}`).emit("message:updated", dto!);
        emitDone(data.requestId || `reply-${updated.id}`, "Ответ обновлён");
        return reply.code(200).send({ ok: true, message: dto });
      }
    }

    let validReplyToId: string | null = null;
    if (data.replyToId) {
      const [ref] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.id, data.replyToId), eq(messages.conversationId, conv.id)))
        .limit(1);
      if (ref) validReplyToId = ref.id;
    }
    const inserted = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(messages)
        .values({
          conversationId: conv.id,
          senderId: null,
          senderName: data.senderName || "Плюшкин",
          senderRole: "ai_agent",
          type: data.type,
          content: data.content,
          aiMeta: data.aiMeta ?? null,
          replyToId: validReplyToId,
          threadRootId,
          topicId,
        })
        .returning();
      if (topicId && !threadRootId)
        await touchTopicLastMessage(topicId, row!.createdAt, row!.id, tx);
      return row!;
    });
    const [dto] = await hydrateMessages([inserted], null, { includeThreadSummaries: false });
    getSocketServer()?.to(`conversation:${conv.id}`).emit("message:new", dto!);
    emitDone(data.requestId || `reply-${inserted.id}`, "Ответ готов");
    if (threadRootId)
      fireAndForget(
        emitThreadSummaryUpdate(conv.id, threadRootId),
        app.log,
        "emitThreadSummaryUpdate",
      );
    else
      fireAndForget(
        markSenderReadAndNotifyNewMessage(conv.id, dto!),
        app.log,
        "markSenderReadAndNotifyNewMessage",
      );
    return reply.code(201).send({ ok: true, message: dto });
  });
}
