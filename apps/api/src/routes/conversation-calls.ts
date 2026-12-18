import {
  type ConversationCallHistoryItemDTO,
  type ConversationCallsResponseDTO,
  EMPTY_MEETING_ARTIFACT_SUMMARY,
} from "@lsm/shared";
import { and, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  conversations,
  meetingParticipants,
  messages,
  users,
} from "../db/schema.js";
import { assertUuid, HttpError, requireUser } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import {
  loadMeetingArtifactsSummaryBatch,
  maskArtifactSummaryForViewer,
  resolveConversationCallOutcome,
} from "../services/meeting-artifacts-meta.js";
import { callWithVideoMap, evaluateArtifactAccess } from "../services/meeting-ops.js";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseBeforeCursor(raw: unknown): { tsIso: string; id: string | null } | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new HttpError(400, "Некорректный курсор before");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split("|");
  if (parts.length > 2) {
    throw new HttpError(400, "Некорректный курсор before");
  }
  const [isoPart, idPart] = parts;
  const date = new Date(isoPart ?? "");
  if (!Number.isFinite(date.getTime())) {
    throw new HttpError(400, "Некорректный курсор before");
  }
  const tsIso = date.toISOString();
  if (idPart !== undefined) {
    if (!UUID_RE.test(idPart)) throw new HttpError(400, "Некорректный идентификатор в курсоре");
    return { tsIso, id: idPart };
  }
  return { tsIso, id: null };
}

function buildCursorCondition(cursor: { tsIso: string; id: string | null }) {
  // Resolve exact PostgreSQL microsecond timestamp of cursor.id within the 1ms ISO-truncation window
  // so millisecond truncation never skips rows while eliminating any cross-session timestamp oracle.
  const tsExpr = cursor.id
    ? sql`COALESCE((SELECT ref.created_at FROM call_sessions ref WHERE ref.id = ${cursor.id} AND ref.created_at >= ${cursor.tsIso}::timestamptz AND ref.created_at < (${cursor.tsIso}::timestamptz + interval '1 millisecond')), ${cursor.tsIso}::timestamptz)`
    : sql`${cursor.tsIso}::timestamptz`;
  if (!cursor.id) return lt(callSessions.createdAt, tsExpr);
  return and(
    ne(callSessions.id, cursor.id),
    or(
      lt(callSessions.createdAt, tsExpr),
      and(eq(callSessions.createdAt, tsExpr), lt(callSessions.id, cursor.id)),
    )!,
  )!;
}

