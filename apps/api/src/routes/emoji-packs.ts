import { randomBytes, randomUUID } from "node:crypto";
import type {} from "@fastify/multipart";
import {
  createEmojiPackSchema,
  EMOJI_PACK_MAX_ITEM_BYTES,
  EMOJI_PACK_MAX_ITEMS,
  type EmojiPackDTO,
  type EmojiPackItemDTO,
  getCustomEmojiAssetPath,
  updateEmojiPackSchema,
} from "@lsm/shared";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { emojiPackItems, emojiPacks, userEmojiPacks, users } from "../db/schema.js";
import {
  assertUuid,
  HttpError,
  isFileTooLargeError,
  parseBody,
  requireAnyAuth,
  requireUser,
  sanitizeS3FileName,
} from "../lib/http.js";
import { extractBearerToken, verifyAuthToken } from "../services/auth.js";
import { deleteObjectFromS3, streamS3ToFastifyReply, uploadObjectToS3 } from "../services/s3.js";
import { inspectImageMagicBytes } from "../services/user-profile.js";

const MAX_FILES_PER_UPLOAD = 30;
const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/webp",
  "image/gif",
  "image/jpeg",
  "image/apng",
]);

function detectAnimatedImage(buf: Buffer, mimeType: string): boolean {
  if (mimeType === "image/gif") return true;
  if (mimeType === "image/webp") return buf.includes(Buffer.from("ANIM", "ascii"));
  if (mimeType === "image/png" || mimeType === "image/apng") {
    return buf.includes(Buffer.from("acTL", "ascii"));
  }
  return false;
}

function buildPackSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const suffix = randomBytes(4).toString("hex");
  return base ? `${base}-${suffix}` : `pack-${suffix}`;
}

function sanitizeShortcode(raw: string, fallbackName: string): string {
  const src = raw.trim() || fallbackName.replace(/\.[^.]+$/, "").trim();
  const clean = src
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return clean || `emoji_${randomBytes(2).toString("hex")}`;
}

function sanitizeFallbackEmoji(raw: string | undefined): string {
  const trimmed = (raw ?? "").replace(/[\r\n[\]()]+/g, "").trim();
  return trimmed.slice(0, 16) || "🙂";
}

function toItemDTO(row: typeof emojiPackItems.$inferSelect): EmojiPackItemDTO {
  return {
    id: row.id,
    packId: row.packId,
    shortcode: row.shortcode,
    fallbackEmoji: row.fallbackEmoji,
    mimeType: row.mimeType,
    isAnimated: row.isAnimated,
    sortOrder: row.sortOrder,
    url: getCustomEmojiAssetPath(row.id),
    createdAt: row.createdAt.toISOString(),
  };
}

async function hydratePacks(
  packRows: Array<typeof emojiPacks.$inferSelect>,
  viewerUserId: string | null,
): Promise<EmojiPackDTO[]> {
  if (packRows.length === 0) return [];
  const packIds = packRows.map((p) => p.id);
  const creatorIds = [...new Set(packRows.map((p) => p.createdById))];

  const [itemRows, creatorRows, installedRows] = await Promise.all([
    db
      .select()
      .from(emojiPackItems)
      .where(inArray(emojiPackItems.packId, packIds))
      .orderBy(asc(emojiPackItems.sortOrder), asc(emojiPackItems.createdAt)),
    db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, creatorIds)),
    viewerUserId
      ? db
          .select({ packId: userEmojiPacks.packId })
          .from(userEmojiPacks)
          .where(
            and(eq(userEmojiPacks.userId, viewerUserId), inArray(userEmojiPacks.packId, packIds)),
          )
      : Promise.resolve([]),
  ]);

  const creatorsById = new Map(creatorRows.map((u) => [u.id, u.displayName]));
  const installedSet = new Set(installedRows.map((r) => r.packId));
  const itemsByPack = new Map<string, EmojiPackItemDTO[]>();
  for (const row of itemRows) {
    const list = itemsByPack.get(row.packId) ?? [];
    list.push(toItemDTO(row));
    itemsByPack.set(row.packId, list);
  }

  return packRows.map((pack) => {
    const items = itemsByPack.get(pack.id) ?? [];
    return {
      id: pack.id,
      slug: pack.slug,
      title: pack.title,
      description: pack.description,
      createdById: pack.createdById,
      createdByName: creatorsById.get(pack.createdById) ?? "Пользователь",
      isInstalled: installedSet.has(pack.id),
      isOwner: Boolean(viewerUserId && pack.createdById === viewerUserId),
      itemCount: items.length,
      items,
      createdAt: pack.createdAt.toISOString(),
      updatedAt: pack.updatedAt.toISOString(),
    };
  });
}

