import type {
  ChatMessageDTO,
  ConversationCallOutcome,
  MeetingActionItemDTO,
  MeetingArtifactSummaryDTO,
  MeetingOccurrenceOverrideDTO,
  MeetingSummary,
  MeetingTranscriptArtifactsDTO,
} from "@lsm/shared";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  conversations,
  meetingAiInsights,
  meetingOccurrenceOverrides,
  meetingParticipants,
  meetingTranscriptSegments,
  meetingWhiteboards,
  messages,
  recordings,
  whiteboards,
} from "../db/schema.js";
import {
  toInsightsDto,
  toIsoOrNull,
  toOverrideDto,
  toSimpleMessageDto,
  toTranscriptDto,
} from "../lib/serializers.js";
import type { UserTokenPayload } from "./auth.js";
import { computeSpeakerTalkTime } from "./meeting-link-artifacts.js";
import { emitMeetingUpdatedForParticipants } from "./recording-control.js";

const EMPTY_ARTIFACTS: MeetingArtifactSummaryDTO = {
  recordingCount: 0,
  hasTranscript: false,
  transcriptCount: 0,
  whiteboardCount: 0,
  chatMessageCount: 0,
  hasArtifacts: false,
};

type MinimalSessionRow = Pick<typeof callSessions.$inferSelect, "id" | "kind" | "conversationId">;

/** Masks recording/transcript artifact counts to respect per-viewer access policies. */
export function maskArtifactSummaryForViewer(
  raw: MeetingArtifactSummaryDTO,
  perms: {
    canAccessRecordings: boolean;
    canAccessTranscript: boolean;
    allowChatArtifacts?: boolean;
  },
): MeetingArtifactSummaryDTO {
  const recordingCount = perms.canAccessRecordings ? raw.recordingCount : 0;
  const hasTranscript = perms.canAccessTranscript ? raw.hasTranscript : false;
  const transcriptCount = perms.canAccessTranscript ? raw.transcriptCount : 0;
  const whiteboardCount = raw.whiteboardCount;
  const chatMessageCount = perms.allowChatArtifacts === false ? 0 : raw.chatMessageCount;
  return {
    recordingCount,
    hasTranscript,
    transcriptCount,
    whiteboardCount,
    chatMessageCount,
    hasArtifacts:
      recordingCount > 0 || hasTranscript || whiteboardCount > 0 || chatMessageCount > 0,
  };
}

export function formatInsightAsSummaryText(insight: {
  summary: string;
  decisions: string[];
  actionItems: MeetingActionItemDTO[];
  openQuestions?: string[];
}): string | null {
  const sections: string[] = [];
  if (insight.summary.trim()) sections.push(insight.summary.trim());
  if (insight.decisions.length > 0) {
    sections.push(`Решения:\n${insight.decisions.map((d) => `• ${d}`).join("\n")}`);
  }
  if (insight.actionItems.length > 0) {
    sections.push(
      `Задачи:\n${insight.actionItems
        .map((a) => `• ${a.text}${a.assigneeName ? ` (@${a.assigneeName})` : ""}`)
        .join("\n")}`,
    );
  }
  if (insight.openQuestions && insight.openQuestions.length > 0) {
    sections.push(`Открытые вопросы:\n${insight.openQuestions.map((q) => `• ${q}`).join("\n")}`);
  }
  return sections.length > 0 ? sections.join("\n\n") : null;
}

