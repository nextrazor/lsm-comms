import { z } from "zod";
import * as C from "./constants.js";
import type {
  ChatMessageDTO,
  MeetingAccessPolicy,
  MeetingAiInsightsDTO,
  MeetingSlugInfoDTO,
  RecordingDTO,
  SpeakerTalkTimeDTO,
  TranscriptUtteranceDTO,
} from "./types.js";
import type { WhiteboardSummaryDTO } from "./whiteboard-types.js";

export interface MeetingLinkArtifactsDTO {
  meeting: MeetingSlugInfoDTO & {
    conversationId: string;
    endedAt: string | null;
    recordingAccess: MeetingAccessPolicy;
    transcriptAccess: MeetingAccessPolicy;
  };
  /** Scoped read-only guest JWT for reading chat/recordings/export (null when caller is authenticated). */
  accessToken: string | null;
  isReadOnlyChat: boolean;
  canAccessChat: boolean;
  canAccessRecordings: boolean;
  canAccessTranscript: boolean;
  recordings: RecordingDTO[];
  transcripts: ChatMessageDTO[];
  insights: MeetingAiInsightsDTO | null;
  talkTime: SpeakerTalkTimeDTO[];
  segments: TranscriptUtteranceDTO[];
  whiteboards?: WhiteboardSummaryDTO[];
}

export interface MeetingAutomationSettings {
  autoStartRecording: boolean;
  autoGenerateSummary: boolean;
  sendSummaryByEmail: boolean;
}

export const DEFAULT_MEETING_AUTOMATION_SETTINGS: MeetingAutomationSettings = {
  autoStartRecording: false,
  autoGenerateSummary: false,
  sendSummaryByEmail: false,
};

export const recordingModeSchema = z.enum(C.RECORDING_MODES);
export const recordingLayoutSchema = z.enum(C.RECORDING_LAYOUTS);
export const meetingAccessPolicySchema = z.enum(C.MEETING_ACCESS_POLICIES);
export const meetingRsvpStatusSchema = z.enum(C.MEETING_RSVP_STATUSES);
export const recurrenceFrequencySchema = z.enum(C.RECURRENCE_FREQUENCIES);
export const recurrenceEndTypeSchema = z.enum(C.RECURRENCE_END_TYPES);
export const exchangeNotifyModeSchema = z.enum(C.EXCHANGE_NOTIFY_MODES);
export const startRecordingSchema = z.object({
  mode: recordingModeSchema.optional(),
  layout: recordingLayoutSchema.optional(),
});
export const updateRecordingLayoutSchema = z.object({ layout: recordingLayoutSchema });

export const meetingAutomationMutableFields = {
  autoStartRecording: z.boolean(),
  autoGenerateSummary: z.boolean(),
  sendSummaryByEmail: z.boolean(),
};

export const meetingAutomationDefaultFields = {
  autoStartRecording: meetingAutomationMutableFields.autoStartRecording.default(false),
  autoGenerateSummary: meetingAutomationMutableFields.autoGenerateSummary.default(false),
  sendSummaryByEmail: meetingAutomationMutableFields.sendSummaryByEmail.default(false),
};

export const meetingOptionalParticipantMutableFields = {
  optionalParticipantIds: z.array(z.string().uuid()).max(200),
  optionalExternalAttendeeEmails: z.array(z.string().trim().email().max(255)).max(100),
};

export const meetingOptionalParticipantDefaultFields = {
  optionalParticipantIds: meetingOptionalParticipantMutableFields.optionalParticipantIds.default(
    [],
  ),
  optionalExternalAttendeeEmails:
    meetingOptionalParticipantMutableFields.optionalExternalAttendeeEmails.default([]),
};

/**
 * Whether an external guest accessing a completed meeting by link (when allowExternalGuests=true)
 * is allowed to view an artifact governed by the given meeting access policy.
 */
export function isGuestArtifactPolicyAllowed(
  policy: (typeof C.MEETING_ACCESS_POLICIES)[number],
): boolean {
  return policy === "participants" || policy === "all_employees";
}
