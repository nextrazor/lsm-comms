import { randomBytes } from "node:crypto";
import {
  type AgentChatMentionRecentMessageDTO,
  type AiMessageMetaDTO,
  buildRefinementPrompt,
  type ConversationAiProgressEventDTO,
  connectorChatMentionProgressSchema,
  connectorChatMentionReplySchema,
  PLUSHKIN_BOT_EMAIL,
  PLUSHKIN_CONTEXT_RESET_MARKER,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  parsePlushkinDirective,
  plushkinFeedbackSchema,
  plushkinRegenerateSchema,
  type SpeakerPrivilegeTier,
} from "@lsm/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  aiAgents,
  callSessions,
  conversationMembers,
  conversations,
  messages,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import {
  assertUuid,
  HttpError,
  parseBody,
  requireEmployee,
  requireUser,
  resolveAgentSecretAuth,
} from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { enqueueAndDispatchAgentWebhook } from "../services/ai-connector.js";
import {
  extractBearerToken,
  hashPassword,
  signConnectorToken,
  type UserTokenPayload,
  verifyAuthToken,
} from "../services/auth.js";
import { resolveSpeakerTierForMeeting } from "../services/meeting-security.js";
import { toPublicUser } from "../services/user-profile.js";
import { hydrateMessages } from "./conversations.js";
import { canAuthAccessMeetingTranscriptByConversation } from "./meetings.js";
import {
  assertConversationAccess,
  getSummary,
  markSenderReadAndNotifyNewMessage,
  notifyConversationMembers,
} from "./messenger.js";
import {
  applyVersionedReplyUpdate,
  clearActivePlushkinRequest,
  loadMeetingTranscriptContext,
  loadMessageAttachmentsForAi,
  maybeAutoTitlePlushkinThread,
  registerPlushkinExtraRoutes,
  trackActivePlushkinRequest,
} from "./plushkin-chat-extras.js";
import { maybeRememberFromPrompt } from "./plushkin-multimodal.js";

export const PLUSHKIN_MENTION_RE = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu;

let cachedBotUserId: string | null = null;

export async function ensurePlushkinBotUser(): Promise<typeof users.$inferSelect> {
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, PLUSHKIN_BOT_EMAIL))
    .limit(1);
  if (existing) {
    cachedBotUserId = existing.id;
    return existing;
  }
  const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
  const [inserted] = await db
    .insert(users)
    .values({
      email: PLUSHKIN_BOT_EMAIL,
      passwordHash,
      displayName: "Плюшкин",
      fullName: "Плюшкин — ИИ-ассистент",
      jobTitle: "ИИ-ассистент · Поиск · Код · Встречи",
      bio: "Личный и командный ИИ-ассистент LSM.Comms: быстрые ответы, глубокий анализ, веб-поиск, Jira, Confluence, календарь и сводки встреч.",
      statusEmoji: "✨",
      statusText: "Готов помочь · /help",
      role: "ai_agent",
      authProvider: "local",
    })
    .onConflictDoNothing({ target: users.email })
    .returning();
  if (inserted) {
    cachedBotUserId = inserted.id;
    return inserted;
  }
  const [winner] = await db
    .select()
    .from(users)
    .where(eq(users.email, PLUSHKIN_BOT_EMAIL))
    .limit(1);
  cachedBotUserId = winner!.id;
  return winner!;
}

