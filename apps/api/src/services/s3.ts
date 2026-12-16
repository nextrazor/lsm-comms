import { createHash, createHmac } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../env.js";
import { matchesIfNoneMatch, normalizeEtag } from "../lib/http.js";

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
const S3_REQUEST_TIMEOUT_MS = 30_000;
const S3_STREAM_UPLOAD_TIMEOUT_MS = 120_000;
const S3_MAX_ATTEMPTS = 3;
const S3_RETRY_DELAYS_MS = [200, 600] as const;
const RETRYABLE_S3_STATUSES = new Set([500, 502, 503, 504]);
const RETRYABLE_S3_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);
const baseEndpoint = new URL(env.S3_ENDPOINT);
const basePath = baseEndpoint.pathname.replace(/\/+$/, "");

let cachedSigningKey: { date: string; key: Buffer } | null = null;
const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmacBuf = (key: Buffer | string, data: string) =>
  createHmac("sha256", key).update(data, "utf8").digest();
const encodeRfc3986 = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function getSigningKey(dateStamp: string): Buffer {
  if (cachedSigningKey?.date === dateStamp) return cachedSigningKey.key;
  const kDate = hmacBuf(`AWS4${env.S3_SECRET_KEY}`, dateStamp);
  const kRegion = hmacBuf(kDate, env.S3_REGION);
  const kService = hmacBuf(kRegion, "s3");
  const key = hmacBuf(kService, "aws4_request");
  cachedSigningKey = { date: dateStamp, key };
  return key;
}

class S3HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = code || "S3HttpError";
  }
}

function buildSignedS3Request(
  method: "GET" | "HEAD" | "PUT" | "DELETE",
  key: string,
  payloadHash: string,
  extraHeaders?: Record<string, string>,
): { url: URL; headers: Record<string, string> } {
  const pathName = `${basePath}/${encodeRfc3986(env.S3_BUCKET)}/${key.split("/").map(encodeRfc3986).join("/")}`;
  const url = new URL(pathName, baseEndpoint.origin);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const signHeaders: Record<string, string> = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const headers: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      const low = k.toLowerCase();
      signHeaders[low] = v;
      headers[low] = v;
    }
  }
  const signedKeys = Object.keys(signHeaders).sort();
  const canonicalHeaders = signedKeys
    .map((k) => `${k}:${signHeaders[k]!.trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const signedHeaders = signedKeys.join(";");
  const canonicalRequest = `${method}\n${url.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/${env.S3_REGION}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const signature = createHmac("sha256", getSigningKey(dateStamp))
    .update(stringToSign, "utf8")
    .digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${env.S3_ACCESS_KEY}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { url, headers };
}

function parseS3Error(status: number, text: string, method: string, key: string): S3HttpError {
  const code =
    /<Code>([^<]+)<\/Code>/i.exec(text)?.[1]?.trim() ||
    (status === 404 ? "NoSuchKey" : status === 416 ? "InvalidRange" : `HTTP_${status}`);
  return new S3HttpError(status, code, `S3 ${method} ${key} failed (${status} ${code})`);
}

function isTransientS3Error(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  const code = (err as { code?: string }).code ?? cause?.code ?? "";
  if (code && RETRYABLE_S3_ERROR_CODES.has(code)) return true;
  const msg = `${err.message} ${cause?.message ?? ""}`.toLowerCase();
  return (
    msg.includes("fetch failed") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("socket hang up")
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function s3Fetch(
  method: "GET" | "HEAD" | "PUT" | "DELETE",
  key: string,
  opts?: { body?: Buffer; payloadHash?: string; headers?: Record<string, string> },
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= S3_MAX_ATTEMPTS; attempt++) {
    const { url, headers } = buildSignedS3Request(
      method,
      key,
      opts?.payloadHash ?? EMPTY_SHA256,
      opts?.headers,
    );
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      const timeoutErr = new Error(
        `S3 ${method} ${key} timed out after ${S3_REQUEST_TIMEOUT_MS}ms`,
      );
      timeoutErr.name = "TimeoutError";
      controller.abort(timeoutErr);
    }, S3_REQUEST_TIMEOUT_MS);
    const init: RequestInit = { method, headers, signal: controller.signal };
    if (opts?.body !== undefined) init.body = opts.body as RequestInit["body"];
    try {
      const res = await fetch(url, init);
      clearTimeout(timeoutId);
      if (RETRYABLE_S3_STATUSES.has(res.status) && attempt < S3_MAX_ATTEMPTS) {
        await res.body?.cancel().catch(() => {});
        await sleep(S3_RETRY_DELAYS_MS[attempt - 1] ?? 600);
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timeoutId);
      lastError = err;
      if (attempt < S3_MAX_ATTEMPTS && isTransientS3Error(err)) {
        await sleep(S3_RETRY_DELAYS_MS[attempt - 1] ?? 600);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function throwS3Error(res: Response, method: string, key: string): Promise<never> {
  throw parseS3Error(
    res.status,
    method === "HEAD" ? "" : await res.text().catch(() => ""),
    method,
    key,
  );
}

export async function uploadObjectToS3(input: {
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  const res = await s3Fetch("PUT", input.key, {
    body: input.body,
    payloadHash: sha256Hex(input.body),
    headers: { "content-type": input.contentType, "content-length": String(input.body.length) },
  });
  if (!res.ok) await throwS3Error(res, "PUT", input.key);
  await res.body?.cancel().catch(() => {});
}

export async function uploadStreamToS3(input: {
  key: string;
  body: Readable;
  contentLength: number;
  contentType: string;
}): Promise<void> {
  const { url, headers } = buildSignedS3Request("PUT", input.key, UNSIGNED_PAYLOAD, {
    "content-type": input.contentType,
    "content-length": String(input.contentLength),
  });
  const requester = url.protocol === "https:" ? httpsRequest : httpRequest;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      input.body.destroy();
      req.destroy();
      reject(err);
    };
    const req = requester(url, { method: "PUT", headers }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 200 && status < 300) {
        res.resume();
        res.once("end", () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        });
        res.once("close", () => {
          if (!settled && !res.complete)
            fail(new Error(`S3 PUT ${input.key} response closed prematurely`));
        });
        res.once("error", fail);
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (c: Buffer) => {
        if (total < 16_384) {
          chunks.push(c);
          total += c.length;
        }
      });
      res.once("end", () =>
        fail(parseS3Error(status, Buffer.concat(chunks).toString("utf8"), "PUT", input.key)),
      );
      res.once("error", fail);
    });
    req.setTimeout(S3_STREAM_UPLOAD_TIMEOUT_MS, () =>
      fail(new Error(`S3 PUT ${input.key} timed out after ${S3_STREAM_UPLOAD_TIMEOUT_MS}ms`)),
    );
    req.once("error", fail);
    input.body.once("error", fail);
    input.body.pipe(req);
  });
}

