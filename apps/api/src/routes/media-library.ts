import { randomUUID } from "node:crypto";
import type {} from "@fastify/multipart";
import { type MediaLibraryItemDTO, mediaLibraryKindSchema } from "@lsm/shared";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { mediaLibraryItems } from "../db/schema.js";
import {
  assertUuid,
  HttpError,
  isFileTooLargeError,
  requireAnyAuth,
  requireEmployee,
  sanitizeS3FileName,
  sendJsonWithEtag,
} from "../lib/http.js";
import { extractBearerToken, verifyAuthToken } from "../services/auth.js";
import { streamS3ToFastifyReply, uploadObjectToS3 } from "../services/s3.js";
import { inspectImageMagicBytes } from "../services/user-profile.js";

const MAX_MEDIA_LIBRARY_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/webp", "image/gif", "image/jpeg"]);

const BUILT_IN_STICKERS: MediaLibraryItemDTO[] = [
  ["ok", "Ок!"],
  ["on-call", "На созвоне"],
  ["deploy", "В прод!"],
  ["lgtm", "LGTM"],
  ["coffee", "Кофе-брейк"],
  ["fire", "Срочно!"],
  ["thanks", "Спасибо!"],
  ["thinking", "Думаю..."],
].map(([slug, title]) => ({
  id: `builtin-sticker-${slug}`,
  kind: "sticker",
  packName: "Корпоративный",
  title: title!,
  url: `/stickers/${slug}.png`,
  mimeType: "image/png",
  isBuiltIn: true,
}));

const BUILT_IN_GIFS: MediaLibraryItemDTO[] = [
  ["thumbs-up", "Класс!"],
  ["party", "Праздник"],
  ["rocket", "Поехали!"],
  ["fire", "Огонь!"],
  ["clap", "Аплодисменты"],
  ["check", "Готово"],
].map(([slug, title]) => ({
  id: `builtin-gif-${slug}`,
  kind: "gif",
  packName: "Анимации",
  title: title!,
  url: `/gifs/${slug}.gif`,
  mimeType: "image/gif",
  isBuiltIn: true,
}));

const toMediaLibraryDTO = (r: typeof mediaLibraryItems.$inferSelect): MediaLibraryItemDTO => ({
  id: r.id,
  kind: r.kind,
  packName: r.packName,
  title: r.title,
  url: `/api/v1/media-library/${r.id}`,
  mimeType: r.mimeType,
  isBuiltIn: false,
});

export async function registerMediaLibraryRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/media-library", async (request, reply) => {
    await requireAnyAuth(request);
    const items = (
      await db.select().from(mediaLibraryItems).orderBy(desc(mediaLibraryItems.createdAt))
    ).map(toMediaLibraryDTO);
    return sendJsonWithEtag(request, reply, {
      stickers: [...items.filter((i) => i.kind === "sticker"), ...BUILT_IN_STICKERS],
      gifs: [...items.filter((i) => i.kind === "gif"), ...BUILT_IN_GIFS],
    });
  });

  app.post("/api/v1/media-library", async (request, reply) => {
    const auth = await requireEmployee(
      request,
      "Загрузка стикеров и GIF доступна только сотрудникам",
    );
    if (!request.isMultipart()) throw new HttpError(400, "Ожидается multipart/form-data запрос");

    let kindRaw: string | undefined;
    let titleRaw: string | undefined;
    let packNameRaw: string | undefined;
    let uploaded: { buffer: Buffer; filename: string; mimetype: string } | null = null;
    try {
      for await (const part of request.parts({
        limits: { fileSize: MAX_MEDIA_LIBRARY_BYTES, files: 1, fields: 10 },
      })) {
        if (part.type === "field") {
          const v = typeof part.value === "string" ? part.value : String(part.value ?? "");
          if (part.fieldname === "kind") kindRaw = v;
          else if (part.fieldname === "title") titleRaw = v;
          else if (part.fieldname === "packName") packNameRaw = v;
        } else if (part.type === "file") {
          if (!uploaded) {
            const buffer = await part.toBuffer();
            if (part.file.truncated || buffer.length > MAX_MEDIA_LIBRARY_BYTES) {
              throw new HttpError(413, "Размер файла превышает допустимый лимит (10 МБ)");
            }
            uploaded = {
              buffer,
              filename: part.filename || "media",
              mimetype: part.mimetype || "application/octet-stream",
            };
          } else part.file.resume();
        }
      }
    } catch (err) {
      if (isFileTooLargeError(err))
        throw new HttpError(413, "Размер файла превышает допустимый лимит (10 МБ)");
      throw err;
    }

    const parsedKind = mediaLibraryKindSchema.safeParse(kindRaw?.trim());
    if (!parsedKind.success)
      throw new HttpError(400, "Некорректный тип медиа (ожидается sticker или gif)");
    const title = titleRaw?.trim() ?? "";
    if (title.length < 1 || title.length > 80)
      throw new HttpError(400, "Укажите название от 1 до 80 символов");
    if (!uploaded) throw new HttpError(400, "Файл не передан");

    const mimeType = uploaded.mimetype.toLowerCase();
    const detected = inspectImageMagicBytes(uploaded.buffer);
    if (!ALLOWED_MIME_TYPES.has(mimeType) || !detected) {
      throw new HttpError(400, "Неподдерживаемый формат файла. Допустимы: PNG, WebP, GIF, JPEG");
    }

    const kind = parsedKind.data;
    const packName =
      packNameRaw?.trim().slice(0, 60) || (kind === "gif" ? "Анимации" : "Корпоративный");
    const s3Key = `media-library/${kind}/${randomUUID()}-${sanitizeS3FileName(uploaded.filename)}`;
    await uploadObjectToS3({ key: s3Key, body: uploaded.buffer, contentType: detected.mimeType });
    const [inserted] = await db
      .insert(mediaLibraryItems)
      .values({
        kind,
        packName,
        title,
        s3Key,
        mimeType: detected.mimeType,
        createdById: auth.sub,
      })
      .returning();
    return reply.code(201).send({ item: toMediaLibraryDTO(inserted!) });
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    "/api/v1/media-library/:id",
    async (request, reply) => {
      const qToken =
        typeof request.query.token === "string" ? request.query.token.trim() || null : null;
      const token = extractBearerToken(request.headers.authorization) ?? qToken;
      if (!token || !(await verifyAuthToken(token))) throw new HttpError(401, "Unauthorized");

      const id = assertUuid(request.params.id, 404, "Элемент медиабиблиотеки не найден");
      const [row] = await db
        .select()
        .from(mediaLibraryItems)
        .where(eq(mediaLibraryItems.id, id))
        .limit(1);
      if (!row) throw new HttpError(404, "Элемент медиабиблиотеки не найден");

      return streamS3ToFastifyReply({
        key: row.s3Key,
        request,
        reply,
        fallbackContentType: row.mimeType,
        fileName: row.title,
        cacheControl: "private, max-age=31536000, immutable",
        etag: `"${row.id}"`,
      });
    },
  );
}
