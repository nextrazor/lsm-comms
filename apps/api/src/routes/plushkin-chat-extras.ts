import { randomBytes } from "node:crypto";
import {
  type AgentChatMentionAttachmentDTO,
  type AgentChatMentionRecentMessageDTO,
  type AiMessageMetaDTO,
  buildRefinementPrompt,
  type ConversationAiProgressEventDTO,
  plushkinCreateThreadSchema,
  plushkinEditResendSchema,
  plushkinRegenerateSchema,
  plushkinStopSchema,
  plushkinVersionSwitchSchema,
  stripMarkdownForPreview,
} from "@lsm/shared";
import { LSM_SIGNATURE_HEADER, signWebhookPayload } from "@lsm/shared/crypto";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  aiAgents,
  attachments,
  conversationMembers,
  conversations,
  conversationTopics,
  meetingTranscriptSegments,
  messages,
} from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireEmployee } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import type { UserTokenPayload } from "../services/auth.js";
import { assertTopicWritable, canModerateTopics } from "../services/chat-topics.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { buildConversationSummariesBatch, getSummary } from "../services/conversation-summary.js";
import { hydrateMessages } from "../services/message-hydration.js";
import {
  ensurePlushkinBotUser,
  getPlushkinUserId,
  isPlushkinDmConversation,
  isPlushkinOwnedMessage,
} from "../services/plushkin-bot.js";
import { pinnedOutboundRequest } from "../services/url-guard.js";
import { toPublicUser } from "../services/user-profile.js";
import { dispatchPlushkinChatTurn, emitConversationAiProgressInternal } from "./plushkin-chat.js";
import {
  enrichAttachmentForAi,
  registerPlushkinThreadAndPrivateRoutes,
} from "./plushkin-multimodal.js";

interface ActiveAiRequestEntry {
  requestId: string;
  conversationId: string;
  webhookBaseUrl: string;
  webhookSecret: string;
  startedAt: number;
}

const activeRequestsByConv = new Map<string, ActiveAiRequestEntry>();

export function trackActivePlushkinRequest(entry: Omit<ActiveAiRequestEntry, "startedAt">): void {
  activeRequestsByConv.set(entry.conversationId, { ...entry, startedAt: Date.now() });
}

export function clearActivePlushkinRequest(conversationId: string, requestId?: string): void {
  const cur = activeRequestsByConv.get(conversationId);
  if (!cur) return;
  if (!requestId || cur.requestId === requestId) activeRequestsByConv.delete(conversationId);
}

/**
 * Loads up to 24 recent visible messages for Plushkin context.
 * In forum groups (`topicsEnabled && topicId`), scopes strictly to the active topic
 * (for General, includes legacy root messages with `topic_id IS NULL`) so topics never mix.
 */
