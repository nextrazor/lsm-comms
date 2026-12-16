import type { ChatMessageDTO, ConversationSummaryDTO, MemberRole, PublicUser } from "@lsm/shared";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import { conversationMembers, conversations, users } from "../db/schema.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { activeMuteDate } from "./conversation-access.js";
import { getActiveVideoChatsBatch } from "./group-video-chat.js";
import { defaultRoomTitle } from "./message-events.js";
import { ensureSignedAvatarUrl, publicUserSelectColumns, toPublicUser } from "./user-profile.js";

type UnreadRow = { conversationId: string; unreadCount: number };
type MetaRow = {
  conversationId: string;
  memberCount: number;
  hasExternalMember: boolean;
  topicCount: number;
  botCount: number;
  role: MemberRole | null;
  isPinned: boolean | null;
  pinOrder: number | null;
  mutedUntil: Date | null;
  chatMutedUntil: Date | null;
  isArchived: boolean | null;
  markedUnread: boolean | null;
};
type LatestRow = {
  conversationId: string;
  id: string;
  senderName: string;
  content: string;
  type: ChatMessageDTO["type"];
  createdAt: Date | string;
};

/** Per-conversation unread counters are capped: the badge shows "999+" long before this. */
const UNREAD_CAP = 1000;

export function resolveSummaryTitle(
  type: "dm" | "group" | "channel" | "meeting",
  rawTitle: string | null,
  peer: { role: string; displayName: string } | null,
  fallback: string,
): string {
  if (type !== "dm") return rawTitle || fallback;
  if (peer?.role === "ai_agent") return rawTitle || peer.displayName;
  return peer?.displayName || rawTitle || "Личный чат";
}

/**
 * Regular chats (`$1` ids, `$2` reader): `created_at > cm.last_read_at` bounds an index range scan
 * on `messages_conv_created_id_idx (conversation_id, created_at, id)`, and the LATERAL stops
 * after `UNREAD_CAP` rows, so a huge unread backlog never scans the whole history.
 */
const NON_FORUM_UNREAD_SQL = `SELECT cm.conversation_id AS "conversationId", u.n AS "unreadCount"
  FROM conversation_members cm
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS n FROM (
      SELECT 1 FROM messages m
      WHERE m.conversation_id = cm.conversation_id AND m.created_at > cm.last_read_at
        AND m.deleted_at IS NULL AND m.thread_root_id IS NULL AND m.sender_id IS DISTINCT FROM $2::uuid
      LIMIT ${UNREAD_CAP}) x
  ) u
  WHERE cm.user_id = $2::uuid AND cm.conversation_id = ANY($1::uuid[]) AND u.n > 0`;

/**
 * Forum groups (`$3` ids, `$2` reader) sum per-topic unread (topic read marker, else join time)
 * so reading one topic never wipes the others. Each LATERAL is a bounded index range scan on
 * `messages_conv_topic_idx (conversation_id, topic_id, created_at)`; legacy/system messages
 * without `topic_id` belong to General (second, one-time-filtered LATERAL).
 */
const FORUM_UNREAD_SQL = `SELECT t.conversation_id AS "conversationId", LEAST(${UNREAD_CAP}, SUM(own.n + legacy.n))::int AS "unreadCount"
  FROM conversation_members cm
  INNER JOIN conversation_topics t ON t.conversation_id = cm.conversation_id
  LEFT JOIN conversation_topic_reads tr ON tr.topic_id = t.id AND tr.user_id = $2::uuid
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS n FROM (
      SELECT 1 FROM messages m
      WHERE m.conversation_id = t.conversation_id AND m.topic_id = t.id
        AND m.created_at > COALESCE(tr.last_read_at, cm.joined_at)
        AND m.deleted_at IS NULL AND m.thread_root_id IS NULL AND m.sender_id IS DISTINCT FROM $2::uuid
      LIMIT ${UNREAD_CAP}) x
  ) own
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS n FROM (
      SELECT 1 FROM messages m
      WHERE t.is_general AND m.conversation_id = t.conversation_id AND m.topic_id IS NULL
        AND m.created_at > COALESCE(tr.last_read_at, cm.joined_at)
        AND m.deleted_at IS NULL AND m.thread_root_id IS NULL AND m.sender_id IS DISTINCT FROM $2::uuid
      LIMIT ${UNREAD_CAP}) x
  ) legacy
  WHERE cm.user_id = $2::uuid AND cm.conversation_id = ANY($3::uuid[])
    AND (t.is_general OR t.last_message_at > COALESCE(tr.last_read_at, cm.joined_at))
  GROUP BY t.conversation_id
  HAVING SUM(own.n + legacy.n) > 0`;

