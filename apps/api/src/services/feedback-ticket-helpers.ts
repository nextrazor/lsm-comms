import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  type AttachmentKind,
  type ChatMessageDTO,
  FEEDBACK_STATUS_META,
  FEEDBACK_TERMINAL_REACTION_EMOJIS,
  type FeedbackMetadataDTO,
  type FeedbackProduct,
  type FeedbackTicketCategory,
  type FeedbackTicketStatus,
  type FeedbackTriageResultDTO,
  PROVIDER_SEVERITY_LABELS,
  type ProviderIncidentDTO,
} from "@lsm/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { attachments, feedbackBots, messages, reactions } from "../db/schema.js";
import { HttpError, sanitizeS3FileName } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import type { ChatBotRow } from "./chat-bot-registry.js";
import { emitThreadSummaryUpdate, stripMessageViewerState } from "./conversation-messages.js";
import { markSenderReadAndNotifyNewMessage } from "./message-events.js";
import { hydrateMessages } from "./message-hydration.js";
import {
  adjustGlobalStorageUsageCache,
  assertUploadQuotaInTx,
  getSystemSettings,
} from "./quotas.js";
import { uploadObjectToS3 } from "./s3.js";

const MAX_CONTENT_LEN = 8_000;
const SAFE_IMAGES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const SAFE_AUDIO = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/aac",
  "audio/x-m4a",
  "audio/mp3",
]);

function sanitizeDisplayName(raw: string): string {
  return (
    path
      .basename(raw || "file")
      .replace(/[\x00-\x1f\x7f]/g, "")
      .trim() || "file"
  );
}

function detectKind(mimeType: string): AttachmentKind {
  const norm = mimeType.split(";")[0]!.trim().toLowerCase();
  if (SAFE_AUDIO.has(norm)) return "audio";
  if (SAFE_IMAGES.has(norm)) return "image";
  if (norm === "video/mp4" || norm === "video/webm" || norm === "video/quicktime") return "video";
  return "file";
}

export interface FeedbackUploadFile {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ClonedAttachmentSpec {
  s3Key: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  durationSec?: number | null;
  waveform?: number[] | null;
}

function formatTicketCode(prefix: string, seq: number): string {
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

function formatStatusLine(status: FeedbackTicketStatus): string {
  const meta = FEEDBACK_STATUS_META[status];
  return `Статус: ${meta.emoji} **${meta.label}**`;
}

export function formatChannelTicketPost(p: {
  ticketCode: string;
  product: FeedbackProduct;
  status: FeedbackTicketStatus;
  source: "bot_dm" | "api";
  authorName: string;
  authorEmail?: string | null;
  authorLogin?: string | null;
  title?: string | null;
  category?: FeedbackTicketCategory | null;
  content: string;
  metadata?: FeedbackMetadataDTO | null;
  triage?: FeedbackTriageResultDTO | null;
}): string {
  const productLabel = p.product === "lsm_ai" ? "LSM.AI" : "LSM.Comms";
  const sourceLabel = p.source === "api" ? `API (${productLabel})` : "Бот в Comms";
  const authorBits = [p.authorName];
  if (p.authorLogin) authorBits.push(`@${p.authorLogin}`);
  if (p.authorEmail) authorBits.push(p.authorEmail);

  const lines: string[] = [
    `### [${p.ticketCode}] ${p.title?.trim() || `Обращение · ${productLabel}`}`,
    formatStatusLine(p.status),
    `Автор: **${authorBits.join(" · ")}** · Источник: ${sourceLabel}${p.category ? ` · Категория: \`${p.category}\`` : ""}`,
  ];

  if (p.metadata) {
    const metaPairs: string[] = [];
    if (p.metadata.appVersion) metaPairs.push(`версия \`${p.metadata.appVersion}\``);
    if (p.metadata.os) metaPairs.push(`ОС \`${p.metadata.os}\``);
    if (p.metadata.provider) metaPairs.push(`провайдер \`${p.metadata.provider}\``);
    if (p.metadata.model) metaPairs.push(`модель \`${p.metadata.model}\``);
    if (p.metadata.mode) metaPairs.push(`режим \`${p.metadata.mode}\``);
    if (p.metadata.errorCode) metaPairs.push(`код \`${p.metadata.errorCode}\``);
    if (metaPairs.length > 0) lines.push(`Контекст: ${metaPairs.join(" · ")}`);
  }