export async function loadRecentMessagesForPlushkin(
  conversation: Pick<typeof conversations.$inferSelect, "id" | "topicsEnabled">,
  topicId: string | null | undefined,
) {
  const conds = [eq(messages.conversationId, conversation.id), isNull(messages.deletedAt)];
  if (conversation.topicsEnabled && topicId) {
    const [topic] = await db
      .select({ id: conversationTopics.id, isGeneral: conversationTopics.isGeneral })
      .from(conversationTopics)
      .where(
        and(
          eq(conversationTopics.id, topicId),
          eq(conversationTopics.conversationId, conversation.id),
        ),
      )
      .limit(1);
    conds.push(isNull(messages.threadRootId));
    conds.push(
      topic?.isGeneral
        ? or(eq(messages.topicId, topicId), isNull(messages.topicId))!
        : eq(messages.topicId, topicId),
    );
  }
  return db
    .select({
      id: messages.id,
      senderName: messages.senderName,
      senderRole: messages.senderRole,
      type: messages.type,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(...conds))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(24);
}

export async function loadMeetingTranscriptContext(
  callSessionId: string,
): Promise<AgentChatMentionRecentMessageDTO[]> {
  const segsDesc = await db
    .select({
      id: meetingTranscriptSegments.id,
      speakerName: meetingTranscriptSegments.speakerName,
      text: meetingTranscriptSegments.text,
      startedAt: meetingTranscriptSegments.startedAt,
    })
    .from(meetingTranscriptSegments)
    .where(
      and(
        eq(meetingTranscriptSegments.callSessionId, callSessionId),
        eq(meetingTranscriptSegments.isFinal, true),
      ),
    )
    .orderBy(desc(meetingTranscriptSegments.startedAt))
    .limit(30);

  return segsDesc
    .reverse()
    .filter((s) => s.text.trim().length > 0)
    .map((s) => ({
      id: `tr:${s.id}`,
      senderName: `${s.speakerName} (транскрипт)`,
      senderRole: "employee" as const,
      type: "text" as const,
      content: s.text.trim(),
      createdAt: s.startedAt.toISOString(),
    }));
}

export async function loadMessageAttachmentsForAi(
  messageId: string,
): Promise<AgentChatMentionAttachmentDTO[]> {
  const rows = await db
    .select({
      fileName: attachments.fileName,
      mimeType: attachments.mimeType,
      sizeBytes: attachments.sizeBytes,
      kind: attachments.kind,
      s3Key: attachments.s3Key,
    })
    .from(attachments)
    .where(eq(attachments.messageId, messageId))
    .limit(6);

  const out: AgentChatMentionAttachmentDTO[] = [];
  for (const row of rows) {
    out.push(await enrichAttachmentForAi(row));
  }
  return out;
}

export async function maybeAutoTitlePlushkinThread(
  conversation: typeof conversations.$inferSelect,
  promptText: string,
  userId?: string,
): Promise<void> {
  if (conversation.type !== "dm") return;
  const curTitle = (conversation.title ?? "").trim();
  const isDefaultTitle =
    !curTitle || curTitle === "Новый диалог" || curTitle === "Новый чат с Плюшкиным";
  if (!isDefaultTitle) return;
  const cleaned = stripMarkdownForPreview(promptText)
    .replace(/^\/[\p{L}\p{N}_-]+\s*/u, "")
    .trim();
  if (cleaned.length < 3) return;
  const nextTitle = cleaned.length > 52 ? `${cleaned.slice(0, 51).trimEnd()}…` : cleaned;
  await db
    .update(conversations)
    .set({ title: nextTitle })
    .where(eq(conversations.id, conversation.id));
  if (userId) {
    getSocketServer()?.to(`user:${userId}`).emit("conversation:updated", {
      conversationId: conversation.id,
    });
  }
}

export async function maybeDispatchPlushkinForAttachmentMessage(p: {
  auth: UserTokenPayload | { kind: string };
  conversationId: string;
  message: typeof messages.$inferSelect;
  isVoice: boolean;
}): Promise<void> {
  if (p.auth.kind !== "user") return;
  const userAuth = p.auth as UserTokenPayload;
  if (userAuth.role === "guest") return;
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, p.conversationId))
    .limit(1);
  if (!conv) return;
  const isDirect = await isPlushkinDmConversation(conv);
  if (!isDirect) return;
  const fallbackPrompt = p.isVoice
    ? "Пользователь отправил голосовое сообщение. Разбери его и помоги по контексту."
    : p.message.content.trim() ||
      "Проанализируй прикреплённые файлы и дай структурированную выжимку.";
  void dispatchPlushkinChatTurn({
    auth: userAuth,
    conversation: conv,
    message: p.message,
    overridePrompt: fallbackPrompt,
    isDirectBotChat: true,
  });
}

