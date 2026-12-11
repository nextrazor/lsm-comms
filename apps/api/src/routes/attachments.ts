import { randomUUID } from "node:crypto";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { MultipartFile } from "@fastify/multipart";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { AttachmentDTO, AttachmentKind } from "@lsm/shared";
import { db } from "../db/index.js";
import { attachments, messages, recordings, users } from "../db/schema.js";
import { getSocketServer } from "../realtime/socket.js";
import { extractBearerToken, verifyAuthToken, type AnyAuthToken } from "../services/auth.js";
import { scheduleLinkPreviewUnfurl } from "../services/link-preview.js";
import {
  checkAttachmentUploadQuota,
  getGlobalStorageUsage,
  getSystemSettings,
} from "../services/quotas.js";
import {
  deleteObjectFromS3,
  isInlineSafeMimeType,
  streamS3ToFastifyReply,
  uploadObjectToS3,
} from "../services/s3.js";
import {
  emitThreadSummaryUpdate,
  hydrateMessages,
  validateMessageParentReferences,
} from "./conversations.js";
import {
  assertConversationAccess,
  markSenderReadAndNotifyNewMessage,
} from "./messenger.js";

const uuidSchema = z.string().uuid();

const commitStagedAttachmentsSchema = z.object({
  stagedIds: z.array(uuidSchema).min(1).max(10),
  caption: z.string().max(8000).optional(),
  replyToId: uuidSchema.optional().nullable(),
  threadRootId: uuidSchema.optional().nullable(),
});

interface StagedAttachmentRecord {
  id: string;
  conversationId: string;
  threadRootId: string | null;
  ownerKey: string;
  uploaderId: string | null;
  clientIp: string;
  isGuest: boolean;
  s3Key: string;
  displayFileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  createdAtMs: number;
}

interface PendingStageSlot {
  ownerKey: string;
  conversationId: string;
  clientIp: string;
  isGuest: boolean;
  estimatedBytes: number;
  quotaApproved: boolean;
  reservedAtMs: number;
}

const STAGED_ATTACHMENT_TTL_MS = 30 * 60 * 1000;
const PENDING_STAGE_SLOT_TTL_MS = 5 * 60 * 1000;
const MAX_STAGED_PER_USER = 20;
const MAX_GUEST_STAGED_PER_CONVERSATION = 10;
const MAX_GUEST_STAGED_PER_IP = 10;
const MAX_GUEST_STAGED_BYTES_PER_CONVERSATION = 50 * 1024 * 1024;
const MAX_GUEST_STAGED_BYTES_GLOBAL = 200 * 1024 * 1024;
const GB = 1024 * 1024 * 1024;
const stagedAttachments = new Map<string, StagedAttachmentRecord>();
const pendingStageSlots = new Map<string, PendingStageSlot>();
const claimingStagedIds = new Set<string>();

let uploadQuotaMutexQueue: Promise<void> = Promise.resolve();

async function withUploadQuotaLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = uploadQuotaMutexQueue;
  let release!: () => void;
  uploadQuotaMutexQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

class MultipartCapError extends Error {
  code: "LSM_FILE_TOO_LARGE" | "LSM_TOTAL_TOO_LARGE";
  constructor(code: "LSM_FILE_TOO_LARGE" | "LSM_TOTAL_TOO_LARGE", message: string) {
    super(message);
    this.code = code;
  }
}

class UploadQuotaError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readPartWithByteCap(
  part: MultipartFile,
  maxFileBytes: number,
  maxRemainingTotalBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalRead = 0;

  for await (const chunk of part.file) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (totalRead + buf.length > maxFileBytes) {
      part.file.destroy();
      throw new MultipartCapError("LSM_FILE_TOO_LARGE", "File size exceeds per-file limit");
    }
    if (totalRead + buf.length > maxRemainingTotalBytes) {
      part.file.destroy();
      throw new MultipartCapError("LSM_TOTAL_TOO_LARGE", "Total upload size exceeds limit");
    }
    chunks.push(buf);
    totalRead += buf.length;
  }

  if (part.file.truncated) {
    throw new MultipartCapError("LSM_FILE_TOO_LARGE", "File size exceeds per-file limit");
  }

  return Buffer.concat(chunks, totalRead);
}

function pruneExpiredStagedAttachments(now = Date.now()): void {
  const expired: StagedAttachmentRecord[] = [];
  for (const [id, rec] of stagedAttachments.entries()) {
    if (now - rec.createdAtMs > STAGED_ATTACHMENT_TTL_MS) {
      stagedAttachments.delete(id);
      expired.push(rec);
    }
  }
  for (const [slotId, slot] of pendingStageSlots.entries()) {
    if (now - slot.reservedAtMs > PENDING_STAGE_SLOT_TTL_MS) {
      pendingStageSlots.delete(slotId);
    }
  }
  if (expired.length > 0) {
    void Promise.allSettled(expired.map((rec) => deleteObjectFromS3(rec.s3Key)));
  }
}

let stagedCleanupTimerStarted = false;
function ensureStagedCleanupTimer(): void {
  if (stagedCleanupTimerStarted) return;
  stagedCleanupTimerStarted = true;
  const timer = setInterval(() => {
    pruneExpiredStagedAttachments();
  }, 5 * 60 * 1000);
  timer.unref();
}

