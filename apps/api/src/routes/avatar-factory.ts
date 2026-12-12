import { randomUUID } from "node:crypto";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  HttpError,
  assertUuid,
  extractCookieToken,
  isFileTooLargeError,
  requireAnyAuth,
  requireUser,
} from "../lib/http.js";
import type { AnyAuthToken, UserTokenPayload } from "../services/auth.js";
import { deleteObjectFromS3, streamS3ToFastifyReply, uploadObjectToS3 } from "../services/s3.js";
import {
  buildSignedAvatarUrl,
  inspectImageMagicBytes,
  verifyAvatarSignature,
} from "../services/user-profile.js";

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_AVATAR_MIMES = new Map<string, string>([
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
]);

async function readMultipartImage(request: FastifyRequest): Promise<{
  buffer: Buffer;
  ext: string;
  mimeType: string;
}> {
  if (!request.isMultipart()) {
    throw new HttpError(400, "Ожидается multipart/form-data запрос");
  }

  let file: Awaited<ReturnType<typeof request.file>>;
  try {
    file = await request.file({ limits: { fileSize: MAX_AVATAR_BYTES, files: 1 } });
  } catch (err) {
    if (isFileTooLargeError(err)) {
      throw new HttpError(413, "Максимальный размер аватара — 5 МБ");
    }
    throw err;
  }

  if (!file) {
    throw new HttpError(400, "Файл изображения не передан");
  }

  const rawMime = (file.mimetype || "").split(";")[0]!.trim().toLowerCase();
  if (rawMime && rawMime !== "application/octet-stream" && !ALLOWED_AVATAR_MIMES.has(rawMime)) {
    file.file.resume();
    throw new HttpError(400, "Поддерживаются только изображения PNG, JPEG, WebP или GIF");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    for await (const chunk of file.file) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_AVATAR_BYTES) {
        file.file.resume();
        throw new HttpError(413, "Максимальный размер аватара — 5 МБ");
      }
      chunks.push(buf);
    }
  } catch (err) {
    file.file.resume();
    if (err instanceof HttpError) throw err;
    if (isFileTooLargeError(err)) {
      throw new HttpError(413, "Максимальный размер аватара — 5 МБ");
    }
    throw err;
  }

  if (file.file.truncated) {
    throw new HttpError(413, "Максимальный размер аватара — 5 МБ");
  }
  if (totalBytes === 0) {
    throw new HttpError(400, "Пустой файл изображения");
  }

  const buffer = Buffer.concat(chunks);
  const detected = inspectImageMagicBytes(buffer);
  if (!detected) {
    throw new HttpError(
      400,
      "Файл не является допустимым изображением (PNG, JPEG, WebP или GIF)",
    );
  }
  return { buffer, ext: detected.ext, mimeType: detected.mimeType };
}

export interface AvatarRouteConfig<TParams extends Record<string, string> = Record<string, string>> {
  kind: "user" | "conversation";
  uploadPath: string;
  deletePath: string;
  streamPath: string;
  s3Prefix: string;
  notFoundMessage: string;
  downloadNamePrefix: string;
  resolveTargetForManage: (
    request: FastifyRequest<{ Params: TParams }>,
    auth: UserTokenPayload,
  ) => Promise<string>;
  saveAvatar: (params: {
    targetId: string;
    avatarUrl: string;
    s3Key: string;
    mimeType: string;
  }) => Promise<{ prevS3Key: string | null; payload: unknown } | null>;
  clearAvatar: (
    targetId: string,
  ) => Promise<{ prevS3Key: string | null; payload: unknown } | null>;
  onUploadComplete?: (
    targetId: string,
    payload: unknown,
    auth: UserTokenPayload,
    request: FastifyRequest,
  ) => Promise<unknown> | unknown;
  onDeleteComplete?: (
    targetId: string,
    payload: unknown,
    auth: UserTokenPayload,
    request: FastifyRequest,
  ) => Promise<unknown> | unknown;
  loadForStream: (targetId: string) => Promise<{
    avatarS3Key: string | null;
    avatarMimeType: string | null;
    meta?: unknown;
  } | null>;
  authorizeStream: (params: {
    auth: AnyAuthToken;
    targetId: string;
    row: { avatarS3Key: string | null; avatarMimeType: string | null; meta?: unknown } | null;
  }) => Promise<void>;
}

