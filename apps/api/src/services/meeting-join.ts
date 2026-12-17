import {
  getMeetingJoinAvailability,
  type MeetingSlugInfoDTO,
  shouldRecoverPrematurelyEndedMeeting,
} from "@lsm/shared";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/index.js";
import { auditLogs, callSessions, meetingOccurrenceOverrides } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { toIsoOrNull, toOverrideDto } from "../lib/serializers.js";

export async function loadPublicMeetingBySlug(slug: string): Promise<MeetingSlugInfoDTO> {
  const [m] = await db
    .select({
      id: callSessions.id,
      title: callSessions.title,
      description: callSessions.description,
      inviteSlug: callSessions.inviteSlug,
      allowExternalGuests: callSessions.allowExternalGuests,
      lobbyEnabled: callSessions.lobbyEnabled,
      status: callSessions.status,
      scheduledAt: callSessions.scheduledAt,
      durationMinutes: callSessions.durationMinutes,
      timezone: callSessions.timezone,
      recurrence: callSessions.recurrence,
    })
    .from(callSessions)
    .where(and(eq(callSessions.inviteSlug, slug), eq(callSessions.kind, "meeting")))
    .limit(1);
  if (!m) throw new HttpError(404, "Встреча не найдена");
  return {
    ...m,
    description: m.description ?? null,
    scheduledAt: toIsoOrNull(m.scheduledAt),
    recurrence: m.recurrence ?? null,
  };
}

export async function assertMeetingJoinable(
  meeting: typeof callSessions.$inferSelect,
): Promise<void> {
  if (meeting.status === "ended") throw new HttpError(409, "Встреча уже завершена");
  if (!meeting.scheduledAt) return;
  const overrides =
    meeting.recurrence && meeting.recurrence.frequency !== "none"
      ? (
          await db
            .select()
            .from(meetingOccurrenceOverrides)
            .where(eq(meetingOccurrenceOverrides.callSessionId, meeting.id))
        ).map(toOverrideDto)
      : undefined;
  const avail = getMeetingJoinAvailability({
    id: meeting.id,
    kind: meeting.kind,
    status: meeting.status,
    scheduledAt: meeting.scheduledAt,
    createdAt: meeting.createdAt,
    durationMinutes: meeting.durationMinutes,
    timezone: meeting.timezone,
    recurrence: meeting.recurrence,
    overrides,
  });
  if (avail.status === "too_early") throw new HttpError(409, avail.message);
}

export function shouldReactivateRescheduledMeeting(
  status: string,
  newScheduledAt: Date,
  durationMinutes: number,
  nowMs: number = Date.now(),
): boolean {
  return status === "ended" && newScheduledAt.getTime() + durationMinutes * 60_000 > nowMs;
}

export async function recoverPrematurelyEndedScheduledMeetings(
  nowMs: number = Date.now(),
): Promise<number> {
  const candidates = await db
    .select({
      id: callSessions.id,
      kind: callSessions.kind,
      status: callSessions.status,
      scheduledAt: callSessions.scheduledAt,
      createdAt: callSessions.createdAt,
      durationMinutes: callSessions.durationMinutes,
      timezone: callSessions.timezone,
      recurrence: callSessions.recurrence,
    })
    .from(callSessions)
    .where(
      and(
        eq(callSessions.kind, "meeting"),
        eq(callSessions.status, "ended"),
        isNotNull(callSessions.scheduledAt),
      ),
    );
  if (candidates.length === 0) return 0;

  const ids = candidates.map((c) => c.id);
  const endLogs = await db
    .select({
      targetId: auditLogs.targetId,
      actorRole: auditLogs.actorRole,
      metadata: auditLogs.metadata,
    })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, "meeting.ended"), inArray(auditLogs.targetId, ids)))
    .orderBy(desc(auditLogs.createdAt));

  const latestEndLog = new Map<string, { actorRole: string; reason: string | null }>();
  for (const log of endLogs) {
    if (log.targetId && !latestEndLog.has(log.targetId)) {
      const reason =
        log.metadata && typeof log.metadata === "object" && typeof log.metadata.reason === "string"
          ? log.metadata.reason
          : null;
      latestEndLog.set(log.targetId, { actorRole: log.actorRole, reason });
    }
  }

  const toRecoverIds = candidates
    .filter((m) => {
      const endInfo = latestEndLog.get(m.id);
      return shouldRecoverPrematurelyEndedMeeting(m, {
        endedByActorRole: endInfo?.actorRole ?? null,
        endedReason: endInfo?.reason ?? null,
        nowMs,
      });
    })
    .map((m) => m.id);

  if (toRecoverIds.length === 0) return 0;

  await db
    .update(callSessions)
    .set({ status: "active", endedAt: null })
    .where(inArray(callSessions.id, toRecoverIds));

  return toRecoverIds.length;
}
