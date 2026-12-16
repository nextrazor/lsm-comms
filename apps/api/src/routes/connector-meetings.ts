import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  conversations,
  meetingAiInsights,
  meetingParticipants,
  meetingTranscriptSegments,
  messages,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { assertUuid, HttpError, requireConnectorSession } from "../lib/http.js";
import { toInsightsDto, toIso, toIsoOrNull } from "../lib/serializers.js";
import type { UserTokenPayload } from "../services/auth.js";
import { verifyRequesterTierFromDb } from "../services/meeting-security.js";
import { extractHeaderRequester } from "./connector-helpers.js";
import { canUserAccessMeetingArtifact, canUserViewMeeting } from "./meetings.js";

const MEETING_QUERY_STOP_WORDS = new Set([
  "встреча",
  "встречи",
  "встрече",
  "встречу",
  "встреч",
  "созвон",
  "созвона",
  "созвоне",
  "последняя",
  "последней",
  "последние",
  "последних",
  "недавняя",
  "недавней",
  "итоги",
  "итогах",
  "результат",
  "результаты",
  "результатах",
  "саммари",
  "резюме",
  "по",
  "про",
  "об",
  "на",
  "за",
  "от",
]);

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").trim();
}

function tokenizeQuery(raw: string): string[] {
  const all = normalizeText(raw)
    .split(/[^a-zа-я0-9_-]+/u)
    .filter((t) => t.length >= 2);
  const specific = all.filter((t) => !MEETING_QUERY_STOP_WORDS.has(t));
  return specific.length > 0 ? specific : all;
}

function isFuzzyTokenMatch(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true;
  if (token.length >= 5) {
    const stem = token.slice(0, Math.min(token.length - 1, 6));
    if (haystack.includes(stem)) return true;
  }
  if (token.length >= 4) {
    const words = haystack.split(/[^a-zа-я0-9_-]+/u).filter((w) => w.length >= 4);
    for (const w of words) {
      if (Math.abs(w.length - token.length) > 1) continue;
      let diffs = 0;
      const len = Math.min(w.length, token.length);
      for (let i = 0; i < len; i += 1) {
        if (w[i] !== token[i]) diffs += 1;
        if (diffs > 2) break;
      }
      // Allow single transposition / typo in words of length >= 5
      if (diffs <= 2 && token.length >= 5 && w[0] === token[0]) return true;
    }
  }
  return false;
}

export function scoreMeetingMatch(
  title: string,
  description: string | null | undefined,
  query: string,
): number {
  const qNorm = normalizeText(query);
  if (!qNorm) return 1;
  const hay = normalizeText(`${title} ${description ?? ""}`);
  if (hay.includes(qNorm)) return 100;
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return 1;
  let score = 0;
  for (const tok of tokens) {
    if (normalizeText(title).includes(tok)) score += 20;
    else if (hay.includes(tok)) score += 12;
    else if (isFuzzyTokenMatch(hay, tok)) score += 6;
  }
  return score;
}

async function verifyEmployeeHeaders(
  request: FastifyRequest,
  errorMsg: string,
): Promise<{
  userId: string;
  role: NonNullable<UserTokenPayload["role"]>;
  displayName: string;
} | null> {
  const meta = extractHeaderRequester(request);
  if (!meta.requesterUserId && !meta.requesterIdentity && !meta.requesterTier) return null;
  const actor = await verifyRequesterTierFromDb({ id: "", createdById: null }, meta);
  if (actor.tier === "external" || !actor.userId || !actor.userRole || actor.userRole === "guest")
    throw new HttpError(403, errorMsg);
  return { userId: actor.userId, role: actor.userRole, displayName: actor.displayName };
}