export function registerPlushkinExtraRoutes(app: FastifyInstance): void {
  registerPlushkinThreadAndPrivateRoutes(app);
  app.get("/api/v1/plushkin/threads", async (request) => {
    const auth = await requireEmployee(
      request,
      "История диалогов с Плюшкиным доступна только сотрудникам",
    );
    const bot = await ensurePlushkinBotUser();
    const rows = await db
      .select({ id: conversations.id, createdAt: conversations.createdAt })
      .from(conversations)
      .innerJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversations.id),
          eq(conversationMembers.userId, auth.sub),
        ),
      )
      .where(
        and(
          eq(conversations.type, "dm"),
          sql`EXISTS (
            SELECT 1 FROM conversation_members cm_bot
            WHERE cm_bot.conversation_id = ${conversations.id}
              AND cm_bot.user_id = ${bot.id}
          )`,
        ),
      )
      .orderBy(desc(conversations.createdAt))
      .limit(40);

    const threads = (
      await buildConversationSummariesBatch(
        rows.map((r) => r.id),
        auth.sub,
      )
    ).sort(
      (a, b) =>
        Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
        Date.parse(a.lastMessage?.createdAt ?? a.createdAt),
    );
    return { threads, botUser: toPublicUser(bot) };
  });

  app.post("/api/v1/plushkin/threads", async (request, reply) => {
    const auth = await requireEmployee(
      request,
      "Создание диалогов с Плюшкиным доступно только сотрудникам",
    );
    const body = parseBody(plushkinCreateThreadSchema, request.body ?? {});
    const bot = await ensurePlushkinBotUser();
    const threadKey = `plushkin:${auth.sub}:${randomBytes(6).toString("hex")}`;
    const createdId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(conversations)
        .values({
          type: "dm",
          title: body.title || "Новый диалог",
          dmKey: threadKey,
          isExternalAllowed: false,
          createdById: auth.sub,
        })
        .returning();
      await tx.insert(conversationMembers).values([
        { conversationId: created!.id, userId: auth.sub, role: "member", isPinned: false },
        { conversationId: created!.id, userId: bot.id, role: "member" },
      ]);
      return created!.id;
    });
    const summary = await getSummary(createdId, auth.sub);
    return reply.code(201).send({ conversation: summary, botUser: toPublicUser(bot) });
  });

  app.post<{ Params: { id: string } }>("/api/v1/plushkin/chat/:id/stop", async (request) => {
    const auth = await requireEmployee(request, "Остановка генерации недоступна гостям");
    const convId = assertUuid(request.params.id, 404, "Чат не найден");
    const access = await assertConversationAccess(auth, convId, "post");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const body = parseBody(plushkinStopSchema, request.body ?? {});
    const entry = activeRequestsByConv.get(convId);
    const targetRequestId = body.requestId || entry?.requestId || `stop-${Date.now()}`;
    clearActivePlushkinRequest(convId, body.requestId);

    const nowIso = new Date().toISOString();
    const donePayload: ConversationAiProgressEventDTO = {
      conversationId: convId,
      requestId: targetRequestId,
      stage: "done",
      mode: "fast",
      label: "Генерация остановлена",
      startedAt: nowIso,
      updatedAt: nowIso,
    };
    emitConversationAiProgressInternal(donePayload);

    const webhookTarget =
      entry ??
      (await db
        .select({ webhookBaseUrl: aiAgents.webhookUrl, webhookSecret: aiAgents.webhookSecret })
        .from(aiAgents)
        .where(and(eq(aiAgents.slug, "plushkin"), eq(aiAgents.enabled, true)))
        .limit(1)
        .then((r) => r[0] ?? null));
    if (webhookTarget) {
      const url = `${webhookTarget.webhookBaseUrl.replace(/\/+$/, "")}/chat/stop`;
      const rawBody = JSON.stringify({ conversationId: convId, requestId: targetRequestId });
      void pinnedOutboundRequest(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [LSM_SIGNATURE_HEADER]: signWebhookPayload(rawBody, webhookTarget.webhookSecret),
        },
        body: rawBody,
        requireHttps: false,
        allowPrivateNetwork: true,
        timeoutMs: 5000,
        maxRedirects: 0,
        maxBytes: 16384,
      }).catch(() => {});
    }
    return { ok: true };
  });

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
      if (!isPlushkinOwnedMessage(aiMsg, await getPlushkinUserId()))
        throw new HttpError(400, "Перегенерация доступна только для ответов Плюшкина");
      if (!aiMsg.threadRootId) {
        await assertTopicWritable(convId, aiMsg.topicId, {
          canModerate: canModerateTopics(auth, access.memberRole),
        });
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

  app.patch<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/ai-version",
    async (request) => {
      const auth = await requireEmployee(request, "Переключение версий недоступно гостям");
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const body = parseBody(plushkinVersionSwitchSchema, request.body ?? {});
      const [msg] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, msgId),
            eq(messages.conversationId, convId),
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      if (!msg) throw new HttpError(404, "Ответ Плюшкина не найден");
      if (!isPlushkinOwnedMessage(msg, await getPlushkinUserId()))
        throw new HttpError(400, "Переключение версий доступно только для ответов Плюшкина");
      const meta = (msg.aiMeta ?? null) as AiMessageMetaDTO | null;
      const versions = meta?.versions ?? [];
      const target = versions[body.versionIndex];
      if (!target) throw new HttpError(400, "Версия ответа не найдена");

      const nextMeta: AiMessageMetaDTO = {
        ...meta,
        mode: target.mode,
        thinking: target.thinking ?? null,
        steps: target.steps,
        sources: target.sources,
        followUps: target.followUps,
        latencyMs: target.latencyMs,
        modelUsed: target.modelUsed,
        providerUsed: target.providerUsed,
        command: target.command ?? null,
        versions,
        activeVersionIndex: body.versionIndex,
      };
      const [updated] = await db
        .update(messages)
        .set({ content: target.content, aiMeta: nextMeta })
        .where(eq(messages.id, msg.id))
        .returning();
      const [dto] = await hydrateMessages([updated!], auth.sub, { includeThreadSummaries: false });
      getSocketServer()?.to(`conversation:${convId}`).emit("message:updated", dto!);
      return { ok: true, message: dto! };
    },
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/ai-edit-resend",
    async (request) => {
      const auth = await requireEmployee(request, "Редактирование запроса недоступно гостям");
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const body = parseBody(plushkinEditResendSchema, request.body ?? {});
      const conv = access.conversation;
      const isDirect = await isPlushkinDmConversation(conv);

      const [userMsg] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, msgId),
            eq(messages.conversationId, conv.id),
            eq(messages.senderId, auth.sub),
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      if (!userMsg) throw new HttpError(404, "Сообщение не найдено");
      if (!userMsg.threadRootId) {
        await assertTopicWritable(conv.id, userMsg.topicId, {
          canModerate: canModerateTopics(auth, access.memberRole),
        });
      }

      const [updatedUserMsg] = await db
        .update(messages)
        .set({ content: body.content, editedAt: new Date() })
        .where(eq(messages.id, userMsg.id))
        .returning();
      const [userDto] = await hydrateMessages([updatedUserMsg!], auth.sub, {
        includeThreadSummaries: false,
      });
      getSocketServer()?.to(`conversation:${conv.id}`).emit("message:updated", userDto!);

      const [pairedAi] = await db
        .select({
          id: messages.id,
          type: messages.type,
          senderRole: messages.senderRole,
          senderId: messages.senderId,
          aiMeta: messages.aiMeta,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conv.id),
            eq(messages.senderRole, "ai_agent"),
            userMsg.topicId ? eq(messages.topicId, userMsg.topicId) : isNull(messages.topicId),
            gt(messages.createdAt, userMsg.createdAt),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(messages.createdAt)
        .limit(1);
      const replaceMessageId =
        pairedAi && isPlushkinOwnedMessage(pairedAi, await getPlushkinUserId())
          ? pairedAi.id
          : null;

      const requestId = await dispatchPlushkinChatTurn({
        auth,
        conversation: conv,
        message: updatedUserMsg!,
        aiMode: body.aiMode,
        overridePrompt: body.content,
        isDirectBotChat: isDirect,
        replaceMessageId,
      });
      if (!requestId) throw new HttpError(503, "Ассистент Плюшкин сейчас недоступен");
      return { ok: true, message: userDto!, requestId };
    },
  );
}
