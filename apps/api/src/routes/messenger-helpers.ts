import type { ConversationMemberDTO, MemberRole } from "@lsm/shared";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import {
  conversationMembers,
  conversationRestrictions,
  conversations,
  users,
} from "../db/schema.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { activeMuteDate } from "../services/conversation-access.js";
import { ensureSignedAvatarUrl } from "../services/user-profile.js";

export const restrictionToMemberCols = (
  r: typeof conversationRestrictions.$inferSelect | undefined,
  nowMs = Date.now(),
) => {
  const chatMutedUntil = activeMuteDate(r?.chatMutedUntil, nowMs);
  return {
    role: (r?.restrictedRole === "readonly" ? "readonly" : "member") as MemberRole,
    chatMutedUntil,
    chatMutedById: chatMutedUntil ? (r?.updatedById ?? null) : null,
  };
};

/** Records a moderator removal as a ban: every self-join path (invites, `/join`) is blocked. */
export async function banConversationMember(
  conversationId: string,
  userId: string,
  updatedById: string,
): Promise<void> {
  const vals = { bannedAt: new Date(), updatedById, updatedAt: new Date() };
  await db
    .insert(conversationRestrictions)
    .values({ conversationId, userId, ...vals })
    .onConflictDoUpdate({
      target: [conversationRestrictions.conversationId, conversationRestrictions.userId],
      set: vals,
    });
}

/** An explicit admin add lifts bans so removed users can be re-added. */
export async function clearConversationBans(
  conversationId: string,
  userIds: string[],
  updatedById: string,
): Promise<void> {
  if (userIds.length === 0) return;
  await db
    .update(conversationRestrictions)
    .set({ bannedAt: null, updatedById, updatedAt: new Date() })
    .where(
      and(
        eq(conversationRestrictions.conversationId, conversationId),
        inArray(conversationRestrictions.userId, userIds),
        isNotNull(conversationRestrictions.bannedAt),
      ),
    );
}

export async function syncRestriction(p: {
  conversationId: string;
  userId: string;
  restrictedRole: MemberRole | null;
  chatMutedUntil: Date | null;
  updatedById: string | null;
}): Promise<void> {
  const mute = activeMuteDate(p.chatMutedUntil);
  const role: MemberRole = p.restrictedRole === "readonly" ? "readonly" : "member";
  const ofUser = and(
    eq(conversationRestrictions.conversationId, p.conversationId),
    eq(conversationRestrictions.userId, p.userId),
  );
  if (!mute && role !== "readonly") {
    // A ban (`banned_at`) outlives mute/readonly cleanup: only plain rows are dropped.
    await db
      .delete(conversationRestrictions)
      .where(and(ofUser, isNull(conversationRestrictions.bannedAt)));
    await db
      .update(conversationRestrictions)
      .set({ restrictedRole: "member", chatMutedUntil: null, updatedAt: new Date() })
      .where(ofUser);
    return;
  }
  const vals = {
    restrictedRole: role,
    chatMutedUntil: mute,
    updatedById: p.updatedById,
    updatedAt: new Date(),
  };
  await db
    .insert(conversationRestrictions)
    .values({ conversationId: p.conversationId, userId: p.userId, ...vals })
    .onConflictDoUpdate({
      target: [conversationRestrictions.conversationId, conversationRestrictions.userId],
      set: vals,
    });
}

export function normalizeTags(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim().replace(/^#+/, "").trim().slice(0, 32).trim();
    const k = clean.toLowerCase();
    if (!clean || seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export async function listMembersDto(conversationId: string): Promise<ConversationMemberDTO[]> {
  const rows = await db
    .select({
      userId: conversationMembers.userId,
      role: conversationMembers.role,
      chatMutedUntil: conversationMembers.chatMutedUntil,
      joinedAt: conversationMembers.joinedAt,
      displayName: users.displayName,
      fullName: users.fullName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      jobTitle: users.jobTitle,
      statusText: users.statusText,
      statusEmoji: users.statusEmoji,
      userRole: users.role,
    })
    .from(conversationMembers)
    .innerJoin(users, eq(conversationMembers.userId, users.id))
    .where(eq(conversationMembers.conversationId, conversationId))
    .orderBy(asc(conversationMembers.joinedAt));
  const nowMs = Date.now();
  return rows.map((r) => ({
    userId: r.userId,
    displayName: r.displayName,
    fullName: r.fullName ?? null,
    email: r.email,
    avatarUrl: ensureSignedAvatarUrl("user", r.userId, r.avatarUrl),
    jobTitle: r.jobTitle ?? null,
    statusText: r.statusText ?? null,
    statusEmoji: r.statusEmoji ?? null,
    role: r.role,
    userRole: r.userRole,
    isExternal: r.userRole === "guest",
    chatMutedUntil: toIsoOrNull(activeMuteDate(r.chatMutedUntil, nowMs)),
    joinedAt: toIso(r.joinedAt),
  }));
}

export const listPinnedMemberships = (userId: string) =>
  db
    .select({
      id: conversationMembers.id,
      conversationId: conversationMembers.conversationId,
      pinOrder: conversationMembers.pinOrder,
    })
    .from(conversationMembers)
    .where(and(eq(conversationMembers.userId, userId), eq(conversationMembers.isPinned, true)))
    .orderBy(asc(conversationMembers.pinOrder), asc(conversationMembers.joinedAt));

export async function batchUpdatePinOrders(
  updates: Array<{ id: string; pinOrder: number }>,
): Promise<void> {
  if (updates.length > 0) {
    await pool.query(
      `UPDATE conversation_members AS cm SET pin_order = v.pin_order FROM UNNEST($1::uuid[], $2::int[]) AS v(id, pin_order) WHERE cm.id = v.id`,
      [updates.map((u) => u.id), updates.map((u) => u.pinOrder)],
    );
  }
}

export async function createRoomWithMembers(p: {
  ownerId: string;
  values: typeof conversations.$inferInsert;
  rawMemberIds: string[];
  allowGuests: boolean;
}) {
  const uniq = Array.from(new Set(p.rawMemberIds.filter((id) => id !== p.ownerId)));
  const memberIds =
    uniq.length > 0
      ? (
          await db
            .select({ id: users.id, role: users.role })
            .from(users)
            .where(inArray(users.id, uniq))
        )
          .filter((u) => p.allowGuests || u.role !== "guest")
          .map((u) => u.id)
      : [];
  return db.transaction(async (tx) => {
    const [conv] = await tx.insert(conversations).values(p.values).returning();
    await tx.insert(conversationMembers).values([
      { conversationId: conv!.id, userId: p.ownerId, role: "owner" as const },
      ...memberIds.map((userId) => ({
        conversationId: conv!.id,
        userId,
        role: "member" as const,
      })),
    ]);
    return conv!;
  });
}
