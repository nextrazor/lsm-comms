import {
  type ConversationTopicDTO,
  type MemberRole,
  sortTopics,
  type UpdateTopicInput,
} from "@lsm/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import {
  conversations,
  conversationTopicPreferences,
  conversationTopics,
  messages,
  scheduledMessages,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { AnyAuthToken } from "./auth.js";
import { activeMuteDate } from "./conversation-access.js";
import { softDeleteMessages } from "./conversation-messages.js";

const GENERAL_TOPIC_TITLE = "Общий чат";
const GENERAL_TOPIC_EMOJI = "💬";
const GENERAL_TOPIC_COLOR = "#3b82f6";
export const MAX_TOPICS_PER_CONVERSATION = 200;
const LAST_MESSAGE_PREVIEW_CHARS = 200;
const TOPIC_DELETE_BATCH = 500;
const BACKFILL_BATCH = 500;
const UNREAD_COUNT_CAP = 1000;

type TopicRow = typeof conversationTopics.$inferSelect;
type TopicStats = Pick<ConversationTopicDTO, "messageCount" | "unreadCount" | "lastMessage"> & {
  mutedUntil?: string | null;
};
type DbExec = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Serialises topic creation / General bootstrap per conversation (same key everywhere). */
export const topicsLockSql = (conversationId: string) =>
  sql`select pg_advisory_xact_lock(hashtext(${`conversation-topics:${conversationId}`}))`;

/** Fields a topic author may edit without moderation rights. */
export function isCosmeticTopicPatch(patch: UpdateTopicInput): boolean {
  return patch.isPinned === undefined && patch.isClosed === undefined;
}

/** Owners, admins, moderators and platform admins may post into closed topics. */
export function canModerateTopics(auth: AnyAuthToken, memberRole: MemberRole | null): boolean {
  if (auth.kind === "user" && auth.role === "admin") return true;
  return memberRole === "owner" || memberRole === "admin" || memberRole === "moderator";
}

