import { type PublicUser, updateProfileSchema } from "@lsm/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { conversationMembers, meetingParticipants, users } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireUser } from "../lib/http.js";
import { emitUserProfileUpdated } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import {
  invalidateEmployeeDirectoryCache,
  invalidateUserAuthCache,
  setCachedPublicUser,
} from "../services/auth.js";
import { toPublicUser } from "../services/user-profile.js";
import { getPublicUserOrThrow } from "./auth.js";
import { registerAvatarRoutes } from "./avatar-factory.js";

const normalizeOpt = (v: string | null | undefined) => (v == null ? null : v.trim() || null);

export async function registerProfileRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/users/me/profile", async (request) => {
    const auth = await requireUser(request);
    return { user: await getPublicUserOrThrow(auth.sub, "Пользователь не найден") };
  });

  app.patch("/api/v1/users/me/profile", async (request) => {
    const auth = await requireUser(request);
    const data = parseBody(updateProfileSchema, request.body, "Ошибка валидации профиля");
    const updates: Partial<typeof users.$inferInsert> = {};
    if (data.displayName !== undefined) updates.displayName = data.displayName.trim();
    for (const k of [
      "fullName",
      "jobTitle",
      "phone",
      "address",
      "bio",
      "statusText",
      "statusEmoji",
    ] as const) {
      if (data[k] !== undefined) updates[k] = normalizeOpt(data[k]);
    }

    const [existing] = await db.select().from(users).where(eq(users.id, auth.sub)).limit(1);
    if (!existing) throw new HttpError(404, "Пользователь не найден");
    const updated =
      Object.keys(updates).length > 0
        ? ((await db.update(users).set(updates).where(eq(users.id, auth.sub)).returning())[0] ??
          existing)
        : existing;

    if (Object.keys(updates).length > 0) {
      invalidateUserAuthCache(updated.id);
      invalidateEmployeeDirectoryCache();
    }
    const publicUser = toPublicUser(updated);
    setCachedPublicUser(updated.id, publicUser);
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
    return { user: publicUser };
  });

  const emitAndAuditAvatar = (
    action: "profile.avatar_updated" | "profile.avatar_deleted",
    targetId: string,
    payload: unknown,
    auth: { sub: string; displayName: string; role: string },
    ip: string,
  ) => {
    const p = payload as { user: PublicUser };
    invalidateUserAuthCache(targetId);
    setCachedPublicUser(targetId, p.user);
    void emitUserProfileUpdated(p.user);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action,
      targetType: "user",
      targetId,
      summary: `${action === "profile.avatar_updated" ? "Обновлён" : "Удалён"} аватар пользователя ${auth.displayName}`,
      ipAddress: ip,
    });
    return p;
  };

  registerAvatarRoutes(app, {
    kind: "user",
    uploadPath: "/api/v1/users/me/avatar",
    deletePath: "/api/v1/users/me/avatar",
    streamPath: "/api/v1/users/:id/avatar",
    s3Prefix: "avatars/users",
    notFoundMessage: "Пользователь не найден",
    downloadNamePrefix: "avatar",
    async resolveTargetForManage(_req, auth) {
      return auth.sub;
    },
    async saveAvatar({ targetId, avatarUrl, s3Key }) {
      return db.transaction(async (tx) => {
        const [cur] = await tx
          .select({ id: users.id, avatarS3Key: users.avatarS3Key })
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1)
          .for("update");
        if (!cur) return null;
        const [updated] = await tx
          .update(users)
          .set({ avatarUrl, avatarS3Key: s3Key })
          .where(eq(users.id, targetId))
          .returning();
        return updated
          ? { prevS3Key: cur.avatarS3Key ?? null, payload: { user: toPublicUser(updated) } }
          : null;
      });
    },
    async clearAvatar(targetId) {
      return db.transaction(async (tx) => {
        const [cur] = await tx
          .select({ id: users.id, avatarS3Key: users.avatarS3Key })
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1)
          .for("update");
        if (!cur) return null;
        const [updated] = await tx
          .update(users)
          .set({ avatarUrl: null, avatarS3Key: null })
          .where(eq(users.id, targetId))
          .returning();
        return updated
          ? { prevS3Key: cur.avatarS3Key ?? null, payload: { user: toPublicUser(updated) } }
          : null;
      });
    },
    onUploadComplete: (id, payload, auth, req) =>
      emitAndAuditAvatar("profile.avatar_updated", id, payload, auth, req.ip),
    onDeleteComplete: (id, payload, auth, req) =>
      emitAndAuditAvatar("profile.avatar_deleted", id, payload, auth, req.ip),
    async loadForStream(targetId) {
      const [row] = await db
        .select({ avatarS3Key: users.avatarS3Key })
        .from(users)
        .where(eq(users.id, targetId))
        .limit(1);
      return row ? { avatarS3Key: row.avatarS3Key, avatarMimeType: null } : null;
    },
    async authorizeStream({ auth, targetId }) {
      if (auth.kind === "user" && auth.role === "guest" && auth.sub !== targetId) {
        const myConvs = await db
          .select({ conversationId: conversationMembers.conversationId })
          .from(conversationMembers)
          .where(eq(conversationMembers.userId, auth.sub));
        const convIds = myConvs.map((c) => c.conversationId);
        const shared = convIds.length
          ? await db
              .select({ id: conversationMembers.id })
              .from(conversationMembers)
              .where(
                and(
                  eq(conversationMembers.userId, targetId),
                  inArray(conversationMembers.conversationId, convIds),
                ),
              )
              .limit(1)
          : [];
        if (shared.length === 0) throw new HttpError(403, "Forbidden");
      } else if (auth.kind === "guest") {
        const [[cm], [mp]] = await Promise.all([
          db
            .select({ id: conversationMembers.id })
            .from(conversationMembers)
            .where(
              and(
                eq(conversationMembers.conversationId, auth.conversationId),
                eq(conversationMembers.userId, targetId),
              ),
            )
            .limit(1),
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
        ]);
        if (!cm && !mp) throw new HttpError(403, "Forbidden");
      }
    },
  });

  app.get<{ Params: { id: string } }>("/api/v1/users/:id/profile", async (request) => {
    const auth = await requireUser(request);
    const targetId = assertUuid(request.params.id, 404, "Пользователь не найден");
    if (auth.role === "guest" && auth.sub !== targetId) {
      const myConvs = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, auth.sub));
      const convIds = myConvs.map((c) => c.conversationId);
      const shared = convIds.length
        ? await db
            .select({ id: conversationMembers.id })
            .from(conversationMembers)
            .where(
              and(
                eq(conversationMembers.userId, targetId),
                inArray(conversationMembers.conversationId, convIds),
              ),
            )
            .limit(1)
        : [];
      if (shared.length === 0) throw new HttpError(403, "Нет доступа к профилю пользователя");
    }
    return { user: await getPublicUserOrThrow(targetId, "Пользователь не найден") };
  });
}
