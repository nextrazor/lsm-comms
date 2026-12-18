import { randomUUID } from "node:crypto";
import {
  uploadWhiteboardFileJsonSchema,
  WHITEBOARD_ALLOWED_IMAGE_MIME_TYPES,
  WHITEBOARD_MAX_FILE_BYTES,
} from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { whiteboardFiles, whiteboards } from "../db/schema.js";
import {
  assertUuid,
  HttpError,
  parseBody,
  requireAnyAuth,
  sanitizeS3FileName,
} from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { assertTopicWritable, canModerateTopics } from "../services/chat-topics.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { adjustGlobalStorageUsageCache, checkAttachmentUploadQuota } from "../services/quotas.js";
import { streamS3ToFastifyReply, uploadObjectToS3 } from "../services/s3.js";
import { resolveWhiteboardAccess } from "../services/whiteboard-access.js";
import { publishAttachmentMessage } from "./attachments-publish.js";
import { detectKind } from "./attachments-types.js";

const ALLOWED_MIME_SET = new Set<string>(WHITEBOARD_ALLOWED_IMAGE_MIME_TYPES);

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

function sanitizeFileId(raw: string | undefined): string {
  const cleaned = (raw ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 96);
  return cleaned || randomUUID();
}

function decodeDataUrlImage(
  dataUrl: string,
  fallbackMime: string,
): { mimeType: string; buf: Buffer } {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
  if (!match?.[1] || !match[2]) {
    throw new HttpError(400, "Некорректный формат изображения (ожидается base64 data URL)");
  }
  const mimeType = match[1].trim().toLowerCase() || fallbackMime.trim().toLowerCase();
  if (!ALLOWED_MIME_SET.has(mimeType)) {
    throw new HttpError(400, "Неподдерживаемый формат изображения");
  }
  const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (buf.length === 0 || buf.length > WHITEBOARD_MAX_FILE_BYTES) {
    throw new HttpError(413, "Размер изображения превышает 15 МБ");
  }
  return { mimeType, buf };
}

