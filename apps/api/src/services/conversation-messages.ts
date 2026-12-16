import type {
  ChatMessageDTO,
  MemberRole,
  PollDTO,
  ReactionSummaryDTO,
  ThreadCommentAuthorDTO,
} from "@lsm/shared";
import { and, asc, eq, gt, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import {
  attachments,
  callSessions,
  conversationMembers,
  type conversations,
  meetingParticipants,
  messages,
  personalMessagePins,
  pollOptions,
  polls,
  pollVotes,
  reactions,
  users,
} from "../db/schema.js";
import { HttpError, isValidUuid } from "../lib/http.js";
import { toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { UserTokenPayload } from "./auth.js";
import { invalidateGlobalStorageUsageCache } from "./quotas.js";
import { deleteObjectFromS3 } from "./s3.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";

const getMeetingForConv = (conversationId: string) =>
  db
    .select({ id: callSessions.id, createdById: callSessions.createdById })
    .from(callSessions)
    .where(and(eq(callSessions.conversationId, conversationId), eq(callSessions.kind, "meeting")))
    .limit(1)
    .then((r) => r[0] ?? null);

export function parseFutureScheduleDate(raw: string): Date {
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime()) || dt.getTime() < Date.now() + 1_000)
    throw new HttpError(400, "Время отправки должно быть в будущем");
  return dt;
}

export async function isActorOwnerOrAdmin(
  auth: UserTokenPayload,
  conv: typeof conversations.$inferSelect,
  memberRole: MemberRole | null,
): Promise<boolean> {
  if (auth.role === "admin" || memberRole === "owner" || memberRole === "admin") return true;
  if (conv.type !== "meeting") return false;
  const m = await getMeetingForConv(conv.id);
  if (!m) return false;
  if (m.createdById === auth.sub) return true;
  const [p] = await db
    .select({ role: meetingParticipants.role })
    .from(meetingParticipants)
    .where(
      and(eq(meetingParticipants.callSessionId, m.id), eq(meetingParticipants.userId, auth.sub)),
    )
    .limit(1);
  return p?.role === "organizer";
}

export async function findProtectedTargets(
  conv: typeof conversations.$inferSelect,
  userIds: string[],
): Promise<Set<string>> {
  const uniq = Array.from(new Set(userIds));
  if (uniq.length === 0) return new Set();
  const [uRows, mRows, mtg] = await Promise.all([
    db.select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, uniq)),
    db
      .select({ userId: conversationMembers.userId, role: conversationMembers.role })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conv.id),
          inArray(conversationMembers.userId, uniq),
        ),
      ),
    conv.type === "meeting" ? getMeetingForConv(conv.id) : Promise.resolve(null),
  ]);
  const out = new Set<string>();
  uRows.forEach((u) => {
    if (u.role === "admin") out.add(u.id);
  });
  mRows.forEach((m) => {
    if (["owner", "admin", "moderator"].includes(m.role)) out.add(m.userId);
  });
  if (mtg) {
    if (mtg.createdById && uniq.includes(mtg.createdById)) out.add(mtg.createdById);
    (
      await db
        .select({ userId: meetingParticipants.userId, role: meetingParticipants.role })
        .from(meetingParticipants)
        .where(
          and(
            eq(meetingParticipants.callSessionId, mtg.id),
            inArray(meetingParticipants.userId, uniq),
          ),
        )
    ).forEach((p) => {
      if (p.role === "organizer" || p.role === "moderator") out.add(p.userId);
    });
  }
  return out;
}

export type ReactionRow = {
  messageId: string;
  userId: string;
  emoji: string;
  displayName: string | null;
};

