import { randomUUID } from "node:crypto";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type {} from "@fastify/multipart";
import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { updateProfileSchema } from "@lsm/shared";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { emitUserProfileUpdated } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import {
  extractBearerToken,
  invalidateUserAuthCache,
  verifyAuthToken,
  type AnyAuthToken,
} from "../services/auth.js";
import { deleteObjectFromS3, streamS3ToFastifyReply, uploadObjectToS3 } from "../services/s3.js";
import {
  buildSignedAvatarUrl,
  inspectImageMagicBytes,
  toPublicUser,
  verifyAvatarSignature,
} from "../services/user-profile.js";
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

function extractCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === "lsm_comms_token" || name === "token" || name === "auth_token") {
      try {
        const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
        if (val) return val;
      } catch {
        // ignore malformed percent encoding
      }
    }
  }
  return null;
}

function isFileTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  const statusCode = (err as { statusCode?: number }).statusCode;
  return code === "FST_REQ_FILE_TOO_LARGE" || statusCode === 413;
}

async function canViewerAccessUserAvatar(auth: AnyAuthToken, targetId: string): Promise<boolean> {
  if (auth.kind === "guest") {
    const [convMember, mtgParticipant, mtgCreator] = await Promise.all([
      auth.conversationId
        ? db
            .select({ id: conversationMembers.id })
            .from(conversationMembers)
            .where(
              and(
                eq(conversationMembers.conversationId, auth.conversationId),
                eq(conversationMembers.userId, targetId),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      auth.meetingId
        ? db
            .select({ id: meetingParticipants.id })
            .from(meetingParticipants)
            .where(
              and(
                eq(meetingParticipants.callSessionId, auth.meetingId),
                eq(meetingParticipants.userId, targetId),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      auth.meetingId
        ? db
            .select({ id: callSessions.id })
            .from(callSessions)
            .where(and(eq(callSessions.id, auth.meetingId), eq(callSessions.createdById, targetId)))
            .limit(1)
        : Promise.resolve([]),
    ]);
    return convMember.length > 0 || mtgParticipant.length > 0 || mtgCreator.length > 0;
  }

  if (auth.kind === "connector") {
    if (!auth.conversationId) return false;
    const [convMember] = await db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, auth.conversationId),
          eq(conversationMembers.userId, targetId),
        ),
      )
      .limit(1);
    return Boolean(convMember);
  }

  if (auth.role !== "guest" || auth.sub === targetId) {
    return true;
  }

  // Guest users may only view avatars of users sharing a conversation or meeting with them
  const myConvs = await db
    .select({ conversationId: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(eq(conversationMembers.userId, auth.sub));
  const convIds = myConvs.map((c) => c.conversationId);
  if (convIds.length > 0) {
    const sharedConv = await db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.userId, targetId),
          inArray(conversationMembers.conversationId, convIds),
        ),
      )
      .limit(1);
    if (sharedConv.length > 0) {
      return true;
    }
  }

  const [myParticipations, myCreatedMeetings] = await Promise.all([
    db
      .select({ callSessionId: meetingParticipants.callSessionId })
      .from(meetingParticipants)
      .where(eq(meetingParticipants.userId, auth.sub)),
    db
      .select({ id: callSessions.id })
      .from(callSessions)
      .where(eq(callSessions.createdById, auth.sub)),
  ]);
  const meetingIds = Array.from(
    new Set([
      ...myParticipations.map((m) => m.callSessionId),
      ...myCreatedMeetings.map((m) => m.id),
    ]),
  );
  if (meetingIds.length === 0) {
    return false;
  }

  const [sharedParticipant, sharedCreator] = await Promise.all([
    db
      .select({ id: meetingParticipants.id })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.userId, targetId),
          inArray(meetingParticipants.callSessionId, meetingIds),
        ),
      )
      .limit(1),
    db
      .select({ id: callSessions.id })
      .from(callSessions)
      .where(and(eq(callSessions.createdById, targetId), inArray(callSessions.id, meetingIds)))
      .limit(1),
  ]);

  return sharedParticipant.length > 0 || sharedCreator.length > 0;
}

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

    if (!request.isMultipart()) {
      return reply.code(400).send({ error: "Ожидается multipart/form-data запрос" });
    }

    let file: Awaited<ReturnType<typeof request.file>>;
    try {
      file = await request.file({
        limits: {
          fileSize: MAX_AVATAR_BYTES,
          files: 1,
        },
      });
    } catch (err) {
      if (isFileTooLargeError(err)) {
        return reply.code(413).send({ error: "Максимальный размер аватара — 5 МБ" });
      }
      throw err;
    }

    if (!file) {
      return reply.code(400).send({ error: "Файл изображения не передан" });
    }

    const rawMime = (file.mimetype || "").split(";")[0]!.trim().toLowerCase();
    if (rawMime && rawMime !== "application/octet-stream" && !ALLOWED_AVATAR_MIMES.has(rawMime)) {
      file.file.resume();
      return reply
        .code(400)
        .send({ error: "Поддерживаются только изображения PNG, JPEG, WebP или GIF" });
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      for await (const chunk of file.file) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_AVATAR_BYTES) {
          file.file.resume();
          return reply.code(413).send({ error: "Максимальный размер аватара — 5 МБ" });
        }
        chunks.push(buf);
      }
    } catch (err) {
      file.file.resume();
      if (isFileTooLargeError(err)) {
        return reply.code(413).send({ error: "Максимальный размер аватара — 5 МБ" });
      }
      throw err;
    }

    if (file.file.truncated) {
      return reply.code(413).send({ error: "Максимальный размер аватара — 5 МБ" });
    }
    if (totalBytes === 0) {
      return reply.code(400).send({ error: "Пустой файл изображения" });
    }

    const buffer = Buffer.concat(chunks);
    const detected = inspectImageMagicBytes(buffer);
    if (!detected) {
      return reply
        .code(400)
        .send({ error: "Файл не является допустимым изображением (PNG, JPEG, WebP или GIF)" });
    }

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, auth.sub))
      .limit(1);
    if (!existing) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    const s3Key = `avatars/${auth.sub}/${randomUUID()}${detected.ext}`;
    const version = String(Date.now());
    const avatarUrl = buildSignedAvatarUrl("user", auth.sub, version);

    await uploadObjectToS3({
      key: s3Key,
      body: buffer,
      contentType: detected.mimeType,
    });

    let txResult: { updated: typeof users.$inferSelect; prevS3Key: string | null } | null = null;
    try {
      txResult = await db.transaction(async (tx) => {
        const [prev] = await tx
          .select({ id: users.id, avatarS3Key: users.avatarS3Key })
          .from(users)
          .where(eq(users.id, auth.sub))
          .for("update")
          .limit(1);
        if (!prev) {
          return null;
        }
        const [updated] = await tx
          .update(users)
          .set({
            avatarUrl,
            avatarS3Key: s3Key,
            avatarMimeType: detected.mimeType,
          })
          .where(eq(users.id, auth.sub))
          .returning();
        return updated ? { updated, prevS3Key: prev.avatarS3Key } : null;
      });
    } catch (err) {
      await deleteObjectFromS3(s3Key).catch(() => {});
      throw err;
    }

    if (!txResult) {
      await deleteObjectFromS3(s3Key).catch(() => {});
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    if (txResult.prevS3Key && txResult.prevS3Key !== s3Key) {
      void deleteObjectFromS3(txResult.prevS3Key).catch(() => {});
    }

    const publicUser = toPublicUser(txResult.updated);
    void emitUserProfileUpdated(publicUser);

    void recordAuditLog({
      actorId: txResult.updated.id,
      actorName: txResult.updated.displayName,
      actorRole: txResult.updated.role,
      action: "profile.avatar_uploaded",
      targetType: "user",
      targetId: txResult.updated.id,
      summary: `Обновлён аватар пользователя ${txResult.updated.displayName}`,
      ipAddress: request.ip,
    });

    return reply.send({ user: publicUser });
  });

  // Delete current user's avatar
  app.delete("/api/v1/users/me/avatar", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const txResult = await db.transaction(async (tx) => {
      const [prev] = await tx
        .select({ id: users.id, avatarS3Key: users.avatarS3Key })
        .from(users)
        .where(eq(users.id, auth.sub))
        .for("update")
        .limit(1);
      if (!prev) {
        return null;
      }
      const [updated] = await tx
        .update(users)
        .set({
          avatarUrl: null,
          avatarS3Key: null,
          avatarMimeType: null,
        })
        .where(eq(users.id, auth.sub))
        .returning();
      return updated ? { updated, prevS3Key: prev.avatarS3Key } : null;
    });

    if (!txResult) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    if (txResult.prevS3Key) {
      void deleteObjectFromS3(txResult.prevS3Key).catch(() => {});
    }

    const publicUser = toPublicUser(txResult.updated);
    void emitUserProfileUpdated(publicUser);

    void recordAuditLog({
      actorId: txResult.updated.id,
      actorName: txResult.updated.displayName,
      actorRole: txResult.updated.role,
      action: "profile.avatar_deleted",
      targetType: "user",
      targetId: txResult.updated.id,
      summary: `Удалён аватар пользователя ${txResult.updated.displayName}`,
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

  // Stream user's avatar image from S3 (requires signed ?v=&sig= or authorized session)
  app.get<{
    Params: { id: string };
    Querystring: { v?: string; sig?: string; token?: string };
  }>("/api/v1/users/:id/avatar", async (request, reply) => {
    const parsedId = uuidSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      return reply.code(404).send({ error: "Аватар не найден" });
    }

    const v =
      typeof request.query.v === "string" && request.query.v.length > 0
        ? request.query.v
        : undefined;
    const sig =
      typeof request.query.sig === "string" && request.query.sig.length > 0
        ? request.query.sig
        : undefined;
    const hasValidSig = verifyAvatarSignature("user", parsedId.data, v, sig);

    if (!hasValidSig) {
      const queryToken =
        typeof request.query.token === "string" && request.query.token.trim().length > 0
          ? request.query.token.trim()
          : null;
      const token =
        extractBearerToken(request.headers.authorization) ??
        queryToken ??
        extractCookieToken(request.headers.cookie);

      if (!token) {
        return reply
          .code(sig !== undefined ? 403 : 401)
          .send({ error: sig !== undefined ? "Недействительная подпись аватара" : "Unauthorized" });
      }

      const auth = await verifyAuthToken(token);
      if (!auth) {
        return reply.code(401).send({ error: "Unauthorized" });
      }

      if (auth.kind === "user") {
        const [viewerRow] = await db
          .select({ isBlocked: users.isBlocked })
          .from(users)
          .where(eq(users.id, auth.sub))
          .limit(1);
        if (!viewerRow || viewerRow.isBlocked) {
          return reply.code(403).send({ error: "Доступ запрещён" });
        }
      }

      const allowed = await canViewerAccessUserAvatar(auth, parsedId.data);
      if (!allowed) {
        return reply.code(403).send({ error: "Нет доступа к аватару пользователя" });
      }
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
    const cacheControl =
      hasValidSig && v ? "private, max-age=31536000, immutable" : "private, no-cache";
    return streamS3ToFastifyReply({
      key: row.avatarS3Key,
      request,
      reply,
      fallbackContentType: row.avatarMimeType ?? "image/png",
      fileName,
      cacheControl,
      etag: `"${row.avatarS3Key}"`,
    });
  });
}