function getStagedQuotaStats(params: {
  ownerKey: string;
  conversationId?: string;
  clientIp?: string;
  excludeIds?: Set<string>;
  excludePendingSlotId?: string;
}): {
  ownerCount: number;
  ownerFileSizes: number[];
  nonGuestOtherStagedBytes: number;
  guestConvCount: number;
  guestIpCount: number;
  guestConvBytes: number;
  guestGlobalBytes: number;
} {
  pruneExpiredStagedAttachments();
  let ownerCount = 0;
  const ownerFileSizes: number[] = [];
  let nonGuestOtherStagedBytes = 0;
  let guestConvCount = 0;
  let guestIpCount = 0;
  let guestConvBytes = 0;
  let guestGlobalBytes = 0;

  for (const rec of stagedAttachments.values()) {
    if (params.excludeIds?.has(rec.id)) continue;
    if (rec.ownerKey === params.ownerKey) {
      ownerCount++;
      ownerFileSizes.push(rec.sizeBytes);
    } else if (!rec.isGuest) {
      nonGuestOtherStagedBytes += rec.sizeBytes;
    }

    if (rec.isGuest) {
      guestGlobalBytes += rec.sizeBytes;
      if (params.conversationId && rec.conversationId === params.conversationId) {
        guestConvCount++;
        guestConvBytes += rec.sizeBytes;
      }
      if (params.clientIp && rec.clientIp === params.clientIp) {
        guestIpCount++;
      }
    }
  }

  for (const [slotId, slot] of pendingStageSlots.entries()) {
    if (params.excludePendingSlotId && slotId === params.excludePendingSlotId) continue;
    if (slot.ownerKey === params.ownerKey) {
      ownerCount++;
      if (slot.quotaApproved && slot.estimatedBytes > 0) {
        ownerFileSizes.push(slot.estimatedBytes);
      }
    } else if (!slot.isGuest && slot.quotaApproved && slot.estimatedBytes > 0) {
      nonGuestOtherStagedBytes += slot.estimatedBytes;
    }

    if (slot.isGuest) {
      if (slot.quotaApproved && slot.estimatedBytes > 0) {
        guestGlobalBytes += slot.estimatedBytes;
      }
      if (params.conversationId && slot.conversationId === params.conversationId) {
        guestConvCount++;
        if (slot.quotaApproved && slot.estimatedBytes > 0) {
          guestConvBytes += slot.estimatedBytes;
        }
      }
      if (params.clientIp && slot.clientIp === params.clientIp) {
        guestIpCount++;
      }
    }
  }

  return {
    ownerCount,
    ownerFileSizes,
    nonGuestOtherStagedBytes,
    guestConvCount,
    guestIpCount,
    guestConvBytes,
    guestGlobalBytes,
  };
}

async function checkUploadQuotaIncludingStaged(params: {
  auth: Exclude<AnyAuthToken, { kind: "connector" }>;
  newFileSizes: number[];
  conversationId?: string;
  clientIp?: string;
  excludeStagedIds?: Set<string>;
  excludePendingSlotId?: string;
}) {
  const ownerKey = getStagedOwnerKey(params.auth);
  const stats = getStagedQuotaStats({
    ownerKey,
    conversationId: params.conversationId,
    clientIp: params.clientIp,
    excludeIds: params.excludeStagedIds,
    excludePendingSlotId: params.excludePendingSlotId,
  });

  const isGuest = params.auth.kind === "guest";
  const quotaCheck = await checkAttachmentUploadQuota({
    userId: params.auth.kind === "user" ? params.auth.sub : null,
    fileSizes: isGuest ? params.newFileSizes : [...params.newFileSizes, ...stats.ownerFileSizes],
  });
  if (!quotaCheck.ok) {
    return quotaCheck;
  }

  if (!isGuest) {
    const ownerStagedBytes = stats.ownerFileSizes.reduce((acc, s) => acc + s, 0);
    const totalNonGuestStagedBytes = ownerStagedBytes + stats.nonGuestOtherStagedBytes;
    if (stats.nonGuestOtherStagedBytes > 0) {
      const globalUsage = await getGlobalStorageUsage();
      const newBatchBytes = params.newFileSizes.reduce((acc, s) => acc + s, 0);
      const globalLimitBytes = quotaCheck.settings.globalStorageQuotaGb * GB;
      if (globalUsage.totalBytes + newBatchBytes + totalNonGuestStagedBytes > globalLimitBytes) {
        return {
          ok: false as const,
          status: 413,
          error: `Превышена общая квота хранилища платформы (${quotaCheck.settings.globalStorageQuotaGb} ГБ). Обратитесь к администратору.`,
        };
      }
    }
  }

  return quotaCheck;
}