export function aggregateReactions(
  rows: ReactionRow[],
  currentUserId: string | null,
): ReactionSummaryDTO[] {
  const byEmoji = new Map<string, { userIds: string[]; users: string[] }>();
  for (const r of rows) {
    const e = byEmoji.get(r.emoji) ?? { userIds: [], users: [] };
    e.userIds.push(r.userId);
    e.users.push(r.displayName ?? "Пользователь");
    byEmoji.set(r.emoji, e);
  }
  return Array.from(byEmoji.entries())
    .map(([emoji, e]) => ({
      emoji,
      count: e.userIds.length,
      reactedByMe: currentUserId ? e.userIds.includes(currentUserId) : false,
      users: e.users,
      userIds: e.userIds,
    }))
    .sort((a, b) => b.count - a.count);
}

export async function buildReactionsSummary(
  messageId: string,
  currentUserId: string | null,
): Promise<ReactionSummaryDTO[]> {
  return aggregateReactions(
    await db
      .select({
        messageId: reactions.messageId,
        userId: reactions.userId,
        emoji: reactions.emoji,
        displayName: users.displayName,
      })
      .from(reactions)
      .leftJoin(users, eq(reactions.userId, users.id))
      .where(eq(reactions.messageId, messageId))
      .orderBy(asc(reactions.createdAt)),
    currentUserId,
  );
}