export async function loadMeetingArtifactsSummaryBatch(
  rows: readonly MinimalSessionRow[],
): Promise<Map<string, MeetingArtifactSummaryDTO>> {
  const result = new Map<string, MeetingArtifactSummaryDTO>();
  if (rows.length === 0) return result;

  const sessionIds = Array.from(new Set(rows.map((r) => r.id)));
  const meetingConvIds = Array.from(
    new Set(rows.filter((r) => r.kind === "meeting").map((r) => r.conversationId)),
  );

  const [recCounts, segCounts, insightRows, wbCounts, chatMsgCounts, aiSummaryCounts] =
    await Promise.all([
      db
        .select({
          callSessionId: recordings.callSessionId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(recordings)
        .where(and(inArray(recordings.callSessionId, sessionIds), ne(recordings.status, "failed")))
        .groupBy(recordings.callSessionId),
      db
        .select({
          callSessionId: meetingTranscriptSegments.callSessionId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(meetingTranscriptSegments)
        .where(inArray(meetingTranscriptSegments.callSessionId, sessionIds))
        .groupBy(meetingTranscriptSegments.callSessionId),
      db
        .select({
          callSessionId: meetingAiInsights.callSessionId,
          summary: meetingAiInsights.summary,
          decisions: meetingAiInsights.decisions,
          actionItems: meetingAiInsights.actionItems,
          openQuestions: meetingAiInsights.openQuestions,
        })
        .from(meetingAiInsights)
        .where(inArray(meetingAiInsights.callSessionId, sessionIds)),
      db
        .select({
          callSessionId: meetingWhiteboards.callSessionId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(meetingWhiteboards)
        .innerJoin(whiteboards, eq(meetingWhiteboards.whiteboardId, whiteboards.id))
        .where(
          and(
            inArray(meetingWhiteboards.callSessionId, sessionIds),
            isNull(meetingWhiteboards.breakoutRoomId),
            isNull(whiteboards.deletedAt),
          ),
        )
        .groupBy(meetingWhiteboards.callSessionId),
      meetingConvIds.length > 0
        ? db
            .select({
              conversationId: messages.conversationId,
              cnt: sql<number>`count(*)::int`,
            })
            .from(messages)
            .where(
              and(
                inArray(messages.conversationId, meetingConvIds),
                isNull(messages.deletedAt),
                notInArray(messages.type, ["system", "call_log", "ai_summary"]),
              ),
            )
            .groupBy(messages.conversationId)
        : Promise.resolve([]),
      meetingConvIds.length > 0
        ? db
            .select({
              conversationId: messages.conversationId,
              cnt: sql<number>`count(*)::int`,
            })
            .from(messages)
            .where(
              and(
                inArray(messages.conversationId, meetingConvIds),
                isNull(messages.deletedAt),
                eq(messages.type, "ai_summary"),
              ),
            )
            .groupBy(messages.conversationId)
        : Promise.resolve([]),
    ]);

  const recMap = new Map(recCounts.map((r) => [r.callSessionId, r.cnt]));
  const segMap = new Map(segCounts.map((r) => [r.callSessionId, r.cnt]));
  const insightSet = new Set(
    insightRows.filter((r) => formatInsightAsSummaryText(r) !== null).map((r) => r.callSessionId),
  );
  const wbMap = new Map(wbCounts.map((r) => [r.callSessionId, r.cnt]));
  const chatMap = new Map(chatMsgCounts.map((r) => [r.conversationId, r.cnt]));
  const summaryMap = new Map(aiSummaryCounts.map((r) => [r.conversationId, r.cnt]));

  for (const row of rows) {
    const recordingCount = recMap.get(row.id) ?? 0;
    const segCount = segMap.get(row.id) ?? 0;
    const hasInsight = insightSet.has(row.id);
    const aiSumCount = row.kind === "meeting" ? (summaryMap.get(row.conversationId) ?? 0) : 0;
    const hasTranscript = aiSumCount > 0 || hasInsight || segCount > 0;
    const transcriptCount = aiSumCount > 0 ? aiSumCount : hasTranscript ? 1 : 0;
    const whiteboardCount = wbMap.get(row.id) ?? 0;
    const chatMessageCount = row.kind === "meeting" ? (chatMap.get(row.conversationId) ?? 0) : 0;
    const hasArtifacts =
      recordingCount > 0 || hasTranscript || whiteboardCount > 0 || chatMessageCount > 0;
    result.set(row.id, {
      recordingCount,
      hasTranscript,
      transcriptCount,
      whiteboardCount,
      chatMessageCount,
      hasArtifacts,
    });
  }

  return result;
}

export async function enrichCallSummariesWithArtifactsAndMeta(
  summaries: MeetingSummary[],
  rows: ReadonlyArray<typeof callSessions.$inferSelect>,
  viewer?: UserTokenPayload | null,
): Promise<MeetingSummary[]> {
  if (summaries.length === 0) return summaries;

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const recurringIds = rows
    .filter((r) => r.recurrence && r.recurrence.frequency !== "none")
    .map((r) => r.id);
  const directConvIds = Array.from(
    new Set(rows.filter((r) => r.kind === "direct_call").map((r) => r.conversationId)),
  );

  const [artifactMap, overrideRows, convRows] = await Promise.all([
    loadMeetingArtifactsSummaryBatch(rows),
    recurringIds.length > 0
      ? db
          .select()
          .from(meetingOccurrenceOverrides)
          .where(inArray(meetingOccurrenceOverrides.callSessionId, recurringIds))
          .orderBy(asc(meetingOccurrenceOverrides.originalStartAt))
      : Promise.resolve([]),
    directConvIds.length > 0
      ? db
          .select({ id: conversations.id, type: conversations.type, title: conversations.title })
          .from(conversations)
          .where(inArray(conversations.id, directConvIds))
      : Promise.resolve([]),
  ]);

  const overridesBySession = new Map<string, MeetingOccurrenceOverrideDTO[]>();
  for (const ov of overrideRows) {
    const list = overridesBySession.get(ov.callSessionId) ?? [];
    list.push(toOverrideDto(ov));
    overridesBySession.set(ov.callSessionId, list);
  }
  const convById = new Map(convRows.map((c) => [c.id, c]));

  return summaries.map((summary) => {
    const row = rowById.get(summary.id);
    if (!row) return summary;
    const rawArtifactSummary = artifactMap.get(row.id) ?? EMPTY_ARTIFACTS;
    const artifactSummary = maskArtifactSummaryForViewer(rawArtifactSummary, {
      canAccessRecordings: summary.canAccessRecordings,
      canAccessTranscript: summary.canAccessTranscript,
    });
    const conv = convById.get(row.conversationId);
    const isDirectDm = row.kind === "direct_call" && conv?.type === "dm";
    const uniqueParticipantIds = new Set<string>(summary.participants.map((p) => p.userId));
    if (row.createdById) uniqueParticipantIds.add(row.createdById);
    const isRecurring = Boolean(row.recurrence && row.recurrence.frequency !== "none");
    const hasExternals =
      summary.externalAttendeeEmails.length > 0 ||
      (summary.optionalExternalAttendeeEmails?.length ?? 0) > 0;
    const isOneOnOne =
      isDirectDm ||
      (row.kind === "meeting" && !isRecurring && !hasExternals && uniqueParticipantIds.size === 2);

    let title = summary.title;
    if (isDirectDm) {
      const peer = viewer
        ? summary.participants.find((p) => p.userId !== viewer.sub)
        : summary.participants[0];
      if (peer?.displayName) title = `Звонок · ${peer.displayName}`;
    } else if (row.kind === "direct_call" && conv?.title?.trim()) {
      title = conv.title.trim();
    }

    const overrides = overridesBySession.get(row.id);
    return {
      ...summary,
      title,
      callKind: row.kind,
      endedAt: toIsoOrNull(row.endedAt),
      isOneOnOne,
      artifactSummary,
      ...(overrides?.length ? { occurrenceOverrides: overrides } : {}),
    };
  });
}

export async function listVisibleDirectCallsWithArtifactsForUser(
  userId: string,
  limit = 80,
): Promise<Array<typeof callSessions.$inferSelect>> {
  const [mems, parts] = await Promise.all([
    db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(
        and(eq(conversationMembers.userId, userId), inArray(conversations.type, ["dm", "group"])),
      ),
    db
      .select({ callSessionId: meetingParticipants.callSessionId })
      .from(meetingParticipants)
      .where(eq(meetingParticipants.userId, userId)),
  ]);

  const accessConds = [eq(callSessions.createdById, userId)];
  if (mems.length > 0) {
    accessConds.push(
      inArray(
        callSessions.conversationId,
        mems.map((m) => m.conversationId),
      ),
    );
  }
  if (parts.length > 0) {
    accessConds.push(
      inArray(
        callSessions.id,
        parts.map((p) => p.callSessionId),
      ),
    );
  }

  const hasArtifactSql = sql`(
    EXISTS (SELECT 1 FROM recordings r WHERE r.call_session_id = ${callSessions.id} AND r.status <> 'failed')
    OR EXISTS (SELECT 1 FROM meeting_transcript_segments mts WHERE mts.call_session_id = ${callSessions.id})
    OR EXISTS (
      SELECT 1 FROM meeting_ai_insights mai
      WHERE mai.call_session_id = ${callSessions.id}
        AND (
          btrim(coalesce(mai.summary, '')) <> ''
          OR jsonb_array_length(coalesce(mai.decisions, '[]'::jsonb)) > 0
          OR jsonb_array_length(coalesce(mai.action_items, '[]'::jsonb)) > 0
          OR jsonb_array_length(coalesce(mai.open_questions, '[]'::jsonb)) > 0
        )
    )
    OR EXISTS (
      SELECT 1 FROM meeting_whiteboards mwb
      INNER JOIN whiteboards wb ON wb.id = mwb.whiteboard_id
      WHERE mwb.call_session_id = ${callSessions.id}
        AND mwb.breakout_room_id IS NULL
        AND wb.deleted_at IS NULL
    )
  )`;

  return db
    .select()
    .from(callSessions)
    .where(and(eq(callSessions.kind, "direct_call"), or(...accessConds), hasArtifactSql))
    .orderBy(desc(callSessions.createdAt))
    .limit(limit);
}

export function loadMeetingTranscriptSegments(callSessionId: string, limit = 500) {
  return db
    .select()
    .from(meetingTranscriptSegments)
    .where(eq(meetingTranscriptSegments.callSessionId, callSessionId))
    .orderBy(asc(meetingTranscriptSegments.startedAt), asc(meetingTranscriptSegments.createdAt))
    .limit(limit);
}

/**
 * Loads transcript/AI-summary artifacts (summary messages, structured insights, chronological segments,
 * and speaker talk-time) for a meeting or direct_call session.
 * Uses `ai_summary` messages (scoped per-session for direct_call so back-to-back DM calls never bleed),
 * and preserves backward-compatible synthetic fallback in `transcripts` for older clients.
 */
export async function loadScopedMeetingTranscriptArtifacts(
  session: Pick<
    typeof callSessions.$inferSelect,
    "id" | "kind" | "conversationId" | "createdById" | "createdAt" | "endedAt"
  >,
): Promise<MeetingTranscriptArtifactsDTO> {
  const [[insight], segments, talkTime] = await Promise.all([
    db
      .select()
      .from(meetingAiInsights)
      .where(eq(meetingAiInsights.callSessionId, session.id))
      .limit(1),
    loadMeetingTranscriptSegments(session.id, 500),
    computeSpeakerTalkTime(session.id, session.createdById),
  ]);
  const insightsDto = insight ? toInsightsDto(insight) : null;
  const segmentDtos = segments.map((r) => toTranscriptDto(r, session.conversationId));

  const buildSynthetic = (): ChatMessageDTO[] => {
    const insightText = insight ? formatInsightAsSummaryText(insight) : null;
    if (insight && insightText) {
      return [
        {
          id: `insight-${session.id}`,
          conversationId: session.conversationId,
          senderId: null,
          senderName: "Плюшкин (ИИ-итоги)",
          senderRole: "ai_agent",
          type: "ai_summary",
          content: insightText,
          replyToId: null,
          pinnedAt: null,
          createdAt: insight.updatedAt.toISOString(),
        },
      ];
    }
    if (segments.length > 0) {
      return [
        {
          id: `transcript-${session.id}`,
          conversationId: session.conversationId,
          senderId: null,
          senderName: "Расшифровка встречи",
          senderRole: "ai_agent",
          type: "ai_summary",
          content: segments.map((s) => `${s.speakerName}: ${s.text}`).join("\n"),
          replyToId: null,
          pinnedAt: null,
          createdAt: segments[0]!.createdAt.toISOString(),
        },
      ];
    }
    return [];
  };

  let transcripts: ChatMessageDTO[];
  if (session.kind === "direct_call") {
    // Prefer exact-FK insights/segments over time-scoped DM ai_summary messages so adjacent calls never bleed.
    const exactFk = buildSynthetic();
    if (exactFk.length > 0) {
      transcripts = exactFk;
    } else {
      const [nextCall] = await db
        .select({ createdAt: callSessions.createdAt })
        .from(callSessions)
        .where(
          and(
            eq(callSessions.conversationId, session.conversationId),
            eq(callSessions.kind, "direct_call"),
            gt(callSessions.createdAt, session.createdAt),
          ),
        )
        .orderBy(asc(callSessions.createdAt))
        .limit(1);
      const defaultEndMs = (session.endedAt ?? new Date()).getTime() + 60 * 60_000;
      const endBound = new Date(
        nextCall ? Math.min(defaultEndMs, nextCall.createdAt.getTime() - 1_000) : defaultEndMs,
      );
      if (endBound.getTime() < session.createdAt.getTime()) {
        transcripts = [];
      } else {
        const summaryMsgs = await db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, session.conversationId),
              isNull(messages.deletedAt),
              eq(messages.type, "ai_summary"),
              gte(messages.createdAt, session.createdAt),
              lte(messages.createdAt, endBound),
            ),
          )
          .orderBy(asc(messages.createdAt));
        transcripts = summaryMsgs.map(toSimpleMessageDto);
      }
    }
  } else {
    const summaryMsgs = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, session.conversationId),
          isNull(messages.deletedAt),
          eq(messages.type, "ai_summary"),
        ),
      )
      .orderBy(asc(messages.createdAt));
    transcripts = summaryMsgs.length > 0 ? summaryMsgs.map(toSimpleMessageDto) : buildSynthetic();
  }

  return {
    transcripts,
    insights: insightsDto,
    segments: segmentDtos,
    talkTime,
  };
}