async function verifyUploadQuotaInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    userId: string | null;
    batchBytes: number;
  },
): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(71829301)`);
  const settings = await getSystemSettings();
  const globalLimitBytes = settings.globalStorageQuotaGb * GB;

  const [[attRow], [recRow]] = await Promise.all([
    tx
      .select({
        total: sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)::double precision`,
      })
      .from(attachments),
    tx
      .select({
        total: sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)::double precision`,
      })
      .from(recordings),
  ]);

  const dbGlobalBytes =
    Math.max(0, Math.round(Number(attRow?.total ?? 0))) +
    Math.max(0, Math.round(Number(recRow?.total ?? 0)));

  if (dbGlobalBytes + params.batchBytes > globalLimitBytes) {
    throw new UploadQuotaError(
      413,
      `Превышена общая квота хранилища платформы (${settings.globalStorageQuotaGb} ГБ). Обратитесь к администратору.`,
    );
  }

  if (params.userId) {
    const [[userRow], [userAttRow], [userRecRow]] = await Promise.all([
      tx
        .select({ storageQuotaMb: users.storageQuotaMb })
        .from(users)
        .where(eq(users.id, params.userId))
        .limit(1),
      tx
        .select({
          total: sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)::double precision`,
        })
        .from(attachments)
        .innerJoin(messages, eq(attachments.messageId, messages.id))
        .where(eq(messages.senderId, params.userId)),
      tx
        .select({
          total: sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)::double precision`,
        })
        .from(recordings)
        .where(eq(recordings.startedById, params.userId)),
    ]);

    const quotaMb = userRow?.storageQuotaMb ?? settings.defaultUserStorageQuotaMb;
    const quotaBytes = quotaMb * 1024 * 1024;
    const userTotalBytes =
      Math.max(0, Math.round(Number(userAttRow?.total ?? 0))) +
      Math.max(0, Math.round(Number(userRecRow?.total ?? 0)));

    if (userTotalBytes + params.batchBytes > quotaBytes) {
      throw new UploadQuotaError(
        413,
        `Превышена ваша квота хранилища (${quotaMb} МБ). Удалите старые файлы или обратитесь к администратору.`,
      );
    }
  }
}

async function assertCanUploadAnyAttachment(
  auth: AnyAuthToken,
  conversationId: string,
  explicitThreadRootId: string | null,
): Promise<{ ok: true; canPostWithoutThread: boolean } | { ok: false; status: 403 | 404; error: string }> {
  if (explicitThreadRootId) {
    const commentAccess = await assertConversationAccess(auth, conversationId, "comment");
    if (!commentAccess.ok) {
      return commentAccess;
    }
    return { ok: true, canPostWithoutThread: false };
  }

  const postAccess = await assertConversationAccess(auth, conversationId, "post");
  if (postAccess.ok) {
    return { ok: true, canPostWithoutThread: true };
  }

  const commentAccess = await assertConversationAccess(auth, conversationId, "comment");
  if (commentAccess.ok) {
    return { ok: true, canPostWithoutThread: false };
  }

  return postAccess;
}

function getStagedOwnerKey(auth: { kind: string; sub?: string; displayName: string }): string {
  return auth.kind === "user" ? `user:${auth.sub ?? auth.displayName}` : `guest:${auth.sub ?? auth.displayName}`;
}

function sanitizeDisplayFileName(rawFilename: string): string {
  const base = path.basename(rawFilename || "file").replace(/[\x00-\x1F\x7F]/g, "").trim();
  return base || "file";
}

function sanitizeS3FileName(displayName: string): string {
  const ext = path.extname(displayName);
  const stem = displayName.slice(0, displayName.length - ext.length);
  const cleanStem = stem
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  const cleanExt = ext.replace(/[^a-zA-Z0-9.]+/g, "").slice(0, 16);
  return `${cleanStem || "file"}${cleanExt}`;
}

const SAFE_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const SAFE_AUDIO_MIME_TYPES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/aac",
  "audio/x-m4a",
  "audio/mp3",
]);

function detectAttachmentKind(mimeType: string, isVoice = false): AttachmentKind {
  const normalized = mimeType.split(";")[0]!.trim().toLowerCase();
  if (isVoice || SAFE_AUDIO_MIME_TYPES.has(normalized)) return "audio";
  if (SAFE_IMAGE_MIME_TYPES.has(normalized)) return "image";
  if (normalized === "video/mp4" || normalized === "video/webm" || normalized === "video/quicktime") {
    return "video";
  }
  return "file";
}

function parseWaveformField(raw?: string): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const cleaned = parsed
      .slice(0, 64)
      .map((v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(4, Math.min(100, Math.round(v))) : 15));
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

function isFileTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  const statusCode = (err as { statusCode?: number }).statusCode;
  return code === "FST_REQ_FILE_TOO_LARGE" || statusCode === 413;
}

export async function registerAttachmentRoutes(app: FastifyInstance): Promise<void> {
  ensureStagedCleanupTimer();

  app.post<{ Params: { id: string }; Querystring: { threadRootId?: string } }>(
    "/api/v1/conversations/:id/attachments",
    async (request, reply) => {
      const token = extractBearerToken(request.headers.authorization);
      const auth = token ? await verifyAuthToken(token) : null;
      if (!auth) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      if (auth.kind === "connector") {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const queryThreadRootId = request.query?.threadRootId?.trim() || null;
      const preUploadAccess = await assertCanUploadAnyAttachment(
        auth,
        request.params.id,
        queryThreadRootId,
      );
      if (!preUploadAccess.ok) {
        return reply.code(preUploadAccess.status).send({ error: preUploadAccess.error });
      }

      if (!request.isMultipart()) {
        return reply.code(400).send({ error: "Ожидается multipart/form-data запрос" });
      }

      const settings = await getSystemSettings();
      const maxAttachmentBytes = Math.max(1, settings.maxAttachmentMb) * 1024 * 1024;

      let caption: string | undefined;
      let replyToIdRaw: string | undefined;
      let threadRootIdRaw: string | undefined;
      let isVoice = false;
      let durationSecRaw: string | undefined;
      let waveformRaw: string | undefined;
      const uploadedFiles: Array<{ buffer: Buffer; filename: string; mimetype: string }> = [];
      let totalReadBytes = 0;

      try {
        for await (const part of request.parts({
          limits: {
            fileSize: maxAttachmentBytes,
            files: 10,
          },
        })) {
          if (part.type === "field") {
            const value = typeof part.value === "string" ? part.value : String(part.value ?? "");
            if (part.fieldname === "caption") {
              caption = value;
            } else if (part.fieldname === "replyToId") {
              replyToIdRaw = value;
            } else if (part.fieldname === "threadRootId") {
              threadRootIdRaw = value;
            } else if (part.fieldname === "isVoice") {
              isVoice = value === "true" || value === "1";
            } else if (part.fieldname === "durationSec") {
              durationSecRaw = value;
            } else if (part.fieldname === "waveform") {
              waveformRaw = value;
            }
          } else if (part.type === "file") {
            if (uploadedFiles.length < 10) {
              const remainingTotalBytes = Math.max(0, maxAttachmentBytes * 2 - totalReadBytes);
              const buffer = await readPartWithByteCap(
                part,
                maxAttachmentBytes,
                remainingTotalBytes,
              );
              totalReadBytes += buffer.length;
              uploadedFiles.push({
                buffer,
                filename: part.filename || "file",
                mimetype: part.mimetype || "application/octet-stream",
              });
            } else {
              part.file.resume();
            }
          }
        }
      } catch (err) {
        if (err instanceof MultipartCapError) {
          return reply.code(413).send({
            error:
              err.code === "LSM_TOTAL_TOO_LARGE"
                ? `Суммарный размер файлов в одном сообщении превышает ${settings.maxAttachmentMb * 2} МБ`
                : `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
          });
        }
        if (isFileTooLargeError(err)) {
          return reply.code(413).send({
            error: `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
          });
        }
        throw err;
      }

      const threadRootIdInput = threadRootIdRaw?.trim() || queryThreadRootId || null;
      const writeAccess = await assertConversationAccess(
        auth,
        request.params.id,
        threadRootIdInput ? "comment" : "post",
      );
      if (!writeAccess.ok) {
        return reply.code(writeAccess.status).send({ error: writeAccess.error });
      }

      if (uploadedFiles.length === 0) {
        return reply.code(400).send({ error: "Файл не передан" });
      }
      if (caption && caption.length > 8000) {
        return reply.code(400).send({ error: "Подпись не может превышать 8000 символов" });
      }
      let totalBytes = 0;
      for (const file of uploadedFiles) {
        if (file.buffer.length > maxAttachmentBytes) {
          return reply.code(413).send({
            error: `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
          });
        }
        totalBytes += file.buffer.length;
      }
      if (totalBytes > maxAttachmentBytes * 2) {
        return reply.code(413).send({
          error: `Суммарный размер файлов в одном сообщении превышает ${settings.maxAttachmentMb * 2} МБ`,
        });
      }

      const quotaCheck = await withUploadQuotaLock(() =>
        checkUploadQuotaIncludingStaged({
          auth,
          newFileSizes: uploadedFiles.map((f) => f.buffer.length),
          conversationId: request.params.id,
          clientIp: request.ip,
        }),
      );
      if (!quotaCheck.ok) {
        return reply.code(quotaCheck.status).send({ error: quotaCheck.error });
      }

      const parentRefs = await validateMessageParentReferences({
        conversationId: request.params.id,
        threadRootId: threadRootIdInput,
        replyToId: replyToIdRaw,
      });
      if (!parentRefs.ok) {
        return reply.code(parentRefs.status).send({ error: parentRefs.error });
      }

      const parsedDuration =
        durationSecRaw !== undefined && durationSecRaw.trim() !== ""
          ? Math.max(0, Math.min(3600, Math.round(Number(durationSecRaw))))
          : null;
      const durationSec = Number.isFinite(parsedDuration) ? parsedDuration : null;
      const waveform = parseWaveformField(waveformRaw);

      const uploadedS3Keys: string[] = [];
      let insertedMessage: typeof messages.$inferSelect;
      let insertedAttachments: Array<typeof attachments.$inferSelect>;

      try {
        const preparedFiles = await Promise.all(
          uploadedFiles.map(async (file) => {
            const displayFileName = sanitizeDisplayFileName(file.filename);
            const safeName = sanitizeS3FileName(displayFileName);
            const mimeType = file.mimetype || (isVoice ? "audio/webm" : "application/octet-stream");
            const kind = detectAttachmentKind(mimeType, isVoice);
            const s3Key = `attachments/${request.params.id}/${randomUUID()}-${safeName}`;

            await uploadObjectToS3({
              key: s3Key,
              body: file.buffer,
              contentType: mimeType,
            });
            uploadedS3Keys.push(s3Key);

            return {
              displayFileName,
              mimeType,
              kind,
              s3Key,
              sizeBytes: file.buffer.length,
            };
          }),
        );

        const hasMedia = preparedFiles.some((f) => f.kind === "image" || f.kind === "video");
        const messageType = isVoice ? "voice" : hasMedia ? "media" : "file";
        const fallbackContent = isVoice
          ? "Голосовое сообщение"
          : preparedFiles.length === 1
            ? preparedFiles[0]!.displayFileName
            : `Файлы (${preparedFiles.length})`;

        const senderId = auth.kind === "user" ? auth.sub : null;
        const senderName = auth.displayName;
        const senderRole = auth.kind === "user" ? auth.role : "guest";

        const txResult = await db.transaction(async (tx) => {
          await verifyUploadQuotaInTx(tx, {
            userId: senderId,
            batchBytes: totalBytes,
          });

          const [msg] = await tx
            .insert(messages)
            .values({
              conversationId: request.params.id,
              senderId,
              senderName,
              senderRole,
              type: messageType,
              content: caption?.trim() || fallbackContent,
              replyToId: parentRefs.replyToId,
              threadRootId: parentRefs.threadRootId,
            })
            .returning();

          const atts = await tx
            .insert(attachments)
            .values(
              preparedFiles.map((f, idx) => ({
                messageId: msg!.id,
                conversationId: request.params.id,
                s3Key: f.s3Key,
                fileName: f.displayFileName,
                mimeType: f.mimeType,
                sizeBytes: f.sizeBytes,
                kind: f.kind,
                durationSec: idx === 0 && f.kind === "audio" ? durationSec : null,
                waveform: idx === 0 && f.kind === "audio" ? waveform : null,
              })),
            )
            .returning();

          return { msg: msg!, atts };
        });

        insertedMessage = txResult.msg;
        insertedAttachments = txResult.atts;
      } catch (err) {
        if (uploadedS3Keys.length > 0) {
          await Promise.allSettled(uploadedS3Keys.map((key) => deleteObjectFromS3(key)));
        }
        if (err instanceof UploadQuotaError) {
          return reply.code(err.status).send({ error: err.message });
        }
        throw err;
      }

      const senderId = auth.kind === "user" ? auth.sub : null;
      const [dto] = await hydrateMessages([insertedMessage], senderId);
      const attachmentDtos: AttachmentDTO[] = insertedAttachments.map((att) => ({
        id: att.id,
        messageId: att.messageId,
        fileName: att.fileName,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        kind: att.kind,
        url: `/api/v1/attachments/${att.id}`,
        durationSec: att.durationSec,
        waveform: att.waveform,
      }));

      getSocketServer()?.to(`conversation:${request.params.id}`).emit("message:new", dto!);
      if (parentRefs.threadRootId) {
        void emitThreadSummaryUpdate(request.params.id, parentRefs.threadRootId);
      } else {
        void markSenderReadAndNotifyNewMessage(request.params.id, dto!);
      }
      if (caption?.trim() && !isVoice) {
        scheduleLinkPreviewUnfurl({
          messageId: insertedMessage.id,
          conversationId: request.params.id,
          content: insertedMessage.content,
        });
      }

      return reply.code(201).send({
        message: dto,
        attachment: attachmentDtos[0],
        attachments: attachmentDtos,
      });
    },
  );

  // Stage a single attachment file for non-blocking per-file async uploads
  app.post<{ Params: { id: string }; Querystring: { threadRootId?: string } }>(
    "/api/v1/conversations/:id/attachments/stage",
    async (request, reply) => {
      const token = extractBearerToken(request.headers.authorization);
      const auth = token ? await verifyAuthToken(token) : null;
      if (!auth) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      if (auth.kind === "connector") {
        return reply.code(403).send({ error: "Forbidden" });
      }

      if (!request.isMultipart()) {
        return reply.code(400).send({ error: "Ожидается multipart/form-data запрос" });
      }

      const ownerKey = getStagedOwnerKey(auth);
      const isGuest = auth.kind === "guest";
      const clientIp = request.ip;
      const preStats = getStagedQuotaStats({
        ownerKey,
        conversationId: request.params.id,
        clientIp,
      });

      if (preStats.ownerCount >= MAX_STAGED_PER_USER) {
        return reply.code(429).send({
          error: `Слишком много подготовленных файлов (максимум ${MAX_STAGED_PER_USER}). Отправьте или отмените предыдущие.`,
        });
      }
      if (isGuest) {
        if (preStats.guestConvCount >= MAX_GUEST_STAGED_PER_CONVERSATION) {
          return reply.code(429).send({
            error: `Слишком много подготовленных файлов в чате (максимум ${MAX_GUEST_STAGED_PER_CONVERSATION}). Отправьте или отмените предыдущие.`,
          });
        }
        if (preStats.guestIpCount >= MAX_GUEST_STAGED_PER_IP) {
          return reply.code(429).send({
            error: `Превышен лимит подготовленных файлов для вашего IP (максимум ${MAX_GUEST_STAGED_PER_IP}).`,
          });
        }
        if (preStats.guestConvBytes >= MAX_GUEST_STAGED_BYTES_PER_CONVERSATION) {
          return reply.code(413).send({
            error: "Превышен лимит временного хранилища гостей в этом чате (50 МБ).",
          });
        }
        if (preStats.guestGlobalBytes >= MAX_GUEST_STAGED_BYTES_GLOBAL) {
          return reply.code(413).send({
            error: "Превышен общий лимит временного хранилища для гостей (200 МБ).",
          });
        }
      }

      const pendingSlotId = randomUUID();
      const pendingSlot: PendingStageSlot = {
        ownerKey,
        conversationId: request.params.id,
        clientIp,
        isGuest,
        estimatedBytes: 0,
        quotaApproved: false,
        reservedAtMs: Date.now(),
      };
      pendingStageSlots.set(pendingSlotId, pendingSlot);

      try {
        const queryThreadRootId = request.query.threadRootId?.trim() || null;
        const preUploadAccess = await assertCanUploadAnyAttachment(
          auth,
          request.params.id,
          queryThreadRootId,
        );
        if (!preUploadAccess.ok) {
          return reply.code(preUploadAccess.status).send({ error: preUploadAccess.error });
        }

        const settings = await getSystemSettings();
        const maxAttachmentBytes = Math.max(1, settings.maxAttachmentMb) * 1024 * 1024;

        let fieldThreadRootId: string | undefined;
        let uploadedFile: { buffer: Buffer; filename: string; mimetype: string } | null = null;
        try {
          for await (const part of request.parts({
            limits: {
              fileSize: maxAttachmentBytes,
              files: 1,
            },
          })) {
            if (part.type === "field") {
              const value = typeof part.value === "string" ? part.value : String(part.value ?? "");
              if (part.fieldname === "threadRootId") {
                fieldThreadRootId = value;
              }
            } else if (part.type === "file") {
              if (!uploadedFile) {
                const buffer = await readPartWithByteCap(
                  part,
                  maxAttachmentBytes,
                  maxAttachmentBytes,
                );
                uploadedFile = {
                  buffer,
                  filename: part.filename || "file",
                  mimetype: part.mimetype || "application/octet-stream",
                };
              } else {
                part.file.resume();
              }
            }
          }
        } catch (err) {
          if (request.raw.aborted || (request.raw.destroyed && !request.raw.complete)) {
            return reply.code(499).send({ error: "Загрузка файла отменена" });
          }
          if (err instanceof MultipartCapError || isFileTooLargeError(err)) {
            return reply.code(413).send({
              error: `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
            });
          }
          throw err;
        }

        const resolvedThreadRootId = fieldThreadRootId?.trim() || queryThreadRootId || null;
        const writeAccess = await assertConversationAccess(
          auth,
          request.params.id,
          resolvedThreadRootId ? "comment" : "post",
        );
        if (!writeAccess.ok) {
          return reply.code(writeAccess.status).send({ error: writeAccess.error });
        }

        if (resolvedThreadRootId) {
          const parentRefs = await validateMessageParentReferences({
            conversationId: request.params.id,
            threadRootId: resolvedThreadRootId,
          });
          if (!parentRefs.ok) {
            return reply.code(parentRefs.status).send({ error: parentRefs.error });
          }
        }

        if (!uploadedFile) {
          return reply.code(400).send({ error: "Файл не передан" });
        }
        if (uploadedFile.buffer.length > maxAttachmentBytes) {
          return reply.code(413).send({
            error: `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
          });
        }

        const byteLength = uploadedFile.buffer.length;
        pendingSlot.estimatedBytes = byteLength;

        const checkGuestAndUploadQuota = async (): Promise<
          { ok: true } | { ok: false; status: number; error: string }
        > => {
          if (isGuest) {
            const guestStats = getStagedQuotaStats({
              ownerKey,
              conversationId: request.params.id,
              clientIp,
              excludePendingSlotId: pendingSlotId,
            });
            if (guestStats.guestConvBytes + byteLength > MAX_GUEST_STAGED_BYTES_PER_CONVERSATION) {
              return {
                ok: false,
                status: 413,
                error: "Превышен лимит временного хранилища гостей в этом чате (50 МБ).",
              };
            }
            if (guestStats.guestGlobalBytes + byteLength > MAX_GUEST_STAGED_BYTES_GLOBAL) {
              return {
                ok: false,
                status: 413,
                error: "Превышен общий лимит временного хранилища для гостей (200 МБ).",
              };
            }
          }

          const quotaCheck = await checkUploadQuotaIncludingStaged({
            auth,
            newFileSizes: [byteLength],
            conversationId: request.params.id,
            clientIp,
            excludePendingSlotId: pendingSlotId,
          });
          if (!quotaCheck.ok) {
            return { ok: false, status: quotaCheck.status, error: quotaCheck.error };
          }
          return { ok: true };
        };

        const preS3Quota = await withUploadQuotaLock(async () => {
          const res = await checkGuestAndUploadQuota();
          if (res.ok) {
            pendingSlot.quotaApproved = true;
            pendingSlot.reservedAtMs = Date.now();
          }
          return res;
        });
        if (!preS3Quota.ok) {
          return reply.code(preS3Quota.status).send({ error: preS3Quota.error });
        }

        const displayFileName = sanitizeDisplayFileName(uploadedFile.filename);
        const safeName = sanitizeS3FileName(displayFileName);
        const mimeType = uploadedFile.mimetype || "application/octet-stream";
        const kind = detectAttachmentKind(mimeType, false);
        const s3Key = `attachments/${request.params.id}/${randomUUID()}-${safeName}`;

        await uploadObjectToS3({
          key: s3Key,
          body: uploadedFile.buffer,
          contentType: mimeType,
        });

        if (request.raw.aborted || (request.raw.destroyed && !request.raw.complete)) {
          void deleteObjectFromS3(s3Key).catch(() => {});
          return reply.code(499).send({ error: "Загрузка файла отменена" });
        }

        const stagedId = randomUUID();
        const record: StagedAttachmentRecord = {
          id: stagedId,
          conversationId: request.params.id,
          threadRootId: resolvedThreadRootId,
          ownerKey,
          uploaderId: auth.kind === "user" ? auth.sub : null,
          clientIp,
          isGuest,
          s3Key,
          displayFileName,
          mimeType,
          sizeBytes: byteLength,
          kind,
          createdAtMs: Date.now(),
        };

        const commitStageResult = await withUploadQuotaLock(async () => {
          if (!pendingStageSlots.has(pendingSlotId)) {
            const recheck = await checkGuestAndUploadQuota();
            if (!recheck.ok) {
              return recheck;
            }
          }
          pendingStageSlots.delete(pendingSlotId);
          stagedAttachments.set(stagedId, record);
          return { ok: true as const };
        });

        if (!commitStageResult.ok) {
          void deleteObjectFromS3(s3Key).catch(() => {});
          return reply.code(commitStageResult.status).send({ error: commitStageResult.error });
        }

        return reply.code(201).send({
          staged: {
            id: record.id,
            fileName: record.displayFileName,
            mimeType: record.mimeType,
            sizeBytes: record.sizeBytes,
            kind: record.kind,
          },
        });
      } finally {
        pendingStageSlots.delete(pendingSlotId);
      }
    },
  );

  // Cancel and clean up a staged attachment before commit
  app.delete<{ Params: { id: string; stagedId: string } }>(
    "/api/v1/conversations/:id/attachments/stage/:stagedId",
    async (request, reply) => {
      const token = extractBearerToken(request.headers.authorization);
      const auth = token ? await verifyAuthToken(token) : null;
      if (!auth) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      if (auth.kind === "connector") {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) {
        return reply.code(readAccess.status).send({ error: readAccess.error });
      }

      if (claimingStagedIds.has(request.params.stagedId)) {
        return reply.code(409).send({ error: "Файлы уже отправляются, подождите" });
      }

      const rec = stagedAttachments.get(request.params.stagedId);
      if (!rec || rec.conversationId !== request.params.id) {
        return reply.send({ ok: true, deleted: false });
      }

      const isUploader =
        auth.kind === "user"
          ? rec.uploaderId === auth.sub
          : rec.ownerKey === getStagedOwnerKey(auth);
      if (!isUploader) {
        const modAccess = await assertConversationAccess(auth, request.params.id, "moderate");
        if (!modAccess.ok) {
          return reply.code(modAccess.status).send({ error: modAccess.error });
        }
      }

      stagedAttachments.delete(rec.id);
      await deleteObjectFromS3(rec.s3Key).catch(() => {});
      return reply.send({ ok: true, deleted: true });
    },
  );

  // Commit staged attachments into a single chat message
  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/attachments/commit",
    async (request, reply) => {
      const token = extractBearerToken(request.headers.authorization);
      const auth = token ? await verifyAuthToken(token) : null;
      if (!auth) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      if (auth.kind === "connector") {
        return reply.code(403).send({ error: "Forbidden" });
      }

      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) {
        return reply.code(readAccess.status).send({ error: readAccess.error });
      }

      const parsed = commitStagedAttachmentsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Некорректный список файлов для отправки" });
      }

      const uniqueIds = Array.from(new Set(parsed.data.stagedIds));
      if (uniqueIds.some((id) => claimingStagedIds.has(id))) {
        return reply.code(409).send({ error: "Файлы уже отправляются, подождите" });
      }
      for (const id of uniqueIds) {
        claimingStagedIds.add(id);
      }

      try {
        const threadRootIdInput = parsed.data.threadRootId ?? null;
        const writeAccess = await assertConversationAccess(
          auth,
          request.params.id,
          threadRootIdInput ? "comment" : "post",
        );
        if (!writeAccess.ok) {
          return reply.code(writeAccess.status).send({ error: writeAccess.error });
        }

        const ownerKey = getStagedOwnerKey(auth);
        const now = Date.now();
        const records: StagedAttachmentRecord[] = [];
        for (const stagedId of uniqueIds) {
          const rec = stagedAttachments.get(stagedId);
          if (
            !rec ||
            rec.conversationId !== request.params.id ||
            rec.ownerKey !== ownerKey ||
            now - rec.createdAtMs > STAGED_ATTACHMENT_TTL_MS
          ) {
            return reply.code(404).send({
              error: "Один из загруженных файлов устарел или был отменён",
            });
          }
          if ((rec.threadRootId ?? null) !== (threadRootIdInput ?? null)) {
            return reply.code(400).send({
              error: "Вложение было загружено для другого обсуждения или ленты чата",
            });
          }
          records.push(rec);
        }

        const settings = await getSystemSettings();
        const maxAttachmentBytes = Math.max(1, settings.maxAttachmentMb) * 1024 * 1024;
        const totalBytes = records.reduce((acc, rec) => acc + rec.sizeBytes, 0);
        if (totalBytes > maxAttachmentBytes * 2) {
          return reply.code(413).send({
            error: `Суммарный размер файлов в одном сообщении превышает ${settings.maxAttachmentMb * 2} МБ`,
          });
        }

        const quotaCheck = await withUploadQuotaLock(() =>
          checkUploadQuotaIncludingStaged({
            auth,
            newFileSizes: records.map((rec) => rec.sizeBytes),
            conversationId: request.params.id,
            clientIp: request.ip,
            excludeStagedIds: new Set(uniqueIds),
          }),
        );
        if (!quotaCheck.ok) {
          return reply.code(quotaCheck.status).send({ error: quotaCheck.error });
        }

        const parentRefs = await validateMessageParentReferences({
          conversationId: request.params.id,
          threadRootId: threadRootIdInput,
          replyToId: parsed.data.replyToId ?? null,
        });
        if (!parentRefs.ok) {
          return reply.code(parentRefs.status).send({ error: parentRefs.error });
        }

        // Claim staged records before inserting so they cannot be committed twice
        for (const rec of records) {
          stagedAttachments.delete(rec.id);
        }

        const caption = parsed.data.caption?.trim() || undefined;
        const hasMedia = records.some((f) => f.kind === "image" || f.kind === "video");
        const messageType = hasMedia ? "media" : "file";
        const fallbackContent =
          records.length === 1
            ? records[0]!.displayFileName
            : `Файлы (${records.length})`;

        const senderId = auth.kind === "user" ? auth.sub : null;
        const senderName = auth.displayName;
        const senderRole = auth.kind === "user" ? auth.role : "guest";

        let insertedMessage: typeof messages.$inferSelect;
        let insertedAttachments: Array<typeof attachments.$inferSelect>;
        try {
          const txResult = await db.transaction(async (tx) => {
            await verifyUploadQuotaInTx(tx, {
              userId: senderId,
              batchBytes: totalBytes,
            });

            const [msg] = await tx
              .insert(messages)
              .values({
                conversationId: request.params.id,
                senderId,
                senderName,
                senderRole,
                type: messageType,
                content: caption || fallbackContent,
                replyToId: parentRefs.replyToId,
                threadRootId: parentRefs.threadRootId,
              })
              .returning();

            const atts = await tx
              .insert(attachments)
              .values(
                records.map((f) => ({
                  messageId: msg!.id,
                  conversationId: request.params.id,
                  s3Key: f.s3Key,
                  fileName: f.displayFileName,
                  mimeType: f.mimeType,
                  sizeBytes: f.sizeBytes,
                  kind: f.kind,
                  durationSec: null,
                  waveform: null,
                })),
              )
              .returning();

            return { msg: msg!, atts };
          });

          insertedMessage = txResult.msg;
          insertedAttachments = txResult.atts;
        } catch (err) {
          if (err instanceof UploadQuotaError) {
            for (const rec of records) {
              stagedAttachments.set(rec.id, rec);
            }
            return reply.code(err.status).send({ error: err.message });
          }
          await Promise.allSettled(records.map((rec) => deleteObjectFromS3(rec.s3Key)));
          throw err;
        }

        const [dto] = await hydrateMessages([insertedMessage], senderId);
        const attachmentDtos: AttachmentDTO[] = insertedAttachments.map((att) => ({
          id: att.id,
          messageId: att.messageId,
          fileName: att.fileName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          kind: att.kind,
          url: `/api/v1/attachments/${att.id}`,
          durationSec: att.durationSec,
          waveform: att.waveform,
        }));

        getSocketServer()?.to(`conversation:${request.params.id}`).emit("message:new", dto!);
        if (parentRefs.threadRootId) {
          void emitThreadSummaryUpdate(request.params.id, parentRefs.threadRootId);
        } else {
          void markSenderReadAndNotifyNewMessage(request.params.id, dto!);
        }
        if (caption) {
          scheduleLinkPreviewUnfurl({
            messageId: insertedMessage.id,
            conversationId: request.params.id,
            content: insertedMessage.content,
          });
        }

        return reply.code(201).send({
          message: dto,
          attachment: attachmentDtos[0],
          attachments: attachmentDtos,
        });
      } finally {
        for (const id of uniqueIds) {
          claimingStagedIds.delete(id);
        }
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { token?: string; download?: string } }>(
    "/api/v1/attachments/:id",
    async (request, reply) => {
      const queryToken =
        typeof request.query.token === "string" && request.query.token.trim().length > 0
          ? request.query.token.trim()
          : null;
      const token = extractBearerToken(request.headers.authorization) ?? queryToken;
      const auth = token ? await verifyAuthToken(token) : null;
      if (!auth) {
        return reply.code(401).send({ error: "Unauthorized" });
      }

      const parsedId = uuidSchema.safeParse(request.params.id);
      if (!parsedId.success) {
        return reply.code(404).send({ error: "Вложение не найдено" });
      }

      const [row] = await db
        .select()
        .from(attachments)
        .where(eq(attachments.id, parsedId.data))
        .limit(1);

      if (!row) {
        return reply.code(404).send({ error: "Вложение не найдено" });
      }

      const access = await assertConversationAccess(auth, row.conversationId, "read");
      if (!access.ok) {
        return reply.code(access.status).send({ error: access.error });
      }

      const download = request.query.download === "1";
      const isInlineSafe = !download && isInlineSafeMimeType(row.mimeType);

      return streamS3ToFastifyReply({
        key: row.s3Key,
        request,
        reply,
        fallbackContentType: row.mimeType,
        fileName: row.fileName,
        download,
        ...(isInlineSafe
          ? {
              cacheControl: "private, max-age=31536000, immutable",
              etag: `"${row.id}"`,
            }
          : {}),
      });
    },
  );
}