  if (p.triage?.isProviderIssue) {
    const incNote = p.triage.matchedIncident
      ? `${p.triage.matchedIncident.providerName} — ${p.triage.matchedIncident.title}`
      : (p.triage.detectedProvider ?? "внешний провайдер");
    lines.push(`> ⚠️ **Первая линия (L1):** вероятная проблема на стороне провайдера (${incNote})`);
  }

  lines.push("", p.content.trim());

  if (p.metadata?.errorText) {
    lines.push("", "**Ошибка:**", `\`\`\`\n${p.metadata.errorText.slice(0, 1200)}\n\`\`\``);
  }
  if (p.metadata?.diagnostics) {
    lines.push("", "**Диагностика:**", `\`\`\`\n${p.metadata.diagnostics.slice(0, 1500)}\n\`\`\``);
  }

  lines.push(
    "",
    "_Реакции: 👀 в работе · ✅ выполнено · ❌ отклонено · ❓ уточнить · ⚠️ провайдер · Комментарии уходят автору (`/internal` — скрыто)_",
  );
  return lines.join("\n").slice(0, MAX_CONTENT_LEN);
}

export async function postFeedbackMessage(p: {
  bot: Pick<ChatBotRow, "userId" | "displayName">;
  conversationId: string;
  content: string;
  replyToId?: string | null;
  threadRootId?: string | null;
  attachmentsList?: readonly ClonedAttachmentSpec[];
}): Promise<ChatMessageDTO> {
  const attList = p.attachmentsList ?? [];
  const inserted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId: p.conversationId,
        senderId: p.bot.userId,
        senderName: p.bot.displayName,
        senderRole: "ai_agent",
        type: "text",
        content: p.content.slice(0, MAX_CONTENT_LEN),
        replyToId: p.replyToId ?? null,
        threadRootId: p.threadRootId ?? null,
      })
      .returning();
    if (attList.length > 0) {
      await tx.insert(attachments).values(
        attList.map((a) => ({
          messageId: row!.id,
          conversationId: p.conversationId,
          s3Key: a.s3Key,
          fileName: a.fileName,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          kind: a.kind,
          durationSec: a.durationSec ?? null,
          waveform: a.waveform ?? null,
        })),
      );
    }
    return row!;
  });
  const [dto] = await hydrateMessages([inserted], null, { includeThreadSummaries: false });
  getSocketServer()?.to(`conversation:${p.conversationId}`).emit("message:new", dto!);
  if (p.threadRootId) {
    await emitThreadSummaryUpdate(p.conversationId, p.threadRootId);
  } else {
    await markSenderReadAndNotifyNewMessage(p.conversationId, dto!);
  }
  return dto!;
}

export async function updateChannelPostStatusBadge(
  channelConversationId: string,
  channelPostMessageId: string,
  newStatus: FeedbackTicketStatus,
): Promise<void> {
  const [post] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.id, channelPostMessageId),
        eq(messages.conversationId, channelConversationId),
      ),
    )
    .limit(1);
  if (!post || post.deletedAt) return;
  const nextLine = formatStatusLine(newStatus);
  const nextContent = /^Статус:.*$/m.test(post.content)
    ? post.content.replace(/^Статус:.*$/m, nextLine)
    : `${nextLine}\n${post.content}`;
  if (nextContent === post.content) return;
  const [updated] = await db
    .update(messages)
    .set({ content: nextContent, editedAt: new Date() })
    .where(eq(messages.id, post.id))
    .returning();
  if (!updated) return;
  const [dto] = await hydrateMessages([updated], null, { includeThreadSummaries: true });
  if (dto) {
    getSocketServer()
      ?.to(`conversation:${channelConversationId}`)
      .emit("message:updated", stripMessageViewerState(dto));
  }
}

export async function addBotReaction(
  messageId: string,
  botUserId: string,
  emoji: string,
): Promise<void> {
  await db.insert(reactions).values({ messageId, userId: botUserId, emoji }).onConflictDoNothing();
}