const SCHEDULED_CALL_OVERRUN_GRACE_MS = 30 * 60_000;

export function resolveConversationCallOutcome(params: {
  status: typeof callSessions.$inferSelect.status;
  kind?: typeof callSessions.$inferSelect.kind;
  scheduledAt?: Date | null;
  durationMinutes?: number | null;
  nowMs?: number;
  hasArtifacts?: boolean;
  participantCount: number;
  callLogText?: string | null;
  durationSec: number | null;
}): ConversationCallOutcome {
  if (params.status === "ringing") return "ringing";
  if (params.status === "active") {
    if (params.kind === "meeting" && params.scheduledAt) {
      const nowMs = params.nowMs ?? Date.now();
      const durMs = Math.max(15, params.durationMinutes ?? 60) * 60_000;
      const staleAfterMs = params.scheduledAt.getTime() + durMs + SCHEDULED_CALL_OVERRUN_GRACE_MS;
      if (nowMs > staleAfterMs) {
        return params.hasArtifacts || params.participantCount >= 2 ? "completed" : "missed";
      }
    }
    return "active";
  }
  const log = params.callLogText?.toLowerCase() ?? "";
  if (log.includes("пропущен")) return "missed";
  if (log.includes("отклонен") || log.includes("отклонён")) return "declined";
  if (log.includes("отменен") || log.includes("отменён")) return "cancelled";
  if (log.includes("завершен") || log.includes("завершён")) return "completed";
  if (params.participantCount >= 2 || (params.durationSec !== null && params.durationSec >= 3)) {
    return "completed";
  }
  return "missed";
}

