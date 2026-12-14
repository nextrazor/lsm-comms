import { randomBytes, randomUUID } from "node:crypto";
import type {
  ConnectorPublishReleasePostInput,
  ConnectorReportReleaseRunInput,
  ReleaseRunDTO,
} from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  aiReleaseFeeds,
  aiReleaseRuns,
  attachments,
  conversationMembers,
  conversations,
  messages,
  users,
} from "../db/schema.js";
import { HttpError, sanitizeS3FileName } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { hydrateMessages } from "../routes/conversations.js";
import { markSenderReadAndNotifyNewMessage } from "../routes/messenger.js";
import { ensurePlushkinBotUser } from "../routes/plushkin-chat.js";
import { hashPassword, signShortLivedUserToken } from "./auth.js";
import { invalidateGlobalStorageUsageCache } from "./quotas.js";
import { uploadObjectToS3 } from "./s3.js";

const PREVIEW_BOT_EMAIL = "plushkin-preview@ai.lsm.local";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const EXT_BY_MIME: Record<"image/png" | "image/jpeg" | "image/webp", string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function isValidImageMagic(
  buf: Buffer,
  mimeType: "image/png" | "image/jpeg" | "image/webp",
): boolean {
  if (buf.length < 12) return false;
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  return (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

export function toReleaseRunDto(row: typeof aiReleaseRuns.$inferSelect): ReleaseRunDTO {
  return {
    id: row.id,
    feedId: row.feedId,
    trigger: row.trigger,
    status: row.status,
    fromSha: row.fromSha,
    toSha: row.toSha,
    releaseTag: row.releaseTag,
    commitCount: row.commitCount,
    screenshotsCount: row.screenshotsCount,
    messageId: row.messageId,
    summary: row.summary,
    previewMarkdown: row.previewMarkdown,
    error: row.error,
    createdAt: toIso(row.createdAt),
    finishedAt: toIsoOrNull(row.finishedAt),
  };
}

export async function issueScreenshotPreviewToken(): Promise<{
  token: string;
  userId: string;
  expiresInSec: number;
}> {
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, PREVIEW_BOT_EMAIL))
    .limit(1);
  let user = existing;
  if (!user) {
    const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
    const [inserted] = await db
      .insert(users)
      .values({
        email: PREVIEW_BOT_EMAIL,
        passwordHash,
        displayName: "Обзор интерфейса (Плюшкин)",
        fullName: "Сервисный профиль скриншотов Плюшкина",
        jobTitle: "Автоматические обзоры релизов",
        role: "ai_agent",
        authProvider: "local",
      })
      .onConflictDoNothing({ target: users.email })
      .returning();
    user =
      inserted ??
      (await db.select().from(users).where(eq(users.email, PREVIEW_BOT_EMAIL)).limit(1))[0];
  }
  if (!user) throw new HttpError(500, "Не удалось инициализировать демо-профиль скриншотов");

  const publicChannels = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.type, "channel"), eq(conversations.isPublic, true)))
    .limit(10);
  if (publicChannels.length > 0) {
    await db
      .insert(conversationMembers)
      .values(
        publicChannels.map((c) => ({
          conversationId: c.id,
          userId: user.id,
          role: "member" as const,
        })),
      )
      .onConflictDoNothing();
  }

  const token = await signShortLivedUserToken(
    { id: user.id, role: user.role, displayName: user.displayName },
    "10m",
  );
  return { token, userId: user.id, expiresInSec: 600 };
}

