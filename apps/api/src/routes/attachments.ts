import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import type { AttachmentKind } from "@lsm/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import { attachments, messages } from "../db/schema.js";
import {
  assertUuid,
  HttpError,
  isFileTooLargeError,
  parseBody,
  requireAnyAuth,
  sanitizeS3FileName,
  uuidSchema,
} from "../lib/http.js";
import { toAttachmentDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { AnyAuthToken } from "../services/auth.js";
import { scheduleLinkPreviewUnfurl } from "../services/link-preview.js";
import {
  adjustGlobalStorageUsageCache,
  assertUploadQuotaInTx,
  checkAttachmentUploadQuota,
  getGlobalStorageUsage,
  getSystemSettings,
} from "../services/quotas.js";
import {
  deleteObjectFromS3,
  isInlineSafeMimeType,
  streamS3ToFastifyReply,
  uploadStreamToS3,
} from "../services/s3.js";
import {
  emitThreadSummaryUpdate,
  hydrateMessages,
  validateMessageParentReferences,
} from "./conversations.js";
import {
  assertConversationAccess,
  type ConversationAccessContext,
  evaluateConversationAccess,
  markSenderReadAndNotifyNewMessage,
} from "./messenger.js";

const commitStagedSchema = z.object({
  stagedIds: z.array(uuidSchema).min(1).max(10),
  caption: z.string().max(8000).optional(),
  replyToId: uuidSchema.optional().nullable(),
  threadRootId: uuidSchema.optional().nullable(),
});
interface StagedRecord {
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
interface PendingSlot {
  ownerKey: string;
  conversationId: string;
  clientIp: string;
  isGuest: boolean;
  estimatedBytes: number;
  quotaApproved: boolean;
  reservedAtMs: number;
}
interface PreparedFile {
  displayFileName: string;
  mimeType: string;
  kind: AttachmentKind;
  s3Key: string;
  sizeBytes: number;
  durationSec?: number | null;
  waveform?: number[] | null;
}
interface StreamedTempFile {
  tmpPath: string;
  sizeBytes: number;
  filename: string;
  mimetype: string;
}

const STAGED_TTL_MS = 30 * 60 * 1000;
const PENDING_TTL_MS = 5 * 60 * 1000;
const MAX_STAGED_USER = 20;
const MAX_GUEST_CONV = 10;
const MAX_GUEST_IP = 10;
const MAX_GUEST_CONV_BYTES = 50 * 1024 * 1024;
const MAX_GUEST_GLOBAL_BYTES = 200 * 1024 * 1024;
const GB = 1024 ** 3;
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
const stagedAttachments = new Map<string, StagedRecord>();
const pendingStageSlots = new Map<string, PendingSlot>();
const claimingStagedIds = new Set<string>();
let stagedCleanupTimer: NodeJS.Timeout | null = null;
let uploadQuotaMutex: Promise<void> = Promise.resolve();

async function withQuotaLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = uploadQuotaMutex;
  let release!: () => void;
  uploadQuotaMutex = new Promise<void>((r) => {
    release = r;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

class MultipartCapError extends Error {
  constructor(public readonly code: "LSM_FILE_TOO_LARGE" | "LSM_TOTAL_TOO_LARGE") {
    super(code);
  }
}
function throwUploadLimitError(err: unknown, maxMb: number): never {
  if (err instanceof MultipartCapError && err.code === "LSM_TOTAL_TOO_LARGE")
    throw new HttpError(413, `Суммарный размер файлов в одном сообщении превышает ${maxMb * 2} МБ`);
  if (err instanceof MultipartCapError || isFileTooLargeError(err))
    throw new HttpError(413, `Размер файла превышает допустимый лимит (${maxMb} МБ)`);
  throw err;
}

async function streamPartToTempFile(
  part: MultipartFile,
  maxFile: number,
  maxTotal: number,
  tempPaths: string[],
): Promise<StreamedTempFile> {
  const tmpPath = path.join(os.tmpdir(), `lsm-att-${randomUUID()}`);
  tempPaths.push(tmpPath);
  let sizeBytes = 0;
  try {
    await pipeline(
      part.file,
      new Transform({
        transform(chunk: Buffer, _enc, cb) {
          sizeBytes += chunk.length;
          if (sizeBytes > maxFile) return cb(new MultipartCapError("LSM_FILE_TOO_LARGE"));
          if (sizeBytes > maxTotal) return cb(new MultipartCapError("LSM_TOTAL_TOO_LARGE"));
          cb(null, chunk);
        },
      }),
      fs.createWriteStream(tmpPath),
    );
    if (part.file.truncated) throw new MultipartCapError("LSM_FILE_TOO_LARGE");
    return {
      tmpPath,
      sizeBytes,
      filename: part.filename || "file",
      mimetype: part.mimetype || "application/octet-stream",
    };
  } catch (err) {
    part.file.destroy();
    await fsp.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function pruneStaged(now = Date.now()): void {
  const expired: StagedRecord[] = [];
  for (const [id, rec] of stagedAttachments)
    if (now - rec.createdAtMs > STAGED_TTL_MS) {
      stagedAttachments.delete(id);
      expired.push(rec);
    }
  for (const [id, slot] of pendingStageSlots)
    if (now - slot.reservedAtMs > PENDING_TTL_MS) pendingStageSlots.delete(id);
  if (expired.length > 0) void Promise.allSettled(expired.map((r) => deleteObjectFromS3(r.s3Key)));
}
export function stopAttachmentRouteTimers(): void {
  if (stagedCleanupTimer) {
    clearInterval(stagedCleanupTimer);
    stagedCleanupTimer = null;
  }
}

const getOwnerKey = (auth: { kind: string; sub?: string; displayName: string }) =>
  `${auth.kind === "user" ? "user" : "guest"}:${auth.sub ?? auth.displayName}`;
const sanitizeDisplayName = (raw: string) =>
  path
    .basename(raw || "file")
    .replace(/[\x00-\x1F\x7F]/g, "")
    .trim() || "file";
const detectKind = (mimeType: string, isVoice = false): AttachmentKind => {
  const norm = mimeType.split(";")[0]!.trim().toLowerCase();
  return isVoice || SAFE_AUDIO.has(norm)
    ? "audio"
    : SAFE_IMAGES.has(norm)
      ? "image"
      : norm === "video/mp4" || norm === "video/webm" || norm === "video/quicktime"
        ? "video"
        : "file";
};
function parseWaveform(raw?: string): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const out = parsed
      .slice(0, 64)
      .map((v) =>
        typeof v === "number" && Number.isFinite(v)
          ? Math.max(4, Math.min(100, Math.round(v)))
          : 15,
      );
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

function getStagedStats(p: {
  ownerKey: string;
  conversationId?: string;
  clientIp?: string;
  excludeIds?: Set<string>;
  excludePendingSlotId?: string;
}) {
  pruneStaged();
  let ownerCount = 0;
  let nonGuestOtherBytes = 0;
  let guestConvCount = 0;
  let guestIpCount = 0;
  let guestConvBytes = 0;
  let guestGlobalBytes = 0;
  const ownerFileSizes: number[] = [];
  const tally = (
    isOwner: boolean,
    isGuest: boolean,
    convId: string,
    ip: string,
    bytes: number,
    approvedBytes = bytes,
  ) => {
    if (isOwner) {
      ownerCount++;
      if (approvedBytes > 0) ownerFileSizes.push(approvedBytes);
    } else if (!isGuest && approvedBytes > 0) nonGuestOtherBytes += approvedBytes;
    if (isGuest) {
      if (approvedBytes > 0) guestGlobalBytes += approvedBytes;
      if (p.conversationId && convId === p.conversationId) {
        guestConvCount++;
        if (approvedBytes > 0) guestConvBytes += approvedBytes;
      }
      if (p.clientIp && ip === p.clientIp) guestIpCount++;
    }
  };
  for (const r of stagedAttachments.values())
    if (!p.excludeIds?.has(r.id))
      tally(r.ownerKey === p.ownerKey, r.isGuest, r.conversationId, r.clientIp, r.sizeBytes);
  for (const [id, s] of pendingStageSlots)
    if (id !== p.excludePendingSlotId)
      tally(
        s.ownerKey === p.ownerKey,
        s.isGuest,
        s.conversationId,
        s.clientIp,
        s.estimatedBytes,
        s.quotaApproved ? s.estimatedBytes : 0,
      );
  return {
    ownerCount,
    ownerFileSizes,
    nonGuestOtherBytes,
    guestConvCount,
    guestIpCount,
    guestConvBytes,
    guestGlobalBytes,
  };
}

async function checkQuotaWithStaged(p: {
  auth: Exclude<AnyAuthToken, { kind: "connector" }>;
  newFileSizes: number[];
  conversationId?: string;
  clientIp?: string;
  excludeStagedIds?: Set<string>;
  excludePendingSlotId?: string;
}) {
  const ownerKey = getOwnerKey(p.auth);
  const isGuest = p.auth.kind === "guest";
  const stats = getStagedStats({
    ownerKey,
    conversationId: p.conversationId,
    clientIp: p.clientIp,
    excludeIds: p.excludeStagedIds,
    excludePendingSlotId: p.excludePendingSlotId,
  });
  const q = await checkAttachmentUploadQuota({
    userId: p.auth.kind === "user" ? p.auth.sub : null,
    fileSizes: isGuest ? p.newFileSizes : [...p.newFileSizes, ...stats.ownerFileSizes],
  });
  if (!q.ok) return q;
  if (!isGuest && stats.nonGuestOtherBytes > 0) {
    const usage = await getGlobalStorageUsage();
    const totalPending =
      stats.ownerFileSizes.reduce((a, b) => a + b, 0) +
      stats.nonGuestOtherBytes +
      p.newFileSizes.reduce((a, b) => a + b, 0);
    if (usage.totalBytes + totalPending > q.settings.globalStorageQuotaGb * GB)
      return {
        ok: false as const,
        status: 413,
        error: `Превышена общая квота хранилища платформы (${q.settings.globalStorageQuotaGb} ГБ). Обратитесь к администратору.`,
      };
  }
  return q;
}

async function requireUploadActor(
  request: FastifyRequest,
): Promise<Exclude<AnyAuthToken, { kind: "connector" }>> {
  const auth = await requireAnyAuth(request);
  if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
  return auth;
}

async function requireUploadBaseAccess(
  auth: AnyAuthToken,
  conversationId: string,
  threadRootId: string | null,
): Promise<ConversationAccessContext> {
  const read = await assertConversationAccess(auth, conversationId, "read");
  if (!read.ok) throw new HttpError(read.status, read.error);
  if (threadRootId) {
    const c = evaluateConversationAccess(auth, read.context, "comment");
    if (!c.ok) throw new HttpError(c.status, c.error);
    return read.context;
  }
  const p = evaluateConversationAccess(auth, read.context, "post");
  if (p.ok) return read.context;
  const c = evaluateConversationAccess(auth, read.context, "comment");
  if (!c.ok) throw new HttpError(p.status, p.error);
  return read.context;
}

async function publishAttachmentMessage(p: {
  auth: Exclude<AnyAuthToken, { kind: "connector" }>;
  conversationId: string;
  files: PreparedFile[];
  totalBytes: number;
  caption?: string;
  isVoice?: boolean;
  replyToId: string | null;
  threadRootId: string | null;
}) {
  const senderId = p.auth.kind === "user" ? p.auth.sub : null;
  const hasMedia = p.files.some((f) => f.kind === "image" || f.kind === "video");
  const fallback = p.isVoice
    ? "Голосовое сообщение"
    : p.files.length === 1
      ? p.files[0]!.displayFileName
      : `Файлы (${p.files.length})`;
  const txResult = await db.transaction(async (tx) => {
    await assertUploadQuotaInTx(tx, { userId: senderId, batchBytes: p.totalBytes });
    const [msg] = await tx
      .insert(messages)
      .values({
        conversationId: p.conversationId,
        senderId,
        senderName: p.auth.displayName,
        senderRole: p.auth.kind === "user" ? p.auth.role : "guest",
        type: p.isVoice ? "voice" : hasMedia ? "media" : "file",
        content: p.caption?.trim() || fallback,
        replyToId: p.replyToId,
        threadRootId: p.threadRootId,
      })
      .returning();
    const atts = await tx
      .insert(attachments)
      .values(
        p.files.map((f) => ({
          messageId: msg!.id,
          conversationId: p.conversationId,
          s3Key: f.s3Key,
          fileName: f.displayFileName,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          kind: f.kind,
          durationSec: f.durationSec ?? null,
          waveform: f.waveform ?? null,
        })),
      )
      .returning();
    return { msg: msg!, atts };
  });
  adjustGlobalStorageUsageCache(p.totalBytes, 0);
  const [dto] = await hydrateMessages([txResult.msg], senderId, { includeThreadSummaries: false });
  const attDtos = txResult.atts.map(toAttachmentDto);
  getSocketServer()?.to(`conversation:${p.conversationId}`).emit("message:new", dto!);
  if (p.threadRootId) void emitThreadSummaryUpdate(p.conversationId, p.threadRootId);
  else void markSenderReadAndNotifyNewMessage(p.conversationId, dto!);
  if (p.caption?.trim() && !p.isVoice)
    scheduleLinkPreviewUnfurl({
      messageId: txResult.msg.id,
      conversationId: p.conversationId,
      content: txResult.msg.content,
    });
  return { message: dto, attachment: attDtos[0], attachments: attDtos };
}

export async function registerAttachmentRoutes(app: FastifyInstance): Promise<void> {
  if (!stagedCleanupTimer) {
    stagedCleanupTimer = setInterval(() => pruneStaged(), 5 * 60 * 1000);
    stagedCleanupTimer.unref();
  }

  app.post<{ Params: { id: string }; Querystring: { threadRootId?: string } }>(
    "/api/v1/conversations/:id/attachments",
    async (request, reply) => {
      const auth = await requireUploadActor(request);
      const queryThreadRootId = request.query?.threadRootId?.trim() || null;
      const baseAccess = await requireUploadBaseAccess(auth, request.params.id, queryThreadRootId);
      if (!request.isMultipart()) throw new HttpError(400, "Ожидается multipart/form-data запрос");
      const settings = await getSystemSettings();
      const maxFileBytes = Math.max(1, settings.maxAttachmentMb) * 1024 * 1024;
      const fields: Record<string, string> = {};
      const uploaded: StreamedTempFile[] = [];
      const tempPaths: string[] = [];
      let totalRead = 0;
      try {
        try {
          for await (const part of request.parts({
            limits: { fileSize: maxFileBytes, files: 10 },
          })) {
            if (part.type === "field")
              fields[part.fieldname] =
                typeof part.value === "string" ? part.value : String(part.value ?? "");
            else if (part.type === "file") {
              if (uploaded.length < 10) {
                const s = await streamPartToTempFile(
                  part,
                  maxFileBytes,
                  Math.max(0, maxFileBytes * 2 - totalRead),
                  tempPaths,
                );
                totalRead += s.sizeBytes;
                uploaded.push(s);
              } else part.file.resume();
            }
          }
        } catch (err) {
          throwUploadLimitError(err, settings.maxAttachmentMb);
        }
        const threadRootIdInput = fields.threadRootId?.trim() || queryThreadRootId || null;
        const writeAccess = evaluateConversationAccess(
          auth,
          baseAccess,
          threadRootIdInput ? "comment" : "post",
        );
        if (!writeAccess.ok) throw new HttpError(writeAccess.status, writeAccess.error);
        if (uploaded.length === 0) throw new HttpError(400, "Файл не передан");
        if (fields.caption && fields.caption.length > 8000)
          throw new HttpError(400, "Подпись не может превышать 8000 символов");
        const totalBytes = uploaded.reduce((a, f) => {
          if (f.sizeBytes > maxFileBytes)
            throw new HttpError(
              413,
              `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
            );
          return a + f.sizeBytes;
        }, 0);
        if (totalBytes > maxFileBytes * 2)
          throw new HttpError(
            413,
            `Суммарный размер файлов в одном сообщении превышает ${settings.maxAttachmentMb * 2} МБ`,
          );
        const quota = await withQuotaLock(() =>
          checkQuotaWithStaged({
            auth,
            newFileSizes: uploaded.map((f) => f.sizeBytes),
            conversationId: request.params.id,
            clientIp: request.ip,
          }),
        );
        if (!quota.ok) throw new HttpError(quota.status, quota.error);
        const refs = await validateMessageParentReferences({
          conversationId: request.params.id,
          threadRootId: threadRootIdInput,
          replyToId: fields.replyToId,
        });
        if (!refs.ok) throw new HttpError(refs.status, refs.error);
        const isVoice = fields.isVoice === "true" || fields.isVoice === "1";
        const parsedDur = fields.durationSec?.trim()
          ? Math.max(0, Math.min(3600, Math.round(Number(fields.durationSec))))
          : null;
        const durationSec = parsedDur !== null && Number.isFinite(parsedDur) ? parsedDur : null;
        const waveform = parseWaveform(fields.waveform);
        const s3Keys: string[] = [];
        try {
          const files = await Promise.all(
            uploaded.map(async (file, idx) => {
              const displayFileName = sanitizeDisplayName(file.filename);
              const mimeType =
                file.mimetype || (isVoice ? "audio/webm" : "application/octet-stream");
              const kind = detectKind(mimeType, isVoice);
              const s3Key = `attachments/${request.params.id}/${randomUUID()}-${sanitizeS3FileName(displayFileName)}`;
              await uploadStreamToS3({
                key: s3Key,
                body: fs.createReadStream(file.tmpPath),
                contentLength: file.sizeBytes,
                contentType: mimeType,
              });
              s3Keys.push(s3Key);
              return {
                displayFileName,
                mimeType,
                kind,
                s3Key,
                sizeBytes: file.sizeBytes,
                durationSec: idx === 0 && kind === "audio" ? durationSec : null,
                waveform: idx === 0 && kind === "audio" ? waveform : null,
              };
            }),
          );
          return reply.code(201).send(
            await publishAttachmentMessage({
              auth,
              conversationId: request.params.id,
              files,
              totalBytes,
              caption: fields.caption,
              isVoice,
              replyToId: refs.replyToId,
              threadRootId: refs.threadRootId,
            }),
          );
        } catch (err) {
          if (s3Keys.length > 0) await Promise.allSettled(s3Keys.map((k) => deleteObjectFromS3(k)));
          throw err;
        }
      } finally {
        if (tempPaths.length > 0) await Promise.allSettled(tempPaths.map((p) => fsp.unlink(p)));
      }
    },
  );

  app.post<{ Params: { id: string }; Querystring: { threadRootId?: string } }>(
    "/api/v1/conversations/:id/attachments/stage",
    async (request, reply) => {
      const auth = await requireUploadActor(request);
      if (!request.isMultipart()) throw new HttpError(400, "Ожидается multipart/form-data запрос");
      const ownerKey = getOwnerKey(auth);
      const isGuest = auth.kind === "guest";
      const clientIp = request.ip;
      const pre = getStagedStats({ ownerKey, conversationId: request.params.id, clientIp });
      if (pre.ownerCount >= MAX_STAGED_USER)
        throw new HttpError(
          429,
          `Слишком много подготовленных файлов (максимум ${MAX_STAGED_USER}). Отправьте или отмените предыдущие.`,
        );
      if (isGuest) {
        if (pre.guestConvCount >= MAX_GUEST_CONV)
          throw new HttpError(
            429,
            `Слишком много подготовленных файлов в чате (максимум ${MAX_GUEST_CONV}). Отправьте или отмените предыдущие.`,
          );
        if (pre.guestIpCount >= MAX_GUEST_IP)
          throw new HttpError(
            429,
            `Превышен лимит подготовленных файлов для вашего IP (максимум ${MAX_GUEST_IP}).`,
          );
        if (pre.guestConvBytes >= MAX_GUEST_CONV_BYTES)
          throw new HttpError(
            413,
            "Превышен лимит временного хранилища гостей в этом чате (50 МБ).",
          );
        if (pre.guestGlobalBytes >= MAX_GUEST_GLOBAL_BYTES)
          throw new HttpError(
            413,
            "Превышен общий лимит временного хранилища для гостей (200 МБ).",
          );
      }
      const pendingSlotId = randomUUID();
      const pendingSlot: PendingSlot = {
        ownerKey,
        conversationId: request.params.id,
        clientIp,
        isGuest,
        estimatedBytes: 0,
        quotaApproved: false,
        reservedAtMs: Date.now(),
      };
      pendingStageSlots.set(pendingSlotId, pendingSlot);
      const tempPaths: string[] = [];
      try {
        const queryThreadRootId = request.query.threadRootId?.trim() || null;
        const baseAccess = await requireUploadBaseAccess(
          auth,
          request.params.id,
          queryThreadRootId,
        );
        const settings = await getSystemSettings();
        const maxFileBytes = Math.max(1, settings.maxAttachmentMb) * 1024 * 1024;
        let fieldThreadRootId: string | undefined;
        let uploadedFile: StreamedTempFile | null = null;
        try {
          for await (const part of request.parts({
            limits: { fileSize: maxFileBytes, files: 1 },
          })) {
            if (part.type === "field") {
              if (part.fieldname === "threadRootId")
                fieldThreadRootId =
                  typeof part.value === "string" ? part.value : String(part.value ?? "");
            } else if (part.type === "file") {
              if (!uploadedFile)
                uploadedFile = await streamPartToTempFile(
                  part,
                  maxFileBytes,
                  maxFileBytes,
                  tempPaths,
                );
              else part.file.resume();
            }
          }
        } catch (err) {
          if (request.raw.aborted || (request.raw.destroyed && !request.raw.complete))
            throw new HttpError(499, "Загрузка файла отменена");
          throwUploadLimitError(err, settings.maxAttachmentMb);
        }
        const resolvedThreadRootId = fieldThreadRootId?.trim() || queryThreadRootId || null;
        const writeAccess = evaluateConversationAccess(
          auth,
          baseAccess,
          resolvedThreadRootId ? "comment" : "post",
        );
        if (!writeAccess.ok) throw new HttpError(writeAccess.status, writeAccess.error);
        if (resolvedThreadRootId) {
          const refs = await validateMessageParentReferences({
            conversationId: request.params.id,
            threadRootId: resolvedThreadRootId,
          });
          if (!refs.ok) throw new HttpError(refs.status, refs.error);
        }
        if (!uploadedFile) throw new HttpError(400, "Файл не передан");
        const byteLength = uploadedFile.sizeBytes;
        if (byteLength > maxFileBytes)
          throw new HttpError(
            413,
            `Размер файла превышает допустимый лимит (${settings.maxAttachmentMb} МБ)`,
          );
        pendingSlot.estimatedBytes = byteLength;
        const checkAllQuotas = async () => {
          if (isGuest) {
            const gs = getStagedStats({
              ownerKey,
              conversationId: request.params.id,
              clientIp,
              excludePendingSlotId: pendingSlotId,
            });
            if (gs.guestConvBytes + byteLength > MAX_GUEST_CONV_BYTES)
              return {
                ok: false as const,
                status: 413,
                error: "Превышен лимит временного хранилища гостей в этом чате (50 МБ).",
              };
            if (gs.guestGlobalBytes + byteLength > MAX_GUEST_GLOBAL_BYTES)
              return {
                ok: false as const,
                status: 413,
                error: "Превышен общий лимит временного хранилища для гостей (200 МБ).",
              };
          }
          return checkQuotaWithStaged({
            auth,
            newFileSizes: [byteLength],
            conversationId: request.params.id,
            clientIp,
            excludePendingSlotId: pendingSlotId,
          });
        };
        const preS3Quota = await withQuotaLock(async () => {
          const res = await checkAllQuotas();
          if (res.ok) {
            pendingSlot.quotaApproved = true;
            pendingSlot.reservedAtMs = Date.now();
          }
          return res;
        });
        if (!preS3Quota.ok) throw new HttpError(preS3Quota.status, preS3Quota.error);
        const displayFileName = sanitizeDisplayName(uploadedFile.filename);
        const mimeType = uploadedFile.mimetype || "application/octet-stream";
        const kind = detectKind(mimeType, false);
        const s3Key = `attachments/${request.params.id}/${randomUUID()}-${sanitizeS3FileName(displayFileName)}`;
        await uploadStreamToS3({
          key: s3Key,
          body: fs.createReadStream(uploadedFile.tmpPath),
          contentLength: byteLength,
          contentType: mimeType,
        });
        if (request.raw.aborted || (request.raw.destroyed && !request.raw.complete)) {
          void deleteObjectFromS3(s3Key).catch(() => {});
          throw new HttpError(499, "Загрузка файла отменена");
        }
        const stagedId = randomUUID();
        const record: StagedRecord = {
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
        const committed = await withQuotaLock(async () => {
          if (!pendingStageSlots.has(pendingSlotId)) {
            const recheck = await checkAllQuotas();
            if (!recheck.ok) return recheck;
          }
          pendingStageSlots.delete(pendingSlotId);
          stagedAttachments.set(stagedId, record);
          return { ok: true as const };
        });
        if (!committed.ok) {
          void deleteObjectFromS3(s3Key).catch(() => {});
          throw new HttpError(committed.status, committed.error);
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
        if (tempPaths.length > 0) await Promise.allSettled(tempPaths.map((p) => fsp.unlink(p)));
      }
    },
  );

  app.delete<{ Params: { id: string; stagedId: string } }>(
    "/api/v1/conversations/:id/attachments/stage/:stagedId",
    async (request) => {
      const auth = await requireUploadActor(request);
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      if (claimingStagedIds.has(request.params.stagedId))
        throw new HttpError(409, "Файлы уже отправляются, подождите");
      const rec = stagedAttachments.get(request.params.stagedId);
      if (!rec || rec.conversationId !== request.params.id) return { ok: true, deleted: false };
      const isUploader =
        auth.kind === "user" ? rec.uploaderId === auth.sub : rec.ownerKey === getOwnerKey(auth);
      if (!isUploader) {
        const mod = evaluateConversationAccess(auth, readAccess.context, "moderate");
        if (!mod.ok) throw new HttpError(mod.status, mod.error);
      }
      stagedAttachments.delete(rec.id);
      await deleteObjectFromS3(rec.s3Key).catch(() => {});
      return { ok: true, deleted: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/attachments/commit",
    async (request, reply) => {
      const auth = await requireUploadActor(request);
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      const data = parseBody(
        commitStagedSchema,
        request.body,
        "Некорректный список файлов для отправки",
      );
      const uniqueIds = Array.from(new Set(data.stagedIds));
      if (uniqueIds.some((id) => claimingStagedIds.has(id)))
        throw new HttpError(409, "Файлы уже отправляются, подождите");
      uniqueIds.forEach((id) => {
        claimingStagedIds.add(id);
      });
      try {
        const threadRootIdInput = data.threadRootId ?? null;
        const writeAccess = evaluateConversationAccess(
          auth,
          readAccess.context,
          threadRootIdInput ? "comment" : "post",
        );
        if (!writeAccess.ok) throw new HttpError(writeAccess.status, writeAccess.error);
        const ownerKey = getOwnerKey(auth);
        const now = Date.now();
        const records = uniqueIds.map((stagedId) => {
          const rec = stagedAttachments.get(stagedId);
          if (
            !rec ||
            rec.conversationId !== request.params.id ||
            rec.ownerKey !== ownerKey ||
            now - rec.createdAtMs > STAGED_TTL_MS
          )
            throw new HttpError(404, "Один из загруженных файлов устарел или был отменён");
          if ((rec.threadRootId ?? null) !== (threadRootIdInput ?? null))
            throw new HttpError(
              400,
              "Вложение было загружено для другого обсуждения или ленты чата",
            );
          return rec;
        });
        const settings = await getSystemSettings();
        const totalBytes = records.reduce((a, r) => a + r.sizeBytes, 0);
        if (totalBytes > Math.max(1, settings.maxAttachmentMb) * 1024 * 1024 * 2)
          throw new HttpError(
            413,
            `Суммарный размер файлов в одном сообщении превышает ${settings.maxAttachmentMb * 2} МБ`,
          );
        const quota = await withQuotaLock(() =>
          checkQuotaWithStaged({
            auth,
            newFileSizes: records.map((r) => r.sizeBytes),
            conversationId: request.params.id,
            clientIp: request.ip,
            excludeStagedIds: new Set(uniqueIds),
          }),
        );
        if (!quota.ok) throw new HttpError(quota.status, quota.error);
        const refs = await validateMessageParentReferences({
          conversationId: request.params.id,
          threadRootId: threadRootIdInput,
          replyToId: data.replyToId ?? null,
        });
        if (!refs.ok) throw new HttpError(refs.status, refs.error);
        records.forEach((r) => {
          stagedAttachments.delete(r.id);
        });
        try {
          return reply.code(201).send(
            await publishAttachmentMessage({
              auth,
              conversationId: request.params.id,
              files: records,
              totalBytes,
              caption: data.caption,
              replyToId: refs.replyToId,
              threadRootId: refs.threadRootId,
            }),
          );
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 413) {
            records.forEach((r) => {
              stagedAttachments.set(r.id, r);
            });
            throw err;
          }
          await Promise.allSettled(records.map((r) => deleteObjectFromS3(r.s3Key)));
          throw err;
        }
      } finally {
        uniqueIds.forEach((id) => {
          claimingStagedIds.delete(id);
        });
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { token?: string; download?: string } }>(
    "/api/v1/attachments/:id",
    async (request, reply) => {
      const queryToken =
        typeof request.query.token === "string" && request.query.token.trim()
          ? request.query.token.trim()
          : null;
      const auth = await requireAnyAuth(request, queryToken);
      const [row] = await db
        .select()
        .from(attachments)
        .where(eq(attachments.id, assertUuid(request.params.id, 404, "Вложение не найдено")))
        .limit(1);
      if (!row) throw new HttpError(404, "Вложение не найдено");
      const access = await assertConversationAccess(auth, row.conversationId, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const download = request.query.download === "1";
      const inlineSafe = !download && isInlineSafeMimeType(row.mimeType);
      return streamS3ToFastifyReply({
        key: row.s3Key,
        request,
        reply,
        fallbackContentType: row.mimeType,
        fileName: row.fileName,
        download,
        ...(inlineSafe
          ? { cacheControl: "private, max-age=31536000, immutable", etag: `"${row.id}"` }
          : {}),
      });
    },
  );
}
