import { randomBytes } from "node:crypto";
import {
  type ConversationInviteLinkDTO,
  type ConversationJoinRequestDTO,
  type InviteLinkPreviewDTO,
  isInviteLinkUsable,
  type JoinRequestStatus,
  type MemberRole,
} from "@lsm/shared";
import { and, count, eq, getTableColumns, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  conversationInviteLinks,
  conversationJoinRequests,
  conversationMembers,
  conversationRestrictions,
  conversations,
  users,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { UserTokenPayload } from "./auth.js";
import { assertConversationAccess } from "./conversation-access.js";
import { notifyConversationMembers } from "./message-events.js";
import { postSystemMessage } from "./system-message.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";

export const INVITE_PATH_PREFIX = "/join/";
const INVITE_CODE_SHAPE = /^[A-Za-z0-9_-]{6,64}$/;
const MS_PER_HOUR = 3_600_000;
/** A rejected requester may re-request only after this cooldown (no manager spam). */
export const JOIN_REQUEST_REJECT_COOLDOWN_MS = 24 * MS_PER_HOUR;
export const MAX_ACTIVE_INVITE_LINKS = 50;
export const BANNED_FROM_ROOM = "Доступ к группе ограничен администратором";
type DbExec = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
type LinkRow = typeof conversationInviteLinks.$inferSelect;

export const buildInvitePath = (code: string): string => `${INVITE_PATH_PREFIX}${code}`;
export const generateInviteCode = (): string => randomBytes(9).toString("base64url");

export function parseInviteCode(raw: string | undefined): string | null {
  return raw && INVITE_CODE_SHAPE.test(raw) ? raw : null;
}

export function computeInviteExpiry(
  hours: number | null | undefined,
  now = new Date(),
): Date | null {
  return typeof hours === "number" && hours > 0
    ? new Date(now.getTime() + hours * MS_PER_HOUR)
    : null;
}

type LinkLifecycle = Pick<LinkRow, "revokedAt" | "expiresAt" | "maxUses" | "useCount">;

/** Human-readable reason a link cannot be used, or `null` when it is usable. */
export function describeInviteLinkProblem(link: LinkLifecycle, nowMs = Date.now()): string | null {
  const usable = isInviteLinkUsable(
    {
      revokedAt: toIsoOrNull(link.revokedAt),
      expiresAt: toIsoOrNull(link.expiresAt),
      maxUses: link.maxUses,
      useCount: link.useCount,
    },
    nowMs,
  );
  if (usable) return null;
  if (link.revokedAt) return "Ссылка отозвана";
  if (link.expiresAt && link.expiresAt.getTime() <= nowMs) return "Срок действия ссылки истёк";
  return "Достигнут лимит использований ссылки";
}

export type InviteJoinOutcome =
  | "join"
  | "request"
  | "already_member"
  | "already_pending"
  | "cooldown"
  | "unavailable";

/**
 * Pure decision table shared by the preview and join endpoints. `requiresApproval` is checked
 * before a stale pending request, so an open link always lets the user straight in.
 */
export function evaluateInviteLinkJoinState(p: {
  link: LinkLifecycle & Pick<LinkRow, "requiresApproval">;
  conversationType: string | null;
  alreadyMember: boolean;
  pendingRequest: boolean;
  /** When the user's last request was rejected (drives the re-request cooldown). */
  rejectedAt?: Date | null;
  /** Set when a moderator removed the user: no invite link may bring them back. */
  bannedAt?: Date | null;
  nowMs?: number;
}): { valid: boolean; reason?: string; outcome: InviteJoinOutcome } {
  if (p.conversationType !== "group" && p.conversationType !== "channel") {
    return { valid: false, reason: "Чат недоступен", outcome: "unavailable" };
  }
  if (p.bannedAt && !p.alreadyMember) {
    return { valid: false, reason: BANNED_FROM_ROOM, outcome: "unavailable" };
  }
  const nowMs = p.nowMs ?? Date.now();
  const problem = describeInviteLinkProblem(p.link, nowMs);
  const valid = problem === null;
  const reason = problem ? { reason: problem } : {};
  if (p.alreadyMember) return { valid, ...reason, outcome: "already_member" };
  if (!valid) return { valid, ...reason, outcome: "unavailable" };
  if (!p.link.requiresApproval) return { valid, outcome: "join" };
  if (p.pendingRequest) return { valid, outcome: "already_pending" };
  const retryAtMs = p.rejectedAt ? p.rejectedAt.getTime() + JOIN_REQUEST_REJECT_COOLDOWN_MS : 0;
  if (retryAtMs > nowMs) {
    const hours = Math.max(1, Math.ceil((retryAtMs - nowMs) / MS_PER_HOUR));
    return {
      valid,
      reason: `Заявка недавно отклонена. Повторить можно через ${hours} ч.`,
      outcome: "cooldown",
    };
  }
  return { valid, outcome: "request" };
}

/** Maps a stored restriction to the member columns a (re)joining user must receive. */
type RestrictionRow = Pick<
  typeof conversationRestrictions.$inferSelect,
  "restrictedRole" | "chatMutedUntil" | "updatedById"
>;

export function memberColumnsFromRestriction(
  restriction: RestrictionRow | undefined,
  nowMs = Date.now(),
): { role: MemberRole; chatMutedUntil: Date | null; chatMutedById: string | null } {
  const mutedUntil =
    restriction?.chatMutedUntil && restriction.chatMutedUntil.getTime() > nowMs
      ? restriction.chatMutedUntil
      : null;
  return {
    role: restriction?.restrictedRole === "readonly" ? "readonly" : "member",
    chatMutedUntil: mutedUntil,
    chatMutedById: mutedUntil ? (restriction?.updatedById ?? null) : null,
  };
}

export function toInviteLinkDto(row: LinkRow, name: string | null): ConversationInviteLinkDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    code: row.code,
    invitePath: buildInvitePath(row.code),
    label: row.label,
    createdById: row.createdById,
    createdByName: name,
    requiresApproval: row.requiresApproval,
    expiresAt: toIsoOrNull(row.expiresAt),
    maxUses: row.maxUses,
    useCount: row.useCount,
    revokedAt: toIsoOrNull(row.revokedAt),
    createdAt: toIso(row.createdAt),
  };
}

