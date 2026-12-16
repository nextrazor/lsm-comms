import { randomBytes } from "node:crypto";
import {
  acceptExternalInviteSchema,
  addMembersSchema,
  adminResetPasswordSchema,
  buildQuickTagPool,
  type ConversationType,
  conversationTypeSchema,
  createChannelSchema,
  createDmSchema,
  createExternalInviteSchema,
  createGroupSchema,
  type ExternalInviteDTO,
  isContactActivityFilter,
  matchesContactActivityFilter,
  muteConversationMemberSchema,
  pinConversationSchema,
  reorderPinnedConversationsSchema,
  updateConversationPreferencesSchema,
  updateConversationSchema,
  updateMemberRoleSchema,
  updateUserTagsSchema,
} from "@lsm/shared";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db, pool } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  conversationRestrictions,
  conversations,
  externalChatInvites,
  messages,
  users,
} from "../db/schema.js";
import { chatBots, conversationBots, conversationVideoChats } from "../db/schema-chat-telegram.js";
import { fireAndForget } from "../lib/async-helpers.js";
import {
  assertUuid,
  HttpError,
  isValidUuid,
  parseBody,
  pgErrorCode,
  requireAdmin,
  requireEmployee,
  requireUser,
} from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer, getUserPresence, getUsersPresenceList } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import {
  type AnyAuthToken,
  hashPassword,
  invalidateEmployeeDirectoryCache,
  invalidateUserAuthCache,
  onEmployeeDirectoryInvalidate,
  signUserToken,
} from "../services/auth.js";
import { invalidateBotFreeConversationCache } from "../services/chat-bot-registry.js";
import { BANNED_FROM_ROOM } from "../services/chat-invites.js";
import { enableTopicsWithBackfill, ensureGeneralTopic } from "../services/chat-topics.js";
import {
  activeMuteDate,
  assertConversationAccess,
  type ConversationAccessMode,
} from "../services/conversation-access.js";
import { buildConversationSummariesBatch, getSummary } from "../services/conversation-summary.js";
import {
  clearRecentVideoChatParticipant,
  emitGroupVideoChatUpdated,
  hasActiveGroupVideoChat,
} from "../services/group-video-chat.js";
import { removeLivekitParticipant } from "../services/livekit.js";
import { dispatchMeetingCallInvites, isMeetingCurrentlyLive } from "../services/meeting-ops.js";
import { emitConvUpdated, notifyConversationMembers } from "../services/message-events.js";
import { chatRateLimits } from "../services/rate-limit.js";
import {
  createAndEmitUserNotificationsBatch,
  postSystemMessage,
} from "../services/system-message.js";
import {
  getPersistedQuickTags,
  getUsersAppPresenceMap,
  mergePersistedQuickTags,
} from "../services/user-activity.js";
import { publicUserSelectColumns, toPublicUser } from "../services/user-profile.js";
import { registerAvatarRoutes } from "./avatar-factory.js";
import {
  banConversationMember,
  batchUpdatePinOrders,
  clearConversationBans,
  createRoomWithMembers,
  listMembersDto,
  listPinnedMemberships,
  normalizeTags,
  restrictionToMemberCols,
  syncRestriction,
} from "./messenger-helpers.js";
import { NON_SECONDARY_PLUSHKIN_DM_SQL } from "./plushkin-multimodal.js";

const EMP_PRESENCE_CACHE_TTL_MS = 3_000;
const GUEST_VIS_CACHE_MAX = 2_000;
let empPresenceDirCache: { empIds: Set<string>; hasGuests: boolean; expMs: number } | null = null;
const guestPresenceVisCache = new Map<string, { ids: Set<string>; expMs: number }>();
onEmployeeDirectoryInvalidate(() => {
  empPresenceDirCache = null;
  guestPresenceVisCache.clear();
});

async function assertConversationAccessOrThrow(
  auth: AnyAuthToken,
  conversationId: string,
  mode: ConversationAccessMode,
) {
  const access = await assertConversationAccess(auth, conversationId, mode);
  if (!access.ok) throw new HttpError(access.status, access.error);
  return access;
}

async function loadEmployeePresenceDirectory(now: number) {
  if (empPresenceDirCache && empPresenceDirCache.expMs > now) return empPresenceDirCache;
  const [empRows, guestCheck] = await Promise.all([
    db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.role, ["admin", "employee"]), eq(users.isBlocked, false))),
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "guest"), eq(users.isBlocked, false)))
      .limit(1),
  ]);
  empPresenceDirCache = {
    empIds: new Set(empRows.map((r) => r.id)),
    hasGuests: guestCheck.length > 0,
    expMs: now + EMP_PRESENCE_CACHE_TTL_MS,
  };
  return empPresenceDirCache;
}

