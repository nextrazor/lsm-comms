import { randomUUID } from "node:crypto";
import type {} from "@fastify/multipart";
import { type MediaLibraryItemDTO, mediaLibraryKindSchema } from "@lsm/shared";
import { and, eq, inArray, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { mediaLibraryItems, userMediaLibraryItems, users } from "../db/schema.js";
import {
  assertUuid,
  HttpError,
  isFileTooLargeError,
  requireAnyAuth,
  requireEmployee,
  requireUser,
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

function toMediaLibraryDTO(
  r: typeof mediaLibraryItems.$inferSelect,
  meta?: { isSaved?: boolean; isOwner?: boolean; createdByName?: string },
): MediaLibraryItemDTO {
  return {
    id: r.id,
    kind: r.kind,
    packName: r.packName,
    title: r.title,
    url: `/api/v1/media-library/${r.id}`,
    mimeType: r.mimeType,
    isBuiltIn: false,
    ...(meta?.isSaved !== undefined ? { isSaved: meta.isSaved } : {}),
    ...(meta?.isOwner !== undefined ? { isOwner: meta.isOwner } : {}),
    ...(meta?.createdByName !== undefined ? { createdByName: meta.createdByName } : {}),
  };
}

async function resolveCreatorName(createdById: string | null): Promise<string | undefined> {
  if (!createdById) return undefined;
  const [creator] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, createdById))
    .limit(1);
  return creator?.displayName;
}

export async function registerMediaLibraryRoutes(app: FastifyInstance): Promise<void> {
  // Personal items ONLY (uploaded by or explicitly saved by current user) + built-in defaults.
  // No global public catalog of other users' uploads.
  app.get("/api/v1/media-library", async (request, reply) => {
    const auth = await requireAnyAuth(request);
    reply.header("Vary", "Authorization");

    if (auth.kind !== "user") {
      return sendJsonWithEtag(request, reply, {
        stickers: BUILT_IN_STICKERS,
        gifs: BUILT_IN_GIFS,
      });
    }

    const savedRows = await db
      .select({
        itemId: userMediaLibraryItems.itemId,
        savedAt: userMediaLibraryItems.savedAt,
      })
      .from(userMediaLibraryItems)
      .where(eq(userMediaLibraryItems.userId, auth.sub));

    const savedAtById = new Map(savedRows.map((r) => [r.itemId, r.savedAt.getTime()]));
    const savedIds = [...savedAtById.keys()];
    const ownerVisible = and(
      eq(mediaLibraryItems.createdById, auth.sub),
      eq(mediaLibraryItems.creatorSaved, true),
    );

    const rows = await db
      .select()
      .from(mediaLibraryItems)
      .where(
        savedIds.length > 0
          ? or(inArray(mediaLibraryItems.id, savedIds), ownerVisible)
          : ownerVisible,
      );

    rows.sort((a, b) => {
      const ta = savedAtById.get(a.id) ?? a.createdAt.getTime();
      const tb = savedAtById.get(b.id) ?? b.createdAt.getTime();
      if (tb !== ta) return tb - ta;
      return a.id.localeCompare(b.id);
    });

    const items = rows.map((r) =>
      toMediaLibraryDTO(r, { isSaved: true, isOwner: r.createdById === auth.sub }),
    );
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
        creatorSaved: true,
      })
      .returning();

    await db
      .insert(userMediaLibraryItems)
      .values({ userId: auth.sub, itemId: inserted!.id })
      .onConflictDoNothing();

    return reply.code(201).send({
      item: toMediaLibraryDTO(inserted!, { isSaved: true, isOwner: true }),
    });
  });

  // Preview metadata + save status for a GIF/sticker seen in chat (opt-in discovery)
  app.get<{ Params: { id: string } }>("/api/v1/media-library/:id/meta", async (request) => {
    const auth = await requireAnyAuth(request);
    const id = assertUuid(request.params.id, 404, "Элемент медиабиблиотеки не найден");
    const [row] = await db
      .select()
      .from(mediaLibraryItems)
      .where(eq(mediaLibraryItems.id, id))
      .limit(1);
    if (!row) throw new HttpError(404, "Элемент медиабиблиотеки не найден");

    const viewerId = auth.kind === "user" ? auth.sub : null;
    const isOwner = Boolean(viewerId && row.createdById === viewerId);
    const [savedRow, createdByName] = await Promise.all([
      viewerId
        ? db
            .select({ itemId: userMediaLibraryItems.itemId })
            .from(userMediaLibraryItems)
            .where(
              and(eq(userMediaLibraryItems.userId, viewerId), eq(userMediaLibraryItems.itemId, id)),
            )
            .limit(1)
            .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
      resolveCreatorName(row.createdById),
    ]);

    const isSaved = Boolean(savedRow) || (isOwner && row.creatorSaved);
    return {
      item: toMediaLibraryDTO(row, { isSaved, isOwner, createdByName }),
    };
  });

  // Opt-in save a GIF/sticker seen in chat to the current user's personal collection
  app.post<{ Params: { id: string } }>("/api/v1/media-library/:id/save", async (request) => {
    const auth = await requireUser(request);
    const id = assertUuid(request.params.id, 404, "Элемент медиабиблиотеки не найден");
    const [row] = await db
      .select()
      .from(mediaLibraryItems)
      .where(eq(mediaLibraryItems.id, id))
      .limit(1);
    if (!row) throw new HttpError(404, "Элемент медиабиблиотеки не найден");

    await db
      .insert(userMediaLibraryItems)
      .values({ userId: auth.sub, itemId: id })
      .onConflictDoNothing();

    if (row.createdById === auth.sub && !row.creatorSaved) {
      await db
        .update(mediaLibraryItems)
        .set({ creatorSaved: true })
        .where(eq(mediaLibraryItems.id, id));
    }

    const createdByName = await resolveCreatorName(row.createdById);
    return {
      item: toMediaLibraryDTO(row, {
        isSaved: true,
        isOwner: row.createdById === auth.sub,
        createdByName,
      }),
    };
  });

  // Remove a GIF/sticker from the current user's personal collection (keeps chat history & peers intact)
  app.delete<{ Params: { id: string } }>("/api/v1/media-library/:id/save", async (request) => {
    const auth = await requireUser(request);
    const id = assertUuid(request.params.id, 404, "Элемент медиабиблиотеки не найден");
    await db
      .delete(userMediaLibraryItems)
      .where(and(eq(userMediaLibraryItems.userId, auth.sub), eq(userMediaLibraryItems.itemId, id)));
    await db
      .update(mediaLibraryItems)
      .set({ creatorSaved: false })
      .where(and(eq(mediaLibraryItems.id, id), eq(mediaLibraryItems.createdById, auth.sub)));
    return { ok: true };
  });

  // Stream asset bytes for rendering in chat messages (any authenticated viewer can view)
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