async function getPackOrThrow(packId: string): Promise<typeof emojiPacks.$inferSelect> {
  const [pack] = await db.select().from(emojiPacks).where(eq(emojiPacks.id, packId)).limit(1);
  if (!pack) throw new HttpError(404, "Пак эмодзи не найден");
  return pack;
}

function assertPackManagePermission(
  pack: typeof emojiPacks.$inferSelect,
  userId: string,
  role: string,
): void {
  if (pack.createdById !== userId && role !== "admin") {
    throw new HttpError(403, "Редактировать пак эмодзи может только его автор или администратор");
  }
}

export async function registerEmojiPackRoutes(app: FastifyInstance): Promise<void> {
  // Personal packs ONLY (installed or created by current user). No global public listing.
  app.get("/api/v1/emoji-packs", async (request) => {
    const auth = await requireUser(request);
    const installed = await db
      .select({ packId: userEmojiPacks.packId, position: userEmojiPacks.position })
      .from(userEmojiPacks)
      .where(eq(userEmojiPacks.userId, auth.sub))
      .orderBy(asc(userEmojiPacks.position), asc(userEmojiPacks.installedAt));

    const installedIds = installed.map((r) => r.packId);
    const rows =
      installedIds.length > 0
        ? await db
            .select()
            .from(emojiPacks)
            .where(or(inArray(emojiPacks.id, installedIds), eq(emojiPacks.createdById, auth.sub)))
        : await db.select().from(emojiPacks).where(eq(emojiPacks.createdById, auth.sub));

    const orderMap = new Map(installed.map((r, i) => [r.packId, i]));
    rows.sort((a, b) => {
      const ia = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const ib = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    const packs = await hydratePacks(rows, auth.sub);
    return { packs };
  });

  // Lookup by exact share slug (opt-in preview & install, like Telegram)
  app.get<{ Params: { slug: string } }>("/api/v1/emoji-packs/by-slug/:slug", async (request) => {
    const auth = await requireAnyAuth(request);
    const slug = request.params.slug.trim();
    if (!slug || slug.length > 80) throw new HttpError(404, "Пак эмодзи не найден");
    const [pack] = await db.select().from(emojiPacks).where(eq(emojiPacks.slug, slug)).limit(1);
    if (!pack) throw new HttpError(404, "Пак эмодзи не найден");
    const [hydrated] = await hydratePacks([pack], auth.kind === "user" ? auth.sub : null);
    return { pack: hydrated! };
  });

  // Lookup pack by custom emoji item ID (click on custom emoji in chat -> preview & install)
  app.get<{ Params: { itemId: string } }>(
    "/api/v1/emoji-packs/by-item/:itemId",
    async (request) => {
      const auth = await requireAnyAuth(request);
      const itemId = assertUuid(request.params.itemId, 404, "Эмодзи не найден");
      const [item] = await db
        .select({ packId: emojiPackItems.packId })
        .from(emojiPackItems)
        .where(eq(emojiPackItems.id, itemId))
        .limit(1);
      if (!item) throw new HttpError(404, "Эмодзи не найден");
      const pack = await getPackOrThrow(item.packId);
      const [hydrated] = await hydratePacks([pack], auth.kind === "user" ? auth.sub : null);
      return { pack: hydrated! };
    },
  );

  // Create a new user emoji pack (auto-installed for the creator)
  app.post("/api/v1/emoji-packs", async (request, reply) => {
    const auth = await requireUser(request);
    const body = parseBody(createEmojiPackSchema, request.body);
    const slug = buildPackSlug(body.title);

    const [created] = await db
      .insert(emojiPacks)
      .values({
        slug,
        title: body.title,
        description: body.description?.trim() || null,
        createdById: auth.sub,
      })
      .returning();

    await db
      .insert(userEmojiPacks)
      .values({ userId: auth.sub, packId: created!.id, position: 0 })
      .onConflictDoNothing();

    const [hydrated] = await hydratePacks([created!], auth.sub);
    return reply.code(201).send({ pack: hydrated! });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/emoji-packs/:id", async (request) => {
    const auth = await requireUser(request);
    const packId = assertUuid(request.params.id, 404, "Пак эмодзи не найден");
    const pack = await getPackOrThrow(packId);
    assertPackManagePermission(pack, auth.sub, auth.role);

    const body = parseBody(updateEmojiPackSchema, request.body);
    const [updated] = await db
      .update(emojiPacks)
      .set({
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        updatedAt: new Date(),
      })
      .where(eq(emojiPacks.id, packId))
      .returning();

    const [hydrated] = await hydratePacks([updated!], auth.sub);
    return { pack: hydrated! };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/emoji-packs/:id", async (request) => {
    const auth = await requireUser(request);
    const packId = assertUuid(request.params.id, 404, "Пак эмодзи не найден");
    const pack = await getPackOrThrow(packId);
    assertPackManagePermission(pack, auth.sub, auth.role);

    const items = await db
      .select({ s3Key: emojiPackItems.s3Key })
      .from(emojiPackItems)
      .where(eq(emojiPackItems.packId, packId));

    await db.delete(emojiPacks).where(eq(emojiPacks.id, packId));
    for (const item of items) {
      void deleteObjectFromS3(item.s3Key).catch(() => {});
    }
    return { ok: true };
  });

  // Batch upload custom emoji images/animations into a pack
  app.post<{ Params: { id: string } }>("/api/v1/emoji-packs/:id/items", async (request, reply) => {
    const auth = await requireUser(request);
    const packId = assertUuid(request.params.id, 404, "Пак эмодзи не найден");
    const pack = await getPackOrThrow(packId);
    assertPackManagePermission(pack, auth.sub, auth.role);

    if (!request.isMultipart()) throw new HttpError(400, "Ожидается multipart/form-data запрос");

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(emojiPackItems)
      .where(eq(emojiPackItems.packId, packId));
    const existingCount = countRow?.count ?? 0;

    const uploadedFiles: Array<{ buffer: Buffer; filename: string; mimetype: string }> = [];
    let metaRaw: string | undefined;

    try {
      for await (const part of request.parts({
        limits: {
          fileSize: EMOJI_PACK_MAX_ITEM_BYTES,
          files: MAX_FILES_PER_UPLOAD,
          fields: 10,
        },
      })) {
        if (part.type === "field") {
          if (part.fieldname === "meta") {
            metaRaw = typeof part.value === "string" ? part.value : String(part.value ?? "");
          }
        } else if (part.type === "file") {
          const buffer = await part.toBuffer();
          if (part.file.truncated || buffer.length > EMOJI_PACK_MAX_ITEM_BYTES) {
            throw new HttpError(413, "Размер одного эмодзи превышает лимит (2 МБ)");
          }
          if (buffer.length > 0) {
            uploadedFiles.push({
              buffer,
              filename: part.filename || "emoji",
              mimetype: part.mimetype || "application/octet-stream",
            });
          }
        }
      }
    } catch (err) {
      if (isFileTooLargeError(err)) {
        throw new HttpError(413, "Размер одного эмодзи превышает лимит (2 МБ)");
      }
      throw err;
    }

    if (uploadedFiles.length === 0) {
      throw new HttpError(400, "Передайте хотя бы один файл эмодзи (PNG, WebP, GIF, JPEG)");
    }
    if (existingCount + uploadedFiles.length > EMOJI_PACK_MAX_ITEMS) {
      throw new HttpError(
        400,
        `Максимум ${EMOJI_PACK_MAX_ITEMS} эмодзи в одном паке (сейчас ${existingCount})`,
      );
    }

    let parsedMeta: Array<{ shortcode?: string; fallbackEmoji?: string }> = [];
    if (metaRaw) {
      try {
        const raw: unknown = JSON.parse(metaRaw);
        if (Array.isArray(raw)) {
          parsedMeta = raw.map((x) =>
            x && typeof x === "object"
              ? {
                  shortcode:
                    typeof (x as { shortcode?: unknown }).shortcode === "string"
                      ? (x as { shortcode: string }).shortcode
                      : undefined,
                  fallbackEmoji:
                    typeof (x as { fallbackEmoji?: unknown }).fallbackEmoji === "string"
                      ? (x as { fallbackEmoji: string }).fallbackEmoji
                      : undefined,
                }
              : {},
          );
        }
      } catch {
        parsedMeta = [];
      }
    }

    const insertedRows: Array<typeof emojiPackItems.$inferSelect> = [];
    for (let i = 0; i < uploadedFiles.length; i += 1) {
      const f = uploadedFiles[i]!;
      const detected = inspectImageMagicBytes(f.buffer);
      if (!detected || !ALLOWED_MIME_TYPES.has(detected.mimeType)) {
        throw new HttpError(
          400,
          `Неподдерживаемый формат файла "${f.filename}". Допустимы: PNG, APNG, WebP, GIF, JPEG`,
        );
      }
      const itemMeta = parsedMeta[i] ?? {};
      const itemId = randomUUID();
      const s3Key = `emoji-packs/${packId}/${itemId}-${sanitizeS3FileName(f.filename)}`;
      const isAnimated = detectAnimatedImage(f.buffer, detected.mimeType);

      await uploadObjectToS3({ key: s3Key, body: f.buffer, contentType: detected.mimeType });
      const [inserted] = await db
        .insert(emojiPackItems)
        .values({
          id: itemId,
          packId,
          shortcode: sanitizeShortcode(itemMeta.shortcode ?? "", f.filename),
          fallbackEmoji: sanitizeFallbackEmoji(itemMeta.fallbackEmoji),
          s3Key,
          mimeType: detected.mimeType,
          isAnimated,
          sortOrder: existingCount + i,
        })
        .returning();
      if (inserted) insertedRows.push(inserted);
    }

    await db.update(emojiPacks).set({ updatedAt: new Date() }).where(eq(emojiPacks.id, packId));
    const [hydrated] = await hydratePacks([pack], auth.sub);
    return reply.code(201).send({
      items: insertedRows.map(toItemDTO),
      pack: hydrated!,
    });
  });

  app.delete<{ Params: { id: string; itemId: string } }>(
    "/api/v1/emoji-packs/:id/items/:itemId",
    async (request) => {
      const auth = await requireUser(request);
      const packId = assertUuid(request.params.id, 404, "Пак эмодзи не найден");
      const itemId = assertUuid(request.params.itemId, 404, "Эмодзи не найден");
      const pack = await getPackOrThrow(packId);
      assertPackManagePermission(pack, auth.sub, auth.role);

      const [deleted] = await db
        .delete(emojiPackItems)
        .where(and(eq(emojiPackItems.id, itemId), eq(emojiPackItems.packId, packId)))
        .returning({ s3Key: emojiPackItems.s3Key });
      if (!deleted) throw new HttpError(404, "Эмодзи не найден");

      void deleteObjectFromS3(deleted.s3Key).catch(() => {});
      await db.update(emojiPacks).set({ updatedAt: new Date() }).where(eq(emojiPacks.id, packId));
      return { ok: true };
    },
  );

  // Opt-in install a pack for the current user
  app.post<{ Params: { id: string } }>("/api/v1/emoji-packs/:id/install", async (request) => {
    const auth = await requireUser(request);
    const packId = assertUuid(request.params.id, 404, "Пак эмодзи не найден");
    const pack = await getPackOrThrow(packId);

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(userEmojiPacks)
      .where(eq(userEmojiPacks.userId, auth.sub));

    await db
      .insert(userEmojiPacks)
      .values({
        userId: auth.sub,
        packId,
        position: countRow?.count ?? 0,
      })
      .onConflictDoNothing();

    const [hydrated] = await hydratePacks([pack], auth.sub);
    return { pack: hydrated! };
  });

  // Remove a pack from the current user's installed list
  app.delete<{ Params: { id: string } }>("/api/v1/emoji-packs/:id/install", async (request) => {
    const auth = await requireUser(request);
    const packId = assertUuid(request.params.id, 404, "Пак эмодзи не найден");
    await db
      .delete(userEmojiPacks)
      .where(and(eq(userEmojiPacks.userId, auth.sub), eq(userEmojiPacks.packId, packId)));
    return { ok: true };
  });

  // Stream custom emoji image/animation asset (immutable long cache)
  app.get<{ Params: { itemId: string }; Querystring: { token?: string } }>(
    "/api/v1/emoji-packs/items/:itemId/asset",
    async (request, reply) => {
      const qToken =
        typeof request.query.token === "string" ? request.query.token.trim() || null : null;
      const token = extractBearerToken(request.headers.authorization) ?? qToken;
      if (!token || !(await verifyAuthToken(token))) throw new HttpError(401, "Unauthorized");

      const itemId = assertUuid(request.params.itemId, 404, "Эмодзи не найден");
      const [row] = await db
        .select()
        .from(emojiPackItems)
        .where(eq(emojiPackItems.id, itemId))
        .limit(1);
      if (!row) throw new HttpError(404, "Эмодзи не найден");

      return streamS3ToFastifyReply({
        key: row.s3Key,
        request,
        reply,
        fallbackContentType: row.mimeType,
        fileName: row.shortcode,
        cacheControl: "private, max-age=31536000, immutable",
        etag: `"emoji-${row.id}"`,
      });
    },
  );
}
