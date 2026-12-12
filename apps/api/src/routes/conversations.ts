import {
  type AgentChatMentionRecentMessageDTO,
  type AttachmentDTO,
  type ChatMessageDTO,
  cleanMessagesSchema,
  createPollSchema,
  createScheduledMessageSchema,
  editMessageSchema,
  extractUrlsFromText,
  forwardMessagesSchema,
  type MemberRole,
  type PinScope,
  type PollDTO,
  pinMessageSchema,
  type ReactionSummaryDTO,
  type ReplyPreviewDTO,
  type SpeakerPrivilegeTier,
  sendMessageSchema,
  type ThreadCommentAuthorDTO,
  toggleReactionSchema,
  updateScheduledMessageSchema,
  votePollSchema,
} from "@lsm/shared";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db, pool } from "../db/index.js";
import {
  aiAgentSessions,
  aiAgents,
  attachments,
  callSessions,
  conversationMembers,
  conversations,
  meetingParticipants,
  messages,
  personalMessagePins,
  pollOptions,
  polls,
  pollVotes,
  reactions,
  scheduledMessages,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import {
  assertUuid,
  escapeLikePattern,
  HttpError,
  isValidUuid,
  parseBody,
  requireAnyAuth,
  requireUser,
  resolveAgentSecretAuth,
} from "../lib/http.js";
import { toAttachmentDto, toIso, toIsoOrNull, toScheduledMessageDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { enqueueAndDispatchAgentWebhook } from "../services/ai-connector.js";
import { recordAuditLog } from "../services/audit.js";
import {
  type AnyAuthToken,
  extractBearerToken,
  signConnectorToken,
  type UserTokenPayload,
  verifyAuthToken,
} from "../services/auth.js";
import {
  extractPreviewCandidateUrls,
  scheduleLinkPreviewUnfurl,
} from "../services/link-preview.js";
import { resolveSpeakerTierForMeeting } from "../services/meeting-security.js";
import { invalidateGlobalStorageUsageCache } from "../services/quotas.js";
import { deleteObjectFromS3 } from "../services/s3.js";
import { dispatchScheduledMessageById, nudgeScheduler } from "../services/scheduler.js";
import { ensureSignedAvatarUrl } from "../services/user-profile.js";
import { canAuthAccessMeetingTranscriptByConversation } from "./meetings.js";
import {
  assertConversationAccess,
  assertConversationsAccessBatch,
  evaluateConversationAccess,
  markSenderReadAndNotifyNewMessage,
} from "./messenger.js";

const requireAuthedUser = (request: FastifyRequest, msg: string) =>
  requireUser(request).catch((e) => {
    if (e instanceof HttpError && e.message === "Invalid user token") throw new HttpError(403, msg);
    throw e;
  });
const getMeetingForConv = (conversationId: string) =>
  db
    .select({ id: callSessions.id, createdById: callSessions.createdById })
    .from(callSessions)
    .where(and(eq(callSessions.conversationId, conversationId), eq(callSessions.kind, "meeting")))
    .limit(1)
    .then((r) => r[0] ?? null);
const shouldHideAiSummary = async (auth: AnyAuthToken, conv: { id: string; type: string }) =>
  conv.type === "meeting" && !(await canAuthAccessMeetingTranscriptByConversation(auth, conv.id));

function parseFutureScheduleDate(raw: string): Date {
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime()) || dt.getTime() < Date.now() + 1_000)
    throw new HttpError(400, "Время отправки должно быть в будущем");
  return dt;
}