const transcriptNotifiedSessions = new Set<string>();
const TRANSCRIPT_NOTIFY_CAP = 2_000;

/** Broadcasts `meeting:updated` once per session when live transcript segments first appear. */
export function notifyFirstTranscriptArtifact(meeting: {
  id: string;
  createdById: string | null;
  conversationId: string;
}): void {
  if (transcriptNotifiedSessions.has(meeting.id)) return;
  if (transcriptNotifiedSessions.size >= TRANSCRIPT_NOTIFY_CAP) {
    const oldest = transcriptNotifiedSessions.values().next().value;
    if (oldest) transcriptNotifiedSessions.delete(oldest);
  }
  transcriptNotifiedSessions.add(meeting.id);
  void emitMeetingUpdatedForParticipants(meeting).catch(() => {});
}

/** Broadcasts `meeting:updated` when a user message is added/deleted inside a meeting conversation. */
export async function emitMeetingUpdatedByConversation(conversationId: string): Promise<void> {
  const [meeting] = await db
    .select({
      id: callSessions.id,
      createdById: callSessions.createdById,
      conversationId: callSessions.conversationId,
    })
    .from(callSessions)
    .where(and(eq(callSessions.conversationId, conversationId), eq(callSessions.kind, "meeting")))
    .limit(1);
  if (meeting) await emitMeetingUpdatedForParticipants(meeting);
}
