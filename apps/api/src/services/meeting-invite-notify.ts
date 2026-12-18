import { formatRecurrenceSummary, type MeetingSummary, normalizeTimezone } from "@lsm/shared";
import type { callSessions } from "../db/schema.js";
import { toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { UserTokenPayload } from "./auth.js";
import { sendMeetingRescheduledPush, sendNewMeetingPush } from "./meeting-push.js";
import {
  getUnseenMeetingKeysForUser,
  getUserMeetingNotificationPreferences,
  getUsersMeetingNotificationPreferencesMap,
  markMeetingsUnseenForUsers,
} from "./meeting-reminders.js";
import {
  createAndEmitUserNotification,
  createAndEmitUserNotificationsBatch,
  postSystemMessage,
} from "./system-message.js";

function fmtRuDateTime(d: Date, timeZone: string): string {
  try {
    return d.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: normalizeTimezone(timeZone),
    });
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

export async function attachUnseenFlagToMeetings(
  meetings: MeetingSummary[],
  userId: string,
): Promise<MeetingSummary[]> {
  if (meetings.length === 0) return meetings;
  const { meetingIds } = await getUnseenMeetingKeysForUser(userId);
  if (meetingIds.size === 0) return meetings;
  return meetings.map((m) => (meetingIds.has(m.id) ? { ...m, isNew: true } : m));
}

export async function notifyNewInternalMeetingInvite(
  meeting: typeof callSessions.$inferSelect,
  auth: UserTokenPayload,
  userIds: string[],
): Promise<void> {
  const uniq = Array.from(new Set(userIds.filter((uid) => uid && uid !== auth.sub)));
  if (uniq.length === 0) return;

  await markMeetingsUnseenForUsers(
    uniq.map((userId) => ({ userId, source: "lsm" as const, itemKey: meeting.id })),
  );

  const prefsMap = await getUsersMeetingNotificationPreferencesMap(uniq);
  const eligible = uniq.filter((uid) => prefsMap.get(uid)?.notifyNewMeetings !== false);
  if (eligible.length === 0) return;

  const io = getSocketServer();
  const scheduledAt = toIsoOrNull(meeting.scheduledAt);
  const whenPart = meeting.scheduledAt
    ? ` • ${fmtRuDateTime(meeting.scheduledAt, meeting.timezone)}`
    : "";
  const title = scheduledAt ? "Новая встреча" : "Вас пригласили на встречу";
  const body = `«${meeting.title}»${whenPart} • ${auth.displayName}`;

  await createAndEmitUserNotificationsBatch(
    io,
    eligible.map((userId) => ({
      userId,
      type: "meeting_invited",
      title,
      body,
      payload: {
        source: "lsm",
        meetingId: meeting.id,
        slug: meeting.inviteSlug,
        scheduledAt,
        organizerName: auth.displayName,
      },
    })),
  );

  await sendNewMeetingPush({
    userIds: eligible,
    title,
    body,
    tag: `meeting-new-lsm-${meeting.id}`,
    meetingId: meeting.id,
    startAt: scheduledAt,
  }).catch(() => {});
}

async function notifyInternalMeetingRescheduled(params: {
  meeting: typeof callSessions.$inferSelect;
  auth: UserTokenPayload;
  userIds: Iterable<string>;
  previousScheduledAt: Date | null;
  occurrence?: {
    originalStartAt: Date;
    previousStartAt: Date;
    newStartAt: Date;
    durationMinutes: number;
    occurrenceIndex: number;
    title?: string | null;
  };
}): Promise<void> {
  const { meeting, auth, previousScheduledAt, occurrence } = params;
  const uniq = Array.from(
    new Set(Array.from(params.userIds).filter((uid) => uid && uid !== auth.sub)),
  );
  if (uniq.length === 0) return;

  const io = getSocketServer();
  const tz = normalizeTimezone(meeting.timezone);
  const effectiveTitle = occurrence?.title?.trim() || meeting.title;
  const startAt = occurrence
    ? occurrence.newStartAt.toISOString()
    : toIsoOrNull(meeting.scheduledAt);
  const prevIso = occurrence
    ? occurrence.previousStartAt.toISOString()
    : toIsoOrNull(previousScheduledAt);
  const durationMinutes = occurrence ? occurrence.durationMinutes : meeting.durationMinutes;

  let title: string;
  let body: string;
  if (occurrence) {
    const moved = occurrence.previousStartAt.getTime() !== occurrence.newStartAt.getTime();
    title = moved ? "Встреча перенесена" : "Изменено расписание встречи";
    const whenPart = moved
      ? `${fmtRuDateTime(occurrence.previousStartAt, tz)} → ${fmtRuDateTime(occurrence.newStartAt, tz)} (${durationMinutes} мин)`
      : `${fmtRuDateTime(occurrence.newStartAt, tz)} (${durationMinutes} мин)`;
    body = `«${effectiveTitle}» • ${whenPart} • ${auth.displayName}`;
  } else {
    const timeMoved =
      (previousScheduledAt?.getTime() ?? null) !== (meeting.scheduledAt?.getTime() ?? null);
    title = meeting.scheduledAt && timeMoved ? "Встреча перенесена" : "Изменено расписание встречи";
    const whenPart = meeting.scheduledAt
      ? `${fmtRuDateTime(meeting.scheduledAt, tz)} (${durationMinutes} мин)`
      : "без привязки к дате";
    body = `«${effectiveTitle}» • ${whenPart} • ${auth.displayName}`;
  }

  await createAndEmitUserNotificationsBatch(
    io,
    uniq.map((userId) => ({
      userId,
      type: "meeting_rescheduled",
      title,
      body,
      payload: {
        source: "lsm",
        meetingId: meeting.id,
        slug: meeting.inviteSlug,
        scheduledAt: startAt,
        startAt,
        previousScheduledAt: prevIso,
        durationMinutes,
        organizerName: auth.displayName,
        ...(occurrence
          ? {
              originalStartAt: occurrence.originalStartAt.toISOString(),
              occurrenceIndex: occurrence.occurrenceIndex,
            }
          : {}),
      },
    })),
  );

  await sendMeetingRescheduledPush({
    userIds: uniq,
    title,
    body,
    tag: occurrence
      ? `meeting-rescheduled-lsm-${meeting.id}-occ-${occurrence.occurrenceIndex}`
      : `meeting-rescheduled-lsm-${meeting.id}`,
    meetingId: meeting.id,
    startAt,
  }).catch(() => {});
}

export async function recordAndNotifyMeetingRescheduled(params: {
  previousMeeting: typeof callSessions.$inferSelect;
  updatedMeeting: typeof callSessions.$inferSelect;
  auth: UserTokenPayload;
  finalParticipantIds: Iterable<string>;
  newlyAddedUserIds: readonly string[];
  removedUserIds: readonly string[];
}): Promise<void> {
  const {
    previousMeeting,
    updatedMeeting,
    auth,
    finalParticipantIds,
    newlyAddedUserIds,
    removedUserIds,
  } = params;
  const tz = normalizeTimezone(updatedMeeting.timezone);
  const when = updatedMeeting.scheduledAt
    ? `${fmtRuDateTime(updatedMeeting.scheduledAt, tz)} (${updatedMeeting.durationMinutes} мин${updatedMeeting.recurrence ? `, ${formatRecurrenceSummary(updatedMeeting.recurrence, updatedMeeting.scheduledAt.toISOString(), tz)}` : ""})`
    : "без привязки к дате";
  await postSystemMessage(
    updatedMeeting.conversationId,
    `Расписание встречи изменено пользователем ${auth.displayName}: ${when}.`,
  );
  const addedSet = new Set(newlyAddedUserIds);
  const keptIds = Array.from(finalParticipantIds).filter((u) => !addedSet.has(u));
  if (previousMeeting.createdById && !removedUserIds.includes(previousMeeting.createdById)) {
    keptIds.push(previousMeeting.createdById);
  }
  await notifyInternalMeetingRescheduled({
    meeting: updatedMeeting,
    auth,
    userIds: keptIds,
    previousScheduledAt: previousMeeting.scheduledAt,
  });
}

export async function recordAndNotifyOccurrenceRescheduled(params: {
  meeting: typeof callSessions.$inferSelect;
  auth: UserTokenPayload;
  userIds: Iterable<string>;
  originalStartAt: Date;
  previousStartAt: Date;
  newStartAt: Date;
  durationMinutes: number;
  occurrenceIndex: number;
  title?: string | null;
}): Promise<void> {
  const {
    meeting,
    auth,
    userIds,
    originalStartAt,
    previousStartAt,
    newStartAt,
    durationMinutes,
    occurrenceIndex,
    title,
  } = params;
  const tz = normalizeTimezone(meeting.timezone);
  await postSystemMessage(
    meeting.conversationId,
    `Одна встреча серии от ${fmtRuDateTime(previousStartAt, tz)} перенесена на ${fmtRuDateTime(newStartAt, tz)} (${durationMinutes} мин) пользователем ${auth.displayName}.`,
  );
  await notifyInternalMeetingRescheduled({
    meeting,
    auth,
    userIds,
    previousScheduledAt: previousStartAt,
    occurrence: {
      originalStartAt,
      previousStartAt,
      newStartAt,
      durationMinutes,
      occurrenceIndex,
      title,
    },
  });
}

export function hasMeetingOtherAttendees(
  meeting: Pick<
    typeof callSessions.$inferSelect,
    "externalAttendeeEmails" | "optionalExternalAttendeeEmails"
  >,
  userIds: Iterable<string>,
  excludeUserId: string,
): boolean {
  if (
    (meeting.externalAttendeeEmails?.length ?? 0) > 0 ||
    (meeting.optionalExternalAttendeeEmails?.length ?? 0) > 0
  ) {
    return true;
  }
  for (const uid of userIds) {
    if (uid && uid !== excludeUserId) return true;
  }
  return false;
}

export interface NewlySyncedExchangeEvent {
  id?: string;
  ewsItemId: string;
  subject: string;
  startAt: string;
  endAt: string;
  location: string | null;
  organizerName: string | null;
  organizerEmail: string | null;
  isRecurring: boolean;
}

export interface RescheduledExchangeEvent extends NewlySyncedExchangeEvent {
  previousStartAt: string;
  previousEndAt: string;
}

export function deduplicateNewExchangeMeetingsForNotice<T extends NewlySyncedExchangeEvent>(
  events: T[],
): T[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const seenRecurring = new Set<string>();
  const out: T[] = [];
  for (const ev of sorted) {
    if (ev.isRecurring) {
      const seriesKey = `${ev.subject.trim().toLowerCase()}|${(ev.organizerEmail ?? "").trim().toLowerCase()}`;
      if (seenRecurring.has(seriesKey)) continue;
      seenRecurring.add(seriesKey);
    }
    out.push(ev);
  }
  return out;
}

export async function notifyNewExchangeMeetings(
  userId: string,
  newEvents: NewlySyncedExchangeEvent[],
): Promise<void> {
  if (newEvents.length === 0) return;
  const deduped = deduplicateNewExchangeMeetingsForNotice(newEvents);
  if (deduped.length === 0) return;

  await markMeetingsUnseenForUsers(
    deduped.map((ev) => ({ userId, source: "exchange" as const, itemKey: ev.ewsItemId })),
  );

  const prefs = await getUserMeetingNotificationPreferences(userId);
  if (!prefs.notifyNewMeetings) return;

  const io = getSocketServer();
  if (deduped.length > 3) {
    const first = deduped[0]!;
    const title = `Новых встреч из почты: ${deduped.length}`;
    const body = `Ближайшая: «${first.subject}»${first.organizerName ? ` • ${first.organizerName}` : ""}`;
    await createAndEmitUserNotification(io, {
      userId,
      type: "meeting_invited",
      title,
      body,
      payload: {
        source: "exchange",
        externalEventId: first.id ?? first.ewsItemId,
        ewsItemId: first.ewsItemId,
        scheduledAt: first.startAt,
        organizerName: first.organizerName ?? first.organizerEmail ?? null,
        count: deduped.length,
      },
    });
    await sendNewMeetingPush({
      userIds: [userId],
      title,
      body,
      tag: "meeting-new-exchange-batch",
      externalEventId: first.id ?? first.ewsItemId,
      startAt: first.startAt,
    }).catch(() => {});
    return;
  }

  for (const ev of deduped) {
    const org = ev.organizerName?.trim() || ev.organizerEmail?.trim() || "";
    const bodyParts = [`«${ev.subject}»`];
    if (org) bodyParts.push(org);
    if (ev.location?.trim()) bodyParts.push(ev.location.trim().slice(0, 60));
    const title = "Новая встреча (почта)";
    const body = bodyParts.join(" • ");
    await createAndEmitUserNotification(io, {
      userId,
      type: "meeting_invited",
      title,
      body,
      payload: {
        source: "exchange",
        externalEventId: ev.id ?? ev.ewsItemId,
        ewsItemId: ev.ewsItemId,
        scheduledAt: ev.startAt,
        organizerName: org || null,
        ...(ev.location ? { location: ev.location } : {}),
      },
    });
    await sendNewMeetingPush({
      userIds: [userId],
      title,
      body,
      tag: `meeting-new-exchange-${ev.ewsItemId.slice(0, 32)}`,
      externalEventId: ev.id ?? ev.ewsItemId,
      startAt: ev.startAt,
    }).catch(() => {});
  }
}

export async function notifyRescheduledExchangeMeetings(
  userId: string,
  rescheduledEvents: RescheduledExchangeEvent[],
): Promise<void> {
  if (rescheduledEvents.length === 0) return;
  const deduped = deduplicateNewExchangeMeetingsForNotice(rescheduledEvents);
  if (deduped.length === 0) return;

  const io = getSocketServer();
  if (deduped.length > 3) {
    const first = deduped[0]!;
    const title = `Перенесено встреч из почты: ${deduped.length}`;
    const body = `Ближайшая: «${first.subject}»${first.organizerName ? ` • ${first.organizerName}` : ""}`;
    await createAndEmitUserNotification(io, {
      userId,
      type: "meeting_rescheduled",
      title,
      body,
      payload: {
        source: "exchange",
        externalEventId: first.id ?? first.ewsItemId,
        ewsItemId: first.ewsItemId,
        scheduledAt: first.startAt,
        startAt: first.startAt,
        previousScheduledAt: first.previousStartAt,
        organizerName: first.organizerName ?? first.organizerEmail ?? null,
        count: deduped.length,
      },
    });
    await sendMeetingRescheduledPush({
      userIds: [userId],
      title,
      body,
      tag: "meeting-rescheduled-exchange-batch",
      externalEventId: first.id ?? first.ewsItemId,
      startAt: first.startAt,
    }).catch(() => {});
    return;
  }

  for (const ev of deduped) {
    const org = ev.organizerName?.trim() || ev.organizerEmail?.trim() || "";
    const bodyParts = [`«${ev.subject}»`];
    if (org) bodyParts.push(org);
    if (ev.location?.trim()) bodyParts.push(ev.location.trim().slice(0, 60));
    const title = "Встреча перенесена (почта)";
    const body = bodyParts.join(" • ");
    await createAndEmitUserNotification(io, {
      userId,
      type: "meeting_rescheduled",
      title,
      body,
      payload: {
        source: "exchange",
        externalEventId: ev.id ?? ev.ewsItemId,
        ewsItemId: ev.ewsItemId,
        scheduledAt: ev.startAt,
        startAt: ev.startAt,
        previousScheduledAt: ev.previousStartAt,
        organizerName: org || null,
        ...(ev.location ? { location: ev.location } : {}),
      },
    });
    await sendMeetingRescheduledPush({
      userIds: [userId],
      title,
      body,
      tag: `meeting-rescheduled-exchange-${ev.ewsItemId.slice(0, 32)}`,
      externalEventId: ev.id ?? ev.ewsItemId,
      startAt: ev.startAt,
    }).catch(() => {});
  }
}
