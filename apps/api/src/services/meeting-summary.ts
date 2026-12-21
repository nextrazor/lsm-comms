import { randomBytes } from "node:crypto";
import type {
  MeetingActionItemDTO,
  MeetingAiInsightsDTO,
  UpsertMeetingInsightsInput,
} from "@lsm/shared/agent";
import { and, eq, gte, isNull } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  type callSessions,
  meetingAiInsights,
  meetingTranscriptSegments,
  messages,
} from "../db/schema.js";
import { toInsightsDto, toSimpleMessageDto } from "../lib/serializers.js";
import { maybeEmailMeetingSummary } from "./meeting-automation.js";
import { emitToEligibleMeetingTranscriptUsers } from "./meeting-transcript-events.js";
import { emitMeetingUpdatedForParticipants } from "./recording-control.js";

export function splitTranscriptIntoChunks(
  rawText: string,
  maxChunkLen = 4000,
  maxTotalLen = 200_000,
): string[] {
  const normalized = rawText.trim().slice(0, maxTotalLen);
  if (!normalized) return [];
  if (normalized.length <= maxChunkLen) return [normalized];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < normalized.length) {
    if (normalized.length - cursor <= maxChunkLen) {
      const tail = normalized.slice(cursor).trim();
      if (tail) chunks.push(tail);
      break;
    }
    const slice = normalized.slice(cursor, cursor + maxChunkLen);
    const minBreak = Math.floor(maxChunkLen * 0.5);
    const paraBreak = slice.lastIndexOf("\n\n");
    const lineBreak = slice.lastIndexOf("\n");
    const sentBreak = Math.max(
      slice.lastIndexOf(". "),
      slice.lastIndexOf("! "),
      slice.lastIndexOf("? "),
    );
    const spaceBreak = slice.lastIndexOf(" ");

    let splitAt = maxChunkLen;
    if (paraBreak >= minBreak) splitAt = paraBreak + 2;
    else if (lineBreak >= minBreak) splitAt = lineBreak + 1;
    else if (sentBreak >= minBreak) splitAt = sentBreak + 2;
    else if (spaceBreak >= minBreak) splitAt = spaceBreak + 1;

    const part = normalized.slice(cursor, cursor + splitAt).trim();
    if (part) chunks.push(part);
    cursor += splitAt;
  }
  return chunks;
}

export async function upsertMeetingInsightsRecord(
  meeting: typeof callSessions.$inferSelect,
  data: UpsertMeetingInsightsInput,
): Promise<MeetingAiInsightsDTO> {
  const [existing] = await db
    .select()
    .from(meetingAiInsights)
    .where(eq(meetingAiInsights.callSessionId, meeting.id))
    .limit(1);
  const prevById = new Map<string, MeetingActionItemDTO>(
    (existing?.actionItems ?? []).map((i) => [i.id, i]),
  );
  const values = {
    summary: data.summary.trim(),
    decisions: data.decisions.map((d) => d.trim()).filter(Boolean),
    actionItems: data.actionItems.map((item): MeetingActionItemDTO => {
      const id = item.id?.trim() || `ai-${randomBytes(5).toString("hex")}`;
      const prev = prevById.get(id);
      return {
        id,
        text: item.text.trim(),
        assigneeName:
          item.assigneeName !== undefined ? item.assigneeName : (prev?.assigneeName ?? null),
        dueDate: item.dueDate !== undefined ? item.dueDate : (prev?.dueDate ?? null),
        status: item.status ?? prev?.status ?? "open",
        jiraKey: item.jiraKey !== undefined ? item.jiraKey : (prev?.jiraKey ?? null),
        jiraUrl: item.jiraUrl !== undefined ? item.jiraUrl : (prev?.jiraUrl ?? null),
      };
    }),
    openQuestions: data.openQuestions.map((q) => q.trim()).filter(Boolean),
    updatedAt: new Date(),
  };
  const [saved] = await db
    .insert(meetingAiInsights)
    .values({ callSessionId: meeting.id, ...values })
    .onConflictDoUpdate({ target: meetingAiInsights.callSessionId, set: values })
    .returning();
  const insights = toInsightsDto(saved!);
  await emitToEligibleMeetingTranscriptUsers(meeting, "meeting:agent_insights", {
    meetingId: meeting.id,
    insights,
  });
  void emitMeetingUpdatedForParticipants({
    id: meeting.id,
    createdById: meeting.createdById,
    conversationId: meeting.conversationId,
  }).catch(() => {});
  return insights;
}

export async function saveRecordingPostprocessSummary(input: {
  meeting: typeof callSessions.$inferSelect;
  agentDisplayName: string;
  content: string;
  transcriptText?: string;
  insights?: UpsertMeetingInsightsInput;
}) {
  const { meeting } = input;
  const chunks = input.transcriptText ? splitTranscriptIntoChunks(input.transcriptText) : [];
  if (chunks.length > 0) {
    await db
      .delete(meetingTranscriptSegments)
      .where(
        and(
          eq(meetingTranscriptSegments.callSessionId, meeting.id),
          eq(meetingTranscriptSegments.source, "server_whisper"),
        ),
      );
    const baseTime = meeting.createdAt.getTime();
    await db.insert(meetingTranscriptSegments).values(
      chunks.map((text, idx) => ({
        callSessionId: meeting.id,
        speakerUserId: null,
        speakerIdentity: "server:whisper",
        speakerName:
          chunks.length > 1
            ? `Транскрипт записи (часть ${idx + 1}/${chunks.length})`
            : "Транскрипт записи (локальный STT)",
        text,
        source: "server_whisper" as const,
        language: "ru",
        isFinal: true,
        wakeWordDetected: false,
        startedAt: new Date(baseTime + idx * 1000),
      })),
    );
  }

  let savedInsights: MeetingAiInsightsDTO | null = null;
  if (input.insights) {
    savedInsights = await upsertMeetingInsightsRecord(meeting, input.insights);
  }

  const priorSummaryConds = [
    eq(messages.conversationId, meeting.conversationId),
    eq(messages.type, "ai_summary"),
    isNull(messages.deletedAt),
    ...(meeting.kind === "direct_call" ? [gte(messages.createdAt, meeting.createdAt)] : []),
  ];
  await db
    .update(messages)
    .set({ deletedAt: new Date() })
    .where(and(...priorSummaryConds));

  const [inserted] = await db
    .insert(messages)
    .values({
      conversationId: meeting.conversationId,
      senderId: null,
      senderName: input.agentDisplayName,
      senderRole: "ai_agent",
      type: "ai_summary",
      content: input.content,
    })
    .returning();

  if (meeting.sendSummaryByEmail) {
    void maybeEmailMeetingSummary({
      meeting,
      content: input.content,
      insights: savedInsights,
    }).catch(() => {});
  }
  void emitMeetingUpdatedForParticipants({
    id: meeting.id,
    createdById: meeting.createdById,
    conversationId: meeting.conversationId,
  }).catch(() => {});

  return {
    message: toSimpleMessageDto(inserted!),
    insights: savedInsights,
    transcriptChunksSaved: chunks.length,
  };
}