const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
export const exactIsoSql = (col: typeof messages.createdAt) =>
  sql<string>`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export interface ParsedCursor {
  ts: Date;
  tsIso: string;
  id: string | null;
}

export function parseCursor(raw: string | undefined): ParsedCursor | null {
  const t = raw?.trim();
  if (!t) return null;
  const idx = t.indexOf("|");
  const tsPart = idx > 0 ? t.slice(0, idx) : t;
  const idPart = idx > 0 ? t.slice(idx + 1) : "";
  const ts = new Date(tsPart);
  return Number.isNaN(ts.getTime())
    ? null
    : {
        ts,
        tsIso: ISO_TS_RE.test(tsPart) ? tsPart : ts.toISOString(),
        id: idPart && isValidUuid(idPart) ? idPart : null,
      };
}

export function buildCursorFilter(p: {
  conversationId: string;
  cursor: ParsedCursor;
  direction: "before" | "after";
  resolveIdTimestamp?: boolean;
}) {
  const tsExpr =
    p.cursor.id && (p.resolveIdTimestamp ?? true)
      ? sql`COALESCE((SELECT m_ref.created_at FROM messages m_ref WHERE m_ref.id = ${p.cursor.id} AND m_ref.conversation_id = ${p.conversationId}), ${p.cursor.tsIso}::timestamptz)`
      : sql`${p.cursor.tsIso}::timestamptz`;
  const cmpTs =
    p.direction === "before" ? lt(messages.createdAt, tsExpr) : gt(messages.createdAt, tsExpr);
  if (!p.cursor.id) return cmpTs;
  const cmpId =
    p.direction === "before" ? lt(messages.id, p.cursor.id) : gt(messages.id, p.cursor.id);
  return and(ne(messages.id, p.cursor.id), or(cmpTs, and(eq(messages.createdAt, tsExpr), cmpId))!)!;
}

export async function buildPollsMap(
  rawIds: string[],
  currentUserId: string | null,
): Promise<Map<string, PollDTO>> {
  const pollIds = Array.from(new Set(rawIds.filter(isValidUuid)));
  if (pollIds.length === 0) return new Map();
  const [pollRows, optRows, voteRows] = await Promise.all([
    db.select().from(polls).where(inArray(polls.id, pollIds)),
    db
      .select()
      .from(pollOptions)
      .where(inArray(pollOptions.pollId, pollIds))
      .orderBy(asc(pollOptions.position)),
    db.select().from(pollVotes).where(inArray(pollVotes.pollId, pollIds)),
  ]);
  const optsByPoll = new Map<string, Array<typeof pollOptions.$inferSelect>>();
  const votersByOpt = new Map<string, string[]>();
  const countByPoll = new Map<string, number>();
  optRows.forEach((o) => {
    (optsByPoll.get(o.pollId) ?? optsByPoll.set(o.pollId, []).get(o.pollId)!).push(o);
  });
  voteRows.forEach((v) => {
    (votersByOpt.get(v.optionId) ?? votersByOpt.set(v.optionId, []).get(v.optionId)!).push(
      v.userId,
    );
    countByPoll.set(v.pollId, (countByPoll.get(v.pollId) ?? 0) + 1);
  });
  return new Map(
    pollRows.map((p) => [
      p.id,
      {
        id: p.id,
        question: p.question,
        allowMultiple: p.allowMultiple,
        isAnonymous: p.isAnonymous,
        totalVotes: countByPoll.get(p.id) ?? 0,
        closedAt: toIsoOrNull(p.closedAt),
        options: (optsByPoll.get(p.id) ?? []).map((o) => {
          const voterIds = votersByOpt.get(o.id) ?? [];
          return {
            id: o.id,
            text: o.text,
            voteCount: voterIds.length,
            ...(p.isAnonymous ? {} : { voterIds }),
            votedByMe: currentUserId ? voterIds.includes(currentUserId) : false,
          };
        }),
      },
    ]),
  );
}

export const stripPollViewerState = (poll: PollDTO): PollDTO => ({
  ...poll,
  options: poll.options.map((o) => ({ ...o, votedByMe: false })),
});

export const stripMessageViewerState = (dto: ChatMessageDTO): ChatMessageDTO => ({
  ...dto,
  personalPinnedAt: null,
  reactions: (dto.reactions ?? []).map((r) => ({ ...r, reactedByMe: false })),
  poll: dto.poll ? stripPollViewerState(dto.poll) : null,
});

export interface ThreadSummaryData {
  commentCount: number;
  lastCommentAt: string | null;
  recentCommentAuthors: ThreadCommentAuthorDTO[];
}

export async function buildThreadSummariesMap(
  rootIds: string[],
  conversationId?: string,
): Promise<Map<string, ThreadSummaryData>> {
  const uniq = Array.from(new Set(rootIds));
  if (uniq.length === 0) return new Map();
  const convClause = conversationId ? " AND m.conversation_id = $2::uuid" : "";
  const authorParams = conversationId ? [uniq, conversationId] : [uniq];
  const [aggRows, authorRes] = await Promise.all([
    db
      .select({
        threadRootId: messages.threadRootId,
        commentCount: sql<number>`count(*)::int`,
        lastCommentAt: sql<Date | string>`max(${messages.createdAt})`,
      })
      .from(messages)
      .where(
        and(
          ...(conversationId ? [eq(messages.conversationId, conversationId)] : []),
          inArray(messages.threadRootId, uniq),
          isNull(messages.deletedAt),
        ),
      )
      .groupBy(messages.threadRootId),
    pool.query<{
      threadRootId: string;
      senderId: string | null;
      senderName: string;
      senderAvatarUrl: string | null;
    }>(
      `WITH author_latest AS (SELECT DISTINCT ON (m.thread_root_id, COALESCE(m.sender_id::text, 'name:' || m.sender_name)) m.thread_root_id AS "threadRootId", m.sender_id AS "senderId", m.sender_name AS "senderName", m.created_at AS "createdAt" FROM messages m WHERE m.thread_root_id = ANY($1::uuid[]) AND m.deleted_at IS NULL${convClause} ORDER BY m.thread_root_id, COALESCE(m.sender_id::text, 'name:' || m.sender_name), m.created_at DESC, m.id DESC),
       ranked AS (SELECT "threadRootId", "senderId", "senderName", "createdAt", ROW_NUMBER() OVER (PARTITION BY "threadRootId" ORDER BY "createdAt" DESC) AS rn FROM author_latest)
       SELECT r."threadRootId", r."senderId", r."senderName", u.avatar_url AS "senderAvatarUrl" FROM ranked r LEFT JOIN users u ON u.id = r."senderId" WHERE r.rn <= 3 ORDER BY r."threadRootId", r."createdAt" DESC`,
      authorParams,
    ),
  ]);
  const authorsByRoot = new Map<string, ThreadCommentAuthorDTO[]>();
  authorRes.rows.forEach((r) => {
    (
      authorsByRoot.get(r.threadRootId) ??
      authorsByRoot.set(r.threadRootId, []).get(r.threadRootId)!
    ).push({
      senderId: r.senderId,
      senderName: r.senderName,
      senderAvatarUrl: r.senderId
        ? ensureSignedAvatarUrl("user", r.senderId, r.senderAvatarUrl)
        : null,
    });
  });
  const map = new Map<string, ThreadSummaryData>();
  aggRows.forEach((r) => {
    if (r.threadRootId)
      map.set(r.threadRootId, {
        commentCount: Number(r.commentCount ?? 0),
        lastCommentAt: toIsoOrNull(r.lastCommentAt),
        recentCommentAuthors: authorsByRoot.get(r.threadRootId) ?? [],
      });
  });
  return map;
}

export async function emitThreadSummaryUpdate(
  conversationId: string,
  rootMessageId: string,
): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  const s = (await buildThreadSummariesMap([rootMessageId], conversationId)).get(rootMessageId);
  io.to(`conversation:${conversationId}`).emit("thread:updated", {
    conversationId,
    rootMessageId,
    commentCount: s?.commentCount ?? 0,
    lastCommentAt: s?.lastCommentAt ?? null,
    recentCommentAuthors: s?.recentCommentAuthors ?? [],
  });
}

export async function validateMessageParentReferences(p: {
  conversationId: string;
  threadRootId?: string | null;
  replyToId?: string | null;
}): Promise<
  | {
      ok: true;
      threadRootId: string | null;
      threadRootTopicId: string | null;
      replyToId: string | null;
    }
  | { ok: false; status: 400 | 404; error: string }
> {
  const rawRoot = p.threadRootId?.trim() || null;
  let threadRootTopicId: string | null = null;
  if (rawRoot) {
    if (!isValidUuid(rawRoot))
      return { ok: false, status: 400, error: "Некорректный threadRootId" };
    const [rootRow] = await db
      .select({ id: messages.id, topicId: messages.topicId })
      .from(messages)
      .where(
        and(
          eq(messages.id, rawRoot),
          eq(messages.conversationId, p.conversationId),
          isNull(messages.threadRootId),
          isNull(messages.deletedAt),
          notInArray(messages.type, ["system", "call_log"]),
        ),
      )
      .limit(1);
    if (!rootRow) {
      return { ok: false, status: 404, error: "Пост для обсуждения не найден или удалён" };
    }
    threadRootTopicId = rootRow.topicId ?? null;
  }
  let validReplyToId: string | null = null;
  const rawReply = p.replyToId?.trim() || null;
  if (rawReply && isValidUuid(rawReply)) {
    const [parent] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.id, rawReply),
          eq(messages.conversationId, p.conversationId),
          rawRoot
            ? or(eq(messages.id, rawRoot), eq(messages.threadRootId, rawRoot))!
            : isNull(messages.threadRootId),
        ),
      )
      .limit(1);
    if (parent) validReplyToId = parent.id;
  }
  return { ok: true, threadRootId: rawRoot, threadRootTopicId, replyToId: validReplyToId };
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Keeps forum counters in sync with soft-deletes: `message_count` drops (floor 0) by the number
 * of deleted root messages per topic, and a deleted `last_message_id` is replaced by the newest
 * surviving root message (backward scan on `messages_conv_topic_idx`).
 */
async function decrementTopicCounters(
  tx: DbTx,
  rows: Array<{ id: string; threadRootId: string | null; topicId: string | null }>,
): Promise<void> {
  const byTopic = new Map<string, number>();
  for (const r of rows) {
    if (r.topicId && !r.threadRootId) byTopic.set(r.topicId, (byTopic.get(r.topicId) ?? 0) + 1);
  }
  if (byTopic.size === 0) return;
  const deletedIds = rows.map((r) => r.id);
  const newest = sql.raw(`FROM messages m WHERE m.conversation_id = t.conversation_id
    AND m.topic_id = t.id AND m.deleted_at IS NULL AND m.thread_root_id IS NULL
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1`);
  const lastDeleted = sql`t.last_message_id IN (${sql.join(
    deletedIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
  for (const [topicId, n] of byTopic) {
    await tx.execute(sql`
      UPDATE conversation_topics t SET
        message_count = GREATEST(0, t.message_count - ${n}),
        last_message_id = CASE WHEN ${lastDeleted} THEN (SELECT m.id ${newest}) ELSE t.last_message_id END,
        last_message_at = CASE WHEN ${lastDeleted} THEN (SELECT m.created_at ${newest}) ELSE t.last_message_at END
      WHERE t.id = ${topicId}`);
  }
}

export async function softDeleteMessages(p: {
  conversationId: string;
  messageIds: string[];
  deletedById: string;
}) {
  const uniq = Array.from(new Set(p.messageIds));
  const now = new Date();
  if (uniq.length === 0)
    return { deletedIds: [] as string[], affectedThreadRootIds: [] as string[], deletedAt: now };
  const txRes = await db.transaction(async (tx) => {
    const updated = await tx
      .update(messages)
      .set({
        content: "",
        deletedAt: now,
        deletedById: p.deletedById,
        pinnedAt: null,
        linkPreviews: [],
      })
      .where(
        and(
          eq(messages.conversationId, p.conversationId),
          inArray(messages.id, uniq),
          isNull(messages.deletedAt),
        ),
      )
      .returning({
        id: messages.id,
        threadRootId: messages.threadRootId,
        topicId: messages.topicId,
      });
    if (updated.length === 0)
      return {
        deletedIds: [] as string[],
        affectedThreadRootIds: [] as string[],
        attRows: [] as Array<{ s3Key: string }>,
      };
    const deletedIds = updated.map((r) => r.id);
    await decrementTopicCounters(tx, updated);
    const affectedThreadRootIds = Array.from(
      new Set(updated.map((r) => r.threadRootId).filter((id): id is string => Boolean(id))),
    );
    const attRows = await tx
      .select({ s3Key: attachments.s3Key })
      .from(attachments)
      .where(
        and(
          eq(attachments.conversationId, p.conversationId),
          inArray(attachments.messageId, deletedIds),
        ),
      );
    await tx
      .delete(personalMessagePins)
      .where(
        and(
          eq(personalMessagePins.conversationId, p.conversationId),
          inArray(personalMessagePins.messageId, deletedIds),
        ),
      );
    if (attRows.length > 0)
      await tx
        .delete(attachments)
        .where(
          and(
            eq(attachments.conversationId, p.conversationId),
            inArray(attachments.messageId, deletedIds),
          ),
        );
    return { deletedIds, affectedThreadRootIds, attRows };
  });
  if (txRes.attRows.length > 0) invalidateGlobalStorageUsageCache();
  const keys = Array.from(new Set(txRes.attRows.map((a) => a.s3Key)));
  if (keys.length > 0) {
    const used = new Set(
      (
        await db
          .select({ s3Key: attachments.s3Key })
          .from(attachments)
          .where(inArray(attachments.s3Key, keys))
      ).map((r) => r.s3Key),
    );
    const orphans = keys.filter((k) => !used.has(k));
    for (let i = 0; i < orphans.length; i += 50) {
      await Promise.allSettled(orphans.slice(i, i + 50).map((k) => deleteObjectFromS3(k)));
    }
  }
  return {
    deletedIds: txRes.deletedIds,
    affectedThreadRootIds: txRes.affectedThreadRootIds,
    deletedAt: now,
  };
}