export async function registerConversationCallsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { id: string };
    Querystring: { limit?: string; before?: string };
  }>("/api/v1/conversations/:id/calls", async (request): Promise<ConversationCallsResponseDTO> => {
    const auth = await requireUser(request);
    const convId = assertUuid(request.params.id, 404, "Чат не найден");
    const access = await assertConversationAccess(auth, convId, "read");
    if (!access.ok) throw new HttpError(access.status, access.error);

    const rawLimit = Number(request.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(rawLimit)))
        : DEFAULT_LIMIT;
    const cursor = parseBeforeCursor(request.query.before);
    const isGuest = auth.role === "guest";

    const [conv] = await db
      .select({ id: conversations.id, type: conversations.type, title: conversations.title })
      .from(conversations)
      .where(eq(conversations.id, convId))
      .limit(1);
    if (!conv) throw new HttpError(404, "Чат не найден");

    const members = await db
      .select({
        userId: conversationMembers.userId,
        displayName: users.displayName,
      })
      .from(conversationMembers)
      .innerJoin(users, eq(conversationMembers.userId, users.id))
      .where(eq(conversationMembers.conversationId, convId));
    const memberIdSet = new Set(members.map((m) => m.userId));

    const directConds = [
      eq(callSessions.conversationId, convId),
      eq(callSessions.kind, "direct_call"),
    ];
    if (cursor) directConds.push(buildCursorCondition(cursor)!);

    const createdAtUsExpr = sql<string>`to_char(${callSessions.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

    const directRows = await db
      .select({ row: callSessions, createdAtUs: createdAtUsExpr })
      .from(callSessions)
      .where(and(...directConds))
      .orderBy(desc(callSessions.createdAt), desc(callSessions.id))
      .limit(limit + 1);

    let oneOnOneMeetingRows: Array<{
      row: typeof callSessions.$inferSelect;
      createdAtUs: string;
    }> = [];
    if (!isGuest && conv.type === "dm" && members.length === 2) {
      const userA = members[0]!.userId;
      const userB = members[1]!.userId;
      const now = new Date();
      const userASessions = db
        .select({ callSessionId: meetingParticipants.callSessionId })
        .from(meetingParticipants)
        .where(eq(meetingParticipants.userId, userA));
      const pairSessionSubquery = db
        .select({ callSessionId: meetingParticipants.callSessionId })
        .from(meetingParticipants)
        .where(inArray(meetingParticipants.callSessionId, userASessions))
        .groupBy(meetingParticipants.callSessionId)
        .having(
          sql`count(distinct ${meetingParticipants.userId}) = 2 AND count(distinct case when ${meetingParticipants.userId} in (${userA}, ${userB}) then ${meetingParticipants.userId} end) = 2`,
        );

      const mConds = [
        eq(callSessions.kind, "meeting"),
        isNull(callSessions.recurrence),
        inArray(callSessions.id, pairSessionSubquery),
        sql`jsonb_array_length(coalesce(${callSessions.externalAttendeeEmails}, '[]'::jsonb)) = 0`,
        sql`jsonb_array_length(coalesce(${callSessions.optionalExternalAttendeeEmails}, '[]'::jsonb)) = 0`,
        or(isNull(callSessions.createdById), inArray(callSessions.createdById, [userA, userB]))!,
        // Exclude future scheduled 1-1 meetings from past call history
        or(
          eq(callSessions.status, "ended"),
          isNull(callSessions.scheduledAt),
          lte(callSessions.scheduledAt, now),
        )!,
      ];
      if (cursor) mConds.push(buildCursorCondition(cursor)!);

      oneOnOneMeetingRows = await db
        .select({ row: callSessions, createdAtUs: createdAtUsExpr })
        .from(callSessions)
        .where(and(...mConds))
        .orderBy(desc(callSessions.createdAt), desc(callSessions.id))
        .limit(limit + 1);
    }

    const merged = [...directRows, ...oneOnOneMeetingRows].sort((a, b) => {
      if (a.createdAtUs !== b.createdAtUs) return a.createdAtUs < b.createdAtUs ? 1 : -1;
      return a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0;
    });
    const hasMore = merged.length > limit;
    const pageRows = merged.slice(0, limit).map((entry) => entry.row);
    if (pageRows.length === 0) return { calls: [], hasMore: false };

    const sessionIds = pageRows.map((r) => r.id);
    const callerIds = Array.from(
      new Set(pageRows.map((r) => r.createdById).filter((x): x is string => Boolean(x))),
    );
    const earliestAt = pageRows[pageRows.length - 1]!.createdAt;
    const latestRefMs = pageRows.reduce(
      (max, r) => Math.max(max, (r.endedAt ?? r.createdAt).getTime()),
      pageRows[0]!.createdAt.getTime(),
    );

    const [artifactMap, partRows, callerRows, callLogs] = await Promise.all([
      isGuest ? Promise.resolve(new Map()) : loadMeetingArtifactsSummaryBatch(pageRows),
      db
        .select({
          callSessionId: meetingParticipants.callSessionId,
          userId: meetingParticipants.userId,
        })
        .from(meetingParticipants)
        .where(inArray(meetingParticipants.callSessionId, sessionIds)),
      callerIds.length > 0
        ? db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, callerIds))
        : Promise.resolve([]),
      db
        .select({ id: messages.id, content: messages.content, createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, convId),
            eq(messages.type, "call_log"),
            isNull(messages.deletedAt),
            gte(messages.createdAt, new Date(earliestAt.getTime() - 5_000)),
            lte(messages.createdAt, new Date(latestRefMs + 60_000)),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(200),
    ]);

    const partIdsBySession = new Map<string, Set<string>>();
    for (const p of partRows) {
      let set = partIdsBySession.get(p.callSessionId);
      if (!set) {
        set = new Set<string>();
        partIdsBySession.set(p.callSessionId, set);
      }
      set.add(p.userId);
    }
    const callerMap = new Map(callerRows.map((u) => [u.id, u.displayName]));
    const peerMember = members.find((m) => m.userId !== auth.sub);
    const consumedLogIds = new Set<string>();

    const nowMs = Date.now();
    const calls: ConversationCallHistoryItemDTO[] = pageRows.map((row) => {
      const refTime = (row.endedAt ?? row.createdAt).getTime();
      let matchedLog: (typeof callLogs)[number] | undefined;
      if (row.kind === "direct_call") {
        let bestDelta = 15_001;
        for (const l of callLogs) {
          if (consumedLogIds.has(l.id)) continue;
          const delta = Math.abs(l.createdAt.getTime() - refTime);
          if (delta < bestDelta) {
            bestDelta = delta;
            matchedLog = l;
          }
        }
        if (matchedLog) consumedLogIds.add(matchedLog.id);
      }

      const durationOrigin =
        row.kind === "meeting" && row.scheduledAt ? row.scheduledAt : row.createdAt;
      const durationSec =
        row.endedAt && row.endedAt.getTime() >= durationOrigin.getTime()
          ? Math.round((row.endedAt.getTime() - durationOrigin.getTime()) / 1000)
          : null;
      const participantUserIds = partIdsBySession.get(row.id) ?? new Set<string>();
      let artifactSummary = EMPTY_MEETING_ARTIFACT_SUMMARY;
      if (!isGuest) {
        const rawArt = artifactMap.get(row.id) ?? EMPTY_MEETING_ARTIFACT_SUMMARY;
        const recAccessIds = Array.isArray(row.recordingAccessUserIds)
          ? row.recordingAccessUserIds
          : [];
        const trAccessIds = Array.isArray(row.transcriptAccessUserIds)
          ? row.transcriptAccessUserIds
          : [];
        const convMemberIds = row.conversationId === convId ? memberIdSet : new Set<string>();
        artifactSummary = maskArtifactSummaryForViewer(rawArt, {
          canAccessRecordings: evaluateArtifactAccess({
            viewer: auth,
            meeting: row,
            policy: row.recordingAccess,
            selectedUserIds: recAccessIds,
            participantUserIds,
            conversationMemberIds: convMemberIds,
          }),
          canAccessTranscript: evaluateArtifactAccess({
            viewer: auth,
            meeting: row,
            policy: row.transcriptAccess,
            selectedUserIds: trAccessIds,
            participantUserIds,
            conversationMemberIds: convMemberIds,
          }),
        });
      }
      const outcome = resolveConversationCallOutcome({
        status: row.status,
        kind: row.kind,
        scheduledAt: row.scheduledAt,
        durationMinutes: row.durationMinutes,
        nowMs,
        hasArtifacts: artifactSummary.hasArtifacts,
        participantCount: participantUserIds.size || 1,
        callLogText: matchedLog?.content ?? null,
        durationSec,
      });
      const direction = row.createdById === auth.sub ? "outgoing" : "incoming";
      const title =
        row.kind === "meeting"
          ? row.title
          : conv.type === "dm" && peerMember?.displayName
            ? `Звонок · ${peerMember.displayName}`
            : conv.title?.trim() || row.title;

      return {
        id: row.id,
        callKind: row.kind,
        conversationId: row.conversationId,
        title,
        status: row.status,
        outcome,
        direction,
        callerId: row.createdById,
        callerName: row.createdById ? (callerMap.get(row.createdById) ?? null) : null,
        withVideo: callWithVideoMap.get(row.id) ?? true,
        createdAt: toIso(row.createdAt),
        endedAt: toIsoOrNull(row.endedAt),
        durationSec: outcome === "completed" || outcome === "active" ? durationSec : null,
        scheduledAt: toIsoOrNull(row.scheduledAt),
        artifactSummary,
      };
    });

    return { calls, hasMore };
  });
}