/**
 * Registers standardized upload, delete, and signed S3 stream routes for entity avatars.
 */
export function registerAvatarRoutes<TParams extends Record<string, string>>(
  app: FastifyInstance,
  cfg: AvatarRouteConfig<TParams>,
): void {
  app.post<{ Params: TParams }>(cfg.uploadPath, async (request, reply) => {
    const auth = await requireUser(request);
    const targetId = await cfg.resolveTargetForManage(request, auth);
    const { buffer, ext, mimeType } = await readMultipartImage(request);

    const s3Key = `${cfg.s3Prefix}/${targetId}/${randomUUID()}${ext}`;
    const avatarUrl = buildSignedAvatarUrl(cfg.kind, targetId, String(Date.now()));
    await uploadObjectToS3({ key: s3Key, body: buffer, contentType: mimeType });

    let saved: { prevS3Key: string | null; payload: unknown } | null = null;
    try {
      saved = await cfg.saveAvatar({ targetId, avatarUrl, s3Key, mimeType });
    } catch (err) {
      await deleteObjectFromS3(s3Key).catch(() => {});
      throw err;
    }

    if (!saved) {
      await deleteObjectFromS3(s3Key).catch(() => {});
      throw new HttpError(404, cfg.notFoundMessage);
    }

    if (saved.prevS3Key && saved.prevS3Key !== s3Key) {
      void deleteObjectFromS3(saved.prevS3Key).catch(() => {});
    }

    const body = cfg.onUploadComplete
      ? await cfg.onUploadComplete(targetId, saved.payload, auth, request)
      : saved.payload;
    return reply.send(body);
  });

  app.delete<{ Params: TParams }>(cfg.deletePath, async (request, reply) => {
    const auth = await requireUser(request);
    const targetId = await cfg.resolveTargetForManage(request, auth);

    const cleared = await cfg.clearAvatar(targetId);
    if (!cleared) {
      throw new HttpError(404, cfg.notFoundMessage);
    }

    if (cleared.prevS3Key) {
      void deleteObjectFromS3(cleared.prevS3Key).catch(() => {});
    }

    const body = cfg.onDeleteComplete
      ? await cfg.onDeleteComplete(targetId, cleared.payload, auth, request)
      : cleared.payload;
    return reply.send(body);
  });

  app.get<{
    Params: { id: string };
    Querystring: { v?: string; sig?: string; token?: string };
  }>(cfg.streamPath, async (request, reply) => {
    const targetId = assertUuid(request.params.id, 404, "Аватар не найден");
    const v =
      typeof request.query.v === "string" && request.query.v.length > 0
        ? request.query.v
        : undefined;
    const sig =
      typeof request.query.sig === "string" && request.query.sig.length > 0
        ? request.query.sig
        : undefined;
    const hasValidSig = verifyAvatarSignature(cfg.kind, targetId, v, sig);

    let auth: AnyAuthToken | null = null;
    if (!hasValidSig) {
      const queryToken =
        typeof request.query.token === "string" && request.query.token.trim().length > 0
          ? request.query.token.trim()
          : null;
      const cookieOrHeaderToken = queryToken ?? extractCookieToken(request.headers.cookie);
      if (!request.headers.authorization && !cookieOrHeaderToken) {
        throw new HttpError(
          sig !== undefined ? 403 : 401,
          sig !== undefined ? "Недействительная подпись аватара" : "Unauthorized",
        );
      }
      auth = await requireAnyAuth(request, cookieOrHeaderToken);
    }

    const row = await cfg.loadForStream(targetId);
    if (!hasValidSig && auth) {
      await cfg.authorizeStream({ auth, targetId, row });
    }

    if (!row || !row.avatarS3Key) {
      throw new HttpError(404, "Аватар не найден");
    }

    const fileName = `${cfg.downloadNamePrefix}${path.extname(row.avatarS3Key) || ".png"}`;
    const cacheControl =
      hasValidSig && v ? "private, max-age=31536000, immutable" : "private, no-cache";
    return streamS3ToFastifyReply({
      key: row.avatarS3Key,
      request: request as FastifyRequest,
      reply: reply as FastifyReply,
      fallbackContentType: row.avatarMimeType ?? "image/png",
      fileName,
      cacheControl,
      etag: `"${row.avatarS3Key}"`,
    });
  });
}
