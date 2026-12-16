import type {
  AgentToolExecutionDTO,
  AttachmentDTO,
  ChatMessageDTO,
  ExchangeExternalEventDTO,
  MeetingAiInsightsDTO,
  MeetingOccurrenceOverrideDTO,
  RecordingDTO,
  ScheduledMessageDTO,
  SpeakerPrivilegeTier,
  TranscriptUtteranceDTO,
} from "@lsm/shared";
import type {
  aiAgentToolLogs,
  attachments,
  exchangeExternalEvents,
  meetingAiInsights,
  meetingOccurrenceOverrides,
  meetingTranscriptSegments,
  messages,
  recordings,
  scheduledMessages,
} from "../db/schema.js";

export const toIso = (v: Date | string): string =>
  v instanceof Date ? v.toISOString() : new Date(v).toISOString();
export const toIsoOrNull = (v: Date | string | null | undefined): string | null =>
  v ? toIso(v) : null;

export function toSimpleMessageDto(row: typeof messages.$inferSelect): ChatMessageDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    senderName: row.senderName,
    senderRole: row.senderRole,
    type: row.type,
    content: row.content,
    replyToId: row.replyToId,
    topicId: row.topicId ?? null,
    pinnedAt: toIsoOrNull(row.pinnedAt),
    createdAt: toIso(row.createdAt),
  };
}

export function toAttachmentDto(att: typeof attachments.$inferSelect): AttachmentDTO {
  return {
    id: att.id,
    messageId: att.messageId,
    fileName: att.fileName,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    kind: att.kind,
    url: `/api/v1/attachments/${att.id}`,
    durationSec: att.durationSec,
    waveform: att.waveform,
    transcript: att.transcript ?? null,
    transcriptStatus: att.transcriptStatus ?? null,
    transcriptError: att.transcriptError ?? null,
    transcriptUpdatedAt: toIsoOrNull(att.transcriptUpdatedAt),
  };
}

export function toRecordingDto(r: typeof recordings.$inferSelect): RecordingDTO {
  return {
    id: r.id,
    callSessionId: r.callSessionId,
    mode: r.mode,
    layout: r.mode === "audio_only" ? null : r.layout === "speaker" ? "speaker" : "smart",
    status: r.status,
    s3Key: r.s3Key,
    durationSec: r.durationSec,
    createdAt: toIso(r.createdAt),
    completedAt: toIsoOrNull(r.completedAt),
    streamUrl: `/api/v1/recordings/${r.id}/stream`,
  };
}

export function toOverrideDto(
  row: typeof meetingOccurrenceOverrides.$inferSelect,
): MeetingOccurrenceOverrideDTO {
  return {
    id: row.id,
    callSessionId: row.callSessionId,
    originalStartAt: toIso(row.originalStartAt),
    occurrenceIndex: row.occurrenceIndex,
    isCancelled: row.isCancelled,
    overrideStartAt: toIsoOrNull(row.overrideStartAt),
    overrideDurationMinutes: row.overrideDurationMinutes ?? null,
    overrideTitle: row.overrideTitle ?? null,
    overrideDescription: row.overrideDescription ?? null,
  };
}

export function toTranscriptDto(
  row: typeof meetingTranscriptSegments.$inferSelect,
  conversationId: string,
  speakerTier?: SpeakerPrivilegeTier,
): TranscriptUtteranceDTO {
  return {
    id: row.id,
    meetingId: row.callSessionId,
    conversationId,
    speakerId: row.speakerUserId,
    speakerIdentity: row.speakerIdentity,
    speakerName: row.speakerName,
    ...(speakerTier ? { speakerTier } : {}),
    text: row.text,
    isFinal: row.isFinal,
    source: row.source,
    language: row.language,
    confidence: row.confidence !== null ? row.confidence / 10000 : null,
    wakeWordDetected: row.wakeWordDetected,
    wakeCommand: row.wakeCommand,
    startedAt: toIso(row.startedAt),
    endedAt: toIso(row.endedAt),
    createdAt: toIso(row.createdAt),
  };
}

export function toInsightsDto(row: typeof meetingAiInsights.$inferSelect): MeetingAiInsightsDTO {
  return {
    summary: row.summary,
    decisions: Array.isArray(row.decisions) ? row.decisions : [],
    actionItems: Array.isArray(row.actionItems) ? row.actionItems : [],
    openQuestions: Array.isArray(row.openQuestions) ? row.openQuestions : [],
    updatedAt: toIso(row.updatedAt),
  };
}

export function toToolLogDto(t: typeof aiAgentToolLogs.$inferSelect): AgentToolExecutionDTO {
  return {
    id: t.id,
    meetingId: t.callSessionId,
    sessionId: t.agentSessionId,
    toolName: t.toolName,
    provider: t.provider,
    status: t.status,
    summary: t.summary,
    url: t.url,
    createdAt: toIso(t.createdAt),
  };
}

export function toScheduledMessageDto(
  row: typeof scheduledMessages.$inferSelect,
): ScheduledMessageDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    senderName: row.senderName,
    type: row.type,
    content: row.content,
    replyToId: row.replyToId,
    scheduledFor: toIso(row.scheduledFor),
    status: row.status,
    createdAt: toIso(row.createdAt),
  };
}

export function toExternalEventDto(
  ev: typeof exchangeExternalEvents.$inferSelect,
): ExchangeExternalEventDTO {
  return {
    id: ev.id,
    ewsItemId: ev.ewsItemId,
    subject: ev.subject,
    bodyPreview: ev.bodyPreview,
    bodyText: ev.bodyText ?? null,
    bodyHtml: ev.bodyHtml ?? null,
    location: ev.location,
    organizerName: ev.organizerName,
    organizerEmail: ev.organizerEmail,
    startAt: toIso(ev.startAt),
    endAt: toIso(ev.endAt),
    isAllDay: ev.isAllDay,
    isRecurring: ev.isRecurring,
    isCancelled: ev.isCancelled,
    myResponseType: ev.myResponseType,
    attendees: Array.isArray(ev.attendees) ? ev.attendees : [],
  };
}