export function toTopicDto(row: TopicRow, stats?: TopicStats): ConversationTopicDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    title: row.title,
    iconEmoji: row.iconEmoji,
    iconColor: row.iconColor,
    isGeneral: row.isGeneral,
    isPinned: row.isPinned,
    isClosed: row.isClosed,
    createdById: row.createdById,
    unreadCount: stats?.unreadCount ?? 0,
    mutedUntil: stats?.mutedUntil ?? null,
    messageCount: stats?.messageCount ?? row.messageCount,
    lastMessage: stats?.lastMessage ?? null,
    lastMessageAt: toIsoOrNull(row.lastMessageAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

/**
 * Per-topic unread for one reader: each LATERAL is an index range scan on
 * `messages_conv_topic_idx (conversation_id, topic_id, created_at)` bounded by the topic read
 * marker (else join time). Legacy/system messages without `topic_id` count towards General.
 */
const TOPIC_UNREAD_SQL = `SELECT t.id AS "topicId", (own.n + legacy.n)::int AS "unreadCount"
  FROM conversation_topics t
  INNER JOIN conversation_members cm ON cm.conversation_id = t.conversation_id AND cm.user_id = $2::uuid
  LEFT JOIN conversation_topic_reads tr ON tr.topic_id = t.id AND tr.user_id = $2::uuid
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS n FROM (
      SELECT 1 FROM messages m
      WHERE m.conversation_id = t.conversation_id AND m.topic_id = t.id
        AND m.created_at > COALESCE(tr.last_read_at, cm.joined_at)
        AND m.deleted_at IS NULL AND m.thread_root_id IS NULL AND m.sender_id IS DISTINCT FROM $2::uuid
      LIMIT ${UNREAD_COUNT_CAP}) x
  ) own
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS n FROM (
      SELECT 1 FROM messages m
      WHERE t.is_general AND m.conversation_id = t.conversation_id AND m.topic_id IS NULL
        AND m.created_at > COALESCE(tr.last_read_at, cm.joined_at)
        AND m.deleted_at IS NULL AND m.thread_root_id IS NULL AND m.sender_id IS DISTINCT FROM $2::uuid
      LIMIT ${UNREAD_COUNT_CAP}) x
  ) legacy
  WHERE t.conversation_id = $1::uuid AND t.id = ANY($3::uuid[])
    AND (t.is_general OR t.last_message_at > COALESCE(tr.last_read_at, cm.joined_at))`;

/**
 * Loads topics with their stored counters (`message_count` / `last_message_id`), the last
 * message preview by primary key and per-user unread counters — no full-conversation scans.
 * `userId = null` yields zero unread. Unread is measured against the per-topic read marker,
 * falling back to the join time, so reading one topic keeps the others unread.
 */
export async function loadTopicDtos(
  conversationId: string,
  userId: string | null,
  onlyTopicId?: string,
): Promise<ConversationTopicDTO[]> {
  const topicRows = await db
    .select()
    .from(conversationTopics)
    .where(
      and(
        eq(conversationTopics.conversationId, conversationId),
        onlyTopicId ? eq(conversationTopics.id, onlyTopicId) : undefined,
      ),
    );
  if (topicRows.length === 0) return [];
  const topicIds = topicRows.map((t) => t.id);
  const lastIds = topicRows.flatMap((t) => (t.lastMessageId ? [t.lastMessageId] : []));
  const [lastRows, unreadRes, prefRows] = await Promise.all([
    lastIds.length > 0
      ? db
          .select({
            id: messages.id,
            senderName: messages.senderName,
            senderRole: messages.senderRole,
            content: sql<string>`left(${messages.content}, ${LAST_MESSAGE_PREVIEW_CHARS})`,
            type: messages.type,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .where(and(inArray(messages.id, lastIds), isNull(messages.deletedAt)))
      : [],
    userId
      ? pool.query<{ topicId: string; unreadCount: number }>(TOPIC_UNREAD_SQL, [
          conversationId,
          userId,
          topicIds,
        ])
      : { rows: [] },
    userId
      ? db
          .select({
            topicId: conversationTopicPreferences.topicId,
            mutedUntil: conversationTopicPreferences.mutedUntil,
          })
          .from(conversationTopicPreferences)
          .where(
            and(
              eq(conversationTopicPreferences.userId, userId),
              inArray(conversationTopicPreferences.topicId, topicIds),
            ),
          )
      : [],
  ]);

  const nowMs = Date.now();
  const lastById = new Map(lastRows.map((r) => [r.id, r]));
  const unreadByTopic = new Map(unreadRes.rows.map((r) => [r.topicId, Number(r.unreadCount)]));
  const mutedByTopic = new Map(
    prefRows.map((r) => [r.topicId, toIsoOrNull(activeMuteDate(r.mutedUntil, nowMs))]),
  );
  return sortTopics(
    topicRows.map((row) => {
      const last = row.lastMessageId ? lastById.get(row.lastMessageId) : undefined;
      return toTopicDto(row, {
        messageCount: Math.max(0, row.messageCount),
        unreadCount: unreadByTopic.get(row.id) ?? 0,
        mutedUntil: mutedByTopic.get(row.id) ?? null,
        lastMessage: last
          ? {
              id: last.id,
              senderName: last.senderName,
              senderRole: last.senderRole,
              content: last.content,
              type: last.type,
              createdAt: toIso(last.createdAt),
            }
          : null,
      });
    }),
  );
}

async function selectGeneralTopic(
  conversationId: string,
  exec: DbExec = db,
): Promise<TopicRow | null> {
  const [row] = await exec
    .select()
    .from(conversationTopics)
    .where(
      and(
        eq(conversationTopics.conversationId, conversationId),
        eq(conversationTopics.isGeneral, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Recomputes a topic's stored counters once (used after a backfill). */
async function recountTopic(topicId: string, exec: DbExec = db): Promise<void> {
  const visible = sql.raw(`m.conversation_id = t.conversation_id AND m.topic_id = t.id
    AND m.deleted_at IS NULL AND m.thread_root_id IS NULL`);
  const newest = sql.raw("ORDER BY m.created_at DESC, m.id DESC LIMIT 1");
  await exec.execute(sql`
    UPDATE conversation_topics t SET
      message_count = (SELECT COUNT(*)::int FROM messages m WHERE ${visible}),
      last_message_id = (SELECT m.id FROM messages m WHERE ${visible} ${newest}),
      last_message_at = (SELECT m.created_at FROM messages m WHERE ${visible} ${newest})
    WHERE t.id = ${topicId}`);
}

/**
 * Moves every pre-topics root message into General in bounded batches (bounded statements),
 * then recounts `message_count` / `last_message_id` once. Run only when topics get enabled.
 */
async function backfillGeneralTopic(topic: Pick<TopicRow, "id" | "conversationId">, exec: DbExec) {
  let moved = 0;
  for (;;) {
    const res = await exec.execute(sql`
      update ${messages} set topic_id = ${topic.id}
      where id in (
        select id from ${messages}
        where conversation_id = ${topic.conversationId} and topic_id is null and thread_root_id is null
        limit ${BACKFILL_BATCH}
      )`);
    const n = res.rowCount ?? 0;
    moved += n;
    if (n < BACKFILL_BATCH) break;
  }
  await recountTopic(topic.id, exec);
  return moved;
}

/**
 * Idempotently ensures the General topic row exists for a group with `topicsEnabled`
 * (lightweight `INSERT … ON CONFLICT DO NOTHING`, no message backfill). Pass `exec` inside a tx.
 */
export async function ensureGeneralTopic(
  conversationId: string,
  createdById: string | null,
  exec: DbExec = db,
): Promise<TopicRow | null> {
  const [conv] = await exec
    .select({ type: conversations.type, topicsEnabled: conversations.topicsEnabled })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (conv?.type !== "group" || !conv.topicsEnabled) return null;
  const existing = await selectGeneralTopic(conversationId, exec);
  if (existing) return existing;
  const [created] = await exec
    .insert(conversationTopics)
    .values({
      conversationId,
      title: GENERAL_TOPIC_TITLE,
      iconEmoji: GENERAL_TOPIC_EMOJI,
      iconColor: GENERAL_TOPIC_COLOR,
      isGeneral: true,
      createdById,
    })
    .onConflictDoNothing()
    .returning();
  return created ?? selectGeneralTopic(conversationId, exec);
}

/**
 * `topicsEnabled` flipped false → true: in ONE transaction creates General, seeds every member's
 * General read marker from `conversation_members.last_read_at` (forum unread falls back to the
 * join time otherwise, so already-read history would turn unread) and moves legacy root
 * messages into it.
 */
export async function enableTopicsWithBackfill(
  conversationId: string,
  createdById: string | null,
): Promise<TopicRow | null> {
  return db.transaction(async (tx) => {
    await tx.execute(topicsLockSql(conversationId));
    const general = await ensureGeneralTopic(conversationId, createdById, tx);
    if (!general) return null;
    await tx.execute(sql`
      insert into conversation_topic_reads (topic_id, user_id, last_read_at)
      select ${general.id}::uuid, cm.user_id, cm.last_read_at
      from conversation_members cm where cm.conversation_id = ${conversationId}::uuid
      on conflict (topic_id, user_id) do update
        set last_read_at = greatest(conversation_topic_reads.last_read_at, excluded.last_read_at)`);
    await backfillGeneralTopic(general, tx);
    return general;
  });
}

/**
 * Validates that a message may be posted into `topicId`.
 * Returns the effective topic id (General when `topicId` is omitted), or `null` when
 * the conversation does not use topics.
 * @throws HttpError 404 when the topic does not belong to the conversation,
 *   403 when it is closed and the author cannot moderate.
 */
export async function assertTopicWritable(
  conversationId: string,
  topicId: string | null | undefined,
  options?: { canModerate?: boolean },
): Promise<string | null> {
  const [conv] = await db
    .select({ topicsEnabled: conversations.topicsEnabled })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!conv?.topicsEnabled) return null;

  const topic = topicId
    ? (
        await db
          .select()
          .from(conversationTopics)
          .where(
            and(
              eq(conversationTopics.id, topicId),
              eq(conversationTopics.conversationId, conversationId),
            ),
          )
          .limit(1)
      )[0]
    : await selectGeneralTopic(conversationId);
  if (!topic) {
    if (!topicId) return null;
    throw new HttpError(404, "Тема не найдена");
  }
  if (topic.isClosed && !options?.canModerate)
    throw new HttpError(403, "Тема закрыта для новых сообщений");
  return topic.id;
}

/**
 * Atomically bumps `message_count` and moves `last_message_at` / `last_message_id` forward
 * (never backwards, so out-of-order inserts keep the newest preview). Pass the sending
 * transaction as `executor` so the message INSERT and the counter bump commit together.
 */
export async function touchTopicLastMessage(
  topicId: string,
  at: Date,
  messageId?: string | null,
  executor: DbExec = db,
): Promise<void> {
  const isNewest = sql`(${conversationTopics.lastMessageAt} is null or ${conversationTopics.lastMessageAt} <= ${at})`;
  await executor
    .update(conversationTopics)
    .set({
      messageCount: sql`${conversationTopics.messageCount} + 1`,
      lastMessageId: messageId
        ? sql`case when ${isNewest} then ${messageId}::uuid else ${conversationTopics.lastMessageId} end`
        : sql`${conversationTopics.lastMessageId}`,
      lastMessageAt: sql`greatest(coalesce(${conversationTopics.lastMessageAt}, ${at}), ${at})`,
    })
    .where(eq(conversationTopics.id, topicId));
}

/** Cancels pending scheduled posts of a topic and pings their authors. */
async function cancelTopicScheduled(
  exec: DbExec,
  conversationId: string,
  topicId: string,
): Promise<string[]> {
  const cancelled = await exec
    .update(scheduledMessages)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(scheduledMessages.conversationId, conversationId),
        eq(scheduledMessages.topicId, topicId),
        eq(scheduledMessages.status, "pending"),
      ),
    )
    .returning({ senderId: scheduledMessages.senderId });
  return cancelled.map((r) => r.senderId);
}

/**
 * Deletes a non-General topic safely: closes it first (no new posts while deleting), cancels
 * pending scheduled posts, soft-deletes its messages in batches (S3 / pin cleanup and
 * `message:bulk_deleted` events included), re-homes any straggler rows into General under the
 * topics lock, and only then drops the topic row — no orphaned `messages.topic_id` remains.
 */
export async function deleteTopicSafely(
  conversationId: string,
  topicId: string,
  actorId: string,
): Promise<{ deletedMessages: number; cancelledScheduled: number }> {
  const io = getSocketServer();
  const ofTopic = and(
    eq(conversationTopics.id, topicId),
    eq(conversationTopics.conversationId, conversationId),
  );
  const cancelledSenders = await db.transaction(async (tx) => {
    await tx.execute(topicsLockSql(conversationId));
    await tx
      .update(conversationTopics)
      .set({ isClosed: true, updatedAt: new Date() })
      .where(ofTopic);
    return cancelTopicScheduled(tx, conversationId, topicId);
  });

  let deletedMessages = 0;
  for (;;) {
    const batch = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.topicId, topicId),
          isNull(messages.deletedAt),
        ),
      )
      .limit(TOPIC_DELETE_BATCH);
    if (batch.length === 0) break;
    const result = await softDeleteMessages({
      conversationId,
      messageIds: batch.map((m) => m.id),
      deletedById: actorId,
    });
    if (result.deletedIds.length === 0) break;
    deletedMessages += result.deletedIds.length;
    io?.to(`conversation:${conversationId}`).emit("message:bulk_deleted", {
      conversationId,
      messageIds: result.deletedIds,
      deletedAt: result.deletedAt.toISOString(),
      threadRootId: null,
    });
    if (batch.length < TOPIC_DELETE_BATCH) break;
  }

  const final = await db.transaction(async (tx) => {
    await tx.execute(topicsLockSql(conversationId));
    const lateSenders = await cancelTopicScheduled(tx, conversationId, topicId);
    const general = await selectGeneralTopic(conversationId, tx);
    const rehomed = await tx
      .update(messages)
      .set({ topicId: general?.id ?? null })
      .where(and(eq(messages.conversationId, conversationId), eq(messages.topicId, topicId)))
      .returning({ deletedAt: messages.deletedAt });
    await tx.delete(conversationTopics).where(ofTopic);
    return { lateSenders, general, liveRehomed: rehomed.some((r) => !r.deletedAt) };
  });
  if (final.liveRehomed && final.general) await recountTopic(final.general.id);

  const senders = [...cancelledSenders, ...final.lateSenders];
  for (const senderId of new Set(senders)) {
    io?.to(`user:${senderId}`).emit("scheduled:updated", { conversationId });
  }
  return { deletedMessages, cancelledScheduled: senders.length };
}