export async function publishReleasePostFromConnector(
  feedId: string,
  data: ConnectorPublishReleasePostInput,
): Promise<{ messageId: string; run: ReleaseRunDTO; attachmentsCount: number }> {
  const [feed] = await db
    .select()
    .from(aiReleaseFeeds)
    .where(eq(aiReleaseFeeds.id, feedId))
    .limit(1);
  if (!feed) throw new HttpError(404, "Автоканал не найден");
  if (!feed.conversationId) {
    throw new HttpError(400, "У автоканала не привязан канал в LSM.Comms");
  }
  const [conv] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.id, feed.conversationId))
    .limit(1);
  if (!conv) throw new HttpError(404, "Целевой канал не найден");

  const bot = await ensurePlushkinBotUser();
  const preparedImages: Array<{
    s3Key: string;
    fileName: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    sizeBytes: number;
  }> = [];

  for (const item of data.attachments) {
    const buf = Buffer.from(item.base64, "base64");
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
      throw new HttpError(413, `Скриншот "${item.fileName}" превышает лимит 8 МБ или пуст`);
    }
    if (!isValidImageMagic(buf, item.mimeType)) {
      throw new HttpError(
        400,
        `Файл "${item.fileName}" не соответствует сигнатуре ${item.mimeType}`,
      );
    }
    const ext = EXT_BY_MIME[item.mimeType];
    const safeName = sanitizeS3FileName(item.fileName) || `screenshot.${ext}`;
    const s3Key = `release-channels/${feed.id}/${randomUUID()}-${safeName}`;
    await uploadObjectToS3({ key: s3Key, body: buf, contentType: item.mimeType });
    preparedImages.push({
      s3Key,
      fileName: safeName,
      mimeType: item.mimeType,
      sizeBytes: buf.length,
    });
  }

  const now = new Date();
  const [insertedMsg] = await db
    .insert(messages)
    .values({
      conversationId: conv.id,
      senderId: bot.id,
      senderName: "Плюшкин",
      senderRole: "ai_agent",
      type: "text",
      content: data.content,
    })
    .returning();
  if (!insertedMsg) throw new HttpError(500, "Не удалось сохранить сообщение автоканала");

  if (preparedImages.length > 0) {
    await db.insert(attachments).values(
      preparedImages.map((img) => ({
        messageId: insertedMsg.id,
        conversationId: conv.id,
        s3Key: img.s3Key,
        fileName: img.fileName,
        mimeType: img.mimeType,
        sizeBytes: img.sizeBytes,
        kind: "image" as const,
      })),
    );
    invalidateGlobalStorageUsageCache();
  }

  await db
    .update(aiReleaseFeeds)
    .set({
      lastCheckedAt: now,
      lastPublishedAt: now,
      ...(data.toSha ? { lastPublishedSha: data.toSha } : {}),
      ...(data.releaseTag ? { lastPublishedTag: data.releaseTag } : {}),
      lastError: null,
      updatedAt: now,
    })
    .where(eq(aiReleaseFeeds.id, feed.id));

  const [runRow] = await db
    .insert(aiReleaseRuns)
    .values({
      feedId: feed.id,
      trigger: data.trigger,
      status: "published",
      fromSha: data.fromSha ?? null,
      toSha: data.toSha ?? null,
      releaseTag: data.releaseTag ?? null,
      commitCount: data.commitCount,
      screenshotsCount: preparedImages.length,
      messageId: insertedMsg.id,
      summary: data.summary,
      previewMarkdown: data.content,
      error: null,
      finishedAt: now,
    })
    .returning();

  const [dto] = await hydrateMessages([insertedMsg], null, { includeThreadSummaries: false });
  if (dto) {
    getSocketServer()?.to(`conversation:${conv.id}`).emit("message:new", dto);
    void markSenderReadAndNotifyNewMessage(conv.id, dto);
  }

  return {
    messageId: insertedMsg.id,
    run: toReleaseRunDto(runRow!),
    attachmentsCount: preparedImages.length,
  };
}

export async function recordReleaseRunFromConnector(
  feedId: string,
  data: ConnectorReportReleaseRunInput,
): Promise<ReleaseRunDTO> {
  const [feed] = await db
    .select()
    .from(aiReleaseFeeds)
    .where(eq(aiReleaseFeeds.id, feedId))
    .limit(1);
  if (!feed) throw new HttpError(404, "Автоканал не найден");

  const now = new Date();
  const feedPatch: Partial<typeof aiReleaseFeeds.$inferInsert> = {
    lastCheckedAt: now,
    updatedAt: now,
    lastError: data.status === "error" ? (data.error ?? "Неизвестная ошибка") : null,
  };
  if (data.updateBaseline) {
    if (data.toSha) feedPatch.lastPublishedSha = data.toSha;
    if (data.releaseTag) feedPatch.lastPublishedTag = data.releaseTag;
  }
  await db.update(aiReleaseFeeds).set(feedPatch).where(eq(aiReleaseFeeds.id, feed.id));

  const [runRow] = await db
    .insert(aiReleaseRuns)
    .values({
      feedId: feed.id,
      trigger: data.trigger,
      status: data.status,
      fromSha: data.fromSha ?? null,
      toSha: data.toSha ?? null,
      releaseTag: data.releaseTag ?? null,
      commitCount: data.commitCount,
      screenshotsCount: data.screenshotsCount,
      messageId: null,
      summary: data.summary,
      previewMarkdown: data.previewMarkdown ?? null,
      error: data.error ?? null,
      finishedAt: now,
    })
    .returning();

  return toReleaseRunDto(runRow!);
}
