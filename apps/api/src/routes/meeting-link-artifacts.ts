import { randomBytes } from "node:crypto";
import type { MeetingLinkArtifactsDTO } from "@lsm/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  callSessions,
  meetingAiInsights,
  meetingTranscriptSegments,
  messages,
  recordings,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import {
  toInsightsDto,
  toIsoOrNull,
  toRecordingDto,
  toSimpleMessageDto,
  toTranscriptDto,
} from "../lib/serializers.js";
import { extractBearerToken, signGuestToken, verifyAuthToken } from "../services/auth.js";
import {
  computeSpeakerTalkTime,
  resolveCompletedMeetingLinkAccess,
} from "../services/meeting-link-artifacts.js";
import { listMeetingWhiteboardsForAuth } from "../services/whiteboard-queries.js";
import { canUserAccessMeetingArtifact, canUserViewMeeting } from "./meetings.js";

export async function registerMeetingLinkArtifactRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { slug: string } }>(
    "/api/v1/meetings/slug/:slug/artifacts",
    async (request): Promise<MeetingLinkArtifactsDTO> => {
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(
          and(eq(callSessions.inviteSlug, request.params.slug), eq(callSessions.kind, "meeting")),
        )
        .limit(1);
      if (!meeting) throw new HttpError(404, "Встреча не найдена");
      if (meeting.status !== "ended") {
        throw new HttpError(409, "Страница артефактов по ссылке доступна после завершения встречи");
      }

      const rawToken = extractBearerToken(request.headers.authorization);
      const auth = rawToken ? await verifyAuthToken(rawToken) : null;
      const userAuth = auth?.kind === "user" ? auth : null;

      let isParticipantOrMember = false;
      let userCanAccessRecordings = false;
      let userCanAccessTranscript = false;

      if (userAuth) {
        [isParticipantOrMember, userCanAccessRecordings, userCanAccessTranscript] =
          await Promise.all([
            canUserViewMeeting(userAuth, meeting, { allowAdminOverride: true }),
            canUserAccessMeetingArtifact(userAuth, meeting, "recording"),
            canUserAccessMeetingArtifact(userAuth, meeting, "transcript"),
          ]);
      }

      const decision = resolveCompletedMeetingLinkAccess({
        isAuthenticatedUser: Boolean(userAuth),
        isParticipantOrMember,
        allowExternalGuests: meeting.allowExternalGuests,
        recordingAccess: meeting.recordingAccess,
        transcriptAccess: meeting.transcriptAccess,
        userCanAccessRecordings,
        userCanAccessTranscript,
      });

      if (!decision.allowed) {
        throw new HttpError(403, decision.error);
      }

      const [recRows, transcriptMsgRows, insightsRows, segRows, talkTime, accessToken, wbRes] =
        await Promise.all([
          decision.canAccessRecordings
            ? db
                .select()
                .from(recordings)
                .where(eq(recordings.callSessionId, meeting.id))
                .orderBy(desc(recordings.createdAt))
            : Promise.resolve([]),
          decision.canAccessTranscript
            ? db
                .select()
                .from(messages)
                .where(
                  and(
                    eq(messages.conversationId, meeting.conversationId),
                    eq(messages.type, "ai_summary"),
                  ),
                )
                .orderBy(asc(messages.createdAt))
            : Promise.resolve([]),
          decision.canAccessTranscript
            ? db
                .select()
                .from(meetingAiInsights)
                .where(eq(meetingAiInsights.callSessionId, meeting.id))
                .limit(1)
            : Promise.resolve([]),
          decision.canAccessTranscript
            ? db
                .select()
                .from(meetingTranscriptSegments)
                .where(eq(meetingTranscriptSegments.callSessionId, meeting.id))
                .orderBy(asc(meetingTranscriptSegments.createdAt))
                .limit(500)
            : Promise.resolve([]),
          decision.canAccessTranscript
            ? computeSpeakerTalkTime(meeting.id, meeting.createdById)
            : Promise.resolve([]),
          decision.needsGuestToken
            ? signGuestToken({
                identity: userAuth
                  ? `viewer:${userAuth.sub}`
                  : `guest-view:${randomBytes(6).toString("hex")}`,
                displayName: userAuth ? userAuth.displayName : "Внешний участник",
                meetingId: meeting.id,
                conversationId: meeting.conversationId,
                readonly: true,
              })
            : Promise.resolve(null),
          decision.canAccessChat
            ? listMeetingWhiteboardsForAuth(
                userAuth ?? {
                  kind: "guest",
                  sub: "guest-view",
                  displayName: "Внешний участник",
                  meetingId: meeting.id,
                  conversationId: meeting.conversationId,
                  readonly: true,
                },
                meeting.id,
                null,
              )
            : Promise.resolve({
                whiteboards: [],
                activeWhiteboardId: null,
                canModerateMeeting: false,
              }),
        ]);

      return {
        meeting: {
          id: meeting.id,
          title: meeting.title,
          description: meeting.description ?? null,
          inviteSlug: meeting.inviteSlug,
          allowExternalGuests: meeting.allowExternalGuests,
          lobbyEnabled: meeting.lobbyEnabled,
          status: meeting.status,
          scheduledAt: toIsoOrNull(meeting.scheduledAt),
          durationMinutes: meeting.durationMinutes,
          timezone: meeting.timezone,
          recurrence: meeting.recurrence ?? null,
          conversationId: meeting.conversationId,
          endedAt: toIsoOrNull(meeting.endedAt),
          recordingAccess: meeting.recordingAccess,
          transcriptAccess: meeting.transcriptAccess,
        },
        accessToken,
        isReadOnlyChat: decision.isReadOnlyChat,
        canAccessChat: decision.canAccessChat,
        canAccessRecordings: decision.canAccessRecordings,
        canAccessTranscript: decision.canAccessTranscript,
        recordings: recRows.map(toRecordingDto),
        transcripts: transcriptMsgRows.map(toSimpleMessageDto),
        insights: insightsRows[0] ? toInsightsDto(insightsRows[0]) : null,
        talkTime,
        segments: segRows.map((r) => toTranscriptDto(r, meeting.conversationId)),
        whiteboards: wbRes.whiteboards,
      };
    },
  );
}
