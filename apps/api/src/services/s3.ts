import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../env.js";

const s3Client = new S3Client({
  endpoint: env.S3_ENDPOINT, region: env.S3_REGION, forcePathStyle: true,
  credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
});

const getS3StatusCode = (err: unknown) => (err && typeof err === "object" ? (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode : undefined);
const getS3ErrorName = (err: unknown) => (err && typeof err === "object" ? String((err as { name?: string; Code?: string }).name ?? (err as { Code?: string }).Code ?? "") : "");

export async function uploadObjectToS3(input: { key: string; body: Buffer; contentType: string }): Promise<void> {
  await s3Client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: input.key, Body: input.body, ContentType: input.contentType }));
}

export async function uploadStreamToS3(input: { key: string; body: Readable; contentLength: number; contentType: string }): Promise<void> {
  await s3Client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: input.key, Body: input.body, ContentLength: input.contentLength, ContentType: input.contentType }));
}

export async function deleteObjectFromS3(key: string): Promise<void> {
  try {
    await s3Client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
  } catch (err) {
    if (getS3StatusCode(err) === 404 || ["NoSuchKey", "NotFound"].includes(getS3ErrorName(err))) return;
    throw err;
  }
}

export async function headObjectSizeFromS3(key: string): Promise<number | null> {
  try {
    const res = await s3Client.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    return typeof res.ContentLength === "number" && Number.isFinite(res.ContentLength) ? res.ContentLength : null;
  } catch { return null; }
}

export async function getObjectFromS3(input: { key: string; range?: string }) {
  const res = await s3Client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: input.key, ...(input.range ? { Range: input.range } : {}) }));
  return {
    body: res.Body, contentType: res.ContentType, contentLength: res.ContentLength,
    contentRange: res.ContentRange, acceptRanges: res.AcceptRanges,
    statusCode: input.range && res.ContentRange ? 206 : 200,
  };
}

const buildContentDisposition = (fileName: string, download: boolean) => {
  const ascii = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_").trim() || "file";
  return `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

const INLINE_SAFE_MIME_TYPES = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm", "video/quicktime",
  "audio/mpeg", "audio/ogg", "audio/wav", "audio/webm", "audio/mp4", "audio/x-m4a",
]);
export const isInlineSafeMimeType = (mimeType: string) => INLINE_SAFE_MIME_TYPES.has(mimeType.split(";")[0]!.trim().toLowerCase());

const normalizeEtag = (raw: string) => { const t = raw.trim(); return t.startsWith('"') || t.startsWith('W/"') ? t : `"${t.replace(/"/g, "")}"`; };
const matchesIfNoneMatch = (hdr: string | string[] | undefined, etag: string) => {
  if (!hdr) return false;
  const target = etag.replace(/^W\//, "");
  return (Array.isArray(hdr) ? hdr.join(",") : hdr).split(",").map((s) => s.trim()).some((c) => c === "*" || c.replace(/^W\//, "") === target);
};

export async function streamS3ToFastifyReply(input: {
  key: string; request: FastifyRequest; reply: FastifyReply; fallbackContentType?: string;
  fileName: string; download?: boolean; etag?: string; cacheControl?: string; extraHeaders?: Record<string, string>;
}) {
  const normalizedEtag = input.etag ? normalizeEtag(input.etag) : undefined;
  const rangeHeader = typeof input.request.headers.range === "string" ? input.request.headers.range : undefined;
  const applyExtraHeaders = () => { if (input.extraHeaders) for (const [h, v] of Object.entries(input.extraHeaders)) input.reply.header(h, v); };

  if (normalizedEtag && !rangeHeader && matchesIfNoneMatch(input.request.headers["if-none-match"], normalizedEtag)) {
    input.reply.header("ETag", normalizedEtag).header("Cache-Control", input.cacheControl ?? "private, no-store");
    applyExtraHeaders();
    return input.reply.code(304).send();
  }

  try {
    const obj = await getObjectFromS3({ key: input.key, range: rangeHeader });
    if (!obj.body) return input.reply.code(404).send({ error: "Файл не найден" });
    const resolvedCt = (obj.contentType || input.fallbackContentType || "application/octet-stream").split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
    const isInlineSafe = INLINE_SAFE_MIME_TYPES.has(resolvedCt);
    const cacheCtrl = !input.download && !isInlineSafe ? "private, no-store" : (input.cacheControl ?? "private, no-store");

    input.reply.code(obj.statusCode)
      .header("Content-Type", resolvedCt)
      .header("Accept-Ranges", obj.acceptRanges || "bytes")
      .header("Content-Disposition", buildContentDisposition(input.fileName, Boolean(input.download) || !isInlineSafe))
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Cache-Control", cacheCtrl);
    if (normalizedEtag && cacheCtrl !== "private, no-store") input.reply.header("ETag", normalizedEtag);
    applyExtraHeaders();
    if (typeof obj.contentLength === "number") input.reply.header("Content-Length", String(obj.contentLength));
    if (obj.contentRange) input.reply.header("Content-Range", obj.contentRange);

    if (obj.body instanceof Readable) return input.reply.send(obj.body);
    if (typeof (obj.body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === "function") {
      return input.reply.send(Buffer.from(await (obj.body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray()));
    }
    return input.reply.send(obj.body);
  } catch (err) {
    const status = getS3StatusCode(err), name = getS3ErrorName(err);
    if (status === 404 || name === "NoSuchKey" || name === "NotFound") return input.reply.code(404).send({ error: "Файл не найден в хранилище" });
    if (status === 416 || name === "InvalidRange") return input.reply.code(416).send({ error: "Некорректный Range-запрос" });
    throw err;
  }
}
