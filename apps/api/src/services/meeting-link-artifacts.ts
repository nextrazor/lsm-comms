import {
  isGuestArtifactPolicyAllowed,
  type MeetingAccessPolicy,
  type SpeakerTalkTimeDTO,
} from "@lsm/shared";
import { pool } from "../db/index.js";
import type { GuestTokenPayload } from "./auth.js";

export async function computeSpeakerTalkTime(
  meetingId: string,
  createdById: string | null,
): Promise<SpeakerTalkTimeDTO[]> {
  const { rows } = await pool.query<{
    speakerIdentity: string;
    speakerName: string;
    speakerUserId: string | null;
    utteranceCount: number;
    rawSeconds: number;
    userRole: string | null;
    partRole: string | null;
  }>(
    `WITH seg_agg AS (
      SELECT s.speaker_identity AS "speakerIdentity", COALESCE(NULLIF(MAX(NULLIF(s.speaker_name, 'Участник')), ''), MAX(s.speaker_name), 'Участник') AS "speakerName",
        MAX(s.speaker_user_id::text)::uuid AS "speakerUserId", COUNT(*)::int AS "utteranceCount",
        SUM(CASE WHEN GREATEST(0, EXTRACT(EPOCH FROM (s.ended_at - s.started_at))) BETWEEN 0.8 AND 180 THEN GREATEST(0, EXTRACT(EPOCH FROM (s.ended_at - s.started_at)))
          ELSE GREATEST(1.0, COALESCE(cardinality(regexp_split_to_array(NULLIF(btrim(s.text), ''), '\\s+')), 0) * 0.45) END)::double precision AS "rawSeconds"
      FROM meeting_transcript_segments s WHERE s.call_session_id = $1 AND s.is_final = true AND s.speaker_identity <> 'server:whisper' GROUP BY s.speaker_identity
    )
    SELECT a."speakerIdentity", a."speakerName", a."speakerUserId", a."utteranceCount", a."rawSeconds", u.role AS "userRole", mp.role AS "partRole"
    FROM seg_agg a LEFT JOIN users u ON u.id = a."speakerUserId" LEFT JOIN meeting_participants mp ON mp.call_session_id = $1 AND mp.user_id = a."speakerUserId"`,
    [meetingId],
  );
  if (rows.length === 0) return [];
  const list = rows.map((r) => ({
    speakerIdentity: r.speakerIdentity,
    speakerName: r.speakerName,
    speakerTier:
      r.speakerIdentity.startsWith("guest:") || !r.speakerUserId || r.userRole === "guest"
        ? "external"
        : r.userRole === "admin" || createdById === r.speakerUserId || r.partRole === "organizer"
          ? "organizer"
          : "internal",
    utteranceCount: Number(r.utteranceCount),
    estimatedSeconds: Math.max(1, Math.round(Number(r.rawSeconds ?? 0))),
  }));
  const total = list.reduce((sum, i) => sum + i.estimatedSeconds, 0);
  return list
    .map((i) => ({
      ...i,
      sharePct: total > 0 ? Math.round((i.estimatedSeconds / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.estimatedSeconds - a.estimatedSeconds || b.utteranceCount - a.utteranceCount);
}

export interface CompletedMeetingArtifactPolicyRow {
  id: string;
  status: string;
  allowExternalGuests: boolean;
  recordingAccess: MeetingAccessPolicy;
  transcriptAccess: MeetingAccessPolicy;
}

export function canGuestAccessEndedMeetingArtifact(
  auth: GuestTokenPayload,
  meeting: CompletedMeetingArtifactPolicyRow,
  kind: "recording" | "transcript",
): boolean {
  if (auth.meetingId !== meeting.id) return false;
  if (meeting.status !== "ended" || !meeting.allowExternalGuests) return false;
  const policy = kind === "recording" ? meeting.recordingAccess : meeting.transcriptAccess;
  return isGuestArtifactPolicyAllowed(policy);
}

export type CompletedMeetingLinkAccessDecision =
  | {
      allowed: false;
      error: string;
    }
  | {
      allowed: true;
      canAccessChat: boolean;
      isReadOnlyChat: boolean;
      canAccessRecordings: boolean;
      canAccessTranscript: boolean;
      needsGuestToken: boolean;
    };

export function resolveCompletedMeetingLinkAccess(input: {
  isAuthenticatedUser: boolean;
  isParticipantOrMember: boolean;
  allowExternalGuests: boolean;
  recordingAccess: MeetingAccessPolicy;
  transcriptAccess: MeetingAccessPolicy;
  userCanAccessRecordings: boolean;
  userCanAccessTranscript: boolean;
}): CompletedMeetingLinkAccessDecision {
  if (!input.isAuthenticatedUser) {
    if (!input.allowExternalGuests) {
      return {
        allowed: false,
        error: "Доступ внешним участникам отключён организатором встречи",
      };
    }
    return {
      allowed: true,
      canAccessChat: true,
      isReadOnlyChat: true,
      canAccessRecordings: isGuestArtifactPolicyAllowed(input.recordingAccess),
      canAccessTranscript: isGuestArtifactPolicyAllowed(input.transcriptAccess),
      needsGuestToken: true,
    };
  }

  if (input.isParticipantOrMember) {
    return {
      allowed: true,
      canAccessChat: true,
      isReadOnlyChat: false,
      canAccessRecordings: input.userCanAccessRecordings,
      canAccessTranscript: input.userCanAccessTranscript,
      needsGuestToken: false,
    };
  }

  if (input.allowExternalGuests) {
    return {
      allowed: true,
      canAccessChat: true,
      isReadOnlyChat: true,
      canAccessRecordings:
        input.userCanAccessRecordings || isGuestArtifactPolicyAllowed(input.recordingAccess),
      canAccessTranscript:
        input.userCanAccessTranscript || isGuestArtifactPolicyAllowed(input.transcriptAccess),
      needsGuestToken: true,
    };
  }

  if (!input.userCanAccessRecordings && !input.userCanAccessTranscript) {
    return {
      allowed: false,
      error: "Нет доступа к материалам этой встречи",
    };
  }

  return {
    allowed: true,
    canAccessChat: false,
    isReadOnlyChat: true,
    canAccessRecordings: input.userCanAccessRecordings,
    canAccessTranscript: input.userCanAccessTranscript,
    needsGuestToken: false,
  };
}