type JoinRequestRow = Pick<
  typeof conversationJoinRequests.$inferSelect,
  "id" | "conversationId" | "inviteLinkId" | "userId" | "status" | "createdAt"
> &
  Pick<typeof users.$inferSelect, "displayName" | "email" | "avatarUrl">;

export function toJoinRequestDto(row: JoinRequestRow): ConversationJoinRequestDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    inviteLinkId: row.inviteLinkId,
    userId: row.userId,
    displayName: row.displayName,
    email: row.email,
    avatarUrl: ensureSignedAvatarUrl("user", row.userId, row.avatarUrl),
    status: row.status,
    createdAt: toIso(row.createdAt),
  };
}

export function emptyPreview(code: string, reason: string): InviteLinkPreviewDTO {
  return {
    valid: false,
    reason,
    code,
    conversationId: null,
    conversationTitle: null,
    conversationType: null,
    description: null,
    avatarUrl: null,
    memberCount: 0,
    requiresApproval: false,
    alreadyMember: false,
    pendingApproval: false,
    expiresAt: null,
  };
}

const links = conversationInviteLinks;
const joinReqs = conversationJoinRequests;
const members = conversationMembers;

export async function requireRoomManager(auth: UserTokenPayload, conversationId: string) {
  const access = await assertConversationAccess(auth, conversationId, "manage");
  if (!access.ok) throw new HttpError(access.status, access.error);
  const { conversation } = access;
  if (conversation.type !== "group" && conversation.type !== "channel") {
    throw new HttpError(400, "Ссылки-приглашения доступны только для групп и каналов");
  }
  return conversation;
}

export async function managerIds(conversationId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: members.userId })
    .from(members)
    .where(
      and(eq(members.conversationId, conversationId), inArray(members.role, ["owner", "admin"])),
    );
  return rows.map((r) => r.userId);
}

/** Emits the fresh pending-request counter to every owner/admin of the conversation. */
export async function emitPendingCount(conversationId: string): Promise<void> {
  const [[pending], managers] = await Promise.all([
    db
      .select({ total: count() })
      .from(joinReqs)
      .where(and(eq(joinReqs.conversationId, conversationId), eq(joinReqs.status, "pending"))),
    managerIds(conversationId),
  ]);
  const io = getSocketServer();
  const pendingCount = pending?.total ?? 0;
  for (const userId of managers) {
    io?.to(`user:${userId}`).emit("conversation:join_request", { conversationId, pendingCount });
  }
}