export async function isPlushkinDmConversation(conv: {
  id: string;
  type: string;
  dmKey?: string | null;
}): Promise<boolean> {
  if (conv.type !== "dm") return false;
  if (!cachedBotUserId) {
    const bot = await ensurePlushkinBotUser().catch(() => null);
    if (!bot) return false;
  }
  if (conv.dmKey && cachedBotUserId && conv.dmKey.split(":").includes(cachedBotUserId)) {
    return true;
  }
  if (!cachedBotUserId) return false;
  const [member] = await db
    .select({ id: conversationMembers.id })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conv.id),
        eq(conversationMembers.userId, cachedBotUserId),
      ),
    )
    .limit(1);
  return Boolean(member);
}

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
    void maybeAutoTitlePlushkinThread(conversation, prompt, auth.sub).catch(() => {});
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

  const recentDesc = await db
    .select({
      id: messages.id,
      senderName: messages.senderName,
      senderRole: messages.senderRole,
      type: messages.type,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(eq(messages.conversationId, conversation.id), isNull(messages.deletedAt)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(24);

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

  app.post<{ Params: { id: string } }>(
    "/api/v1/plushkin/chat/:id/reset",
    async (request, reply) => {
      const auth = await requireEmployee(request, "Сброс контекста доступен только сотрудникам");
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const [inserted] = await db
        .insert(messages)
        .values({
          conversationId: convId,
          senderId: null,
          senderName: "Плюшкин",
          senderRole: "ai_agent",
          type: "system",
          content: PLUSHKIN_CONTEXT_RESET_MARKER,
        })
        .returning();
      const [dto] = await hydrateMessages([inserted!], auth.sub, { includeThreadSummaries: false });
      const io = getSocketServer();
      io?.to(`conversation:${convId}`).emit("message:new", dto!);
      io?.to(`conversation:${convId}`).emit("conversation:updated", { conversationId: convId });
      return reply.code(201).send({ ok: true, message: dto });
    },
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/ai-feedback",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const access = await assertConversationAccess(auth, convId, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(plushkinFeedbackSchema, request.body ?? {});
      const [existing] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, convId)))
        .limit(1);
      if (!existing || existing.deletedAt) throw new HttpError(404, "Сообщение не найдено");
      if (existing.senderRole !== "ai_agent" && existing.type !== "ai_summary") {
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

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/ai-regenerate",
    async (request) => {
      const auth = await requireEmployee(
        request,
        "Перегенерация ответа Плюшкина доступна только сотрудникам",
      );
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(plushkinRegenerateSchema, request.body ?? {});
      const [aiMsg] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, convId)))
        .limit(1);
      if (!aiMsg || aiMsg.deletedAt) throw new HttpError(404, "Сообщение не найдено");
      if (aiMsg.senderRole !== "ai_agent" && aiMsg.type !== "ai_summary") {
        throw new HttpError(400, "Перегенерация доступна только для ответов Плюшкина");
      }
      let sourceMsg = aiMsg;
      const sourceId = aiMsg.aiMeta?.promptMessageId ?? aiMsg.replyToId;
      if (sourceId) {
        const [found] = await db
          .select()
          .from(messages)
          .where(and(eq(messages.id, sourceId), eq(messages.conversationId, convId)))
          .limit(1);
        if (found) sourceMsg = found;
      }
      const basePrompt = aiMsg.aiMeta?.promptText || sourceMsg.content || aiMsg.content;
      const refined = data.refinement
        ? buildRefinementPrompt(data.refinement, basePrompt)
        : { prompt: basePrompt, mode: data.mode ?? aiMsg.aiMeta?.mode ?? "fast" };
      const requestId = await dispatchPlushkinChatTurn({
        auth,
        conversation: access.conversation,
        message: sourceMsg,
        aiMode: data.mode ?? refined.mode,
        refinement: data.refinement,
        overridePrompt: refined.prompt,
        replaceMessageId: aiMsg.id,
      });
      if (!requestId) throw new HttpError(503, "ИИ-агент Плюшкин недоступен");
      return { ok: true, requestId };
    },
  );

  app.post("/api/v1/connector/chat-mention/progress", async (request) => {
    const data = parseBody(connectorChatMentionProgressSchema, request.body ?? {});
    const bearer = extractBearerToken(request.headers.authorization);
    if (bearer) {
      const auth = await verifyAuthToken(bearer);
      if (
        auth?.kind !== "connector" ||
        auth.conversationId !== data.conversationId ||
        !auth.capabilities.includes("chat_write")
      ) {
        throw new HttpError(403, "Forbidden for this conversation");
      }
    } else {
      const agent = await resolveAgentSecretAuth(request);
      if (!agent?.capabilities.includes("chat_write")) {
        throw new HttpError(401, "Unauthorized connector");
      }
    }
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
    const bearer = extractBearerToken(request.headers.authorization);
    if (bearer) {
      const auth = await verifyAuthToken(bearer);
      if (
        auth?.kind !== "connector" ||
        auth.conversationId !== data.conversationId ||
        !auth.capabilities.includes("chat_write")
      ) {
        throw new HttpError(403, "Forbidden for this conversation");
      }
    } else {
      const agent = await resolveAgentSecretAuth(request);
      if (!agent?.capabilities.includes("chat_write")) {
        throw new HttpError(401, "Unauthorized connector");
      }
    }
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, data.conversationId))
      .limit(1);
    if (!conv) throw new HttpError(404, "Чат не найден");
    clearActivePlushkinRequest(conv.id, data.requestId);
    const nowIso = new Date().toISOString();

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
        emitConversationAiProgressInternal({
          conversationId: conv.id,
          requestId: data.requestId || `reply-${updated.id}`,
          stage: "done",
          mode: data.aiMeta?.mode ?? "fast",
          label: "Ответ обновлён",
          startedAt: nowIso,
          updatedAt: nowIso,
        });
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
    const [inserted] = await db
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
      })
      .returning();
    const [dto] = await hydrateMessages([inserted!], null, { includeThreadSummaries: false });
    getSocketServer()?.to(`conversation:${conv.id}`).emit("message:new", dto!);
    emitConversationAiProgressInternal({
      conversationId: conv.id,
      requestId: data.requestId || `reply-${inserted!.id}`,
      stage: "done",
      mode: data.aiMeta?.mode ?? "fast",
      label: "Ответ готов",
      startedAt: nowIso,
      updatedAt: nowIso,
    });
    void markSenderReadAndNotifyNewMessage(conv.id, dto!);
    return reply.code(201).send({ ok: true, message: dto });
  });
}
