import { randomBytes } from "node:crypto";
import {
  type AgentChatMentionAttachmentDTO,
  type AgentChatMentionRecentMessageDTO,
  type AiMessageMetaDTO,
  type AiMessageVersionDTO,
  type ConversationAiProgressEventDTO,
  plushkinCreateThreadSchema,
  plushkinEditResendSchema,
  plushkinStopSchema,
  plushkinVersionSwitchSchema,
  stripMarkdownForPreview,
} from "@lsm/shared";
import { LSM_SIGNATURE_HEADER, signWebhookPayload } from "@lsm/shared/crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  aiAgents,
  attachments,
  conversationMembers,
  conversations,
  meetingTranscriptSegments,
  messages,
} from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireEmployee } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import type { UserTokenPayload } from "../services/auth.js";
import { toPublicUser } from "../services/user-profile.js";
import { hydrateMessages } from "./conversations.js";
import { assertConversationAccess, getSummary } from "./messenger.js";
import {
  dispatchPlushkinChatTurn,
  emitConversationAiProgressInternal,
  ensurePlushkinBotUser,
  isPlushkinDmConversation,
} from "./plushkin-chat.js";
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

function toVersionSnapshot(
  content: string,
  meta: AiMessageMetaDTO | null | undefined,
  createdAt: string,
): AiMessageVersionDTO {
  return {
    content,
    mode: meta?.mode ?? "fast",
    thinking: meta?.thinking ?? null,
    steps: meta?.steps,
    sources: meta?.sources,
    followUps: meta?.followUps,
    latencyMs: meta?.latencyMs,
    modelUsed: meta?.modelUsed,
    providerUsed: meta?.providerUsed,
    command: meta?.command ?? null,
    createdAt,
  };
}

export async function applyVersionedReplyUpdate(p: {
  conversationId: string;
  replaceMessageId: string;
  content: string;
  aiMeta: AiMessageMetaDTO | null | undefined;
}): Promise<typeof messages.$inferSelect | null> {
  const [existing] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.id, p.replaceMessageId),
        eq(messages.conversationId, p.conversationId),
        eq(messages.senderRole, "ai_agent"),
        isNull(messages.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) return null;

  const prevMeta = (existing.aiMeta ?? null) as AiMessageMetaDTO | null;
  const existingVersions = Array.isArray(prevMeta?.versions) ? [...prevMeta.versions] : [];
  if (existingVersions.length === 0) {
    existingVersions.push(
      toVersionSnapshot(existing.content, prevMeta, existing.createdAt.toISOString()),
    );
  }
  const nowIso = new Date().toISOString();
  const newSnap = toVersionSnapshot(p.content, p.aiMeta, nowIso);
  const nextVersions = [...existingVersions, newSnap].slice(-10);
  const activeVersionIndex = nextVersions.length - 1;
  const mergedMeta: AiMessageMetaDTO = {
    ...(p.aiMeta ?? { mode: "fast" }),
    promptText: p.aiMeta?.promptText ?? prevMeta?.promptText,
    promptMessageId: p.aiMeta?.promptMessageId ?? prevMeta?.promptMessageId,
    feedback: null,
    versions: nextVersions,
    activeVersionIndex,
  };

  const [updated] = await db
    .update(messages)
    .set({
      content: p.content,
      aiMeta: mergedMeta,
      editedAt: new Date(),
    })
    .where(eq(messages.id, existing.id))
    .returning();
  return updated ?? null;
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

    const threads = (await Promise.all(rows.map((r) => getSummary(r.id, auth.sub)))).sort(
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
    const access = await assertConversationAccess(auth, convId, "read");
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
      void fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [LSM_SIGNATURE_HEADER]: signWebhookPayload(rawBody, webhookTarget.webhookSecret),
        },
        body: rawBody,
        signal: AbortSignal.timeout(4000),
      }).catch(() => {});
    }
    return { ok: true };
  });

  app.patch<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/ai-version",
    async (request) => {
      const auth = await requireEmployee(request, "Переключение версий недоступно гостям");
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const access = await assertConversationAccess(auth, convId, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const body = parseBody(plushkinVersionSwitchSchema, request.body ?? {});
      const [msg] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, msgId),
            eq(messages.conversationId, convId),
            eq(messages.senderRole, "ai_agent"),
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      if (!msg) throw new HttpError(404, "Ответ Плюшкина не найден");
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
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conv.id),
            eq(messages.senderRole, "ai_agent"),
            gt(messages.createdAt, userMsg.createdAt),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(messages.createdAt)
        .limit(1);

      const requestId = await dispatchPlushkinChatTurn({
        auth,
        conversation: conv,
        message: updatedUserMsg!,
        aiMode: body.aiMode,
        overridePrompt: body.content,
        isDirectBotChat: isDirect,
        replaceMessageId: pairedAi?.id ?? null,
      });
      if (!requestId) throw new HttpError(503, "Ассистент Плюшкин сейчас недоступен");
      return { ok: true, message: userDto!, requestId };
    },
  );
}