export async function deleteObjectFromS3(key: string): Promise<void> {
  const res = await s3Fetch("DELETE", key);
  if (res.ok || res.status === 404) {
    await res.body?.cancel().catch(() => {});
    return;
  }
  const text = await res.text().catch(() => "");
  const code = /<Code>([^<]+)<\/Code>/i.exec(text)?.[1]?.trim() || "";
  if (code === "NoSuchKey" || code === "NotFound") return;
  throw new S3HttpError(
    res.status,
    code || `HTTP_${res.status}`,
    `S3 DELETE ${key} failed (${res.status})`,
  );
}

export async function readObjectBufferFromS3(
  key: string,
  maxBytes = 12_288,
): Promise<Buffer | null> {
  try {
    const res = await s3Fetch("GET", key, {
      headers: { range: `bytes=0-${Math.max(0, maxBytes - 1)}` },
    });
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr.slice(0, maxBytes));
  } catch {
    return null;
  }
}

export async function headObjectSizeFromS3(key: string): Promise<number | null> {
  try {
    const res = await s3Fetch("HEAD", key);
    await res.body?.cancel().catch(() => {});
    if (!res.ok) return null;
    const len = Number(res.headers.get("content-length"));
    return Number.isFinite(len) && len >= 0 ? len : null;
  } catch {
    return null;
  }
}

async function headObjectFromS3(key: string) {
  const res = await s3Fetch("HEAD", key);
  if (!res.ok) await throwS3Error(res, "HEAD", key);
  await res.body?.cancel().catch(() => {});
  const lenRaw = res.headers.get("content-length");
  const parsedLen = lenRaw !== null ? Number(lenRaw) : NaN;
  return {
    contentType: res.headers.get("content-type") ?? undefined,
    contentLength: Number.isFinite(parsedLen) ? parsedLen : undefined,
    acceptRanges: res.headers.get("accept-ranges") ?? undefined,
  };
}

