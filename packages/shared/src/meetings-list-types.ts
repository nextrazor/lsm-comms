import type { CallKind, CallStatus } from "./types.js";

/** Compact summary of persistent artifacts attached to a meeting or 1-1 call session. */
export interface MeetingArtifactSummaryDTO {
  recordingCount: number;
  hasTranscript: boolean;
  transcriptCount: number;
  whiteboardCount: number;
  chatMessageCount: number;
  hasArtifacts: boolean;
}

export type ConversationCallOutcome =
  | "active"
  | "ringing"
  | "completed"
  | "missed"
  | "declined"
  | "cancelled";

export type ConversationCallDirection = "outgoing" | "incoming";

/** Single call or 1-1 meeting record displayed inside a colleague's DM / conversation call history. */
export interface ConversationCallHistoryItemDTO {
  id: string;
  callKind: CallKind;
  conversationId: string;
  title: string;
  status: CallStatus;
  outcome: ConversationCallOutcome;
  direction: ConversationCallDirection;
  callerId: string | null;
  callerName: string | null;
  withVideo: boolean;
  createdAt: string;
  endedAt: string | null;
  durationSec: number | null;
  scheduledAt: string | null;
  artifactSummary: MeetingArtifactSummaryDTO;
}

export interface ConversationCallsResponseDTO {
  calls: ConversationCallHistoryItemDTO[];
  hasMore: boolean;
}
