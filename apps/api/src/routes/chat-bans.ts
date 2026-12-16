import type { ConversationBanDTO } from "@lsm/shared";
import { and, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { conversationRestrictions, users } from "../db/schema.js";
import { assertUuid, HttpError, requireUser } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { recordAuditLog } from "../services/audit.js";
import { activeMuteDate, assertConversationAccess } from "../services/conversation-access.js";
import { ensureSignedAvatarUrl } from "../services/user-profile.js";

export async function registerChatBanRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>("/api/v1/conversations/:id/bans", async (request) => {
    const auth = await requireUser(request);
    const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
    const access = await assertConversationAccess(auth, conversationId, "manage");
    if (!access.ok) throw new HttpError(access.status, access.error);

    const rows = await db
      .select({
        userId: conversationRestrictions.userId,
        bannedAt: conversationRestrictions.bannedAt,
        updatedById: conversationRestrictions.updatedById,
        displayName: users.displayName,
        email: users.email,
        avatarUrl: users.avatarUrl,
      })
      .from(conversationRestrictions)
      .innerJoin(users, eq(users.id, conversationRestrictions.userId))
      .where(
        and(
          eq(conversationRestrictions.conversationId, conversationId),
          isNotNull(conversationRestrictions.bannedAt),
          ne(users.role, "ai_agent"),
        ),
      )
      .orderBy(desc(conversationRestrictions.bannedAt));

    const actorIds = Array.from(
      new Set(rows.map((r) => r.updatedById).filter((id): id is string => Boolean(id))),
    );
    const actorRows =
      actorIds.length > 0
        ? await db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, actorIds))
        : [];
    const actorById = new Map(actorRows.map((a) => [a.id, a.displayName]));

    const bans: ConversationBanDTO[] = rows.map((r) => ({
      userId: r.userId,
      displayName: r.displayName,
      email: r.email,
      avatarUrl: ensureSignedAvatarUrl("user", r.userId, r.avatarUrl),
      bannedAt: toIso(r.bannedAt!),
      bannedById: r.updatedById,
      bannedByName: r.updatedById ? (actorById.get(r.updatedById) ?? null) : null,
    }));
    return { bans };
  });

  app.delete<{ Params: { id: string; userId: string } }>(
    "/api/v1/conversations/:id/bans/:userId",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
      const targetUserId = assertUuid(request.params.userId, 404, "Пользователь не найден");
      const access = await assertConversationAccess(auth, conversationId, "manage");
      if (!access.ok) throw new HttpError(access.status, access.error);

      await db.transaction(async (tx) => {
        const ofUser = and(
          eq(conversationRestrictions.conversationId, conversationId),
          eq(conversationRestrictions.userId, targetUserId),
        );
        const [row] = await tx
          .select()
          .from(conversationRestrictions)
          .where(and(ofUser, isNotNull(conversationRestrictions.bannedAt)))
          .for("update")
          .limit(1);
        if (!row) throw new HttpError(404, "Пользователь не заблокирован в этом чате");
        const keepRestriction =
          row.restrictedRole === "readonly" || Boolean(activeMuteDate(row.chatMutedUntil));
        if (keepRestriction) {
          await tx
            .update(conversationRestrictions)
            .set({ bannedAt: null, updatedById: auth.sub, updatedAt: new Date() })
            .where(ofUser);
        } else {
          await tx.delete(conversationRestrictions).where(ofUser);
        }
      });

      await recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "conversation.unban",
        targetType: "conversation",
        targetId: conversationId,
        summary: `Снята блокировка участника в «${access.conversation.title ?? "чате"}»`,
        metadata: { userId: targetUserId },
        ipAddress: request.ip,
      });
      return { ok: true };
    },
  );
}