export async function registerWhiteboardFileRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string } }>("/api/v1/whiteboards/:id/files", async (request, reply) => {
    const auth = await requireAnyAuth(request);
    if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
    const boardId = assertUuid(request.params.id, 404, "Доска не найдена");
    const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, boardId)).limit(1);
    if (!board || board.deletedAt) throw new HttpError(404, "Доска не найдена");
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canEdit) {
      throw new HttpError(403, "Нет прав на загрузку изображений на эту доску");
    }

    let fileId = "";
    let mimeType = "";
    let buf: Buffer;

    if (request.isMultipart()) {
      const part = await request.file({
        limits: { fileSize: WHITEBOARD_MAX_FILE_BYTES, files: 1 },
      });
      if (!part) throw new HttpError(400, "Файл не передан");
      const rawMime = (part.mimetype || "").split(";")[0]!.trim().toLowerCase();
      if (!ALLOWED_MIME_SET.has(rawMime)) {
        part.file.resume();
        throw new HttpError(400, "Разрешены только изображения PNG, JPEG, WebP, GIF, SVG");
      }
      buf = await part.toBuffer();
      if (buf.length === 0 || buf.length > WHITEBOARD_MAX_FILE_BYTES) {
        throw new HttpError(413, "Размер изображения превышает 15 МБ");
      }
      const idField = part.fields?.fileId;
      const rawId =
        idField && "value" in idField && typeof idField.value === "string"
          ? idField.value
          : undefined;
      fileId = sanitizeFileId(rawId);
      mimeType = rawMime;
    } else {
      const data = parseBody(uploadWhiteboardFileJsonSchema, request.body);
      const decoded = decodeDataUrlImage(data.dataUrl, data.mimeType);
      fileId = sanitizeFileId(data.id);
      mimeType = decoded.mimeType;
      buf = decoded.buf;
    }

    const quota = await checkAttachmentUploadQuota({
      userId: auth.kind === "user" ? auth.sub : null,
      fileSizes: [buf.length],
    });
    if (!quota.ok) throw new HttpError(quota.status, quota.error);

    const ext = MIME_TO_EXT[mimeType] ?? "png";
    const s3Key = `whiteboards/${boardId}/${fileId}.${ext}`;
    await uploadObjectToS3({ key: s3Key, body: buf, contentType: mimeType });
    adjustGlobalStorageUsageCache(buf.length, 0);

    const [saved] = await db
      .insert(whiteboardFiles)
      .values({
        id: fileId,
        whiteboardId: boardId,
        s3Key,
        mimeType,
        sizeBytes: buf.length,
        createdById: auth.kind === "user" ? auth.sub : null,
      })
      .onConflictDoUpdate({
        target: [whiteboardFiles.whiteboardId, whiteboardFiles.id],
        set: { s3Key, mimeType, sizeBytes: buf.length },
      })
      .returning();

    const dto = {
      id: saved!.id,
      whiteboardId: saved!.whiteboardId,
      mimeType: saved!.mimeType,
      sizeBytes: saved!.sizeBytes,
      createdById: saved!.createdById ?? null,
      createdAt: toIso(saved!.createdAt),
    };
    getSocketServer()?.to(`wb:${boardId}`).emit("whiteboard:file_added", {
      boardId,
      file: dto,
    });
    return reply.code(201).send({ file: dto });
  });

  app.get<{
    Params: { id: string; fileId: string };
    Querystring: { token?: string; download?: string };
  }>("/api/v1/whiteboards/:id/files/:fileId", async (request, reply) => {
    const queryToken = typeof request.query.token === "string" ? request.query.token : null;
    const auth = await requireAnyAuth(request, queryToken);
    if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
    const boardId = assertUuid(request.params.id, 404, "Доска не найдена");
    const fileId = request.params.fileId.trim();
    if (!fileId) throw new HttpError(404, "Файл не найден");

    const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, boardId)).limit(1);
    if (!board || board.deletedAt) throw new HttpError(404, "Доска не найдена");
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canView) throw new HttpError(403, "Нет доступа к файлу доски");

    const [fileRow] = await db
      .select()
      .from(whiteboardFiles)
      .where(and(eq(whiteboardFiles.whiteboardId, boardId), eq(whiteboardFiles.id, fileId)))
      .limit(1);
    if (!fileRow) throw new HttpError(404, "Файл доски не найден");

    const ext = MIME_TO_EXT[fileRow.mimeType] ?? "bin";
    return streamS3ToFastifyReply({
      key: fileRow.s3Key,
      request,
      reply,
      fallbackContentType: fileRow.mimeType,
      fileName: sanitizeS3FileName(`whiteboard-${fileRow.id}.${ext}`),
      download: request.query.download === "1",
      etag: `wb-${fileRow.whiteboardId}-${fileRow.id}`,
      cacheControl: "private, max-age=86400",
    });
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/whiteboards/:id/snapshot-to-chat",
    async (request, reply) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
      const boardId = assertUuid(request.params.id, 404, "Доска не найдена");
      const [board] = await db
        .select()
        .from(whiteboards)
        .where(eq(whiteboards.id, boardId))
        .limit(1);
      if (!board || board.deletedAt) throw new HttpError(404, "Доска не найдена");
      const { permissions } = await resolveWhiteboardAccess(auth, board);
      if (!permissions.canView) throw new HttpError(403, "Нет доступа к доске");

      if (!request.isMultipart()) {
        throw new HttpError(400, "Требуется multipart-запрос со снимком доски");
      }
      let conversationId = "";
      let caption = "";
      let buf: Buffer | null = null;
      let mimeType = "image/png";
      let rawName = "whiteboard-snapshot.png";

      for await (const part of request.parts({
        limits: { fileSize: WHITEBOARD_MAX_FILE_BYTES, files: 1, fields: 5 },
      })) {
        if (part.type === "file") {
          mimeType = (part.mimetype || "image/png").split(";")[0]!.trim().toLowerCase();
          if (mimeType !== "image/png" && mimeType !== "image/jpeg" && mimeType !== "image/webp") {
            part.file.resume();
            throw new HttpError(400, "Снимок доски должен быть в формате PNG, JPEG или WebP");
          }
          rawName = part.filename || rawName;
          buf = await part.toBuffer();
        } else if (part.fieldname === "conversationId" && typeof part.value === "string") {
          conversationId = part.value.trim();
        } else if (part.fieldname === "caption" && typeof part.value === "string") {
          caption = part.value.trim().slice(0, 2000);
        }
      }

      const validConvId = assertUuid(conversationId, 400, "Не выбран чат для отправки снимка");
      if (!buf || buf.length === 0 || buf.length > WHITEBOARD_MAX_FILE_BYTES) {
        throw new HttpError(400, "Пустой или слишком большой снимок доски");
      }
      const access = await assertConversationAccess(auth, validConvId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);

      const resolvedTopicId = await assertTopicWritable(validConvId, undefined, {
        canModerate: canModerateTopics(auth, access.memberRole),
      });
      const quota = await checkAttachmentUploadQuota({
        userId: auth.kind === "user" ? auth.sub : null,
        fileSizes: [buf.length],
      });
      if (!quota.ok) throw new HttpError(quota.status, quota.error);

      const ext = MIME_TO_EXT[mimeType] ?? "png";
      const s3Key = `attachments/${validConvId}/${randomUUID()}.${ext}`;
      await uploadObjectToS3({ key: s3Key, body: buf, contentType: mimeType });

      const published = await publishAttachmentMessage({
        auth,
        conversationId: validConvId,
        files: [
          {
            displayFileName: sanitizeS3FileName(rawName),
            mimeType,
            kind: detectKind(mimeType),
            s3Key,
            sizeBytes: buf.length,
          },
        ],
        totalBytes: buf.length,
        caption: caption || `Снимок доски «${board.title}»`,
        replyToId: null,
        threadRootId: null,
        topicId: resolvedTopicId,
      });

      return reply.code(201).send({ ok: true, messageId: published.message?.id ?? "" });
    },
  );
}