export async function listPendingJoinRequests(
  conversationId: string,
  requestId?: string,
): Promise<ConversationJoinRequestDTO[]> {
  const rows = await db
    .select({
      ...getTableColumns(joinReqs),
      displayName: users.displayName,
      email: users.email,
      avatarUrl: users.avatarUrl,
    })
    .from(joinReqs)
    .innerJoin(users, eq(users.id, joinReqs.userId))
    .where(
      and(
        eq(joinReqs.conversationId, conversationId),
        requestId ? eq(joinReqs.id, requestId) : eq(joinReqs.status, "pending"),
      ),
    )
    .orderBy(joinReqs.createdAt)
    .limit(500);
  return rows.map(toJoinRequestDto);
}

interface InviteMembershipState {
  isMember: boolean;
  bannedAt: Date | null;
  request: { id: string; status: JoinRequestStatus; reviewedAt: Date | null } | null;
}

/** Loads whether the user is already a member and their (single) join request, if any. */
export async function loadMembership(
  exec: DbExec,
  conversationId: string,
  userId: string,
): Promise<InviteMembershipState> {
  const [row] = await exec
    .select({
      memberId: members.id,
      requestId: joinReqs.id,
      requestStatus: joinReqs.status,
      reviewedAt: joinReqs.reviewedAt,
      bannedAt: conversationRestrictions.bannedAt,
    })
    .from(conversations)
    .leftJoin(
      members,
      and(eq(members.conversationId, conversations.id), eq(members.userId, userId)),
    )
    .leftJoin(
      joinReqs,
      and(eq(joinReqs.conversationId, conversations.id), eq(joinReqs.userId, userId)),
    )
    .leftJoin(
      conversationRestrictions,
      and(
        eq(conversationRestrictions.conversationId, conversations.id),
        eq(conversationRestrictions.userId, userId),
      ),
    )
    .where(eq(conversations.id, conversationId))
    .limit(1);
  return {
    isMember: row?.memberId != null,
    bannedAt: row?.bannedAt ?? null,
    request:
      row?.requestId && row.requestStatus
        ? { id: row.requestId, status: row.requestStatus, reviewedAt: row.reviewedAt ?? null }
        : null,
  };
}

export const pendingRequestId = (m: InviteMembershipState): string | null =>
  m.request?.status === "pending" ? m.request.id : null;
export const rejectedAt = (m: InviteMembershipState): Date | null =>
  m.request?.status === "rejected" ? m.request.reviewedAt : null;

/** Inserts the member honouring stored mute/readonly restrictions. Returns false if already a member. */
export async function addMemberRespectingRestrictions(
  tx: DbExec,
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const [restriction] = await tx
    .select()
    .from(conversationRestrictions)
    .where(
      and(
        eq(conversationRestrictions.conversationId, conversationId),
        eq(conversationRestrictions.userId, userId),
      ),
    )
    .limit(1);
  const inserted = await tx
    .insert(members)
    .values({ conversationId, userId, ...memberColumnsFromRestriction(restriction) })
    .onConflictDoNothing()
    .returning({ id: members.id });
  return inserted.length > 0;
}

/** Atomically consumes one invite use; false when revoked, expired or `max_uses` exhausted. */
export async function consumeInviteUse(tx: DbExec, linkId: string): Promise<boolean> {
  const rows = await tx
    .update(links)
    .set({ useCount: sql`${links.useCount} + 1` })
    .where(
      and(
        eq(links.id, linkId),
        isNull(links.revokedAt),
        or(isNull(links.expiresAt), gt(links.expiresAt, sql`now()`)),
        or(isNull(links.maxUses), sql`${links.useCount} < ${links.maxUses}`),
      ),
    )
    .returning({ id: links.id });
  return rows.length > 0;
}

export async function announceJoin(
  conversationId: string,
  userId: string,
  name: string,
): Promise<void> {
  await postSystemMessage(conversationId, `${name} присоединился по ссылке-приглашению`);
  await notifyConversationMembers(conversationId, {
    membersUpdated: true,
    action: "joined",
    userIds: [userId],
  });
}
