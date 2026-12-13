import {
  type AgentChatMentionAttachmentDTO,
  type AiMessageMetaDTO,
  type ChatMessageDTO,
  type PlushkinUserPreferencesDTO,
  parsePlushkinDirective,
  plushkinPrivateAskSchema,
  plushkinThreadRenameSchema,
  plushkinUserPreferencesSchema,
} from "@lsm/shared";
import { LSM_SIGNATURE_HEADER, signWebhookPayload } from "@lsm/shared/crypto";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import {
  aiAgents,
  callSessions,
  conversationMembers,
  conversations,
  userAiPreferences,
} from "../db/schema.js";
import { env } from "../env.js";
import { assertUuid, HttpError, parseBody, requireEmployee, requireUser } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import { signConnectorToken } from "../services/auth.js";
import { readObjectBufferFromS3 } from "../services/s3.js";
import { canAuthAccessMeetingTranscriptByConversation } from "./meetings.js";
import { assertConversationAccess, getSummary } from "./messenger.js";
import { ensurePlushkinBotUser } from "./plushkin-chat.js";
import { loadMeetingTranscriptContext } from "./plushkin-chat-extras.js";
import { extractDocxText, extractPdfText } from "./plushkin-doc-parser.js";

export { extractDocxText, extractPdfText };

const TEXT_EXT_RE =
  /\.(txt|md|markdown|json|csv|tsv|ts|tsx|js|jsx|py|sql|yml|yaml|xml|html|css|sh|log|go|rs|java|c|cpp|h)$/i;

const PREFS_PREFIX = "plushkin_prefs:";
const DEFAULT_PREFS: PlushkinUserPreferencesDTO = {
  responseStyle: "balanced",
  customInstructions: "",
  memoryNotes: [],
};

const plushkinTtsRequestSchema = z.object({
  text: z.string().trim().min(1).max(2400),
});

export async function enrichAttachmentForAi(row: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
  s3Key: string;
}): Promise<AgentChatMentionAttachmentDTO> {
  const lowerName = row.fileName.toLowerCase();
  const isDocx =
    lowerName.endsWith(".docx") ||
    row.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const isPdf = lowerName.endsWith(".pdf") || row.mimeType === "application/pdf";
  const isTextLike =
    row.mimeType.startsWith("text/") ||
    row.mimeType === "application/json" ||
    row.mimeType === "application/xml" ||
    TEXT_EXT_RE.test(row.fileName);

  const kind: AgentChatMentionAttachmentDTO["kind"] =
    row.kind === "image"
      ? "image"
      : row.kind === "audio"
        ? "audio"
        : isTextLike || isDocx || isPdf
          ? "text"
          : "file";

  let textExcerpt: string | undefined;
  let imageDataUrl: string | undefined;
  let audioBase64: string | undefined;

  if (isTextLike && row.sizeBytes <= 512_000) {
    const buf = await readObjectBufferFromS3(row.s3Key, 24_576);
    if (buf) {
      const decoded = buf.toString("utf8").replace(/\0/g, "").trim();
      if (decoded) textExcerpt = decoded.slice(0, 12_000);
    }
  } else if ((isDocx || isPdf) && row.sizeBytes <= 4_000_000) {
    const buf = await readObjectBufferFromS3(row.s3Key, 4_000_000);
    if (buf) {
      const extracted = isDocx ? extractDocxText(buf) : extractPdfText(buf);
      if (extracted) textExcerpt = extracted;
    }
  } else if (kind === "image" && row.sizeBytes <= 1_500_000) {
    const buf = await readObjectBufferFromS3(row.s3Key, 1_500_000);
    if (buf) imageDataUrl = `data:${row.mimeType || "image/png"};base64,${buf.toString("base64")}`;
  } else if (kind === "audio" && row.sizeBytes <= 3_000_000) {
    const buf = await readObjectBufferFromS3(row.s3Key, 3_000_000);
    if (buf) audioBase64 = buf.toString("base64");
  }

  return {
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    kind,
    ...(textExcerpt ? { textExcerpt } : {}),
    ...(imageDataUrl ? { imageDataUrl } : {}),
    ...(audioBase64 ? { audioBase64 } : {}),
  };
}

