import { randomUUID } from "node:crypto";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type {} from "@fastify/multipart";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { updateProfileSchema } from "@lsm/shared";
import { db } from "../db/index.js";
import { conversationMembers, users } from "../db/schema.js";
import { emitUserProfileUpdated } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import { invalidateUserAuthCache } from "../services/auth.js";
import { deleteObjectFromS3, streamS3ToFastifyReply, uploadObjectToS3 } from "../services/s3.js";
import { toPublicUser } from "../services/user-profile.js";
import { requireUser } from "./auth.js";

const uuidSchema = z.string().uuid();
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MiB
const ALLOWED_AVATAR_MIMES = new Map<string, string>([
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
]);

function normalizeOptionalField(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function registerProfileRoutes(app: FastifyInstance): Promise<void> {
  // Get current user's profile
  app.get("/api/v1/users/me/profile", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const [user] = await db.select().from(users).where(eq(users.id, auth.sub)).limit(1);
    if (!user) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    return reply.send({ user: toPublicUser(user) });
  });

  // Update current user's profile
  app.patch("/api/v1/users/me/profile", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Ошибка валидации профиля", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const updates: Partial<typeof users.$inferInsert> = {};

    if (data.displayName !== undefined) {
      updates.displayName = data.displayName.trim();
    }
    if (data.fullName !== undefined) {
      updates.fullName = normalizeOptionalField(data.fullName);
    }
    if (data.jobTitle !== undefined) {
      updates.jobTitle = normalizeOptionalField(data.jobTitle);
    }
    if (data.phone !== undefined) {
      updates.phone = normalizeOptionalField(data.phone);
    }
    if (data.address !== undefined) {
      updates.address = normalizeOptionalField(data.address);
    }
    if (data.bio !== undefined) {
      updates.bio = normalizeOptionalField(data.bio);
    }
    if (data.statusText !== undefined) {
      updates.statusText = normalizeOptionalField(data.statusText);
    }
    if (data.statusEmoji !== undefined) {
      updates.statusEmoji = normalizeOptionalField(data.statusEmoji);
    }

    const [existing] = await db.select().from(users).where(eq(users.id, auth.sub)).limit(1);
    if (!existing) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    let updated = existing;
    if (Object.keys(updates).length > 0) {
      const [row] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, auth.sub))
        .returning();
      if (row) {
        updated = row;
      }
    }

    if (updates.displayName !== undefined) {
      invalidateUserAuthCache(updated.id);
    }

    const publicUser = toPublicUser(updated);
    void emitUserProfileUpdated(publicUser);

    void recordAuditLog({
      actorId: updated.id,
      actorName: updated.displayName,
      actorRole: updated.role,
      action: "profile.updated",
      targetType: "user",
      targetId: updated.id,
      summary: `Обновлён профиль пользователя ${updated.displayName}`,
      metadata: { fields: Object.keys(updates) },
      ipAddress: request.ip,
    });

    return reply.send({ user: publicUser });
  });

  // Upload current user's avatar image
  app.post("/api/v1/users/me/avatar", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const file = await request.file({
      limits: {
        fileSize: MAX_AVATAR_BYTES,
        files: 1,
      },
    });
    if (!file) {
      return reply.code(400).send({ error: "Файл изображения не передан" });
    }

    const rawMime = (file.mimetype || "").split(";")[0]!.trim().toLowerCase();
    const ext = ALLOWED_AVATAR_MIMES.get(rawMime);
    if (!ext) {
      // Drain stream before returning error
      for await (const _chunk of file.file) {
        // discard
      }
      return reply
        .code(400)
        .send({ error: "Поддерживаются только изображения PNG, JPEG, WebP или GIF" });
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of file.file) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_AVATAR_BYTES) {
        return reply.code(413).send({ error: "Максимальный размер аватара — 5 МБ" });
      }
      chunks.push(buf);
    }

    if (file.file.truncated || totalBytes === 0) {
      return reply.code(400).send({
        error: file.file.truncated ? "Максимальный размер аватара — 5 МБ" : "Пустой файл изображения",
      });
    }

    const buffer = Buffer.concat(chunks);
    const normalizedMime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    const s3Key = `avatars/${auth.sub}/${randomUUID()}${ext}`;

    const [existing] = await db.select().from(users).where(eq(users.id, auth.sub)).limit(1);
    if (!existing) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    await uploadObjectToS3({
      key: s3Key,
      body: buffer,
      contentType: normalizedMime,
    });

    const avatarUrl = `/api/v1/users/${auth.sub}/avatar?v=${Date.now()}`;
    const [updated] = await db
      .update(users)
      .set({
        avatarUrl,
        avatarS3Key: s3Key,
        avatarMimeType: normalizedMime,
      })
      .where(eq(users.id, auth.sub))
      .returning();

    if (existing.avatarS3Key && existing.avatarS3Key !== s3Key) {
      void deleteObjectFromS3(existing.avatarS3Key).catch(() => {});
    }

    const publicUser = toPublicUser(updated!);
    void emitUserProfileUpdated(publicUser);

    void recordAuditLog({
      actorId: updated!.id,
      actorName: updated!.displayName,
      actorRole: updated!.role,
      action: "profile.avatar_uploaded",
      targetType: "user",
      targetId: updated!.id,
      summary: `Обновлён аватар пользователя ${updated!.displayName}`,
      ipAddress: request.ip,
    });

    return reply.send({ user: publicUser });
  });

  // Delete current user's avatar
  app.delete("/api/v1/users/me/avatar", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const [existing] = await db.select().from(users).where(eq(users.id, auth.sub)).limit(1);
    if (!existing) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    const [updated] = await db
      .update(users)
      .set({
        avatarUrl: null,
        avatarS3Key: null,
        avatarMimeType: null,
      })
      .where(eq(users.id, auth.sub))
      .returning();

    if (existing.avatarS3Key) {
      void deleteObjectFromS3(existing.avatarS3Key).catch(() => {});
    }

    const publicUser = toPublicUser(updated!);
    void emitUserProfileUpdated(publicUser);

    void recordAuditLog({
      actorId: updated!.id,
      actorName: updated!.displayName,
      actorRole: updated!.role,
      action: "profile.avatar_deleted",
      targetType: "user",
      targetId: updated!.id,
      summary: `Удалён аватар пользователя ${updated!.displayName}`,
      ipAddress: request.ip,
    });

    return reply.send({ user: publicUser });
  });

  // Get another user's profile (with guest isolation)
  app.get<{ Params: { id: string } }>("/api/v1/users/:id/profile", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const parsedId = uuidSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }
    const targetId = parsedId.data;

    if (auth.role === "guest" && auth.sub !== targetId) {
      // Guest may only inspect profiles of users who share a conversation with them
      const myConvs = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, auth.sub));
      const convIds = myConvs.map((c) => c.conversationId);
      if (convIds.length === 0) {
        return reply.code(403).send({ error: "Нет доступа к профилю пользователя" });
      }
      const shared = await db
        .select({ id: conversationMembers.id })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.userId, targetId),
            inArray(conversationMembers.conversationId, convIds),
          ),
        )
        .limit(1);
      if (shared.length === 0) {
        return reply.code(403).send({ error: "Нет доступа к профилю пользователя" });
      }
    }

    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    return reply.send({ user: toPublicUser(target) });
  });

  // Stream user's avatar image from S3 (cacheable by ?v=<ts>)
  app.get<{ Params: { id: string } }>("/api/v1/users/:id/avatar", async (request, reply) => {
    const parsedId = uuidSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      return reply.code(404).send({ error: "Аватар не найден" });
    }

    const [row] = await db
      .select({
        id: users.id,
        avatarS3Key: users.avatarS3Key,
        avatarMimeType: users.avatarMimeType,
      })
      .from(users)
      .where(eq(users.id, parsedId.data))
      .limit(1);

    if (!row || !row.avatarS3Key) {
      return reply.code(404).send({ error: "Аватар не найден" });
    }

    const fileName = `avatar${path.extname(row.avatarS3Key) || ".png"}`;
    return streamS3ToFastifyReply({
      key: row.avatarS3Key,
      request,
      reply,
      fallbackContentType: row.avatarMimeType ?? "image/png",
      fileName,
      cacheControl: "public, max-age=31536000, immutable",
      etag: `"${row.avatarS3Key}"`,
    });
  });
}