async function isActorOwnerOrAdmin(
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

async function findProtectedTargets(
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

const PLUSHKIN_MENTION_RE = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu;

async function dispatchChatMentionWebhook(p: {
  auth: UserTokenPayload;
  conversation: typeof conversations.$inferSelect;
  message: typeof messages.$inferSelect;
}) {
  const { auth, conversation, message } = p;
  const [agent] = await db
    .select()
    .from(aiAgents)
    .where(and(eq(aiAgents.slug, "plushkin"), eq(aiAgents.enabled, true)))
    .limit(1);
  if (!agent) return;
  let tier: SpeakerPrivilegeTier = auth.role === "admin" ? "organizer" : "internal";
  let hideAiSummary = false;
  if (conversation.type === "meeting") {
    const mtg = await getMeetingForConv(conversation.id);
    if (mtg) tier = await resolveSpeakerTierForMeeting(auth, mtg);
    hideAiSummary = !(await canAuthAccessMeetingTranscriptByConversation(auth, conversation.id));
  }
  const recentDesc = await db
    .select({
      id: messages.id,
      senderName: messages.senderName,
      senderRole: messages.senderRole,
      type: messages.type,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(eq(messages.conversationId, conversation.id), isNull(messages.deletedAt)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(20);
  const recentMessages: AgentChatMentionRecentMessageDTO[] = recentDesc
    .reverse()
    .filter((m) => !(hideAiSummary && m.type === "ai_summary"))
    .map((m) => ({
      id: m.id,
      senderName: m.senderName,
      senderRole: m.senderRole,
      type: m.type,
      content: m.content,
      createdAt: toIso(m.createdAt),
    }));
  const bearerToken = await signConnectorToken({
    sessionId: `chat-mention:${message.id}`,
    agentId: agent.id,
    agentName: agent.displayName,
    conversationId: conversation.id,
    capabilities: agent.capabilities,
    scope: "chat_mention",
    ttl: "15m",
  });
  const prompt =
    message.content
      .replace(/(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/giu, "$1")
      .replace(/^[\s,:;—–-]+/, "")
      .replace(/\s+/g, " ")
      .trim() || message.content.trim();
  await enqueueAndDispatchAgentWebhook({
    agentId: agent.id,
    callSessionId: null,
    pathSuffix: "/events",
    dedupeKey: `chat.mention:${message.id}:${agent.id}`,
    maxAttempts: 2,
    payload: {
      event: "chat.mention",
      timestamp: new Date().toISOString(),
      conversationId: conversation.id,
      messageId: message.id,
      conversationType: conversation.type,
      conversationTitle:
        conversation.title ||
        (conversation.type === "dm"
          ? "Личный чат"
          : conversation.type === "group"
            ? "Группа"
            : conversation.type === "channel"
              ? "Канал"
              : "Встреча"),
      prompt,
      rawContent: message.content,
      requester: { userId: auth.sub, displayName: auth.displayName, role: auth.role, tier },
      canAccessMeetingTranscript: !hideAiSummary,
      recentMessages,
      api: { baseUrl: `${env.API_PUBLIC_URL.replace(/\/+$/, "")}/api/v1/connector`, bearerToken },
    },
  });
}

type ReactionRow = { messageId: string; userId: string; emoji: string; displayName: string | null };
function aggregateReactions(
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
async function buildReactionsSummary(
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
const exactIsoSql = (col: typeof messages.createdAt) =>
  sql<string>`to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
interface ParsedCursor {
  ts: Date;
  tsIso: string;
  id: string | null;
}
function parseCursor(raw: string | undefined): ParsedCursor | null {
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
function buildCursorFilter(p: {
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

async function buildPollsMap(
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

const stripPollViewerState = (poll: PollDTO): PollDTO => ({
  ...poll,
  options: poll.options.map((o) => ({ ...o, votedByMe: false })),
});
const stripMessageViewerState = (dto: ChatMessageDTO): ChatMessageDTO => ({
  ...dto,
  personalPinnedAt: null,
  reactions: (dto.reactions ?? []).map((r) => ({ ...r, reactedByMe: false })),
  poll: dto.poll ? stripPollViewerState(dto.poll) : null,
});

interface ThreadSummaryData {
  commentCount: number;
  lastCommentAt: string | null;
  recentCommentAuthors: ThreadCommentAuthorDTO[];
}
async function buildThreadSummariesMap(rootIds: string[]): Promise<Map<string, ThreadSummaryData>> {
  const uniq = Array.from(new Set(rootIds));
  if (uniq.length === 0) return new Map();
  const [aggRows, authorRes] = await Promise.all([
    db
      .select({
        threadRootId: messages.threadRootId,
        commentCount: sql<number>`count(*)::int`,
        lastCommentAt: sql<Date | string>`max(${messages.createdAt})`,
      })
      .from(messages)
      .where(and(inArray(messages.threadRootId, uniq), isNull(messages.deletedAt)))
      .groupBy(messages.threadRootId),
    pool.query<{
      threadRootId: string;
      senderId: string | null;
      senderName: string;
      senderAvatarUrl: string | null;
    }>(
      `WITH author_latest AS (SELECT DISTINCT ON (m.thread_root_id, COALESCE(m.sender_id::text, 'name:' || m.sender_name)) m.thread_root_id AS "threadRootId", m.sender_id AS "senderId", m.sender_name AS "senderName", m.created_at AS "createdAt" FROM messages m WHERE m.thread_root_id = ANY($1::uuid[]) AND m.deleted_at IS NULL ORDER BY m.thread_root_id, COALESCE(m.sender_id::text, 'name:' || m.sender_name), m.created_at DESC, m.id DESC),
       ranked AS (SELECT "threadRootId", "senderId", "senderName", "createdAt", ROW_NUMBER() OVER (PARTITION BY "threadRootId" ORDER BY "createdAt" DESC) AS rn FROM author_latest)
       SELECT r."threadRootId", r."senderId", r."senderName", u.avatar_url AS "senderAvatarUrl" FROM ranked r LEFT JOIN users u ON u.id = r."senderId" WHERE r.rn <= 3 ORDER BY r."threadRootId", r."createdAt" DESC`,
      [uniq],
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
  const s = (await buildThreadSummariesMap([rootMessageId])).get(rootMessageId);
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
  | { ok: true; threadRootId: string | null; replyToId: string | null }
  | { ok: false; status: 400 | 404; error: string }
> {
  const rawRoot = p.threadRootId?.trim() || null;
  if (rawRoot) {
    if (!isValidUuid(rawRoot))
      return { ok: false, status: 400, error: "Некорректный threadRootId" };
    if (
      !(
        await db
          .select({ id: messages.id })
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
          .limit(1)
      )[0]
    ) {
      return { ok: false, status: 404, error: "Пост для обсуждения не найден или удалён" };
    }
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
  return { ok: true, threadRootId: rawRoot, replyToId: validReplyToId };
}

async function softDeleteMessages(p: {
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
      .returning({ id: messages.id, threadRootId: messages.threadRootId });
    if (updated.length === 0)
      return {
        deletedIds: [] as string[],
        affectedThreadRootIds: [] as string[],
        attRows: [] as Array<{ s3Key: string }>,
      };
    const deletedIds = updated.map((r) => r.id);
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
    if (orphans.length > 0) await Promise.allSettled(orphans.map((k) => deleteObjectFromS3(k)));
  }
  return {
    deletedIds: txRes.deletedIds,
    affectedThreadRootIds: txRes.affectedThreadRootIds,
    deletedAt: now,
  };
}

export async function hydrateMessages(
  rows: Array<typeof messages.$inferSelect>,
  currentUserId: string | null,
  options?: { hideAiSummary?: boolean; includeThreadSummaries?: boolean },
): Promise<ChatMessageDTO[]> {
  if (rows.length === 0) return [];
  const msgIds = rows.map((r) => r.id);
  const rootIds =
    options?.includeThreadSummaries === false
      ? []
      : Array.from(new Set(rows.filter((r) => r.threadRootId === null).map((r) => r.id)));
  const senderIds = Array.from(
    new Set(rows.map((r) => r.senderId).filter((id): id is string => Boolean(id))),
  );
  const replyIds = Array.from(
    new Set(rows.map((r) => r.replyToId).filter((id): id is string => Boolean(id))),
  );
  const pollIds = Array.from(
    new Set(rows.filter((r) => !r.deletedAt && Boolean(r.pollId)).map((r) => r.pollId!)),
  );
  const [attRows, reactRows, parentRows, pinRows, pollsById, senderRows, threadSummaries] =
    await Promise.all([
      db
        .select()
        .from(attachments)
        .where(inArray(attachments.messageId, msgIds))
        .orderBy(asc(attachments.createdAt)),
      db
        .select({
          messageId: reactions.messageId,
          userId: reactions.userId,
          emoji: reactions.emoji,
          displayName: users.displayName,
        })
        .from(reactions)
        .leftJoin(users, eq(reactions.userId, users.id))
        .where(inArray(reactions.messageId, msgIds))
        .orderBy(asc(reactions.createdAt)),
      replyIds.length > 0
        ? db
            .select({
              id: messages.id,
              senderName: messages.senderName,
              content: messages.content,
              type: messages.type,
              deletedAt: messages.deletedAt,
            })
            .from(messages)
            .where(inArray(messages.id, replyIds))
        : Promise.resolve([]),
      currentUserId
        ? db
            .select({
              messageId: personalMessagePins.messageId,
              pinnedAt: personalMessagePins.pinnedAt,
            })
            .from(personalMessagePins)
            .where(
              and(
                eq(personalMessagePins.userId, currentUserId),
                inArray(personalMessagePins.messageId, msgIds),
              ),
            )
        : Promise.resolve([]),
      buildPollsMap(pollIds, currentUserId),
      senderIds.length > 0
        ? db
            .select({
              id: users.id,
              avatarUrl: users.avatarUrl,
              statusEmoji: users.statusEmoji,
              statusText: users.statusText,
            })
            .from(users)
            .where(inArray(users.id, senderIds))
        : Promise.resolve([]),
      rootIds.length > 0 ? buildThreadSummariesMap(rootIds) : Promise.resolve(new Map()),
    ]);
  const senderById = new Map(senderRows.map((u) => [u.id, u]));
  const personalPins = new Map(pinRows.map((p) => [p.messageId, toIso(p.pinnedAt)]));
  const attsByMsg = new Map<string, AttachmentDTO[]>();
  const reactionsByMsg = new Map<string, ReactionRow[]>();
  const replyById = new Map<string, ReplyPreviewDTO>();
  attRows.forEach((a) => {
    (attsByMsg.get(a.messageId) ?? attsByMsg.set(a.messageId, []).get(a.messageId)!).push(
      toAttachmentDto(a),
    );
  });
  reactRows.forEach((r) => {
    (reactionsByMsg.get(r.messageId) ?? reactionsByMsg.set(r.messageId, []).get(r.messageId)!).push(
      r,
    );
  });
  parentRows.forEach((p) => {
    if (!(options?.hideAiSummary && p.type === "ai_summary"))
      replyById.set(p.id, {
        id: p.id,
        senderName: p.senderName,
        content: p.deletedAt ? "" : p.content,
        type: p.type,
      });
  });
  return rows.map((r) => {
    const del = Boolean(r.deletedAt);
    const sp = r.senderId ? senderById.get(r.senderId) : undefined;
    const ts = r.threadRootId === null ? threadSummaries.get(r.id) : undefined;
    const rx = reactionsByMsg.get(r.id);
    return {
      id: r.id,
      conversationId: r.conversationId,
      senderId: r.senderId,
      senderName: r.senderName,
      senderRole: r.senderRole,
      senderAvatarUrl: sp ? ensureSignedAvatarUrl("user", sp.id, sp.avatarUrl) : null,
      senderStatusEmoji: sp?.statusEmoji ?? null,
      senderStatusText: sp?.statusText ?? null,
      type: r.type,
      content: del ? "" : r.content,
      replyToId: r.replyToId,
      threadRootId: r.threadRootId ?? null,
      ...(r.threadRootId === null
        ? {
            commentCount: ts?.commentCount ?? 0,
            lastCommentAt: ts?.lastCommentAt ?? null,
            recentCommentAuthors: ts?.recentCommentAuthors ?? [],
          }
        : {}),
      pinnedAt: toIsoOrNull(r.pinnedAt),
      personalPinnedAt: personalPins.get(r.id) ?? null,
      createdAt: toIso(r.createdAt),
      editedAt: toIsoOrNull(r.editedAt),
      deletedAt: toIsoOrNull(r.deletedAt),
      forwardedFrom:
        !del && (r.forwardedFromSenderName || r.forwardedFromMessageId || r.forwardedFromChatTitle)
          ? {
              messageId: r.forwardedFromMessageId ?? null,
              senderName: r.forwardedFromSenderName ?? "Пользователь",
              chatTitle: r.forwardedFromChatTitle ?? null,
            }
          : null,
      linkPreviews: del ? [] : Array.isArray(r.linkPreviews) ? r.linkPreviews : [],
      poll: !del && r.pollId ? (pollsById.get(r.pollId) ?? null) : null,
      attachments: del ? [] : (attsByMsg.get(r.id) ?? []),
      reactions: rx ? aggregateReactions(rx, currentUserId) : [],
      replyTo: r.replyToId ? (replyById.get(r.replyToId) ?? null) : null,
    };
  });
}

async function emitConvUpdatedForMembers(conversationId: string): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  (
    await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId))
  ).forEach((r) => {
    io.to(`user:${r.userId}`).emit("conversation:updated", { conversationId });
  });
}

async function findPendingScheduledOrThrow(
  conversationId: string,
  scheduledId: string,
  userId: string,
) {
  const [row] = await db
    .select()
    .from(scheduledMessages)
    .where(
      and(
        eq(scheduledMessages.id, scheduledId),
        eq(scheduledMessages.conversationId, conversationId),
        eq(scheduledMessages.senderId, userId),
        eq(scheduledMessages.status, "pending"),
      ),
    )
    .limit(1);
  if (!row) throw new HttpError(404, "Отложенное сообщение не найдено");
  return row;
}

export async function registerConversationRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { id: string };
    Querystring: {
      pinnedOnly?: string;
      q?: string;
      before?: string;
      after?: string;
      limit?: string;
      threadRootId?: string;
    };
  }>("/api/v1/conversations/:id/messages", async (request) => {
    const auth = await requireAnyAuth(request);
    const access = await assertConversationAccess(auth, request.params.id, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const q = request.query.q?.trim();
    const rootRaw = request.query.threadRootId?.trim() || null;
    const uid = auth.kind === "user" ? auth.sub : null;
    const conds = [eq(messages.conversationId, request.params.id)];
    const hideAiSummary = await shouldHideAiSummary(auth, access.conversation);
    if (hideAiSummary) conds.push(ne(messages.type, "ai_summary"));
    const includeThreadSummaries =
      access.conversation.type === "channel" && access.conversation.commentsEnabled;
    let hydratedRootMessage: ChatMessageDTO | null = null;
    if (rootRaw) {
      const rootId = assertUuid(rootRaw, 400, "Некорректный threadRootId");
      const [rootRow] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, rootId),
            eq(messages.conversationId, request.params.id),
            isNull(messages.threadRootId),
            ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
          ),
        )
        .limit(1);
      if (!rootRow) throw new HttpError(404, "Исходное сообщение не найдено");
      hydratedRootMessage =
        (await hydrateMessages([rootRow], uid, { hideAiSummary, includeThreadSummaries }))[0] ??
        null;
      conds.push(eq(messages.threadRootId, rootId));
    } else if (!q) conds.push(isNull(messages.threadRootId));
    if (request.query.pinnedOnly === "true") {
      conds.push(isNull(messages.deletedAt));
      const pinIds = uid
        ? (
            await db
              .select({ messageId: personalMessagePins.messageId })
              .from(personalMessagePins)
              .where(
                and(
                  eq(personalMessagePins.conversationId, request.params.id),
                  eq(personalMessagePins.userId, uid),
                ),
              )
          ).map((r) => r.messageId)
        : [];
      conds.push(
        pinIds.length > 0
          ? or(isNotNull(messages.pinnedAt), inArray(messages.id, pinIds))!
          : isNotNull(messages.pinnedAt),
      );
    }
    if (q)
      conds.push(isNull(messages.deletedAt), ilike(messages.content, `%${escapeLikePattern(q)}%`));
    const beforeCursor = parseCursor(request.query.before);
    const afterCursor = !beforeCursor ? parseCursor(request.query.after) : null;
    if (beforeCursor)
      conds.push(
        buildCursorFilter({
          conversationId: request.params.id,
          cursor: beforeCursor,
          direction: "before",
        }),
      );
    else if (afterCursor)
      conds.push(
        buildCursorFilter({
          conversationId: request.params.id,
          cursor: afterCursor,
          direction: "after",
        }),
      );
    const reqLimit = Number(request.query.limit);
    const pageLimit =
      Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(Math.floor(reqLimit), 200) : 200;
    const rawRows = await db
      .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
      .from(messages)
      .where(and(...conds))
      .orderBy(
        afterCursor ? asc(messages.createdAt) : desc(messages.createdAt),
        afterCursor ? asc(messages.id) : desc(messages.id),
      )
      .limit(pageLimit + 1);
    const hasMore = rawRows.length > pageLimit;
    const sliced = afterCursor
      ? hasMore
        ? rawRows.slice(0, pageLimit)
        : rawRows
      : (hasMore ? rawRows.slice(0, pageLimit) : rawRows).reverse();
    const hydrated = await hydrateMessages(
      sliced.map((r) => r.message),
      uid,
      { hideAiSummary, includeThreadSummaries },
    );
    const edge = afterCursor ? sliced[sliced.length - 1] : sliced[0];
    const nextCursor = hasMore && edge ? `${edge.exactCreatedAt}|${edge.message.id}` : null;
    return rootRaw
      ? { messages: hydrated, hasMore, nextCursor, rootMessage: hydratedRootMessage }
      : { messages: hydrated, hasMore, nextCursor };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages",
    async (request, reply) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(401, "Unauthorized");
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      const data = parseBody(sendMessageSchema, request.body);
      const access = evaluateConversationAccess(
        auth,
        readAccess.context,
        data.threadRootId ? "comment" : "post",
      );
      if (!access.ok) throw new HttpError(access.status, access.error);
      const refs = await validateMessageParentReferences({
        conversationId: request.params.id,
        threadRootId: data.threadRootId ?? null,
        replyToId: data.replyToId ?? null,
      });
      if (!refs.ok) throw new HttpError(refs.status, refs.error);
      const senderId = auth.kind === "user" ? auth.sub : null;
      const [inserted] = await db
        .insert(messages)
        .values({
          conversationId: request.params.id,
          senderId,
          senderName: auth.displayName,
          senderRole: auth.kind === "user" ? auth.role : "guest",
          type: data.type,
          content: data.content,
          replyToId: refs.replyToId,
          threadRootId: refs.threadRootId,
        })
        .returning();
      const [dto] = await hydrateMessages([inserted!], senderId, { includeThreadSummaries: false });
      getSocketServer()?.to(`conversation:${request.params.id}`).emit("message:new", dto!);
      if (refs.threadRootId) void emitThreadSummaryUpdate(request.params.id, refs.threadRootId);
      else void markSenderReadAndNotifyNewMessage(request.params.id, dto!);
      if (data.type === "text")
        scheduleLinkPreviewUnfurl({
          messageId: inserted!.id,
          conversationId: request.params.id,
          content: data.content,
        });
      if (
        !refs.threadRootId &&
        auth.kind === "user" &&
        auth.role !== "guest" &&
        auth.role !== "ai_agent" &&
        data.type === "text" &&
        PLUSHKIN_MENTION_RE.test(data.content)
      ) {
        void dispatchChatMentionWebhook({
          auth,
          conversation: access.conversation,
          message: inserted!,
        }).catch((err) =>
          app.log.warn({ err, conversationId: request.params.id }, "Failed chat.mention webhook"),
        );
      }
      return reply.code(201).send({ message: dto });
    },
  );

  app.patch<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Редактирование сообщений доступно только авторизованным пользователям",
      );
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const data = parseBody(editMessageSchema, request.body);
      const [existing] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, request.params.id)))
        .limit(1);
      if (!existing) throw new HttpError(404, "Сообщение не найдено");
      if (existing.deletedAt) throw new HttpError(400, "Нельзя редактировать удалённое сообщение");
      if (existing.type !== "text")
        throw new HttpError(400, "Редактировать можно только текстовые сообщения");
      if (!existing.senderId || existing.senderId !== auth.sub)
        throw new HttpError(403, "Можно редактировать только собственные сообщения");
      const writeAccess = evaluateConversationAccess(
        auth,
        readAccess.context,
        existing.threadRootId ? "comment" : "post",
      );
      if (!writeAccess.ok) throw new HttpError(writeAccess.status, writeAccess.error);
      const includeThreadSummaries =
        readAccess.conversation.type === "channel" && readAccess.conversation.commentsEnabled;
      if (existing.content === data.content)
        return {
          message: (await hydrateMessages([existing], auth.sub, { includeThreadSummaries }))[0],
        };
      const prevUrls = extractPreviewCandidateUrls(existing.content);
      const nextUrls = extractPreviewCandidateUrls(data.content);
      const urlsChanged =
        prevUrls.length !== nextUrls.length || prevUrls.some((u, i) => u !== nextUrls[i]);
      const [updated] = await db
        .update(messages)
        .set({
          content: data.content,
          editedAt: new Date(),
          ...(urlsChanged ? { linkPreviews: [] } : {}),
        })
        .where(
          and(
            eq(messages.id, existing.id),
            eq(messages.conversationId, request.params.id),
            isNull(messages.deletedAt),
          ),
        )
        .returning();
      if (!updated) throw new HttpError(404, "Сообщение не найдено");
      const [userDto] = await hydrateMessages([updated], auth.sub, { includeThreadSummaries });
      getSocketServer()
        ?.to(`conversation:${request.params.id}`)
        .emit("message:updated", userDto ? stripMessageViewerState(userDto) : userDto!);
      if (!updated.threadRootId) void emitConvUpdatedForMembers(request.params.id);
      if (urlsChanged && nextUrls.length > 0)
        scheduleLinkPreviewUnfurl({
          messageId: updated.id,
          conversationId: request.params.id,
          content: updated.content,
        });
      return { message: userDto };
    },
  );

  app.delete<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Удаление сообщений доступно только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const [existing] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, assertUuid(request.params.messageId, 404, "Сообщение не найдено")),
            eq(messages.conversationId, request.params.id),
          ),
        )
        .limit(1);
      if (!existing) throw new HttpError(404, "Сообщение не найдено");
      let canDelete = existing.senderId === auth.sub;
      if (!canDelete) {
        const mod = evaluateConversationAccess(auth, access.context, "moderate");
        if (mod.ok) {
          if (
            existing.senderId &&
            existing.senderId !== auth.sub &&
            !(await isActorOwnerOrAdmin(auth, mod.conversation, mod.memberRole)) &&
            (await findProtectedTargets(mod.conversation, [existing.senderId])).has(
              existing.senderId,
            )
          ) {
            throw new HttpError(
              403,
              "Модератор не может удалять сообщения владельца, администратора или другого модератора",
            );
          }
          canDelete = true;
        }
      }
      if (!canDelete) throw new HttpError(403, "Недостаточно прав для удаления этого сообщения");
      if (existing.deletedAt)
        return { ok: true, messageId: existing.id, deletedAt: toIso(existing.deletedAt) };
      const deletedAt = (
        await softDeleteMessages({
          conversationId: request.params.id,
          messageIds: [existing.id],
          deletedById: auth.sub,
        })
      ).deletedAt.toISOString();
      getSocketServer()
        ?.to(`conversation:${request.params.id}`)
        .emit("message:deleted", {
          conversationId: request.params.id,
          messageId: existing.id,
          deletedAt,
          threadRootId: existing.threadRootId ?? null,
        });
      if (existing.threadRootId)
        void emitThreadSummaryUpdate(request.params.id, existing.threadRootId);
      else void emitConvUpdatedForMembers(request.params.id);
      return { ok: true, messageId: existing.id, deletedAt };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages/clean",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Очистка сообщений доступна только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "moderate");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(cleanMessagesSchema, request.body ?? {});
      const ownerOrAdmin = await isActorOwnerOrAdmin(auth, access.conversation, access.memberRole);
      if (data.mode === "all" && !ownerOrAdmin)
        throw new HttpError(
          403,
          "Полная очистка истории доступна только владельцу или администратору",
        );
      if (
        data.mode === "by_user" &&
        !ownerOrAdmin &&
        data.targetUserId &&
        data.targetUserId !== auth.sub &&
        (await findProtectedTargets(access.conversation, [data.targetUserId])).has(
          data.targetUserId,
        )
      ) {
        throw new HttpError(
          403,
          "Модератор не может очищать сообщения владельца, администратора или другого модератора",
        );
      }
      const baseConds = [
        eq(messages.conversationId, request.params.id),
        isNull(messages.deletedAt),
        ne(messages.type, "system"),
      ];
      if (data.threadRootId) baseConds.push(eq(messages.threadRootId, data.threadRootId));
      else if (data.threadRootId === null || data.mode === "all")
        baseConds.push(isNull(messages.threadRootId));
      const qBase = (extra?: ReturnType<typeof inArray> | ReturnType<typeof eq>) =>
        db
          .select({ id: messages.id, senderId: messages.senderId })
          .from(messages)
          .where(extra ? and(...baseConds, extra) : and(...baseConds));
      const targetRows =
        data.mode === "selected"
          ? await qBase(inArray(messages.id, Array.from(new Set(data.messageIds ?? []))))
          : data.mode === "by_user"
            ? await qBase(eq(messages.senderId, data.targetUserId!))
                .orderBy(desc(messages.createdAt), desc(messages.id))
                .limit(500)
            : data.mode === "last_n"
              ? await qBase()
                  .orderBy(desc(messages.createdAt), desc(messages.id))
                  .limit(Math.min(Math.max(1, data.count ?? 1), 200))
              : await qBase();
      if (!ownerOrAdmin && (data.mode === "selected" || data.mode === "last_n")) {
        const others = Array.from(
          new Set(
            targetRows
              .map((r) => r.senderId)
              .filter((s): s is string => Boolean(s) && s !== auth.sub),
          ),
        );
        if (others.length > 0 && (await findProtectedTargets(access.conversation, others)).size > 0)
          throw new HttpError(
            403,
            "Модератор не может удалять сообщения владельца, администратора или другого модератора",
          );
      }
      const targetIds = targetRows.map((r) => r.id);
      if (targetIds.length === 0)
        return { ok: true, deletedCount: 0, messageIds: [], deletedAt: new Date().toISOString() };
      const result = await softDeleteMessages({
        conversationId: request.params.id,
        messageIds: targetIds,
        deletedById: auth.sub,
      });
      const deletedAt = result.deletedAt.toISOString();
      if (result.deletedIds.length > 0) {
        getSocketServer()
          ?.to(`conversation:${request.params.id}`)
          .emit("message:bulk_deleted", {
            conversationId: request.params.id,
            messageIds: result.deletedIds,
            deletedAt,
            threadRootId: data.threadRootId ?? null,
          });
        result.affectedThreadRootIds.forEach(
          (rootId) => void emitThreadSummaryUpdate(request.params.id, rootId),
        );
        void emitConvUpdatedForMembers(request.params.id);
        void recordAuditLog({
          actorId: auth.sub,
          actorName: auth.displayName,
          actorRole: auth.role,
          action: "conversation.messages_cleaned",
          targetType: "conversation",
          targetId: request.params.id,
          summary: `Очищено сообщений (${result.deletedIds.length}) в чате`,
          metadata: {
            mode: data.mode,
            deletedCount: result.deletedIds.length,
            targetUserId: data.targetUserId ?? null,
            threadRootId: data.threadRootId ?? null,
          },
          ipAddress: request.ip,
        });
      }
      return {
        ok: true,
        deletedCount: result.deletedIds.length,
        messageIds: result.deletedIds,
        deletedAt,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages/forward",
    async (request, reply) => {
      const auth = await requireAuthedUser(
        request,
        "Пересылка сообщений доступна только авторизованным пользователям",
      );
      const srcAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!srcAccess.ok) throw new HttpError(srcAccess.status, srcAccess.error);
      const data = parseBody(forwardMessagesSchema, request.body);
      if (auth.role === "guest" && !srcAccess.conversation.isExternalAllowed)
        throw new HttpError(
          403,
          "Внешним пользователям запрещено пересылать сообщения из внутренних чатов",
        );
      const targetIds = Array.from(new Set(data.targetConversationIds));
      const targetAccessMap = await assertConversationsAccessBatch(auth, targetIds, "post");
      for (const tid of targetIds) {
        const ta = targetAccessMap.get(tid)!;
        if (!ta.ok) throw new HttpError(ta.status, ta.error);
        if (auth.role === "guest" && !ta.conversation.isExternalAllowed)
          throw new HttpError(
            403,
            "Внешним пользователям запрещено пересылать сообщения во внутренние чаты",
          );
      }
      const hideAiSummary = await shouldHideAiSummary(auth, srcAccess.conversation);
      const srcMsgs = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, request.params.id),
            inArray(messages.id, Array.from(new Set(data.messageIds))),
            isNull(messages.deletedAt),
            ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
          ),
        )
        .orderBy(asc(messages.createdAt), asc(messages.id));
      if (srcMsgs.length === 0) throw new HttpError(404, "Сообщения для пересылки не найдены");
      const attsByMsg = new Map<string, Array<typeof attachments.$inferSelect>>();
      (
        await db
          .select()
          .from(attachments)
          .where(
            inArray(
              attachments.messageId,
              srcMsgs.map((m) => m.id),
            ),
          )
          .orderBy(asc(attachments.createdAt))
      ).forEach((a) => {
        (attsByMsg.get(a.messageId) ?? attsByMsg.set(a.messageId, []).get(a.messageId)!).push(a);
      });
      const srcTitle =
        srcAccess.conversation.type === "dm" ? null : srcAccess.conversation.title || null;
      const pendingMsgs: Array<{
        targetId: string;
        src: typeof messages.$inferSelect;
        nextType: typeof messages.$inferSelect.type;
      }> = [];
      for (const targetId of targetIds)
        for (const src of srcMsgs)
          pendingMsgs.push({
            targetId,
            src,
            nextType: (["poll", "system", "call_log", "ai_summary"].includes(src.type)
              ? "text"
              : src.type) as typeof messages.$inferSelect.type,
          });
      const createdPairs = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(messages)
          .values(
            pendingMsgs.map(({ targetId, src, nextType }) => ({
              conversationId: targetId,
              senderId: auth.sub,
              senderName: auth.displayName,
              senderRole: auth.role,
              type: nextType,
              content: src.content,
              forwardedFromMessageId: src.forwardedFromMessageId ?? src.id,
              forwardedFromSenderName: src.forwardedFromSenderName ?? src.senderName,
              forwardedFromChatTitle: src.forwardedFromChatTitle ?? srcTitle,
              linkPreviews: Array.isArray(src.linkPreviews) ? src.linkPreviews : [],
            })),
          )
          .returning();
        const attValues: Array<typeof attachments.$inferInsert> = [];
        const out: Array<{ targetId: string; message: typeof messages.$inferSelect }> = [];
        inserted.forEach((msg, idx) => {
          const meta = pendingMsgs[idx]!;
          out.push({ targetId: meta.targetId, message: msg });
          if (meta.nextType !== "text") {
            for (const a of attsByMsg.get(meta.src.id) ?? []) {
              attValues.push({
                messageId: msg.id,
                conversationId: meta.targetId,
                s3Key: a.s3Key,
                fileName: a.fileName,
                mimeType: a.mimeType,
                sizeBytes: a.sizeBytes,
                kind: a.kind,
                durationSec: a.durationSec,
                waveform: a.waveform,
              });
            }
          }
        });
        if (attValues.length > 0) await tx.insert(attachments).values(attValues);
        return out;
      });
      if (createdPairs.some((p) => attsByMsg.size > 0 && p.message.type !== "text"))
        invalidateGlobalStorageUsageCache();
      const hydratedAll = await hydrateMessages(
        createdPairs.map((p) => p.message),
        auth.sub,
        { includeThreadSummaries: false },
      );
      const io = getSocketServer();
      createdPairs.forEach((p, i) => {
        const dto = hydratedAll[i]!;
        io?.to(`conversation:${p.targetId}`).emit("message:new", dto);
        void markSenderReadAndNotifyNewMessage(p.targetId, dto);
      });
      return reply.code(201).send({ messages: hydratedAll });
    },
  );

  app.get<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/around/:messageId",
    async (request) => {
      const auth = await requireAnyAuth(request);
      const access = await assertConversationAccess(auth, request.params.id, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const hideAiSummary = await shouldHideAiSummary(auth, access.conversation);
      const [anchor] = await db
        .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
        .from(messages)
        .where(
          and(
            eq(messages.id, msgId),
            eq(messages.conversationId, request.params.id),
            ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
          ),
        )
        .limit(1);
      if (!anchor) throw new HttpError(404, "Сообщение не найдено");
      const anchorCursor: ParsedCursor = {
        ts: anchor.message.createdAt,
        tsIso: anchor.exactCreatedAt,
        id: anchor.message.id,
      };
      const half = 20;
      const base = [
        eq(messages.conversationId, request.params.id),
        anchor.message.threadRootId
          ? eq(messages.threadRootId, anchor.message.threadRootId)
          : isNull(messages.threadRootId),
        ...(hideAiSummary ? [ne(messages.type, "ai_summary")] : []),
      ];
      const [olderRaw, newerRaw] = await Promise.all([
        db
          .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
          .from(messages)
          .where(
            and(
              ...base,
              buildCursorFilter({
                conversationId: request.params.id,
                cursor: anchorCursor,
                direction: "before",
                resolveIdTimestamp: false,
              }),
            ),
          )
          .orderBy(desc(messages.createdAt), desc(messages.id))
          .limit(half + 1),
        db
          .select({ message: messages, exactCreatedAt: exactIsoSql(messages.createdAt) })
          .from(messages)
          .where(
            and(
              ...base,
              buildCursorFilter({
                conversationId: request.params.id,
                cursor: anchorCursor,
                direction: "after",
                resolveIdTimestamp: false,
              }),
            ),
          )
          .orderBy(asc(messages.createdAt), asc(messages.id))
          .limit(half + 1),
      ]);
      const hasMoreOlder = olderRaw.length > half;
      const hasMoreNewer = newerRaw.length > half;
      const win = [
        ...(hasMoreOlder ? olderRaw.slice(0, half) : olderRaw).reverse(),
        anchor,
        ...(hasMoreNewer ? newerRaw.slice(0, half) : newerRaw),
      ];
      const first = win[0];
      const last = win[win.length - 1];
      return {
        messages: await hydrateMessages(
          win.map((r) => r.message),
          auth.kind === "user" ? auth.sub : null,
          {
            hideAiSummary,
            includeThreadSummaries:
              access.conversation.type === "channel" && access.conversation.commentsEnabled,
          },
        ),
        anchorMessageId: anchor.message.id,
        hasMoreOlder,
        hasMoreNewer,
        olderCursor: hasMoreOlder && first ? `${first.exactCreatedAt}|${first.message.id}` : null,
        newerCursor: hasMoreNewer && last ? `${last.exactCreatedAt}|${last.message.id}` : null,
      };
    },
  );

  app.get<{
    Querystring: { q?: string; conversationId?: string; hasAttachment?: string; limit?: string };
  }>("/api/v1/messages/search", async (request) => {
    const auth = await requireAuthedUser(
      request,
      "Глобальный поиск сообщений доступен только авторизованным пользователям",
    );
    const q = request.query.q?.trim() ?? "";
    const hasAtt = request.query.hasAttachment === "true" || request.query.hasAttachment === "1";
    const convFilter = request.query.conversationId?.trim();
    if (convFilter && !isValidUuid(convFilter))
      throw new HttpError(400, "Некорректный conversationId");
    if (!q && !hasAtt) return { messages: [] };
    const reqLimit = Number(request.query.limit);
    const limit =
      Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(Math.floor(reqLimit), 100) : 30;
    const conds = [
      eq(conversationMembers.userId, auth.sub),
      isNull(messages.deletedAt),
      ne(messages.type, "ai_summary"),
    ];
    if (convFilter) conds.push(eq(messages.conversationId, convFilter));
    if (q) {
      const p = `%${escapeLikePattern(q)}%`;
      conds.push(
        or(
          ilike(messages.content, p),
          sql`EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = ${messages.id} AND a.file_name ILIKE ${p} ESCAPE '\\')`,
        )!,
      );
    }
    if (hasAtt)
      conds.push(sql`EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = ${messages.id})`);
    const rows = await db
      .select({
        message: messages,
        conversationTitle: conversations.title,
        conversationType: conversations.type,
      })
      .from(messages)
      .innerJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, messages.conversationId),
          eq(conversationMembers.userId, auth.sub),
        ),
      )
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(...conds))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit);
    const dmConvIds = Array.from(
      new Set(rows.filter((r) => r.conversationType === "dm").map((r) => r.message.conversationId)),
    );
    const dmTitles = new Map<string, string>();
    if (dmConvIds.length > 0) {
      (
        await db
          .select({
            conversationId: conversationMembers.conversationId,
            displayName: users.displayName,
          })
          .from(conversationMembers)
          .innerJoin(users, eq(conversationMembers.userId, users.id))
          .where(
            and(
              inArray(conversationMembers.conversationId, dmConvIds),
              ne(conversationMembers.userId, auth.sub),
            ),
          )
      ).forEach((p) => {
        if (!dmTitles.has(p.conversationId)) dmTitles.set(p.conversationId, p.displayName);
      });
    }
    const hydrated = await hydrateMessages(
      rows.map((r) => r.message),
      auth.sub,
      { hideAiSummary: true },
    );
    return {
      messages: hydrated.map((msg, i) => {
        const r = rows[i]!;
        const title =
          r.conversationType === "dm"
            ? dmTitles.get(msg.conversationId) || r.conversationTitle || "Личный чат"
            : r.conversationTitle ||
              (r.conversationType === "channel"
                ? "Канал"
                : r.conversationType === "group"
                  ? "Группа"
                  : "Встреча");
        return { ...msg, conversationTitle: title, conversationType: r.conversationType };
      }),
    };
  });

  app.get<{
    Params: { id: string };
    Querystring: { kind?: string; limit?: string; before?: string };
  }>("/api/v1/conversations/:id/attachments", async (request) => {
    const auth = await requireAnyAuth(request);
    const access = await assertConversationAccess(auth, request.params.id, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const rawKind = (request.query.kind ?? "media").trim().toLowerCase();
    if (!["media", "files", "links"].includes(rawKind))
      throw new HttpError(400, "kind должен быть media, files или links");
    const reqLimit = Number(request.query.limit);
    const limit =
      Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(Math.floor(reqLimit), 100) : 40;
    const beforeCursor = parseCursor(request.query.before);
    if (rawKind === "links") {
      const conds = [
        eq(messages.conversationId, request.params.id),
        isNull(messages.deletedAt),
        ne(messages.type, "ai_summary"),
        sql`${messages.content} ~* 'https?://'`,
      ];
      if (beforeCursor)
        conds.push(
          buildCursorFilter({
            conversationId: request.params.id,
            cursor: beforeCursor,
            direction: "before",
          }),
        );
      return {
        kind: "links" as const,
        items: (
          await db
            .select()
            .from(messages)
            .where(and(...conds))
            .orderBy(desc(messages.createdAt), desc(messages.id))
            .limit(limit)
        )
          .map((r) => ({
            id: r.id,
            messageId: r.id,
            urls: extractUrlsFromText(r.content),
            linkPreviews: Array.isArray(r.linkPreviews) ? r.linkPreviews : [],
            content: r.content,
            senderId: r.senderId,
            senderName: r.senderName,
            createdAt: toIso(r.createdAt),
          }))
          .filter((i) => i.urls.length > 0),
      };
    }
    const conds = [
      eq(attachments.conversationId, request.params.id),
      isNull(messages.deletedAt),
      inArray(attachments.kind, rawKind === "media" ? ["image", "video"] : ["file", "audio"]),
    ];
    if (beforeCursor) {
      const tsExpr = beforeCursor.id
        ? sql`COALESCE((SELECT m_ref.created_at FROM attachments a_ref INNER JOIN messages m_ref ON m_ref.id = a_ref.message_id WHERE a_ref.id = ${beforeCursor.id} AND a_ref.conversation_id = ${request.params.id}), ${beforeCursor.tsIso}::timestamptz)`
        : sql`${beforeCursor.tsIso}::timestamptz`;
      conds.push(
        beforeCursor.id
          ? and(
              ne(attachments.id, beforeCursor.id),
              or(
                lt(messages.createdAt, tsExpr),
                and(eq(messages.createdAt, tsExpr), lt(attachments.id, beforeCursor.id)),
              )!,
            )!
          : lt(messages.createdAt, tsExpr),
      );
    }
    const rows = await db
      .select({
        att: attachments,
        senderId: messages.senderId,
        senderName: messages.senderName,
        messageCreatedAt: messages.createdAt,
      })
      .from(attachments)
      .innerJoin(messages, eq(attachments.messageId, messages.id))
      .where(and(...conds))
      .orderBy(desc(messages.createdAt), desc(attachments.id))
      .limit(limit);
    return {
      kind: rawKind as "media" | "files",
      items: rows.map(({ att, senderId, senderName, messageCreatedAt }) => ({
        ...toAttachmentDto(att),
        senderId,
        senderName,
        createdAt: toIso(messageCreatedAt),
      })),
    };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/polls",
    async (request, reply) => {
      const convId = assertUuid(request.params.id, 404, "Чат не найден");
      const token = extractBearerToken(request.headers.authorization);
      const auth = token ? await verifyAuthToken(token) : null;
      let senderId: string | null = null;
      let senderName = "Плюшкин (ИИ)";
      let senderRole: UserTokenPayload["role"] | "ai_agent" = "ai_agent";
      if (auth) {
        if (auth.kind === "user") {
          if (auth.role === "guest")
            throw new HttpError(403, "Внешним пользователям запрещено создавать опросы");
          const access = await assertConversationAccess(auth, convId, "post");
          if (!access.ok) throw new HttpError(access.status, access.error);
          senderId = auth.sub;
          senderName = auth.displayName;
          senderRole = auth.role;
        } else if (auth.kind === "connector") {
          const reqTier = request.headers["x-lsm-requester-tier"];
          if ((Array.isArray(reqTier) ? reqTier[0] : reqTier) === "external")
            throw new HttpError(403, "Внешним гостям запрещено создавать опросы");
          if (
            auth.conversationId !== convId ||
            (!auth.capabilities.includes("chat_write") &&
              !auth.capabilities.includes("room_control"))
          )
            throw new HttpError(403, "Forbidden for this agent session");
          if (
            !(
              await db
                .select({ id: aiAgents.id })
                .from(aiAgents)
                .where(and(eq(aiAgents.id, auth.agentId), eq(aiAgents.enabled, true)))
                .limit(1)
            )[0]
          )
            throw new HttpError(401, "Agent is disabled or not found");
          if (auth.scope !== "chat_mention") {
            const [s] = await db
              .select({ status: aiAgentSessions.status, endedAt: aiAgentSessions.endedAt })
              .from(aiAgentSessions)
              .where(eq(aiAgentSessions.id, auth.sessionId))
              .limit(1);
            if (
              !s ||
              s.status === "error" ||
              (s.status === "disconnected" &&
                !(s.endedAt && Date.now() - s.endedAt.getTime() <= 5_000))
            )
              throw new HttpError(401, "Agent session is no longer active");
          }
          senderName = auth.agentName;
        } else throw new HttpError(403, "Внешним гостям запрещено создавать опросы");
      } else {
        const agent = await resolveAgentSecretAuth(request);
        if (!agent) throw new HttpError(401, "Unauthorized");
        if (
          !agent.capabilities.includes("chat_write") &&
          !agent.capabilities.includes("room_control")
        )
          throw new HttpError(403, "Agent lacks chat_write capability");
        if (
          !(
            await db
              .select({ id: conversations.id })
              .from(conversations)
              .where(eq(conversations.id, convId))
              .limit(1)
          )[0]
        )
          throw new HttpError(404, "Чат не найден");
        senderName = agent.displayName;
      }
      const data = parseBody(createPollSchema, request.body ?? {});
      const inserted = await db.transaction(async (tx) => {
        const [cp] = await tx
          .insert(polls)
          .values({
            conversationId: convId,
            createdById: senderId,
            question: data.question,
            allowMultiple: data.allowMultiple,
            isAnonymous: data.isAnonymous,
          })
          .returning();
        await tx
          .insert(pollOptions)
          .values(data.options.map((text, idx) => ({ pollId: cp!.id, position: idx, text })));
        return (
          await tx
            .insert(messages)
            .values({
              conversationId: convId,
              senderId,
              senderName,
              senderRole,
              type: "poll",
              content: data.question,
              pollId: cp!.id,
            })
            .returning()
        )[0]!;
      });
      const [dto] = await hydrateMessages([inserted], senderId, { includeThreadSummaries: false });
      getSocketServer()?.to(`conversation:${convId}`).emit("message:new", dto!);
      void markSenderReadAndNotifyNewMessage(convId, dto!);
      return reply.code(201).send({ message: dto, poll: dto!.poll ?? null });
    },
  );

  app.post<{ Params: { pollId: string } }>("/api/v1/polls/:pollId/vote", async (request) => {
    const auth = await requireAuthedUser(
      request,
      "Голосование доступно только авторизованным пользователям",
    );
    const pollId = assertUuid(request.params.pollId, 404, "Опрос не найден");
    const data = parseBody(votePollSchema, request.body ?? {});
    const [poll] = await db.select().from(polls).where(eq(polls.id, pollId)).limit(1);
    if (!poll) throw new HttpError(404, "Опрос не найден");
    if (poll.closedAt) throw new HttpError(400, "Опрос уже закрыт");
    const [pollMsg] = await db
      .select({ id: messages.id, deletedAt: messages.deletedAt })
      .from(messages)
      .where(eq(messages.pollId, poll.id))
      .limit(1);
    if (!pollMsg || pollMsg.deletedAt) throw new HttpError(404, "Опрос не найден или удалён");
    const access = await assertConversationAccess(auth, poll.conversationId, "react");
    if (!access.ok) throw new HttpError(access.status, access.error);
    const uniqueOpts = Array.from(new Set(data.optionIds));
    if (!poll.allowMultiple && uniqueOpts.length > 1)
      throw new HttpError(400, "В этом опросе можно выбрать только один вариант");
    if (
      uniqueOpts.length > 0 &&
      (
        await db
          .select({ id: pollOptions.id })
          .from(pollOptions)
          .where(and(eq(pollOptions.pollId, poll.id), inArray(pollOptions.id, uniqueOpts)))
      ).length !== uniqueOpts.length
    ) {
      throw new HttpError(400, "Указан несуществующий вариант ответа");
    }
    await db.transaction(async (tx) => {
      if (!poll.allowMultiple || data.mode === "replace" || uniqueOpts.length === 0) {
        await tx
          .delete(pollVotes)
          .where(and(eq(pollVotes.pollId, poll.id), eq(pollVotes.userId, auth.sub)));
        if (uniqueOpts.length > 0)
          await tx
            .insert(pollVotes)
            .values(uniqueOpts.map((optionId) => ({ pollId: poll.id, optionId, userId: auth.sub })))
            .onConflictDoNothing();
        return;
      }
      const existing = await tx
        .select({ id: pollVotes.id, optionId: pollVotes.optionId })
        .from(pollVotes)
        .where(
          and(
            eq(pollVotes.pollId, poll.id),
            eq(pollVotes.userId, auth.sub),
            inArray(pollVotes.optionId, uniqueOpts),
          ),
        );
      const exSet = new Set(existing.map((v) => v.optionId));
      const toAdd = uniqueOpts.filter((id) => !exSet.has(id));
      if (existing.length > 0)
        await tx.delete(pollVotes).where(
          inArray(
            pollVotes.id,
            existing.map((v) => v.id),
          ),
        );
      if (toAdd.length > 0)
        await tx
          .insert(pollVotes)
          .values(toAdd.map((optionId) => ({ pollId: poll.id, optionId, userId: auth.sub })))
          .onConflictDoNothing();
    });
    const userPoll = (await buildPollsMap([poll.id], auth.sub)).get(poll.id) ?? null;
    const broadcastPoll = userPoll ? stripPollViewerState(userPoll) : null;
    if (broadcastPoll)
      getSocketServer()
        ?.to(`conversation:${poll.conversationId}`)
        .emit("poll:updated", { conversationId: poll.conversationId, poll: broadcastPoll });
    return { poll: userPoll };
  });

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/reactions",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Реакции доступны только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "react");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const { emoji } = parseBody(toggleReactionSchema, request.body);
      const msgId = assertUuid(request.params.messageId, 404, "Сообщение не найдено");
      const [msg] = await db
        .select({ id: messages.id, deletedAt: messages.deletedAt })
        .from(messages)
        .where(and(eq(messages.id, msgId), eq(messages.conversationId, request.params.id)))
        .limit(1);
      if (!msg) throw new HttpError(404, "Сообщение не найдено");
      if (msg.deletedAt)
        throw new HttpError(400, "Нельзя оставлять реакции на удалённое сообщение");
      const [ex] = await db
        .select({ id: reactions.id })
        .from(reactions)
        .where(
          and(
            eq(reactions.messageId, msg.id),
            eq(reactions.userId, auth.sub),
            eq(reactions.emoji, emoji),
          ),
        )
        .limit(1);
      if (ex) await db.delete(reactions).where(eq(reactions.id, ex.id));
      else
        await db
          .insert(reactions)
          .values({ messageId: msg.id, userId: auth.sub, emoji })
          .onConflictDoNothing();
      const summary = await buildReactionsSummary(msg.id, auth.sub);
      getSocketServer()
        ?.to(`conversation:${request.params.id}`)
        .emit("message:reaction", {
          conversationId: request.params.id,
          messageId: msg.id,
          reactions: summary.map((r) => ({ ...r, reactedByMe: false })),
        });
      return { messageId: msg.id, reactions: summary };
    },
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/v1/conversations/:id/messages/:messageId/pin",
    async (request) => {
      const auth = await requireAuthedUser(
        request,
        "Закрепление сообщений доступно только авторизованным пользователям",
      );
      const data = parseBody(pinMessageSchema, request.body ?? {});
      const scope: PinScope = data.scope;
      const readAccess = await assertConversationAccess(auth, request.params.id, "read");
      if (!readAccess.ok) throw new HttpError(readAccess.status, readAccess.error);
      let access =
        scope === "self"
          ? readAccess
          : evaluateConversationAccess(auth, readAccess.context, "post");
      if (!access.ok && scope === "all") {
        const mod = evaluateConversationAccess(auth, readAccess.context, "moderate");
        if (mod.ok) access = mod;
      }
      if (!access.ok) throw new HttpError(access.status, access.error);
      const [msg] = await db
        .select({ id: messages.id, pinnedAt: messages.pinnedAt, deletedAt: messages.deletedAt })
        .from(messages)
        .where(
          and(
            eq(messages.id, assertUuid(request.params.messageId, 404, "Сообщение не найдено")),
            eq(messages.conversationId, request.params.id),
          ),
        )
        .limit(1);
      if (!msg) throw new HttpError(404, "Сообщение не найдено");
      if (msg.deletedAt) throw new HttpError(400, "Нельзя закреплять удалённое сообщение");
      if (scope === "self") {
        const [exPin] = await db
          .select({ id: personalMessagePins.id })
          .from(personalMessagePins)
          .where(
            and(
              eq(personalMessagePins.messageId, msg.id),
              eq(personalMessagePins.userId, auth.sub),
            ),
          )
          .limit(1);
        const shouldPin = data.pinned !== undefined ? data.pinned : !exPin;
        let personalPinnedAt: string | null = null;
        if (shouldPin) {
          const now = new Date();
          if (exPin)
            await db
              .update(personalMessagePins)
              .set({ pinnedAt: now })
              .where(eq(personalMessagePins.id, exPin.id));
          else
            await db
              .insert(personalMessagePins)
              .values({
                conversationId: request.params.id,
                messageId: msg.id,
                userId: auth.sub,
                pinnedAt: now,
              })
              .onConflictDoUpdate({
                target: [personalMessagePins.messageId, personalMessagePins.userId],
                set: { pinnedAt: now },
              });
          personalPinnedAt = now.toISOString();
        } else if (exPin)
          await db.delete(personalMessagePins).where(eq(personalMessagePins.id, exPin.id));
        getSocketServer()?.to(`user:${auth.sub}`).emit("message:pinned", {
          conversationId: request.params.id,
          messageId: msg.id,
          pinnedAt: personalPinnedAt,
          scope: "self",
        });
        return {
          messageId: msg.id,
          scope: "self" as PinScope,
          pinnedAt: toIsoOrNull(msg.pinnedAt),
          personalPinnedAt,
        };
      }
      const nextPinnedAt = (data.pinned !== undefined ? data.pinned : msg.pinnedAt === null)
        ? new Date()
        : null;
      await db.update(messages).set({ pinnedAt: nextPinnedAt }).where(eq(messages.id, msg.id));
      const [exPin] = await db
        .select({ pinnedAt: personalMessagePins.pinnedAt })
        .from(personalMessagePins)
        .where(
          and(eq(personalMessagePins.messageId, msg.id), eq(personalMessagePins.userId, auth.sub)),
        )
        .limit(1);
      const pinnedAt = toIsoOrNull(nextPinnedAt);
      getSocketServer()?.to(`conversation:${request.params.id}`).emit("message:pinned", {
        conversationId: request.params.id,
        messageId: msg.id,
        pinnedAt,
        scope: "all",
      });
      return {
        messageId: msg.id,
        scope: "all" as PinScope,
        pinnedAt,
        personalPinnedAt: toIsoOrNull(exPin?.pinnedAt),
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/scheduled-messages",
    async (request) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind !== "user") return { scheduledMessages: [] };
      const access = await assertConversationAccess(auth, request.params.id, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);
      return {
        scheduledMessages: (
          await db
            .select()
            .from(scheduledMessages)
            .where(
              and(
                eq(scheduledMessages.conversationId, request.params.id),
                eq(scheduledMessages.senderId, auth.sub),
                eq(scheduledMessages.status, "pending"),
              ),
            )
            .orderBy(asc(scheduledMessages.scheduledFor))
            .limit(100)
        ).map(toScheduledMessageDto),
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/scheduled-messages",
    async (request, reply) => {
      const auth = await requireAuthedUser(
        request,
        "Отложенные сообщения доступны только авторизованным пользователям",
      );
      const access = await assertConversationAccess(auth, request.params.id, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(createScheduledMessageSchema, request.body);
      const scheduledFor = parseFutureScheduleDate(data.scheduledFor);
      const parent = data.replyToId
        ? (
            await db
              .select({ id: messages.id })
              .from(messages)
              .where(
                and(
                  eq(messages.id, data.replyToId),
                  eq(messages.conversationId, request.params.id),
                ),
              )
              .limit(1)
          )[0]
        : null;
      const [inserted] = await db
        .insert(scheduledMessages)
        .values({
          conversationId: request.params.id,
          senderId: auth.sub,
          senderName: auth.displayName,
          senderRole: auth.role,
          type: data.type,
          content: data.content,
          replyToId: parent?.id ?? null,
          scheduledFor,
          status: "pending",
        })
        .returning();
      nudgeScheduler(inserted!.scheduledFor);
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("scheduled:updated", { conversationId: request.params.id });
      return reply.code(201).send({ scheduledMessage: toScheduledMessageDto(inserted!) });
    },
  );

  app.patch<{ Params: { id: string; scheduledId: string } }>(
    "/api/v1/conversations/:id/scheduled-messages/:scheduledId",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Отложенное сообщение не найдено");
      const scheduledId = assertUuid(
        request.params.scheduledId,
        404,
        "Отложенное сообщение не найдено",
      );
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const data = parseBody(updateScheduledMessageSchema, request.body);
      const existing = await findPendingScheduledOrThrow(convId, scheduledId, auth.sub);
      const nextDate =
        data.scheduledFor !== undefined ? parseFutureScheduleDate(data.scheduledFor) : undefined;
      const [updated] = await db
        .update(scheduledMessages)
        .set({
          ...(data.content !== undefined ? { content: data.content } : {}),
          ...(nextDate ? { scheduledFor: nextDate } : {}),
        })
        .where(eq(scheduledMessages.id, existing.id))
        .returning();
      if (nextDate && updated) nudgeScheduler(updated.scheduledFor);
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("scheduled:updated", { conversationId: convId });
      return { scheduledMessage: toScheduledMessageDto(updated!) };
    },
  );

  app.post<{ Params: { id: string; scheduledId: string } }>(
    "/api/v1/conversations/:id/scheduled-messages/:scheduledId/send-now",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Отложенное сообщение не найдено");
      const scheduledId = assertUuid(
        request.params.scheduledId,
        404,
        "Отложенное сообщение не найдено",
      );
      const access = await assertConversationAccess(auth, convId, "post");
      if (!access.ok) throw new HttpError(access.status, access.error);
      const existing = await findPendingScheduledOrThrow(convId, scheduledId, auth.sub);
      const message = await dispatchScheduledMessageById(existing.id);
      if (!message) throw new HttpError(409, "Сообщение уже было отправлено");
      return { message };
    },
  );

  app.delete<{ Params: { id: string; scheduledId: string } }>(
    "/api/v1/conversations/:id/scheduled-messages/:scheduledId",
    async (request) => {
      const auth = await requireUser(request);
      const convId = assertUuid(request.params.id, 404, "Отложенное сообщение не найдено");
      const scheduledId = assertUuid(
        request.params.scheduledId,
        404,
        "Отложенное сообщение не найдено",
      );
      const [deleted] = await db
        .update(scheduledMessages)
        .set({ status: "cancelled" })
        .where(
          and(
            eq(scheduledMessages.id, scheduledId),
            eq(scheduledMessages.conversationId, convId),
            eq(scheduledMessages.senderId, auth.sub),
            eq(scheduledMessages.status, "pending"),
          ),
        )
        .returning({ id: scheduledMessages.id });
      if (!deleted) throw new HttpError(404, "Отложенное сообщение не найдено");
      getSocketServer()
        ?.to(`user:${auth.sub}`)
        .emit("scheduled:updated", { conversationId: convId });
      return { ok: true, id: deleted.id };
    },
  );
}