function primaryPlushkinDmKey(userId: string, botId: string): string {
  return [userId, botId].sort().join(":");
}

function parseStoredPrefs(raw: string | null | undefined): PlushkinUserPreferencesDTO {
  if (!raw?.startsWith(PREFS_PREFIX)) return DEFAULT_PREFS;
  try {
    const parsed = plushkinUserPreferencesSchema.safeParse(
      JSON.parse(raw.slice(PREFS_PREFIX.length)),
    );
    return parsed.success
      ? {
          responseStyle: parsed.data.responseStyle,
          customInstructions: parsed.data.customInstructions,
          memoryNotes: parsed.data.memoryNotes ?? [],
        }
      : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

let prefsTableReady: Promise<void> | null = null;
function ensureUserAiPreferencesTable(): Promise<void> {
  if (!prefsTableReady) {
    prefsTableReady = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS user_ai_preferences (
          user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          response_style text NOT NULL DEFAULT 'balanced',
          custom_instructions text NOT NULL DEFAULT '',
          memory_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`,
      )
      .then(() => undefined)
      .catch((err) => {
        prefsTableReady = null;
        throw err;
      });
  }
  return prefsTableReady;
}

async function loadPlushkinUserPreferences(userId: string): Promise<PlushkinUserPreferencesDTO> {
  await ensureUserAiPreferencesTable();
  const [row] = await db
    .select({
      responseStyle: userAiPreferences.responseStyle,
      customInstructions: userAiPreferences.customInstructions,
      memoryNotes: userAiPreferences.memoryNotes,
    })
    .from(userAiPreferences)
    .where(eq(userAiPreferences.userId, userId))
    .limit(1);
  if (row) {
    return {
      responseStyle: row.responseStyle ?? "balanced",
      customInstructions: row.customInstructions ?? "",
      memoryNotes: Array.isArray(row.memoryNotes) ? row.memoryNotes : [],
    };
  }
  const bot = await ensurePlushkinBotUser();
  const [conv] = await db
    .select({ description: conversations.description })
    .from(conversations)
    .where(eq(conversations.dmKey, primaryPlushkinDmKey(userId, bot.id)))
    .limit(1);
  return parseStoredPrefs(conv?.description);
}

async function savePlushkinUserPreferences(
  userId: string,
  patch: Partial<PlushkinUserPreferencesDTO>,
): Promise<PlushkinUserPreferencesDTO> {
  await ensureUserAiPreferencesTable();
  const current = await loadPlushkinUserPreferences(userId);
  const merged: PlushkinUserPreferencesDTO = {
    responseStyle: patch.responseStyle ?? current.responseStyle,
    customInstructions: patch.customInstructions ?? current.customInstructions,
    memoryNotes: (patch.memoryNotes ?? current.memoryNotes ?? []).slice(0, 15),
  };
  await db
    .insert(userAiPreferences)
    .values({
      userId,
      responseStyle: merged.responseStyle,
      customInstructions: merged.customInstructions,
      memoryNotes: merged.memoryNotes ?? [],
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: userAiPreferences.userId,
      set: {
        responseStyle: merged.responseStyle,
        customInstructions: merged.customInstructions,
        memoryNotes: merged.memoryNotes ?? [],
        updatedAt: new Date(),
      },
    });
  return merged;
}

export async function maybeRememberFromPrompt(
  userId: string,
  rawPrompt: string,
): Promise<PlushkinUserPreferencesDTO> {
  const directive = parsePlushkinDirective(rawPrompt);
  if (directive.command === "/remember" && directive.cleanedPrompt.trim().length > 0) {
    const note = directive.cleanedPrompt.trim().slice(0, 200);
    const cur = await loadPlushkinUserPreferences(userId);
    const existing = cur.memoryNotes ?? [];
    if (!existing.includes(note)) {
      return savePlushkinUserPreferences(userId, {
        memoryNotes: [note, ...existing].slice(0, 15),
      });
    }
    return cur;
  }
  return loadPlushkinUserPreferences(userId);
}

export function registerPlushkinThreadAndPrivateRoutes(app: FastifyInstance): void {
  app.get("/api/v1/plushkin/preferences", async (request) => {
    const auth = await requireEmployee(request, "Настройки Плюшкина недоступны гостям");
    const preferences = await loadPlushkinUserPreferences(auth.sub);
    return { preferences };
  });

  app.patch("/api/v1/plushkin/preferences", async (request) => {
    const auth = await requireEmployee(request, "Настройки Плюшкина недоступны гостям");
    const body = parseBody(plushkinUserPreferencesSchema.partial(), request.body ?? {});
    const preferences = await savePlushkinUserPreferences(auth.sub, body);
    return { ok: true, preferences };
  });

  app.post("/api/v1/plushkin/tts", async (request) => {
    await requireEmployee(request, "Озвучка недоступна гостям");
    const body = parseBody(plushkinTtsRequestSchema, request.body ?? {});
    const [agent] = await db
      .select({ webhookUrl: aiAgents.webhookUrl, webhookSecret: aiAgents.webhookSecret })
      .from(aiAgents)
      .where(and(eq(aiAgents.slug, "plushkin"), eq(aiAgents.enabled, true)))
      .limit(1);
    if (!agent) throw new HttpError(503, "Ассистент Плюшкин недоступен");

    const base = agent.webhookUrl.replace(/\/v1\/lsm-hook\/?$/, "").replace(/\/+$/, "");
    const resp = await fetch(`${base}/v1/internal/tts`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-lsm-agent-secret": agent.webhookSecret,
      },
      body: JSON.stringify({ text: body.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) throw new HttpError(502, "Не удалось синтезировать речь Плюшкина");
    const data = (await resp.json()) as {
      audioBase64?: string;
      audioMimeType?: string;
      ttsEngine?: string;
    };
    if (!data.audioBase64) throw new HttpError(502, "Пустой аудиоответ TTS");
    return {
      audioBase64: data.audioBase64,
      mimeType: data.audioMimeType || "audio/wav",
      engine: data.ttsEngine,
    };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/plushkin/threads/:id", async (request) => {
    const auth = await requireEmployee(request, "Переименование диалога недоступно гостям");
    const convId = assertUuid(request.params.id, 404, "Диалог не найден");
    const access = await assertConversationAccess(auth, convId, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const body = parseBody(plushkinThreadRenameSchema, request.body ?? {});
    const bot = await ensurePlushkinBotUser();
    const [botMember] = await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(
        and(eq(conversationMembers.conversationId, convId), eq(conversationMembers.userId, bot.id)),
      )
      .limit(1);
    if (!botMember)
      throw new HttpError(400, "Переименование доступно только для диалогов Плюшкина");

    await db.update(conversations).set({ title: body.title }).where(eq(conversations.id, convId));
    const summary = await getSummary(convId, auth.sub);
    getSocketServer()?.to(`user:${auth.sub}`).emit("conversation:updated", {
      conversationId: convId,
    });
    return { ok: true, conversation: summary };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/plushkin/threads/:id", async (request) => {
    const auth = await requireEmployee(request, "Удаление диалога недоступно гостям");
    const convId = assertUuid(request.params.id, 404, "Диалог не найден");
    const access = await assertConversationAccess(auth, convId, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);
    if (!access.conversation.dmKey?.startsWith("plushkin:")) {
      throw new HttpError(400, "Основной закреплённый диалог с Плюшкиным нельзя удалить");
    }
    await db.delete(conversations).where(eq(conversations.id, convId));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/plushkin/ask-private",
    async (request) => {
      const auth = await requireUser(request);
      const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
      const body = parseBody(plushkinPrivateAskSchema, request.body ?? {});
      const [mtg] = await db
        .select({
          id: callSessions.id,
          title: callSessions.title,
          conversationId: callSessions.conversationId,
        })
        .from(callSessions)
        .where(and(eq(callSessions.id, meetingId), eq(callSessions.kind, "meeting")))
        .limit(1);
      if (!mtg?.conversationId) throw new HttpError(404, "Встреча не найдена");
      const canReadTranscript = await canAuthAccessMeetingTranscriptByConversation(
        auth,
        mtg.conversationId,
      );
      if (!canReadTranscript) {
        throw new HttpError(403, "Приватные вопросы по транскрипту недоступны");
      }

      const transcriptMsgs = await loadMeetingTranscriptContext(mtg.id);
      const directive = parsePlushkinDirective(body.prompt);
      const mode = directive.modeOverride ?? body.mode ?? "fast";
      const prefs =
        auth.role !== "guest" ? await loadPlushkinUserPreferences(auth.sub) : DEFAULT_PREFS;

      const [agent] = await db
        .select({
          id: aiAgents.id,
          displayName: aiAgents.displayName,
          capabilities: aiAgents.capabilities,
          webhookUrl: aiAgents.webhookUrl,
          webhookSecret: aiAgents.webhookSecret,
        })
        .from(aiAgents)
        .where(and(eq(aiAgents.slug, "plushkin"), eq(aiAgents.enabled, true)))
        .limit(1);
      if (!agent) throw new HttpError(503, "Ассистент Плюшкин недоступен");

      const bearerToken = await signConnectorToken({
        sessionId: `private-ask:${mtg.id}:${Date.now()}`,
        agentId: agent.id,
        agentName: agent.displayName,
        conversationId: mtg.conversationId,
        capabilities: agent.capabilities,
        scope: "chat_mention",
        ttl: "5m",
      });

      const url = `${agent.webhookUrl.replace(/\/+$/, "")}/chat/private-ask`;
      const rawBody = JSON.stringify({
        meetingId: mtg.id,
        meetingTitle: mtg.title || "Встреча",
        conversationId: mtg.conversationId,
        prompt: body.prompt,
        mode,
        requesterUserId: auth.sub,
        requesterName: auth.displayName,
        requesterRole: auth.role,
        customInstructions: prefs.customInstructions || undefined,
        responseStyle: prefs.responseStyle,
        memoryNotes: prefs.memoryNotes?.length ? prefs.memoryNotes : undefined,
        history: body.history?.length ? body.history : undefined,
        recentMessages: transcriptMsgs,
        api: { baseUrl: `${env.API_PUBLIC_URL.replace(/\/+$/, "")}/api/v1/connector`, bearerToken },
      });
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [LSM_SIGNATURE_HEADER]: signWebhookPayload(rawBody, agent.webhookSecret),
        },
        body: rawBody,
        signal: AbortSignal.timeout(35_000),
      });
      if (!resp.ok) {
        throw new HttpError(502, "Не удалось получить приватный ответ Плюшкина");
      }
      const data = (await resp.json()) as { answer: string; aiMeta: AiMessageMetaDTO };
      return {
        ok: true,
        answer: data.answer,
        aiMeta: data.aiMeta,
        createdAt: new Date().toISOString(),
      };
    },
  );
}

export const NON_SECONDARY_PLUSHKIN_DM_SQL = sql`(${conversations.dmKey} IS NULL OR ${conversations.dmKey} NOT LIKE 'plushkin:%')`;

export function formatMsgPreview(msg: ChatMessageDTO): string {
  if (msg.type === "sticker") return "Стикер";
  if (msg.type === "gif") return "GIF";
  if (msg.type === "voice") return "Голосовое сообщение";
  if (msg.type === "poll")
    return (
      msg.poll?.question
        ? `Опрос: ${msg.poll.question}`
        : msg.content?.trim()
          ? `Опрос: ${msg.content.trim()}`
          : "Опрос"
    ).slice(0, 140);
  if (msg.type === "media" || msg.type === "file")
    return msg.content?.trim() ? msg.content.slice(0, 120) : "Файл";
  return (msg.content || "").slice(0, 140);
}

export function resolveSummaryTitle(
  type: "dm" | "group" | "channel" | "meeting",
  rawTitle: string | null,
  peer: { role: string; displayName: string } | null,
  fallback: string,
): string {
  if (type !== "dm") return rawTitle || fallback;
  if (peer?.role === "ai_agent") return rawTitle || peer.displayName;
  return peer?.displayName || rawTitle || "Личный чат";
}