async function getObjectFromS3(input: { key: string; range?: string }) {
  const res = await s3Fetch(
    "GET",
    input.key,
    input.range ? { headers: { range: input.range } } : undefined,
  );
  if (!res.ok) await throwS3Error(res, "GET", input.key);
  const lenRaw = res.headers.get("content-length");
  const parsedLen = lenRaw !== null ? Number(lenRaw) : NaN;
  const contentRange = res.headers.get("content-range") ?? undefined;
  return {
    body: res.body
      ? Readable.fromWeb(res.body as WebReadableStream<Uint8Array>)
      : Readable.from([]),
    contentType: res.headers.get("content-type") ?? undefined,
    contentLength: Number.isFinite(parsedLen) ? parsedLen : undefined,
    contentRange,
    acceptRanges: res.headers.get("accept-ranges") ?? undefined,
    statusCode: input.range && contentRange ? 206 : res.status === 206 ? 206 : 200,
  };
}

const buildContentDisposition = (fileName: string, download: boolean) => {
  const ascii =
    fileName
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/["\\]/g, "_")
      .trim() || "file";
  return `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

const INLINE_SAFE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "audio/mp4",
  "audio/x-m4a",
]);
export const isInlineSafeMimeType = (mimeType: string) =>
  INLINE_SAFE_MIME_TYPES.has(mimeType.split(";")[0]!.trim().toLowerCase());

export async function streamS3ToFastifyReply(input: {
  key: string;
  request: FastifyRequest;
  reply: FastifyReply;
  fallbackContentType?: string;
  fileName: string;
  download?: boolean;
  etag?: string;
  cacheControl?: string;
  extraHeaders?: Record<string, string>;
  transformBody?: (body: Readable) => Readable;
}) {
  const normalizedEtag = input.etag ? normalizeEtag(input.etag) : undefined;
  const rangeHeader =
    typeof input.request.headers.range === "string" ? input.request.headers.range : undefined;
  const applyExtraHeaders = () => {
    if (input.extraHeaders)
      for (const [h, v] of Object.entries(input.extraHeaders)) input.reply.header(h, v);
  };

  if (
    normalizedEtag &&
    !rangeHeader &&
    matchesIfNoneMatch(input.request.headers["if-none-match"], normalizedEtag)
  ) {
    input.reply
      .header("ETag", normalizedEtag)
      .header("Cache-Control", input.cacheControl ?? "private, no-store");
    applyExtraHeaders();
    return input.reply.code(304).send();
  }

  try {
    const isHead = input.request.method === "HEAD";
    const obj = isHead
      ? {
          ...(await headObjectFromS3(input.key)),
          statusCode: 200,
          contentRange: undefined,
          body: null,
        }
      : await getObjectFromS3({ key: input.key, range: rangeHeader });
    const resolvedCt =
      (obj.contentType || input.fallbackContentType || "application/octet-stream")
        .split(";")[0]!
        .trim()
        .toLowerCase() || "application/octet-stream";
    const isInlineSafe = INLINE_SAFE_MIME_TYPES.has(resolvedCt);
    const cacheCtrl =
      !input.download && !isInlineSafe
        ? "private, no-store"
        : (input.cacheControl ?? "private, no-store");

    input.reply
      .code(obj.statusCode)
      .header("Content-Type", resolvedCt)
      .header("Accept-Ranges", obj.acceptRanges || "bytes")
      .header(
        "Content-Disposition",
        buildContentDisposition(input.fileName, Boolean(input.download) || !isInlineSafe),
      )
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Cache-Control", cacheCtrl);
    if (normalizedEtag && cacheCtrl !== "private, no-store")
      input.reply.header("ETag", normalizedEtag);
    applyExtraHeaders();
    if (typeof obj.contentLength === "number")
      input.reply.header("Content-Length", String(obj.contentLength));
    if (obj.contentRange) input.reply.header("Content-Range", obj.contentRange);

    const responseBody = isHead
      ? Readable.from([])
      : obj.body && input.transformBody
        ? input.transformBody(obj.body)
        : obj.body;
    return input.reply.send(responseBody);
  } catch (err) {
    if (err instanceof S3HttpError) {
      if (err.statusCode === 404 || err.code === "NoSuchKey" || err.code === "NotFound")
        return input.reply.code(404).send({ error: "Файл не найден в хранилище" });
      if (err.statusCode === 416 || err.code === "InvalidRange")
        return input.reply.code(416).send({ error: "Некорректный Range-запрос" });
    }
    if (
      isTransientS3Error(err) ||
      (err instanceof S3HttpError && RETRYABLE_S3_STATUSES.has(err.statusCode))
    ) {
      input.request.log.warn({ err, key: input.key }, "Transient S3 error while streaming object");
      return input.reply.code(503).send({
        error: "Хранилище файлов временно недоступно. Попробуйте ещё раз через несколько секунд.",
      });
    }
    throw err;
  }
}