export async function registerMessengerRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { q?: string; tag?: string; activity?: string } }>(
    "/api/v1/users",
    async (request) => {
      await requireEmployee(request, "Каталог сотрудников недоступен внешним пользователям");
      const tagFilter = request.query.tag?.trim().toLowerCase() || "";
      const needle = request.query.q?.trim().toLowerCase() || "";
      const activityFilter = isContactActivityFilter(request.query.activity)
        ? request.query.activity
        : "all";
      const conds = [inArray(users.role, ["admin", "employee"])];
      if (tagFilter)
        conds.push(
          sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(${users.tags}) = 'array' THEN ${users.tags} ELSE '[]'::jsonb END) AS t(tag) WHERE lower(btrim(t.tag)) = ${tagFilter})`,
        );
      if (needle)
        conds.push(
          sql`(strpos(lower(${users.displayName}), ${needle}) > 0 OR strpos(lower(coalesce(${users.fullName}, '')), ${needle}) > 0 OR strpos(lower(coalesce(${users.jobTitle}, '')), ${needle}) > 0 OR strpos(lower(coalesce(${users.phone}, '')), ${needle}) > 0 OR strpos(lower(coalesce(${users.email}, '')), ${needle}) > 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(${users.tags}) = 'array' THEN ${users.tags} ELSE '[]'::jsonb END) AS t(tag) WHERE strpos(lower(t.tag), ${needle}) > 0))`,
        );
      const [rows, tagRows, appMap, persistedQuickTags] = await Promise.all([
        db
          .select(publicUserSelectColumns)
          .from(users)
          .where(and(...conds))
          .orderBy(asc(users.displayName)),
        tagFilter || needle
          ? pool.query<{ tag: string }>(
              `SELECT DISTINCT btrim(t.tag) AS tag FROM users u, LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(u.tags) = 'array' THEN u.tags ELSE '[]'::jsonb END) AS t(tag) WHERE u.role IN ('admin', 'employee') AND btrim(t.tag) <> ''`,
            )
          : Promise.resolve(null),
        getUsersAppPresenceMap(),
        getPersistedQuickTags(),
      ]);
      const tagMap = new Map<string, string>();
      const addTag = (raw: string) => {
        const c = raw.trim();
        if (c && !tagMap.has(c.toLowerCase())) tagMap.set(c.toLowerCase(), c);
      };
      if (tagRows) {
        tagRows.rows.forEach((r) => {
          addTag(r.tag);
        });
      } else {
        rows.forEach((r) => {
          if (Array.isArray(r.tags)) r.tags.forEach(addTag);
        });
      }
      const availableTags = Array.from(tagMap.values()).sort((a, b) => a.localeCompare(b, "ru"));
      const quickTagPool = buildQuickTagPool({
        availableTags,
        customPoolTags: persistedQuickTags,
      });
      const enrichedUsers = rows.map((row) => {
        const appInfo = appMap.get(row.id);
        const hasDesktopApp = Boolean(appInfo?.hasDesktopApp);
        const hasMobileApp = Boolean(appInfo?.hasMobileApp);
        const hasLoggedIn =
          Boolean(row.firstLoginAt) ||
          hasDesktopApp ||
          hasMobileApp ||
          getUserPresence(row.id).status !== "offline";
        return toPublicUser({ ...row, hasLoggedIn, hasDesktopApp, hasMobileApp });
      });
      const filteredUsers =
        activityFilter === "all"
          ? enrichedUsers
          : enrichedUsers.filter((u) => matchesContactActivityFilter(u, activityFilter));
      return {
        users: filteredUsers,
        availableTags,
        quickTagPool,
      };
    },
  );

  app.get<{ Querystring: { userIds?: string } }>("/api/v1/users/presence", async (request) => {
    const auth = await requireUser(request);
    const reqIds = request.query.userIds
      ? Array.from(
          new Set(
            request.query.userIds
              .split(",")
              .map((s) => s.trim())
              .filter(isValidUuid),
          ),
        ).slice(0, 500)
      : null;
    if (auth.role === "guest") {
      const myConvs = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, auth.sub));
      const allowed = new Set<string>([auth.sub]);
      if (myConvs.length > 0) {
        (
          await db
            .select({ userId: conversationMembers.userId })
            .from(conversationMembers)
            .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
            .where(
              and(
                inArray(
                  conversationMembers.conversationId,
                  myConvs.map((c) => c.conversationId),
                ),
                or(eq(conversations.type, "dm"), eq(conversations.isExternalAllowed, true)),
              ),
            )
        ).forEach((p) => {
          allowed.add(p.userId);
        });
      }
      return {
        presences: getUsersPresenceList(
          reqIds ? reqIds.filter((id) => allowed.has(id)) : Array.from(allowed),
        ),
      };
    }
    if (reqIds && reqIds.length === 0) return { presences: [] };
    const now = Date.now();
    const dir = await loadEmployeePresenceDirectory(now);
    if (!dir.hasGuests || reqIds?.every((id) => dir.empIds.has(id))) {
      return {
        presences: getUsersPresenceList(
          reqIds ? reqIds.filter((id) => dir.empIds.has(id)) : Array.from(dir.empIds),
        ),
      };
    }
    let gEntry = guestPresenceVisCache.get(auth.sub);
    if (!gEntry || gEntry.expMs <= now) {
      const myConvs = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, auth.sub));
      const gIds = new Set<string>();
      if (myConvs.length > 0) {
        (
          await db
            .select({ id: users.id })
            .from(conversationMembers)
            .innerJoin(users, eq(conversationMembers.userId, users.id))
            .where(
              and(
                inArray(
                  conversationMembers.conversationId,
                  myConvs.map((c) => c.conversationId),
                ),
                eq(users.role, "guest"),
                eq(users.isBlocked, false),
              ),
            )
        ).forEach((g) => {
          gIds.add(g.id);
        });
      }
      gEntry = { ids: gIds, expMs: now + EMP_PRESENCE_CACHE_TTL_MS };
      guestPresenceVisCache.delete(auth.sub);
      guestPresenceVisCache.set(auth.sub, gEntry);
      if (guestPresenceVisCache.size > GUEST_VIS_CACHE_MAX) {
        for (const [k, v] of guestPresenceVisCache)
          if (v.expMs <= now || guestPresenceVisCache.size > GUEST_VIS_CACHE_MAX)
            guestPresenceVisCache.delete(k);
      }
    }
    const targetIds = reqIds
      ? reqIds.filter((id) => dir.empIds.has(id) || gEntry!.ids.has(id))
      : [...dir.empIds, ...gEntry.ids];
    return { presences: getUsersPresenceList(Array.from(new Set(targetIds))) };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/users/:id/tags", async (request) => {
    await requireAdmin(request, "Редактировать теги контактов может только администратор");
    const targetId = assertUuid(request.params.id, 404, "Пользователь не найден");
    const data = parseBody(updateUserTagsSchema, request.body);
    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) throw new HttpError(404, "Пользователь не найден");
    if (target.role === "ai_agent" || target.role === "guest")
      throw new HttpError(400, "Теги доступны только для сотрудников компании");
    const normalizedTags = normalizeTags(data.tags);
    const [updated] = await db
      .update(users)
      .set({ tags: normalizedTags })
      .where(eq(users.id, target.id))
      .returning();
    invalidateUserAuthCache(target.id);
    const [persistedQuickTags, appMap, tagRows] = await Promise.all([
      mergePersistedQuickTags(normalizedTags),
      getUsersAppPresenceMap([target.id]),
      pool.query<{ tag: string }>(
        `SELECT DISTINCT btrim(t.tag) AS tag FROM users u, LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(u.tags) = 'array' THEN u.tags ELSE '[]'::jsonb END) AS t(tag) WHERE u.role IN ('admin', 'employee') AND btrim(t.tag) <> ''`,
      ),
    ]);
    const appInfo = appMap.get(target.id);
    const hasDesktopApp = Boolean(appInfo?.hasDesktopApp);
    const hasMobileApp = Boolean(appInfo?.hasMobileApp);
    const hasLoggedIn =
      Boolean(updated!.firstLoginAt) ||
      hasDesktopApp ||
      hasMobileApp ||
      getUserPresence(target.id).status !== "offline";
    const quickTagPool = buildQuickTagPool({
      availableTags: tagRows.rows.map((r) => r.tag),
      customPoolTags: persistedQuickTags,
    });
    return {
      user: toPublicUser({ ...updated!, hasLoggedIn, hasDesktopApp, hasMobileApp }),
      quickTagPool,
    };
  });

  app.post<{ Params: { id: string } }>("/api/v1/users/:id/reset-password", async (request) => {
    const auth = await requireAdmin(
      request,
      "Сбрасывать пароли пользователей может только администратор",
    );
    const targetId = assertUuid(request.params.id, 404, "Пользователь не найден");
    const data = parseBody(
      adminResetPasswordSchema,
      request.body,
      "Пароль должен содержать от 8 до 128 символов",
    );
    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) throw new HttpError(404, "Пользователь не найден");
    if (target.role === "ai_agent")
      throw new HttpError(400, "Для ИИ-агентов локальный пароль не используется");
    if (target.authProvider !== "local")
      throw new HttpError(400, "Сброс локального пароля недоступен для SSO/OIDC-учетных записей");
    const [updated] = await db
      .update(users)
      .set({ passwordHash: await hashPassword(data.newPassword) })
      .where(eq(users.id, target.id))
      .returning();
    invalidateUserAuthCache(target.id);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.user_password_reset",
      targetType: "user",
      targetId: target.id,
      summary: `Сброшен локальный пароль пользователя ${target.displayName}`,
      ipAddress: request.ip,
    });
    return { ok: true, user: toPublicUser(updated!) };
  });

  app.get<{ Querystring: { type?: string } }>("/api/v1/conversations", async (request) => {
    const auth = await requireUser(request);
    const allowed: ConversationType[] = request.query.type
      ? [parseBody(conversationTypeSchema, request.query.type, "Некорректный тип чата")]
      : ["dm", "group", "channel"];
    const memberConvs = await db
      .select({ conversationId: conversations.id })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(
        and(
          eq(conversationMembers.userId, auth.sub),
          inArray(conversations.type, allowed),
          NON_SECONDARY_PLUSHKIN_DM_SQL,
        ),
      );
    const summaries = await buildConversationSummariesBatch(
      memberConvs.map((r) => r.conversationId),
      auth.sub,
    );
    summaries.sort((a, b) =>
      a.isPinned !== b.isPinned
        ? a.isPinned
          ? -1
          : 1
        : a.isPinned &&
            b.isPinned &&
            (a.pinOrder ?? Number.MAX_SAFE_INTEGER) !== (b.pinOrder ?? Number.MAX_SAFE_INTEGER)
          ? (a.pinOrder ?? Number.MAX_SAFE_INTEGER) - (b.pinOrder ?? Number.MAX_SAFE_INTEGER)
          : Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
            Date.parse(a.lastMessage?.createdAt ?? a.createdAt),
    );
    return { conversations: summaries };
  });

  app.get<{ Querystring: { q?: string; limit?: string; offset?: string } }>(
    "/api/v1/conversations/discover",
    async (request) => {
      const auth = await requireEmployee(
        request,
        "Каталог каналов недоступен внешним пользователям",
      );
      const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 50));
      const offset = Math.min(10_000, Math.max(0, Number(request.query.offset) || 0));
      const needle = request.query.q?.trim().toLowerCase().slice(0, 100) || "";
      const chans = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            inArray(conversations.type, ["channel", "group"]),
            eq(conversations.isPublic, true),
            needle
              ? sql`(strpos(lower(coalesce(${conversations.title}, '')), ${needle}) > 0 OR strpos(lower(coalesce(${conversations.description}, '')), ${needle}) > 0)`
              : undefined,
          ),
        )
        .orderBy(desc(conversations.createdAt), desc(conversations.id))
        .limit(limit + 1)
        .offset(offset);
      const page = chans.slice(0, limit);
      return {
        channels: await buildConversationSummariesBatch(
          page.map((r) => r.id),
          auth.sub,
        ),
        hasMore: chans.length > limit,
        nextOffset: chans.length > limit ? offset + limit : null,
      };
    },
  );

  app.post("/api/v1/conversations/dm", async (request, reply) => {
    const auth = await requireEmployee(
      request,
      "Внешние пользователи не могут создавать новые личные чаты",
    );
    const { targetUserId } = parseBody(createDmSchema, request.body);
    if (targetUserId === auth.sub)
      throw new HttpError(400, "Нельзя создать личный чат с самим собой");
    const [targetUser] = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
    if (!targetUser) throw new HttpError(404, "Пользователь не найден");
    if (targetUser.role === "guest")
      throw new HttpError(
        400,
        "Для общения с внешним пользователем используйте ссылку-приглашение",
      );
    const dmKey = [auth.sub, targetUserId].sort().join(":");
    const [byKey] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.type, "dm"), eq(conversations.dmKey, dmKey)))
      .limit(1);
    if (byKey) return { conversation: await getSummary(byKey.id, auth.sub) };
    const myDms = await db
      .select({ conversationId: conversations.id })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(and(eq(conversationMembers.userId, auth.sub), eq(conversations.type, "dm")));
    if (myDms.length > 0) {
      const [peer] = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(
          and(
            inArray(
              conversationMembers.conversationId,
              myDms.map((r) => r.conversationId),
            ),
            eq(conversationMembers.userId, targetUserId),
          ),
        )
        .limit(1);
      if (peer) {
        await db
          .update(conversations)
          .set({ dmKey })
          .where(and(eq(conversations.id, peer.conversationId), isNull(conversations.dmKey)))
          .catch(() => {});
        return { conversation: await getSummary(peer.conversationId, auth.sub) };
      }
    }
    const txRes = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(conversations)
        .values({ type: "dm", dmKey, isExternalAllowed: false, createdById: auth.sub })
        .onConflictDoNothing({ target: conversations.dmKey })
        .returning();
      if (created) {
        await tx.insert(conversationMembers).values([
          { conversationId: created.id, userId: auth.sub, role: "member" },
          { conversationId: created.id, userId: targetUserId, role: "member" },
        ]);
        return { created: true as const, conversationId: created.id };
      }
      const [winner] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.dmKey, dmKey))
        .limit(1);
      return { created: false as const, conversationId: winner!.id };
    });
    if (txRes.created) await notifyConversationMembers(txRes.conversationId);
    return reply
      .code(txRes.created ? 201 : 200)
      .send({ conversation: await getSummary(txRes.conversationId, auth.sub) });
  });

  app.post("/api/v1/conversations/external-invites", async (request, reply) => {
    const auth = await requireEmployee(
      request,
      "Внешние пользователи не могут создавать приглашения",
    );
    const data = parseBody(createExternalInviteSchema, request.body ?? {});
    const [c] = await db
      .insert(externalChatInvites)
      .values({
        token: randomBytes(16).toString("hex"),
        inviterId: auth.sub,
        label: data.label || null,
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })
      .returning();
    return reply.code(201).send({
      invite: {
        id: c!.id,
        token: c!.token,
        invitePath: `/chat-invite/${c!.token}`,
        label: c!.label,
        expiresAt: toIso(c!.expiresAt),
        createdAt: toIso(c!.createdAt),
      } satisfies ExternalInviteDTO,
    });
  });

  app.get<{ Params: { token: string } }>(
    "/api/v1/conversations/external-invites/:token",
    async (request) => {
      const [row] = await db
        .select({
          id: externalChatInvites.id,
          label: externalChatInvites.label,
          usedAt: externalChatInvites.usedAt,
          expiresAt: externalChatInvites.expiresAt,
          inviterName: users.displayName,
        })
        .from(externalChatInvites)
        .leftJoin(users, eq(externalChatInvites.inviterId, users.id))
        .where(eq(externalChatInvites.token, request.params.token))
        .limit(1);
      if (!row)
        return {
          valid: false,
          reason: "Приглашение не найдено",
          inviterName: null,
          label: null,
          expiresAt: null,
        };
      if (row.usedAt)
        return {
          valid: false,
          reason: "Приглашение уже использовано",
          inviterName: row.inviterName,
          label: row.label,
          expiresAt: toIso(row.expiresAt),
        };
      if (row.expiresAt.getTime() < Date.now())
        return {
          valid: false,
          reason: "Срок действия приглашения истёк",
          inviterName: row.inviterName,
          label: row.label,
          expiresAt: toIso(row.expiresAt),
        };
      return {
        valid: true,
        inviterName: row.inviterName,
        label: row.label,
        expiresAt: toIso(row.expiresAt),
      };
    },
  );

  app.post<{ Params: { token: string } }>(
    "/api/v1/conversations/external-invites/:token/accept",
    async (request, reply) => {
      const data = parseBody(acceptExternalInviteSchema, request.body);
      const [invite] = await db
        .select()
        .from(externalChatInvites)
        .where(eq(externalChatInvites.token, request.params.token))
        .limit(1);
      if (!invite) throw new HttpError(404, "Приглашение не найдено");
      if (invite.usedAt) throw new HttpError(409, "Приглашение уже использовано");
      if (invite.expiresAt.getTime() < Date.now())
        throw new HttpError(410, "Срок действия приглашения истёк");
      const email = data.email.toLowerCase();
      const passwordHash = await hashPassword(data.password);
      let txRes: { guest: typeof users.$inferSelect; conv: typeof conversations.$inferSelect };
      try {
        txRes = await db.transaction(async (tx) => {
          const [claimed] = await tx
            .update(externalChatInvites)
            .set({ usedAt: new Date() })
            .where(
              and(
                eq(externalChatInvites.id, invite.id),
                isNull(externalChatInvites.usedAt),
                gt(externalChatInvites.expiresAt, new Date()),
              ),
            )
            .returning();
          if (!claimed) throw new HttpError(409, "Приглашение уже использовано или истекло");
          if (
            (
              await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)
            )[0]
          )
            throw new HttpError(409, "Пользователь с таким email уже существует");
          const [guest] = await tx
            .insert(users)
            .values({
              email,
              passwordHash,
              displayName: data.displayName,
              role: "guest",
              authProvider: "local",
            })
            .returning();
          const [conv] = await tx
            .insert(conversations)
            .values({
              type: "dm",
              title: `${guest!.displayName} (Внешний)`,
              isExternalAllowed: true,
              createdById: invite.inviterId,
            })
            .returning();
          await tx.insert(conversationMembers).values([
            { conversationId: conv!.id, userId: invite.inviterId, role: "owner" },
            { conversationId: conv!.id, userId: guest!.id, role: "member" },
          ]);
          await tx
            .update(externalChatInvites)
            .set({ conversationId: conv!.id, usedByUserId: guest!.id })
            .where(eq(externalChatInvites.id, invite.id));
          await tx.insert(messages).values({
            conversationId: conv!.id,
            senderId: null,
            senderName: "Система",
            senderRole: "admin",
            type: "system",
            content: `Внешний собеседник ${guest!.displayName} присоединился к чату 1-на-1.`,
          });
          return { guest: guest!, conv: conv! };
        });
      } catch (err) {
        if (pgErrorCode(err) === "23505")
          throw new HttpError(409, "Пользователь с таким email уже существует");
        throw err;
      }
      invalidateEmployeeDirectoryCache();
      getSocketServer()
        ?.to(`user:${invite.inviterId}`)
        .emit("conversation:updated", { conversationId: txRes.conv.id });
      return reply.code(201).send({
        token: await signUserToken({
          id: txRes.guest.id,
          role: "guest",
          displayName: txRes.guest.displayName,
        }),
        user: toPublicUser(txRes.guest),
        conversation: await getSummary(txRes.conv.id, txRes.guest.id),
      });
    },
  );

  app.post("/api/v1/conversations/groups", async (request, reply) => {
    const auth = await requireEmployee(request, "Внешние пользователи не могут создавать группы");
    const data = parseBody(createGroupSchema, request.body);
    const conv = await createRoomWithMembers({
      ownerId: auth.sub,
      rawMemberIds: data.memberIds,
      allowGuests: data.isExternalAllowed,
      values: {
        type: "group",
        title: data.title,
        description: data.description || null,
        tags: normalizeTags(data.tags),
        isPublic: data.isPublic,
        topicsEnabled: data.topicsEnabled,
        isExternalAllowed: data.isExternalAllowed,
        createdById: auth.sub,
      },
    });
    if (data.topicsEnabled) await ensureGeneralTopic(conv.id, auth.sub);
    await notifyConversationMembers(conv.id);
    return reply.code(201).send({ conversation: await getSummary(conv.id, auth.sub) });
  });

  app.post("/api/v1/conversations/channels", async (request, reply) => {
    const auth = await requireEmployee(request, "Внешние пользователи не могут создавать каналы");
    const data = parseBody(createChannelSchema, request.body);
    const conv = await createRoomWithMembers({
      ownerId: auth.sub,
      rawMemberIds: data.memberIds,
      allowGuests: false,
      values: {
        type: "channel",
        title: data.title,
        description: data.description || null,
        tags: normalizeTags(data.tags),
        isBroadcast: data.isBroadcast,
        isPublic: data.isPublic,
        commentsEnabled: data.commentsEnabled,
        isExternalAllowed: false,
        createdById: auth.sub,
      },
    });
    await notifyConversationMembers(conv.id);
    return reply.code(201).send({ conversation: await getSummary(conv.id, auth.sub) });
  });

  app.post<{ Params: { id: string } }>("/api/v1/conversations/:id/join", async (request) => {
    const auth = await requireEmployee(
      request,
      "Внешние пользователи не могут присоединяться к публичным каналам",
    );
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, assertUuid(request.params.id, 404, "Канал не найден")))
      .limit(1);
    if (!conv) throw new HttpError(404, "Канал не найден");
    if ((conv.type !== "channel" && conv.type !== "group") || !conv.isPublic)
      throw new HttpError(403, "К этому чату нельзя присоединиться самостоятельно");
    chatRateLimits.inviteJoin.consumeOrThrow(auth.sub, "Слишком много попыток вступления");
    const inserted = await db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(conversationRestrictions)
        .where(
          and(
            eq(conversationRestrictions.conversationId, conv.id),
            eq(conversationRestrictions.userId, auth.sub),
          ),
        )
        .for("update")
        .limit(1);
      if (r?.bannedAt) throw new HttpError(403, BANNED_FROM_ROOM);
      return tx
        .insert(conversationMembers)
        .values({ conversationId: conv.id, userId: auth.sub, ...restrictionToMemberCols(r) })
        .onConflictDoNothing()
        .returning({ id: conversationMembers.id });
    });
    // Idempotent: an existing member gets the summary without a duplicate event / system post.
    if (inserted.length > 0) {
      if (conv.type === "group")
        await postSystemMessage(conv.id, `${auth.displayName} присоединился к группе`);
      await notifyConversationMembers(conv.id, {
        membersUpdated: true,
        action: "joined",
        userIds: [auth.sub],
      });
    }
    return { conversation: await getSummary(conv.id, auth.sub) };
  });

  app.get<{ Params: { id: string } }>("/api/v1/conversations/:id/members", async (request) => {
    const access = await assertConversationAccessOrThrow(
      await requireUser(request),
      request.params.id,
      "read",
    );
    return { members: await listMembersDto(access.conversation.id) };
  });

  app.post<{ Params: { id: string } }>("/api/v1/conversations/:id/members", async (request) => {
    const auth = await requireUser(request);
    const access = await assertConversationAccessOrThrow(auth, request.params.id, "manage");
    if (access.conversation.type === "dm")
      throw new HttpError(400, "Нельзя добавлять участников в личный чат 1-на-1");
    const data = parseBody(addMembersSchema, request.body);
    const validUsers = (
      await db
        .select({ id: users.id, role: users.role, isBlocked: users.isBlocked })
        .from(users)
        .where(inArray(users.id, Array.from(new Set(data.userIds))))
    ).filter((u) => !u.isBlocked);
    if (validUsers.length === 0) throw new HttpError(404, "Пользователи не найдены");
    if (!access.conversation.isExternalAllowed && validUsers.some((u) => u.role === "guest"))
      throw new HttpError(403, "В этот чат нельзя добавлять внешних пользователей");
    const validIds = validUsers.map((u) => u.id);
    await clearConversationBans(access.conversation.id, validIds, auth.sub);
    const nowMs = Date.now();
    const restrByUid = new Map(
      (
        await db
          .select()
          .from(conversationRestrictions)
          .where(
            and(
              eq(conversationRestrictions.conversationId, access.conversation.id),
              inArray(conversationRestrictions.userId, validIds),
            ),
          )
      ).map((r) => [r.userId, r]),
    );
    const inserted = await db
      .insert(conversationMembers)
      .values(
        validUsers.map((u) => ({
          conversationId: access.conversation.id,
          userId: u.id,
          ...restrictionToMemberCols(restrByUid.get(u.id), nowMs),
        })),
      )
      .onConflictDoNothing()
      .returning({ userId: conversationMembers.userId });
    if (validUsers.some((u) => u.role === "guest")) invalidateEmployeeDirectoryCache();
    const notifyIds = inserted.map((r) => r.userId).filter((u) => u !== auth.sub);
    if (notifyIds.length > 0) {
      const io = getSocketServer();
      const [activeCall] = await db
        .select({
          id: callSessions.id,
          status: callSessions.status,
          createdAt: callSessions.createdAt,
          kind: callSessions.kind,
          livekitRoomName: callSessions.livekitRoomName,
        })
        .from(callSessions)
        .where(
          and(
            eq(callSessions.conversationId, access.conversation.id),
            inArray(callSessions.status, ["ringing", "active"]),
          ),
        )
        .orderBy(desc(callSessions.createdAt))
        .limit(1);
      // Drop-in group video chats never ring new members: the live banner invites them instead.
      if (
        activeCall &&
        !(await hasActiveGroupVideoChat(activeCall.id)) &&
        ((activeCall.status === "ringing" &&
          Date.now() - activeCall.createdAt.getTime() < 90_000) ||
          (await isMeetingCurrentlyLive(activeCall.id, activeCall.livekitRoomName)))
      ) {
        await dispatchMeetingCallInvites({
          io,
          callSessionId: activeCall.id,
          inviterId: auth.sub,
          inviterName: auth.displayName,
          targetUserIds: notifyIds,
          addToMeeting: activeCall.kind === "meeting",
        });
      }
      await createAndEmitUserNotificationsBatch(
        io,
        notifyIds.map((userId) => ({
          userId,
          type: "added_to_conversation",
          title: access.conversation.title?.trim() || "Новый чат",
          body: "Вас добавили в чат",
          payload: { conversationId: access.conversation.id, type: access.conversation.type },
        })),
      );
    }
    await notifyConversationMembers(access.conversation.id, {
      membersUpdated: true,
      action: "added",
      userIds: validIds,
    });
    return { members: await listMembersDto(access.conversation.id) };
  });

  app.patch<{ Params: { id: string; userId: string } }>(
    "/api/v1/conversations/:id/members/:userId",
    async (request) => {
      const auth = await requireUser(request);
      const access = await assertConversationAccessOrThrow(auth, request.params.id, "manage");
      if (access.conversation.type === "dm")
        throw new HttpError(400, "Нельзя изменять роли участников в личном чате 1-на-1");
      const targetUid = assertUuid(request.params.userId, 404, "Участник не найден");
      const data = parseBody(updateMemberRoleSchema, request.body);
      const [target] = await db
        .select()
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, access.conversation.id),
            eq(conversationMembers.userId, targetUid),
          ),
        )
        .limit(1);
      if (!target) throw new HttpError(404, "Участник не найден");
      if (
        (target.role === "owner" || data.role === "owner") &&
        auth.role !== "admin" &&
        access.memberRole !== "owner"
      )
        throw new HttpError(
          403,
          "Только владелец чата или администратор может назначать или изменять роль владельца",
        );
      if (
        target.role === "owner" &&
        data.role !== "owner" &&
        (
          await db
            .select({ id: conversationMembers.id })
            .from(conversationMembers)
            .where(
              and(
                eq(conversationMembers.conversationId, access.conversation.id),
                eq(conversationMembers.role, "owner"),
              ),
            )
        ).length <= 1
      ) {
        throw new HttpError(400, "Нельзя понизить последнего владельца чата");
      }
      await db
        .update(conversationMembers)
        .set({ role: data.role })
        .where(eq(conversationMembers.id, target.id));
      await syncRestriction({
        conversationId: access.conversation.id,
        userId: targetUid,
        restrictedRole: data.role === "readonly" ? "readonly" : null,
        chatMutedUntil: target.chatMutedUntil,
        updatedById: auth.sub,
      });
      await notifyConversationMembers(access.conversation.id, {
        membersUpdated: true,
        action: "role_changed",
        userIds: [targetUid],
      });
      return { ok: true };
    },
  );

  app.patch<{ Params: { id: string; userId: string } }>(
    "/api/v1/conversations/:id/members/:userId/mute",
    async (request) => {
      const auth = await requireUser(request);
      const access = await assertConversationAccessOrThrow(auth, request.params.id, "moderate");
      if (access.conversation.type === "dm" || access.conversation.type === "meeting")
        throw new HttpError(
          400,
          "Ограничение отправки сообщений в чате доступно только в группах и каналах",
        );
      const targetUid = assertUuid(request.params.userId, 404, "Участник не найден");
      const data = parseBody(muteConversationMemberSchema, request.body ?? {});
      if (targetUid === auth.sub)
        throw new HttpError(403, "Нельзя ограничить отправку сообщений самому себе");
      const [target] = await db
        .select({
          memberId: conversationMembers.id,
          role: conversationMembers.role,
          userRole: users.role,
          displayName: users.displayName,
        })
        .from(conversationMembers)
        .innerJoin(users, eq(conversationMembers.userId, users.id))
        .where(
          and(
            eq(conversationMembers.conversationId, access.conversation.id),
            eq(conversationMembers.userId, targetUid),
          ),
        )
        .limit(1);
      if (!target) throw new HttpError(404, "Участник не найден");
      if (!data.unmute && (target.role === "owner" || target.userRole === "admin"))
        throw new HttpError(
          403,
          "Нельзя ограничить отправку сообщений владельцу чата или администратору",
        );
      if (
        auth.role !== "admin" &&
        access.memberRole !== "owner" &&
        access.memberRole !== "admin" &&
        (target.role === "owner" ||
          target.role === "admin" ||
          target.role === "moderator" ||
          target.userRole === "admin")
      ) {
        throw new HttpError(
          403,
          "Модератор не может ограничивать администраторов и других модераторов",
        );
      }
      const nextMutedUntil = data.unmute
        ? null
        : data.forever
          ? new Date("2099-01-01T00:00:00.000Z")
          : typeof data.durationMinutes === "number"
            ? new Date(Date.now() + data.durationMinutes * 60_000)
            : null;
      await db
        .update(conversationMembers)
        .set({ chatMutedUntil: nextMutedUntil, chatMutedById: nextMutedUntil ? auth.sub : null })
        .where(eq(conversationMembers.id, target.memberId));
      await syncRestriction({
        conversationId: access.conversation.id,
        userId: targetUid,
        restrictedRole: target.role === "readonly" ? "readonly" : null,
        chatMutedUntil: nextMutedUntil,
        updatedById: auth.sub,
      });
      await notifyConversationMembers(access.conversation.id, {
        membersUpdated: true,
        action: "mute_changed",
        userIds: [targetUid],
      });
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: nextMutedUntil ? "conversation.member_muted" : "conversation.member_unmuted",
        targetType: "conversation",
        targetId: access.conversation.id,
        summary: nextMutedUntil
          ? `Ограничена отправка сообщений пользователю ${target.displayName}`
          : `Снято ограничение отправки сообщений с пользователя ${target.displayName}`,
        metadata: {
          targetUserId: targetUid,
          chatMutedUntil: toIsoOrNull(nextMutedUntil),
          forever: Boolean(data.forever),
          durationMinutes: data.durationMinutes ?? null,
        },
        ipAddress: request.ip,
      });
      return { ok: true, chatMutedUntil: toIsoOrNull(nextMutedUntil) };
    },
  );

  app.delete<{ Params: { id: string; userId: string } }>(
    "/api/v1/conversations/:id/members/:userId",
    async (request) => {
      const auth = await requireUser(request);
      const isSelf = request.params.userId === auth.sub;
      const access = await assertConversationAccessOrThrow(
        auth,
        request.params.id,
        isSelf ? "read" : "manage",
      );
      if (access.conversation.type === "dm")
        throw new HttpError(400, "Нельзя удалять участников из личного чата 1-на-1");
      const targetUid = assertUuid(request.params.userId, 404, "Участник не найден");
      const allMembers = await db
        .select()
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, access.conversation.id));
      const target = allMembers.find((m) => m.userId === targetUid);
      if (!target) throw new HttpError(404, "Участник не найден");
      if (
        !isSelf &&
        target.role === "owner" &&
        auth.role !== "admin" &&
        access.memberRole !== "owner"
      )
        throw new HttpError(403, "Только владелец или администратор может удалить владельца");
      if (
        target.role === "owner" &&
        allMembers.length > 1 &&
        allMembers.filter((m) => m.role === "owner").length <= 1
      )
        throw new HttpError(
          400,
          "Нельзя удалить последнего владельца, пока в чате есть другие участники",
        );
      if (target.role === "readonly" || activeMuteDate(target.chatMutedUntil)) {
        await syncRestriction({
          conversationId: access.conversation.id,
          userId: targetUid,
          restrictedRole: target.role === "readonly" ? "readonly" : null,
          chatMutedUntil: target.chatMutedUntil,
          updatedById: target.chatMutedById ?? auth.sub,
        });
      }
      if (!isSelf) await banConversationMember(access.conversation.id, targetUid, auth.sub);
      const unlinkedBots = await db.transaction(async (tx) => {
        await tx.delete(conversationMembers).where(eq(conversationMembers.id, target.id));
        // Removing a bot account from members also revokes its webhook/Bot-API link.
        const botRows = await tx
          .select({ id: chatBots.id })
          .from(chatBots)
          .where(eq(chatBots.userId, targetUid));
        if (botRows.length === 0) return 0;
        const removed = await tx
          .delete(conversationBots)
          .where(
            and(
              eq(conversationBots.conversationId, access.conversation.id),
              inArray(
                conversationBots.botId,
                botRows.map((b) => b.id),
              ),
            ),
          )
          .returning({ id: conversationBots.id });
        return removed.length;
      });
      invalidateEmployeeDirectoryCache();
      invalidateBotFreeConversationCache(access.conversation.id);
      if (unlinkedBots > 0) {
        const [botCount] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(conversationBots)
          .where(eq(conversationBots.conversationId, access.conversation.id));
        getSocketServer()
          ?.to(`conversation:${access.conversation.id}`)
          .emit("conversation:bots_updated", {
            conversationId: access.conversation.id,
            botCount: botCount?.n ?? 0,
          });
      }
      getSocketServer()
        ?.in(`user:${targetUid}`)
        .socketsLeave(`conversation:${access.conversation.id}`);
      const [activeVideo] = await db
        .select({
          callSessionId: conversationVideoChats.callSessionId,
          livekitRoomName: callSessions.livekitRoomName,
        })
        .from(conversationVideoChats)
        .innerJoin(callSessions, eq(callSessions.id, conversationVideoChats.callSessionId))
        .where(
          and(
            eq(conversationVideoChats.conversationId, access.conversation.id),
            eq(conversationVideoChats.status, "active"),
            inArray(callSessions.status, ["ringing", "active"]),
          ),
        )
        .limit(1);
      if (activeVideo) {
        clearRecentVideoChatParticipant(activeVideo.callSessionId, targetUid);
        fireAndForget(
          removeLivekitParticipant(activeVideo.livekitRoomName, `user:${targetUid}`),
          app.log,
          "removeLivekitParticipant",
          { conversationId: access.conversation.id, targetUid },
        );
        fireAndForget(
          emitGroupVideoChatUpdated(access.conversation.id),
          app.log,
          "emitGroupVideoChatUpdated",
          { conversationId: access.conversation.id },
        );
      }
      await notifyConversationMembers(access.conversation.id, {
        membersUpdated: true,
        action: "removed",
        userIds: [targetUid],
        extraUserIds: [targetUid],
      });
      return { ok: true };
    },
  );

  app.patch<{ Params: { id: string } }>("/api/v1/conversations/:id/pin", async (request) => {
    const auth = await requireUser(request);
    const access = await assertConversationAccessOrThrow(auth, request.params.id, "read");
    if (access.conversation.type === "meeting")
      throw new HttpError(400, "Чаты встреч нельзя закреплять в списке");
    const { pinned } = parseBody(pinConversationSchema, request.body, "Ошибка валидации");
    const [membership] = await db
      .select()
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, access.conversation.id),
          eq(conversationMembers.userId, auth.sub),
        ),
      )
      .limit(1);
    if (!membership) throw new HttpError(403, "Нет доступа к этому чату");
    const pinnedRows = await listPinnedMemberships(auth.sub);
    let nextPinOrder: number | null = null;
    if (pinned) {
      nextPinOrder = membership.isPinned
        ? (membership.pinOrder ?? 0)
        : pinnedRows.reduce((m, r) => Math.max(m, r.pinOrder ?? -1), -1) + 1;
      if (!membership.isPinned)
        await db
          .update(conversationMembers)
          .set({ isPinned: true, pinOrder: nextPinOrder })
          .where(eq(conversationMembers.id, membership.id));
    } else {
      await db
        .update(conversationMembers)
        .set({ isPinned: false, pinOrder: null })
        .where(eq(conversationMembers.id, membership.id));
      await batchUpdatePinOrders(
        pinnedRows
          .filter((r) => r.id !== membership.id)
          .flatMap((r, i) => (r.pinOrder !== i ? [{ id: r.id, pinOrder: i }] : [])),
      );
    }
    const io = getSocketServer();
    if (io)
      emitConvUpdated(io, auth.sub, {
        conversationId: access.conversation.id,
        reason: "pin",
        isPinned: pinned,
        pinOrder: nextPinOrder,
      });
    return { ok: true, isPinned: pinned, pinOrder: nextPinOrder };
  });

  app.put("/api/v1/conversations/pinned-order", async (request) => {
    const auth = await requireUser(request);
    const data = parseBody(reorderPinnedConversationsSchema, request.body, "Ошибка валидации");
    const pinnedRows = await listPinnedMemberships(auth.sub);
    const byConvId = new Map(pinnedRows.map((r) => [r.conversationId, r]));
    const orderedIds = Array.from(
      new Set([
        ...data.conversationIds.filter((id) => byConvId.has(id)),
        ...pinnedRows.map((r) => r.conversationId),
      ]),
    );
    await batchUpdatePinOrders(
      orderedIds.flatMap((cid, i) => {
        const r = byConvId.get(cid);
        return r && r.pinOrder !== i ? [{ id: r.id, pinOrder: i }] : [];
      }),
    );
    const io = getSocketServer();
    if (io) emitConvUpdated(io, auth.sub, { conversationId: orderedIds[0] ?? "", reason: "pin" });
    return { ok: true, orderedIds };
  });

  app.post<{ Params: { id: string } }>("/api/v1/conversations/:id/read", async (request) => {
    const auth = await requireUser(request);
    const access = await assertConversationAccessOrThrow(auth, request.params.id, "read");
    const now = new Date();
    const lastReadAt = now.toISOString();
    await db
      .update(conversationMembers)
      .set({ lastReadAt: now, markedUnread: false })
      .where(
        and(
          eq(conversationMembers.conversationId, access.conversation.id),
          eq(conversationMembers.userId, auth.sub),
        ),
      );
    // Forum "mark as read" clears every topic persistently (topic markers drive forum unread).
    if (access.conversation.type === "group" && access.conversation.topicsEnabled) {
      await db.execute(sql`
        INSERT INTO conversation_topic_reads (topic_id, user_id, last_read_at)
        SELECT t.id, ${auth.sub}::uuid, ${now} FROM conversation_topics t
        WHERE t.conversation_id = ${access.conversation.id}
        ON CONFLICT (topic_id, user_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at`);
    }
    const io = getSocketServer();
    if (io) {
      emitConvUpdated(io, auth.sub, {
        conversationId: access.conversation.id,
        reason: "read",
        unreadCount: 0,
      });
      io.to(`conversation:${access.conversation.id}`).emit("conversation:read", {
        conversationId: access.conversation.id,
        userId: auth.sub,
        lastReadAt,
      });
    }
    return { ok: true, lastReadAt };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/conversations/:id", async (request) => {
    const auth = await requireUser(request);
    const access = await assertConversationAccessOrThrow(auth, request.params.id, "manage");
    if (access.conversation.type === "dm")
      throw new HttpError(400, "Нельзя изменять настройки личного чата");
    if (access.conversation.type === "meeting")
      throw new HttpError(400, "Настройки встречи редактируются в разделе встреч");
    const data = parseBody(updateConversationSchema, request.body ?? {});
    const updates: Partial<typeof conversations.$inferInsert> = {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.description !== undefined ? { description: data.description || null } : {}),
      ...(data.tags !== undefined ? { tags: normalizeTags(data.tags) } : {}),
      ...(access.conversation.type === "channel"
        ? {
            ...(data.isBroadcast !== undefined ? { isBroadcast: data.isBroadcast } : {}),
            ...(data.isPublic !== undefined ? { isPublic: data.isPublic } : {}),
            ...(data.commentsEnabled !== undefined
              ? { commentsEnabled: data.commentsEnabled }
              : {}),
          }
        : access.conversation.type === "group"
          ? {
              ...(data.isPublic !== undefined ? { isPublic: data.isPublic } : {}),
              ...(data.topicsEnabled !== undefined ? { topicsEnabled: data.topicsEnabled } : {}),
            }
          : {}),
    };
    if (Object.keys(updates).length > 0) {
      await db
        .update(conversations)
        .set(updates)
        .where(eq(conversations.id, access.conversation.id));
      // Legacy root messages move into General only on the false → true flip (bounded batches).
      if (
        access.conversation.type === "group" &&
        data.topicsEnabled === true &&
        !access.conversation.topicsEnabled
      ) {
        await enableTopicsWithBackfill(access.conversation.id, auth.sub);
      }
      await notifyConversationMembers(access.conversation.id);
    }
    return { conversation: await getSummary(access.conversation.id, auth.sub) };
  });

  const txConvAvatar =
    (clear: boolean) => (id: string, avatarUrl?: string, s3Key?: string, mimeType?: string) =>
      db.transaction(async (tx) => {
        const [prev] = await tx
          .select({ id: conversations.id, avatarS3Key: conversations.avatarS3Key })
          .from(conversations)
          .where(eq(conversations.id, id))
          .for("update")
          .limit(1);
        if (!prev) return null;
        await tx
          .update(conversations)
          .set(
            clear
              ? { avatarUrl: null, avatarS3Key: null, avatarMimeType: null }
              : { avatarUrl, avatarS3Key: s3Key, avatarMimeType: mimeType },
          )
          .where(eq(conversations.id, id));
        return { prevS3Key: prev.avatarS3Key, payload: { targetId: id } };
      });
  registerAvatarRoutes<{ id: string }>(app, {
    kind: "conversation",
    uploadPath: "/api/v1/conversations/:id/avatar",
    deletePath: "/api/v1/conversations/:id/avatar",
    streamPath: "/api/v1/conversations/:id/avatar",
    s3Prefix: "conversation-avatars",
    notFoundMessage: "Чат не найден",
    downloadNamePrefix: "conversation-avatar",
    async resolveTargetForManage(request, auth) {
      const access = await assertConversationAccessOrThrow(auth, request.params.id, "manage");
      if (access.conversation.type !== "group" && access.conversation.type !== "channel") {
        throw new HttpError(
          400,
          request.method === "DELETE"
            ? "Аватар можно удалить только у группы или канала"
            : "Аватар можно установить только для группы или канала",
        );
      }
      return access.conversation.id;
    },
    saveAvatar: ({ targetId, avatarUrl, s3Key, mimeType }) =>
      txConvAvatar(false)(targetId, avatarUrl, s3Key, mimeType),
    clearAvatar: (targetId) => txConvAvatar(true)(targetId),
    onUploadComplete: async (targetId, _p, auth) => {
      await notifyConversationMembers(targetId);
      return { conversation: await getSummary(targetId, auth.sub) };
    },
    onDeleteComplete: async (targetId, _p, auth) => {
      await notifyConversationMembers(targetId);
      return { conversation: await getSummary(targetId, auth.sub) };
    },
    loadForStream: async (id) => {
      const [r] = await db
        .select({
          type: conversations.type,
          isPublic: conversations.isPublic,
          avatarS3Key: conversations.avatarS3Key,
          avatarMimeType: conversations.avatarMimeType,
        })
        .from(conversations)
        .where(eq(conversations.id, id))
        .limit(1);
      return r
        ? {
            avatarS3Key: r.avatarS3Key,
            avatarMimeType: r.avatarMimeType,
            meta: { type: r.type, isPublic: r.isPublic },
          }
        : null;
    },
    authorizeStream: async ({ auth, targetId, row }) => {
      const meta = row?.meta as { type?: string; isPublic?: boolean } | undefined;
      if (
        !(
          (meta?.type === "channel" || meta?.type === "group") &&
          meta.isPublic &&
          auth.kind === "user" &&
          auth.role !== "guest"
        )
      )
        await assertConversationAccessOrThrow(auth, targetId, "read");
    },
  });

  app.patch<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/preferences",
    async (request) => {
      const auth = await requireUser(request);
      const access = await assertConversationAccessOrThrow(auth, request.params.id, "read");
      const data = parseBody(updateConversationPreferencesSchema, request.body ?? {});
      const [m] = await db
        .select({ id: conversationMembers.id })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, access.conversation.id),
            eq(conversationMembers.userId, auth.sub),
          ),
        )
        .limit(1);
      if (!m) throw new HttpError(403, "Вы не являетесь участником этого чата");
      let nextMuted: Date | null | undefined;
      if (data.mutedUntil !== undefined) {
        nextMuted = data.mutedUntil === null ? null : new Date(data.mutedUntil);
        if (nextMuted && Number.isNaN(nextMuted.getTime()))
          throw new HttpError(400, "Некорректная дата mutedUntil");
      }
      const [upd] = await db
        .update(conversationMembers)
        .set({
          ...(nextMuted !== undefined ? { mutedUntil: nextMuted } : {}),
          ...(data.isArchived !== undefined ? { isArchived: data.isArchived } : {}),
          ...(data.markedUnread !== undefined ? { markedUnread: data.markedUnread } : {}),
        })
        .where(eq(conversationMembers.id, m.id))
        .returning({
          mutedUntil: conversationMembers.mutedUntil,
          isArchived: conversationMembers.isArchived,
          markedUnread: conversationMembers.markedUnread,
        });
      const io = getSocketServer();
      if (io)
        emitConvUpdated(io, auth.sub, {
          conversationId: access.conversation.id,
          reason: "updated",
        });
      return {
        ok: true,
        preferences: {
          mutedUntil: toIsoOrNull(upd?.mutedUntil),
          isArchived: Boolean(upd?.isArchived),
          markedUnread: Boolean(upd?.markedUnread),
        },
      };
    },
  );
}