/** Both unread flavours on ONE pooled connection: `[$1 plain ids, $2 reader, $3 forum ids]`. */
const UNREAD_SQL = `(${NON_FORUM_UNREAD_SQL}) UNION ALL (${FORUM_UNREAD_SQL})`;

/** Newest visible root message per chat: one `LIMIT 1` backward index probe per id. */
const LATEST_MESSAGE_SQL = `SELECT cid AS "conversationId", m.id, m."senderName", m.content, m.type, m."createdAt"
  FROM unnest($1::uuid[]) AS cid
  CROSS JOIN LATERAL (
    SELECT m.id, m.sender_name AS "senderName", left(m.content, 200) AS content, m.type, m.created_at AS "createdAt"
    FROM messages m
    WHERE m.conversation_id = cid AND m.deleted_at IS NULL AND m.thread_root_id IS NULL
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1
  ) m`;

/** Member aggregates, the reader's own membership and topic/bot counters in one statement. */
const META_SQL = `SELECT c.id AS "conversationId",
    COALESCE(mc.member_count, 0) AS "memberCount",
    CASE WHEN c.is_external_allowed OR c.type = 'dm' THEN
      EXISTS (
        SELECT 1 FROM conversation_members cm2
        INNER JOIN users u2 ON u2.id = cm2.user_id
        WHERE cm2.conversation_id = c.id AND u2.role = 'guest'
      )
    ELSE false END AS "hasExternalMember",
    COALESCE(tc.topic_count, 0) AS "topicCount",
    COALESCE(bc.bot_count, 0) AS "botCount",
    my.role, my.is_pinned AS "isPinned", my.pin_order AS "pinOrder", my.muted_until AS "mutedUntil",
    my.chat_muted_until AS "chatMutedUntil", my.is_archived AS "isArchived",
    my.marked_unread AS "markedUnread"
  FROM conversations c
  LEFT JOIN (
    SELECT cm.conversation_id, COUNT(*)::int AS member_count
    FROM conversation_members cm
    WHERE cm.conversation_id = ANY($1::uuid[])
    GROUP BY cm.conversation_id
  ) mc ON mc.conversation_id = c.id
  LEFT JOIN (
    SELECT t.conversation_id, COUNT(*)::int AS topic_count
    FROM conversation_topics t
    WHERE t.conversation_id = ANY($1::uuid[])
    GROUP BY t.conversation_id
  ) tc ON tc.conversation_id = c.id
  LEFT JOIN (
    SELECT b.conversation_id, COUNT(*)::int AS bot_count
    FROM conversation_bots b
    WHERE b.conversation_id = ANY($1::uuid[])
    GROUP BY b.conversation_id
  ) bc ON bc.conversation_id = c.id
  LEFT JOIN conversation_members my ON my.conversation_id = c.id AND my.user_id = $2::uuid
  WHERE c.id = ANY($1::uuid[])`;

/**
 * Builds list summaries with at most 3 concurrent pool checkouts (the pool has 18 slots, and
 * many users load their chat lists at once): conversations → [meta, latest, unread] →
 * [DM peers, live video chats].
 */