async function collectAllowedMeetingIdsForUsers(
  userIds: string[],
  out: Set<string>,
): Promise<void> {
  if (userIds.length === 0) return;
  const [mp, cm, convMems] = await Promise.all([
    db
      .select({ callSessionId: meetingParticipants.callSessionId })
      .from(meetingParticipants)
      .where(inArray(meetingParticipants.userId, userIds)),
    db
      .select({ id: callSessions.id })
      .from(callSessions)
      .where(and(eq(callSessions.kind, "meeting"), inArray(callSessions.createdById, userIds))),
    db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(and(inArray(conversationMembers.userId, userIds), eq(conversations.type, "meeting"))),
  ]);
  for (const m of mp) out.add(m.callSessionId);
  for (const c of cm) out.add(c.id);
  if (convMems.length > 0) {
    const convIds = Array.from(new Set(convMems.map((c) => c.conversationId)));
    const byConv = await db
      .select({ id: callSessions.id })
      .from(callSessions)
      .where(and(eq(callSessions.kind, "meeting"), inArray(callSessions.conversationId, convIds)));
    for (const c of byConv) out.add(c.id);
  }
}

export function registerConnectorMeetingRoutes(
  app: FastifyInstance,
  deps: {
    collectSourceMeetingUsers: (
      source: { id: string; kind: string; conversationId: string; createdById: string | null },
      out: Set<string>,
    ) => Promise<void>;
  },
): void {
  app.get<{
    Querystring: { q?: string; status?: string; limit?: string };
  }>("/api/v1/connector/comms/meetings", async (request) => {
    const { auth, session } = await requireConnectorSession(request, { allowChatMention: true });
    const verifiedReq = await verifyEmployeeHeaders(
      request,
      "Внешним участникам недоступен список корпоративных встреч",
    );
    const allowedUserIds = new Set<string>();
    const allowedMeetingIds = new Set<string>();
    if (auth.scope === "chat_mention") {
      if (verifiedReq) allowedUserIds.add(verifiedReq.userId);
      else {
        const members = await db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(eq(conversationMembers.conversationId, auth.conversationId));
        for (const m of members) allowedUserIds.add(m.userId);
      }
    } else {
      if (!session) throw new HttpError(404, "Session not found");
      const [src] = await db
        .select({
          id: callSessions.id,
          kind: callSessions.kind,
          conversationId: callSessions.conversationId,
          createdById: callSessions.createdById,
        })
        .from(callSessions)
        .where(eq(callSessions.id, session.callSessionId))
        .limit(1);
      if (src) {
        allowedMeetingIds.add(src.id);
        await deps.collectSourceMeetingUsers(src, allowedUserIds);
      }
    }
    await collectAllowedMeetingIdsForUsers(Array.from(allowedUserIds), allowedMeetingIds);
    if (allowedMeetingIds.size === 0) return { meetings: [] };

    const rawStatus = (request.query.status ?? "all").trim().toLowerCase();
    const statusFilter =
      rawStatus === "upcoming" || rawStatus === "ended" || rawStatus === "active"
        ? rawStatus
        : "all";
    const query = (request.query.q ?? "").trim();
    const limit = Math.min(50, Math.max(1, Number(request.query.limit ?? 25) || 25));

    const whereConds = [
      eq(callSessions.kind, "meeting"),
      inArray(callSessions.id, Array.from(allowedMeetingIds)),
    ];
    if (statusFilter === "active") {
      whereConds.push(eq(callSessions.status, "active"));
    } else if (statusFilter === "ended") {
      whereConds.push(eq(callSessions.status, "ended"));
    } else if (statusFilter === "upcoming") {
      whereConds.push(
        or(
          eq(callSessions.status, "active"),
          gte(callSessions.scheduledAt, new Date(Date.now() - 3_600_000)),
        )!,
      );
    }

    const candidates = await db
      .select({
        id: callSessions.id,
        conversationId: callSessions.conversationId,
        createdById: callSessions.createdById,
        title: callSessions.title,
        description: callSessions.description,
        inviteSlug: callSessions.inviteSlug,
        status: callSessions.status,
        allowExternalGuests: callSessions.allowExternalGuests,
        recordingAccess: callSessions.recordingAccess,
        recordingAccessUserIds: callSessions.recordingAccessUserIds,
        transcriptAccess: callSessions.transcriptAccess,
        transcriptAccessUserIds: callSessions.transcriptAccessUserIds,
        scheduledAt: callSessions.scheduledAt,
        endedAt: callSessions.endedAt,
        durationMinutes: callSessions.durationMinutes,
        createdAt: callSessions.createdAt,
      })
      .from(callSessions)
      .where(and(...whereConds))
      .orderBy(
        desc(
          sql`COALESCE(${callSessions.endedAt}, ${callSessions.scheduledAt}, ${callSessions.createdAt})`,
        ),
      )
      .limit(120);

    const scored = query
      ? candidates
          .map((m) => ({ m, score: scoreMeetingMatch(m.title, m.description, query) }))
          .filter((x) => x.score > 0)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            const ta = (a.m.endedAt ?? a.m.scheduledAt ?? a.m.createdAt).getTime();
            const tb = (b.m.endedAt ?? b.m.scheduledAt ?? b.m.createdAt).getTime();
            return tb - ta;
          })
          .map((x) => x.m)
      : candidates;

    const sliced = scored.slice(0, limit);
    if (sliced.length === 0) return { meetings: [] };

    const ids = sliced.map((m) => m.id);
    const [insightRows, transcriptCounts] = await Promise.all([
      db
        .select({
          callSessionId: meetingAiInsights.callSessionId,
          summary: meetingAiInsights.summary,
          decisions: meetingAiInsights.decisions,
          actionItems: meetingAiInsights.actionItems,
          openQuestions: meetingAiInsights.openQuestions,
        })
        .from(meetingAiInsights)
        .where(inArray(meetingAiInsights.callSessionId, ids)),
      db
        .select({
          callSessionId: meetingTranscriptSegments.callSessionId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(meetingTranscriptSegments)
        .where(
          and(
            inArray(meetingTranscriptSegments.callSessionId, ids),
            eq(meetingTranscriptSegments.isFinal, true),
          ),
        )
        .groupBy(meetingTranscriptSegments.callSessionId),
    ]);

    const insightsMap = new Map(insightRows.map((r) => [r.callSessionId, r]));
    const trCountMap = new Map(transcriptCounts.map((r) => [r.callSessionId, r.cnt]));
    const viewer: UserTokenPayload | null = verifiedReq
      ? {
          kind: "user",
          sub: verifiedReq.userId,
          role: verifiedReq.role,
          displayName: verifiedReq.displayName,
        }
      : null;

    const webBase = env.WEB_URL.replace(/\/+$/, "");
    const meetings = await Promise.all(
      sliced.map(async (m) => {
        const canReadArtifacts = viewer
          ? await canUserAccessMeetingArtifact(viewer, m, "transcript")
          : m.transcriptAccess !== "organizer_only" && m.transcriptAccess !== "selected_users";
        const ins = canReadArtifacts ? insightsMap.get(m.id) : undefined;
        const hasSummary = Boolean(
          ins &&
            (ins.summary.trim() ||
              ins.decisions.length > 0 ||
              ins.actionItems.length > 0 ||
              ins.openQuestions.length > 0),
        );
        const transcriptSegmentsCount = canReadArtifacts ? (trCountMap.get(m.id) ?? 0) : 0;
        return {
          id: m.id,
          title: m.title,
          status: m.status,
          scheduledAt: toIsoOrNull(m.scheduledAt),
          endedAt: toIsoOrNull(m.endedAt),
          createdAt: toIso(m.createdAt),
          durationMinutes: m.durationMinutes,
          url: `${webBase}/m/${m.inviteSlug}`,
          hasSummary,
          hasTranscript: transcriptSegmentsCount > 0,
          transcriptSegmentsCount,
          summaryPreview: hasSummary && ins?.summary ? ins.summary.trim().slice(0, 240) : null,
        };
      }),
    );

    return { meetings };
  });

  app.get<{
    Params: { id: string };
    Querystring: { q?: string; includeTranscript?: string; transcriptLimit?: string };
  }>("/api/v1/connector/comms/meetings/:id/results", async (request) => {
    await requireConnectorSession(request, { allowChatMention: true });
    const verifiedReq = await verifyEmployeeHeaders(
      request,
      "Внешним участникам недоступны итоги и транскрипты корпоративных встреч",
    );
    if (!verifiedReq) {
      throw new HttpError(403, "Не удалось подтвердить сотрудника для чтения итогов встречи");
    }
    const viewer: UserTokenPayload = {
      kind: "user",
      sub: verifiedReq.userId,
      role: verifiedReq.role,
      displayName: verifiedReq.displayName,
    };
    const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
    const [meeting] = await db
      .select()
      .from(callSessions)
      .where(and(eq(callSessions.id, meetingId), eq(callSessions.kind, "meeting")))
      .limit(1);
    if (!meeting) throw new HttpError(404, "Встреча не найдена");

    const canView = await canUserViewMeeting(viewer, meeting, { allowAdminOverride: true });
    const canReadArtifacts = await canUserAccessMeetingArtifact(viewer, meeting, "transcript");
    if (!canView && !canReadArtifacts) {
      throw new HttpError(403, "Нет доступа к этой встрече");
    }

    const webBase = env.WEB_URL.replace(/\/+$/, "");
    const meetingMeta = {
      id: meeting.id,
      title: meeting.title,
      description: meeting.description,
      status: meeting.status,
      scheduledAt: toIsoOrNull(meeting.scheduledAt),
      endedAt: toIsoOrNull(meeting.endedAt),
      createdAt: toIso(meeting.createdAt),
      durationMinutes: meeting.durationMinutes,
      url: `${webBase}/m/${meeting.inviteSlug}`,
    };

    if (!canReadArtifacts) {
      return {
        meeting: meetingMeta,
        accessDenied: true,
        accessDeniedReason:
          "Доступ к итогам и транскрипту этой встречи ограничен настройками организатора.",
        insights: null,
        participants: [],
        transcript: [],
        chatMessages: [],
      };
    }

    const includeTranscript = request.query.includeTranscript !== "false";
    const trLimit = Math.min(80, Math.max(5, Number(request.query.transcriptLimit ?? 40) || 40));
    const trQuery = (request.query.q ?? "").trim();

    const [[insightsRow], partRows, rawSegments, chatRows] = await Promise.all([
      db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1),
      db
        .select({
          displayName: users.displayName,
          role: meetingParticipants.role,
        })
        .from(meetingParticipants)
        .innerJoin(users, eq(meetingParticipants.userId, users.id))
        .where(eq(meetingParticipants.callSessionId, meeting.id))
        .limit(40),
      includeTranscript
        ? db
            .select({
              speakerName: meetingTranscriptSegments.speakerName,
              text: meetingTranscriptSegments.text,
              startedAt: meetingTranscriptSegments.startedAt,
            })
            .from(meetingTranscriptSegments)
            .where(
              and(
                eq(meetingTranscriptSegments.callSessionId, meeting.id),
                eq(meetingTranscriptSegments.isFinal, true),
              ),
            )
            .orderBy(
              asc(meetingTranscriptSegments.startedAt),
              asc(meetingTranscriptSegments.createdAt),
            )
            .limit(400)
        : Promise.resolve([]),
      db
        .select({
          senderName: messages.senderName,
          type: messages.type,
          content: messages.content,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, meeting.conversationId),
            isNull(messages.deletedAt),
            ne(messages.type, "system"),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(15),
    ]);

    let filteredSegs = rawSegments.filter((s) => s.text.trim().length > 0);
    if (trQuery) {
      const tokens = tokenizeQuery(trQuery);
      if (tokens.length > 0) {
        const matched = filteredSegs.filter((s) => {
          const hay = normalizeText(`${s.speakerName} ${s.text}`);
          return tokens.some((tok) => isFuzzyTokenMatch(hay, tok));
        });
        if (matched.length > 0) filteredSegs = matched;
      }
    }
    const totalTranscriptSegments = rawSegments.length;
    const transcript = filteredSegs.slice(-trLimit).map((s) => ({
      speakerName: s.speakerName,
      text: s.text.trim().slice(0, 500),
      startedAt: toIso(s.startedAt),
    }));

    const chatMessages = chatRows
      .reverse()
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({
        senderName: m.senderName,
        type: m.type,
        content: m.content.trim().slice(0, 1200),
        createdAt: toIso(m.createdAt),
      }));

    return {
      meeting: meetingMeta,
      accessDenied: false,
      participants: partRows.map((p) => ({ displayName: p.displayName, role: p.role })),
      insights: insightsRow ? toInsightsDto(insightsRow) : null,
      totalTranscriptSegments,
      transcript,
      chatMessages,
    };
  });
}
