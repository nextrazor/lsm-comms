import {
  createInviteLinkSchema,
  type InviteLinkPreviewDTO,
  type JoinRequestStatus,
  resolveJoinRequestSchema,
} from "@lsm/shared";
import { and, count, desc, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  conversationInviteLinks,
  conversationJoinRequests,
  conversationMembers,
  conversations,
  users,
} from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireEmployee, requireUser } from "../lib/http.js";
import { toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "../services/audit.js";
import {
  addMemberRespectingRestrictions,
  announceJoin,
  BANNED_FROM_ROOM,
  computeInviteExpiry,
  consumeInviteUse,
  describeInviteLinkProblem,
  emitPendingCount,
  emptyPreview,
  evaluateInviteLinkJoinState,
  generateInviteCode,
  listPendingJoinRequests,
  loadMembership,
  MAX_ACTIVE_INVITE_LINKS,
  managerIds,
  parseInviteCode,
  pendingRequestId,
  rejectedAt,
  requireRoomManager,
  toInviteLinkDto,
} from "../services/chat-invites.js";
import { getSummary } from "../services/conversation-summary.js";
import { chatRateLimits } from "../services/rate-limit.js";
import { createAndEmitUserNotificationsBatch } from "../services/system-message.js";
import { ensureSignedAvatarUrl } from "../services/user-profile.js";

const MAX_INVITE_LINKS_LISTED = 100;
const FORBIDDEN_FOR_GUESTS = "Внешние гости не могут использовать внутренние приглашения в группы";
const links = conversationInviteLinks;
const joinReqs = conversationJoinRequests;
const members = conversationMembers;

type JoinTxResult =
  | { kind: "joined"; conversationId: string; announce: boolean; closedRequest?: boolean }
  | {
      kind: "pending";
      conversationId: string;
      title: string | null;
      requestId: string;
      isNew: boolean;
    };

export async function registerChatInviteRoutes(app: FastifyInstance): Promise<void> {
  type IdParams = { Params: { id: string } };
  const roomId = (raw: string) => assertUuid(raw, 404, "Чат не найден");

  app.get<IdParams>("/api/v1/conversations/:id/invite-links", async (request) => {
    const auth = await requireUser(request);
    const conversationId = roomId(request.params.id);
    await requireRoomManager(auth, conversationId);
    const rows = await db
      .select({ link: links, createdByName: users.displayName })
      .from(links)
      .leftJoin(users, eq(users.id, links.createdById))
      .where(eq(links.conversationId, conversationId))
      .orderBy(desc(links.createdAt))
      .limit(MAX_INVITE_LINKS_LISTED);
    return { links: rows.map((r) => toInviteLinkDto(r.link, r.createdByName)) };
  });

  app.post<IdParams>("/api/v1/conversations/:id/invite-links", async (request, reply) => {
    const auth = await requireUser(request);
    const conversationId = roomId(request.params.id);
    await requireRoomManager(auth, conversationId);
    const input = parseBody(createInviteLinkSchema, request.body ?? {});
    const [active] = await db
      .select({ total: count() })
      .from(links)
      .where(
        and(
          eq(links.conversationId, conversationId),
          isNull(links.revokedAt),
          or(isNull(links.expiresAt), gt(links.expiresAt, sql`now()`)),
          or(isNull(links.maxUses), lt(links.useCount, links.maxUses)),
        ),
      );
    if ((active?.total ?? 0) >= MAX_ACTIVE_INVITE_LINKS)
      throw new HttpError(400, `Достигнут лимит активных ссылок (${MAX_ACTIVE_INVITE_LINKS})`);
    const [row] = await db
      .insert(links)
      .values({
        conversationId,
        code: generateInviteCode(),
        label: input.label?.trim() || null,
        createdById: auth.sub,
        requiresApproval: input.requiresApproval,
        expiresAt: computeInviteExpiry(input.expiresInHours),
        maxUses: input.maxUses ?? null,
      })
      .returning();
    return reply.code(201).send({ link: toInviteLinkDto(row!, auth.displayName) });
  });

  app.delete<{ Params: { id: string; linkId: string } }>(
    "/api/v1/conversations/:id/invite-links/:linkId",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = roomId(request.params.id);
      const linkId = assertUuid(request.params.linkId, 404, "Ссылка не найдена");
      await requireRoomManager(auth, conversationId);
      const revoked = await db
        .update(links)
        .set({ revokedAt: sql`coalesce(${links.revokedAt}, now())` })
        .where(and(eq(links.id, linkId), eq(links.conversationId, conversationId)))
        .returning({ id: links.id });
      if (revoked.length === 0) throw new HttpError(404, "Ссылка не найдена");
      return { ok: true };
    },
  );

  app.get<{ Params: { code: string } }>("/api/v1/invite-links/:code", async (request) => {
    const auth = await requireEmployee(request, FORBIDDEN_FOR_GUESTS);
    chatRateLimits.invitePreview.consumeOrThrow(auth.sub, "Слишком много проверок приглашений");
    const code = parseInviteCode(request.params.code);
    if (!code) return emptyPreview(request.params.code.slice(0, 64), "Ссылка не найдена");
    const [row] = await db
      .select({
        link: links,
        convType: conversations.type,
        convTitle: conversations.title,
        convDescription: conversations.description,
        convAvatarUrl: conversations.avatarUrl,
      })
      .from(links)
      .innerJoin(conversations, eq(conversations.id, links.conversationId))
      .where(eq(links.code, code))
      .limit(1);
    if (!row) return emptyPreview(code, "Ссылка не найдена");

    const conversationId = row.link.conversationId;
    const [total, membership] = await Promise.all([
      db.select({ total: count() }).from(members).where(eq(members.conversationId, conversationId)),
      loadMembership(db, conversationId, auth.sub),
    ]);
    const { isMember: alreadyMember } = membership;
    const state = evaluateInviteLinkJoinState({
      link: row.link,
      conversationType: row.convType,
      alreadyMember,
      pendingRequest: pendingRequestId(membership) !== null,
      rejectedAt: rejectedAt(membership),
      bannedAt: membership.bannedAt,
    });
    const pendingApproval = state.outcome === "already_pending";
    // Never reveal chat details for dead links unless the caller is already inside.
    if (!state.valid && !alreadyMember)
      return emptyPreview(code, state.reason ?? "Ссылка недоступна");
    return {
      valid: state.valid,
      ...(state.reason ? { reason: state.reason } : {}),
      code,
      conversationId,
      conversationTitle: row.convTitle,
      conversationType: row.convType === "channel" ? "channel" : "group",
      description: row.convDescription,
      avatarUrl: ensureSignedAvatarUrl("conversation", conversationId, row.convAvatarUrl),
      memberCount: total[0]?.total ?? 0,
      requiresApproval: row.link.requiresApproval,
      alreadyMember,
      pendingApproval,
      expiresAt: toIsoOrNull(row.link.expiresAt),
    } satisfies InviteLinkPreviewDTO;
  });

  app.post<{ Params: { code: string } }>("/api/v1/invite-links/:code/join", async (request) => {
    const auth = await requireEmployee(request, FORBIDDEN_FOR_GUESTS);
    const code = parseInviteCode(request.params.code);
    if (!code) throw new HttpError(404, "Ссылка не найдена");
    chatRateLimits.inviteJoin.consumeOrThrow(auth.sub, "Слишком много попыток вступления");

    const result = await db.transaction(async (tx): Promise<JoinTxResult> => {
      const [row] = await tx
        .select({ link: links, convType: conversations.type, convTitle: conversations.title })
        .from(links)
        .innerJoin(conversations, eq(conversations.id, links.conversationId))
        .where(eq(links.code, code))
        .for("update", { of: links })
        .limit(1);
      if (!row) throw new HttpError(404, "Ссылка не найдена");
      const { link } = row;
      const conversationId = link.conversationId;
      const pending = (requestId: string, isNew: boolean): JoinTxResult => ({
        kind: "pending",
        conversationId,
        title: row.convTitle,
        requestId,
        isNew,
      });

      const membership = await loadMembership(tx, conversationId, auth.sub);
      const openRequestId = pendingRequestId(membership);
      const state = evaluateInviteLinkJoinState({
        link,
        conversationType: row.convType,
        alreadyMember: membership.isMember,
        pendingRequest: openRequestId !== null,
        rejectedAt: rejectedAt(membership),
        bannedAt: membership.bannedAt,
      });
      switch (state.outcome) {
        case "already_member":
          return { kind: "joined", conversationId, announce: false };
        case "already_pending":
          return pending(openRequestId!, false);
        case "unavailable":
          if (membership.bannedAt) throw new HttpError(403, BANNED_FROM_ROOM);
          throw new HttpError(410, state.reason ?? "Ссылка недоступна");
        case "cooldown":
          throw new HttpError(429, state.reason ?? "Повторная заявка пока недоступна");
        case "request": {
          // Only a fresh row or a non-pending → pending transition counts as new (no re-notify).
          const [req] = await tx
            .insert(joinReqs)
            .values({ conversationId, inviteLinkId: link.id, userId: auth.sub, status: "pending" })
            .onConflictDoUpdate({
              target: [joinReqs.conversationId, joinReqs.userId],
              set: {
                inviteLinkId: link.id,
                status: "pending",
                reviewedById: null,
                reviewedAt: null,
                createdAt: new Date(),
              },
              setWhere: ne(joinReqs.status, "pending"),
            })
            .returning({ id: joinReqs.id });
          if (req) return pending(req.id, true);
          const latest = await loadMembership(tx, conversationId, auth.sub);
          return pending(latest.request!.id, false);
        }
        case "join": {
          if (!(await consumeInviteUse(tx, link.id))) {
            throw new HttpError(410, "Достигнут лимит использований ссылки");
          }
          const added = await addMemberRespectingRestrictions(tx, conversationId, auth.sub);
          if (!added) throw new HttpError(409, "Вы уже участник этого чата");
          if (openRequestId) {
            // An open link supersedes an old pending request: close it as approved.
            await tx
              .update(joinReqs)
              .set({ status: "approved", reviewedAt: new Date() })
              .where(eq(joinReqs.id, openRequestId));
          }
          return { kind: "joined", conversationId, announce: true, closedRequest: !!openRequestId };
        }
      }
    });

    if (result.kind === "pending") {
      if (result.isNew) {
        const managers = await managerIds(result.conversationId);
        await createAndEmitUserNotificationsBatch(
          getSocketServer(),
          managers.map((userId) => ({
            userId,
            type: "system" as const,
            title: "Запрос на вступление",
            body: `${auth.displayName} хочет вступить в «${result.title ?? "чат"}»`,
            payload: { kind: "join_request", conversationId: result.conversationId },
          })),
        );
        await emitPendingCount(result.conversationId);
      }
      const [request_] = await listPendingJoinRequests(result.conversationId, result.requestId);
      return { status: "pending_approval" as const, request: request_ ?? null };
    }

    if (result.announce) await announceJoin(result.conversationId, auth.sub, auth.displayName);
    if (result.closedRequest) await emitPendingCount(result.conversationId);
    const conversation = await getSummary(result.conversationId, auth.sub);
    return { status: "joined" as const, conversation };
  });

  app.get<IdParams>("/api/v1/conversations/:id/join-requests", async (request) => {
    const auth = await requireUser(request);
    const conversationId = roomId(request.params.id);
    await requireRoomManager(auth, conversationId);
    return { requests: await listPendingJoinRequests(conversationId) };
  });

  app.post<{ Params: { id: string; requestId: string } }>(
    "/api/v1/conversations/:id/join-requests/:requestId/resolve",
    async (request) => {
      const auth = await requireUser(request);
      const conversationId = roomId(request.params.id);
      const requestId = assertUuid(request.params.requestId, 404, "Заявка не найдена");
      const conversation = await requireRoomManager(auth, conversationId);
      const { decision } = parseBody(resolveJoinRequestSchema, request.body);
      const approved = decision === "approve";
      const status: JoinRequestStatus = approved ? "approved" : "rejected";

      const target = await db.transaction(async (tx) => {
        const [row] = await tx
          .select({
            userId: joinReqs.userId,
            inviteLinkId: joinReqs.inviteLinkId,
            status: joinReqs.status,
            displayName: users.displayName,
          })
          .from(joinReqs)
          .innerJoin(users, eq(users.id, joinReqs.userId))
          .where(and(eq(joinReqs.id, requestId), eq(joinReqs.conversationId, conversationId)))
          .for("update", { of: joinReqs })
          .limit(1);
        if (!row) throw new HttpError(404, "Заявка не найдена");
        if (row.status !== "pending") throw new HttpError(409, "Заявка уже обработана");

        await tx
          .update(joinReqs)
          .set({ status, reviewedById: auth.sub, reviewedAt: new Date() })
          .where(eq(joinReqs.id, requestId));
        if (!approved) return { ...row, added: false };
        const { isMember, bannedAt } = await loadMembership(tx, conversationId, row.userId);
        if (isMember) return { ...row, added: false };
        // Approving a banned user rolls back: an admin must re-add them explicitly (unban).
        if (bannedAt) throw new HttpError(403, BANNED_FROM_ROOM);
        // Verify and consume the invite link atomically: revoked, expired or exhausted → 410.
        if (row.inviteLinkId) {
          const [link] = await tx
            .select()
            .from(links)
            .where(eq(links.id, row.inviteLinkId))
            .for("update")
            .limit(1);
          if (!link) throw new HttpError(410, "Ссылка недоступна");
          const problem = describeInviteLinkProblem(link);
          if (problem) throw new HttpError(410, problem);
          if (!(await consumeInviteUse(tx, row.inviteLinkId)))
            throw new HttpError(410, "Достигнут лимит использований ссылки");
        }
        const added = await addMemberRespectingRestrictions(tx, conversationId, row.userId);
        return { ...row, added };
      });

      const title = conversation.title ?? "чат";
      await createAndEmitUserNotificationsBatch(getSocketServer(), [
        {
          userId: target.userId,
          type: approved ? "added_to_conversation" : "system",
          title: approved ? "Заявка одобрена" : "Заявка отклонена",
          body: approved
            ? `Вы приняты в «${title}»`
            : `Ваша заявка на вступление в «${title}» отклонена`,
          payload: { conversationId },
        },
      ]);
      if (target.added) await announceJoin(conversationId, target.userId, target.displayName);
      await emitPendingCount(conversationId);
      await recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: `conversation.join_request.${decision}`,
        targetType: "conversation",
        targetId: conversationId,
        summary: `${approved ? "Одобрена" : "Отклонена"} заявка ${target.displayName} в «${title}»`,
        metadata: { requestId, userId: target.userId, inviteLinkId: target.inviteLinkId },
        ipAddress: request.ip,
      });
      return { ok: true, status };
    },
  );
}