/** Removes terminal status reactions (`✅`, `❌`, etc.) from a feedback channel post when reopening. */
export async function clearTerminalFeedbackReactions(messageId: string): Promise<void> {
  await db
    .delete(reactions)
    .where(
      and(
        eq(reactions.messageId, messageId),
        inArray(reactions.emoji, [...FEEDBACK_TERMINAL_REACTION_EMOJIS]),
      ),
    );
}

export async function allocateTicketCode(feedbackBotId: string): Promise<string> {
  const [row] = await db
    .update(feedbackBots)
    .set({ nextTicketSeq: sql`${feedbackBots.nextTicketSeq} + 1`, updatedAt: new Date() })
    .where(eq(feedbackBots.id, feedbackBotId))
    .returning({ seq: feedbackBots.nextTicketSeq, prefix: feedbackBots.ticketPrefix });
  if (!row) throw new HttpError(500, "Не удалось выдать номер обращения");
  return formatTicketCode(row.prefix, row.seq - 1);
}

export async function loadMessageAttachments(messageId: string): Promise<ClonedAttachmentSpec[]> {
  const rows = await db.select().from(attachments).where(eq(attachments.messageId, messageId));
  return rows.map((r) => ({
    s3Key: r.s3Key,
    fileName: r.fileName,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    kind: r.kind,
    durationSec: r.durationSec,
    waveform: r.waveform,
  }));
}

export async function uploadFeedbackFilesToS3(
  product: FeedbackProduct,
  files: readonly FeedbackUploadFile[],
  uploaderUserId: string | null,
): Promise<ClonedAttachmentSpec[]> {
  if (files.length === 0) return [];
  const settings = await getSystemSettings();
  const maxFileBytes = Math.max(1, settings.maxAttachmentMb) * 1024 * 1024;
  const maxBatchBytes = maxFileBytes * 2;
  let totalBytes = 0;
  for (const f of files) {
    if (f.buffer.length === 0) throw new HttpError(400, `Файл "${f.fileName}" пуст`);
    if (f.buffer.length > maxFileBytes) {
      throw new HttpError(
        413,
        `Файл "${f.fileName}" превышает лимит ${settings.maxAttachmentMb} МБ`,
      );
    }
    totalBytes += f.buffer.length;
  }
  if (totalBytes > maxBatchBytes) {
    throw new HttpError(
      413,
      `Суммарный размер файлов превышает ${settings.maxAttachmentMb * 2} МБ`,
    );
  }
  await db.transaction(async (tx) => {
    await assertUploadQuotaInTx(tx, { userId: uploaderUserId, batchBytes: totalBytes });
  });

  const uploaded: ClonedAttachmentSpec[] = [];
  for (const f of files) {
    const displayName = sanitizeDisplayName(f.fileName);
    const safeName = sanitizeS3FileName(displayName) || "file";
    const s3Key = `feedback/${product}/${randomUUID()}-${safeName}`;
    await uploadObjectToS3({ key: s3Key, body: f.buffer, contentType: f.mimeType });
    uploaded.push({
      s3Key,
      fileName: displayName,
      mimeType: f.mimeType,
      sizeBytes: f.buffer.length,
      kind: detectKind(f.mimeType),
    });
  }
  adjustGlobalStorageUsageCache(totalBytes, 0);
  return uploaded;
}

export function formatIncidentsListForUser(
  product: FeedbackProduct,
  incidents: readonly ProviderIncidentDTO[],
): string {
  const productLabel = product === "lsm_ai" ? "LSM.AI" : "LSM.Comms";
  if (incidents.length === 0) {
    return `✅ **Статус провайдеров (${productLabel}):** активных сбоев на стороне провайдеров не зафиксировано.`;
  }
  const lines = [`⚠️ **Активные проблемы на стороне провайдеров (${productLabel}):**`];
  for (const inc of incidents) {
    const sev = PROVIDER_SEVERITY_LABELS[inc.severity];
    const url = inc.externalUrl ? ` ([подробнее](${inc.externalUrl}))` : "";
    lines.push(`- **${inc.providerName}** [${sev}]: ${inc.title}${url}\n  ${inc.userMessage}`);
  }
  return lines.join("\n");
}