export async function buildConversationSummariesBatch(
  conversationIds: string[],
  currentUserId: string,
): Promise<ConversationSummaryDTO[]> {
  const orderedIds = Array.from(new Set(conversationIds));
  if (orderedIds.length === 0) return [];
  const [convRows, viewerRows] = await Promise.all([
    db.select().from(conversations).where(inArray(conversations.id, orderedIds)),
    db.select({ role: users.role }).from(users).where(eq(users.id, currentUserId)).limit(1),
  ]);
  const isGuestViewer = viewerRows[0]?.role === "guest";
  const isForum = (c: (typeof convRows)[number]) => c.type === "group" && c.topicsEnabled;
  const forumIds = convRows.filter(isForum).map((c) => c.id);
  const plainIds = convRows.filter((c) => !isForum(c)).map((c) => c.id);
  const dmIds = convRows.filter((c) => c.type === "dm").map((c) => c.id);
  const groupIds = convRows.filter((c) => c.type === "group").map((c) => c.id);
  const [metaRes, latestRes, unreadRes] = await Promise.all([
    pool.query<MetaRow>(META_SQL, [orderedIds, currentUserId]),
    pool.query<LatestRow>(LATEST_MESSAGE_SQL, [orderedIds]),
    pool.query<UnreadRow>(UNREAD_SQL, [plainIds, currentUserId, forumIds]),
  ]);
  const [dmPeerRows, activeVideoById] = await Promise.all([
    dmIds.length > 0
      ? db
          .select({
            conversationId: conversationMembers.conversationId,
            userId: conversationMembers.userId,
            lastReadAt: conversationMembers.lastReadAt,
            ...publicUserSelectColumns,
            userRole: users.role,
          })
          .from(conversationMembers)
          .innerJoin(users, eq(conversationMembers.userId, users.id))
          .where(
            and(
              inArray(conversationMembers.conversationId, dmIds),
              ne(conversationMembers.userId, currentUserId),
            ),
          )
          .orderBy(asc(conversationMembers.joinedAt))
      : [],
    isGuestViewer || groupIds.length === 0
      ? Promise.resolve(new Map())
      : getActiveVideoChatsBatch(groupIds),
  ]);
  const convById = new Map(convRows.map((c) => [c.id, c]));
  const metaById = new Map(metaRes.rows.map((m) => [m.conversationId, m]));
  const peerById = new Map<string, PublicUser>();
  const peerReadById = new Map<string, string | null>();
  for (const r of dmPeerRows) {
    if (peerById.has(r.conversationId)) continue;
    peerById.set(
      r.conversationId,
      toPublicUser({
        ...r,
        id: r.userId,
        role: r.userRole,
        avatarUrl: ensureSignedAvatarUrl("user", r.userId, r.avatarUrl),
      }),
    );
    peerReadById.set(r.conversationId, toIsoOrNull(r.lastReadAt));
  }
  const latestById = new Map(latestRes.rows.map((r) => [r.conversationId, r]));
  const unreadById = new Map(
    unreadRes.rows.map((r) => [r.conversationId, Number(r.unreadCount ?? 0)]),
  );
  const nowMs = Date.now();
  return orderedIds.flatMap((cid) => {
    const c = convById.get(cid);
    if (!c) return [];
    const meta = metaById.get(cid);
    const my = meta?.role ? meta : null;
    const peer = c.type === "dm" ? (peerById.get(cid) ?? null) : null;
    const latest = latestById.get(cid) ?? null;
    return [
      {
        id: c.id,
        type: c.type,
        title: resolveSummaryTitle(c.type, c.title, peer, defaultRoomTitle(c.type)),
        description: c.description,
        avatarUrl: ensureSignedAvatarUrl("conversation", c.id, c.avatarUrl),
        tags: Array.isArray(c.tags) ? c.tags : [],
        isBroadcast: c.isBroadcast,
        isPublic: c.isPublic,
        topicsEnabled: c.topicsEnabled,
        commentsEnabled: c.commentsEnabled,
        isExternalAllowed: c.isExternalAllowed,
        activeVideoChat: isGuestViewer ? null : (activeVideoById.get(cid) ?? null),
        botCount: Number(meta?.botCount ?? 0),
        topicCount: Number(meta?.topicCount ?? 0),
        hasExternalMember: Boolean(meta?.hasExternalMember),
        myRole: my?.role ?? null,
        myChatMutedUntil: toIsoOrNull(activeMuteDate(my?.chatMutedUntil, nowMs)),
        memberCount: Number(meta?.memberCount ?? 0),
        isPinned: Boolean(my?.isPinned),
        pinOrder: my?.isPinned ? (my.pinOrder ?? 0) : null,
        unreadCount: my ? (unreadById.get(cid) ?? 0) : 0,
        mutedUntil: toIsoOrNull(my?.mutedUntil),
        isArchived: Boolean(my?.isArchived),
        markedUnread: Boolean(my?.markedUnread),
        peerLastReadAt: c.type === "dm" ? (peerReadById.get(cid) ?? null) : null,
        peerUserId: c.type === "dm" ? (peer?.id ?? null) : null,
        peerUser: peer,
        lastMessage: latest
          ? {
              id: latest.id,
              senderName: latest.senderName,
              content: latest.content,
              type: latest.type,
              createdAt: toIso(latest.createdAt),
            }
          : null,
        createdAt: toIso(c.createdAt),
      },
    ];
  });
}

/** Single-conversation summary for `uid` (shared by messenger, invites, bots and Плюшкин routes). */
export const getSummary = (cid: string, uid: string) =>
  buildConversationSummariesBatch([cid], uid).then((r) => r[0]!);
