import {
  DEFAULT_MEETING_NOTIFICATION_PREFERENCES,
  DEFAULT_MEETING_REMINDER_MINUTES,
  expandMeetingOccurrences,
  formatMeetingReminderTitleRu,
  isMeetingReminderDue,
  MAX_MEETING_REMINDER_MINUTES,
  type MarkMeetingsSeenInput,
  type MeetingNotificationPreferencesDTO,
  type MeetingOccurrenceOverrideDTO,
  normalizeMeetingReminderMinutes,
  normalizeTimezone,
  type UpdateMeetingNotificationPreferencesInput,
} from "@lsm/shared";
import { and, eq, gt, inArray, isNotNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  exchangeExternalEvents,
  meetingOccurrenceOverrides,
  meetingParticipants,
  meetingReminderDeliveries,
  userMeetingNotificationPrefs,
  userUnseenMeetings,
} from "../db/schema.js";
import { fireAndForget } from "../lib/async-helpers.js";
import { toIso, toOverrideDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { sendMeetingReminderPush } from "./meeting-push.js";
import { createAndEmitUserNotification } from "./system-message.js";

const POLL_INTERVAL_MS = 30_000;
const CLEANUP_INTERVAL_MS = 60 * 60_000;

function toPrefsDto(
  row?: typeof userMeetingNotificationPrefs.$inferSelect | null,
): MeetingNotificationPreferencesDTO {
  if (!row) {
    return {
      remindersEnabled: DEFAULT_MEETING_NOTIFICATION_PREFERENCES.remindersEnabled,
      reminderMinutes: [...DEFAULT_MEETING_REMINDER_MINUTES],
      notifyNewMeetings: DEFAULT_MEETING_NOTIFICATION_PREFERENCES.notifyNewMeetings,
    };
  }
  return {
    remindersEnabled: row.remindersEnabled,
    reminderMinutes: Array.isArray(row.reminderMinutes)
      ? normalizeMeetingReminderMinutes(row.reminderMinutes)
      : [...DEFAULT_MEETING_REMINDER_MINUTES],
    notifyNewMeetings: row.notifyNewMeetings,
  };
}

export async function getUserMeetingNotificationPreferences(
  userId: string,
): Promise<MeetingNotificationPreferencesDTO> {
  const [row] = await db
    .select()
    .from(userMeetingNotificationPrefs)
    .where(eq(userMeetingNotificationPrefs.userId, userId))
    .limit(1);
  return toPrefsDto(row);
}

export async function getUsersMeetingNotificationPreferencesMap(
  userIds: string[],
): Promise<Map<string, MeetingNotificationPreferencesDTO>> {
  const uniq = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, MeetingNotificationPreferencesDTO>();
  if (uniq.length === 0) return map;
  const rows = await db
    .select()
    .from(userMeetingNotificationPrefs)
    .where(inArray(userMeetingNotificationPrefs.userId, uniq));
  const rowById = new Map(rows.map((r) => [r.userId, r]));
  for (const uid of uniq) {
    map.set(uid, toPrefsDto(rowById.get(uid)));
  }
  return map;
}

export async function updateUserMeetingNotificationPreferences(
  userId: string,
  patch: UpdateMeetingNotificationPreferencesInput,
): Promise<MeetingNotificationPreferencesDTO> {
  const current = await getUserMeetingNotificationPreferences(userId);
  const next: MeetingNotificationPreferencesDTO = {
    remindersEnabled: patch.remindersEnabled ?? current.remindersEnabled,
    reminderMinutes:
      patch.reminderMinutes !== undefined
        ? normalizeMeetingReminderMinutes(patch.reminderMinutes)
        : current.reminderMinutes,
    notifyNewMeetings: patch.notifyNewMeetings ?? current.notifyNewMeetings,
  };
  const now = new Date();
  await db
    .insert(userMeetingNotificationPrefs)
    .values({
      userId,
      remindersEnabled: next.remindersEnabled,
      reminderMinutes: next.reminderMinutes,
      notifyNewMeetings: next.notifyNewMeetings,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: userMeetingNotificationPrefs.userId,
      set: {
        remindersEnabled: next.remindersEnabled,
        reminderMinutes: next.reminderMinutes,
        notifyNewMeetings: next.notifyNewMeetings,
        updatedAt: now,
      },
    });
  return next;
}

export async function getUnseenMeetingKeysForUser(userId: string): Promise<{
  meetingIds: Set<string>;
  externalEventIds: Set<string>;
}> {
  const rows = await db
    .select({ source: userUnseenMeetings.source, itemKey: userUnseenMeetings.itemKey })
    .from(userUnseenMeetings)
    .where(eq(userUnseenMeetings.userId, userId));
  const meetingIds = new Set<string>();
  const externalEventIds = new Set<string>();
  for (const r of rows) {
    if (r.source === "lsm") meetingIds.add(r.itemKey);
    else if (r.source === "exchange") externalEventIds.add(r.itemKey);
  }
  return { meetingIds, externalEventIds };
}

async function countUnseenMeetingsForUser(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userUnseenMeetings)
    .where(eq(userUnseenMeetings.userId, userId));
  return Number(row?.count ?? 0);
}

async function emitUnseenCountToUsers(userIds: Iterable<string>): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  const uniq = Array.from(new Set(Array.from(userIds).filter(Boolean)));
  if (uniq.length === 0) return;
  const counts = await db
    .select({
      userId: userUnseenMeetings.userId,
      count: sql<number>`count(*)::int`,
    })
    .from(userUnseenMeetings)
    .where(inArray(userUnseenMeetings.userId, uniq))
    .groupBy(userUnseenMeetings.userId);
  const byUser = new Map(counts.map((c) => [c.userId, Number(c.count ?? 0)]));
  for (const uid of uniq) {
    io.to(`user:${uid}`).emit("calendar:unseen_updated", { unseenCount: byUser.get(uid) ?? 0 });
  }
}

export async function markMeetingsUnseenForUsers(
  entries: Array<{ userId: string; source: "lsm" | "exchange"; itemKey: string }>,
): Promise<void> {
  const clean = entries.filter((e) => e.userId && e.itemKey);
  if (clean.length === 0) return;
  try {
    await db
      .insert(userUnseenMeetings)
      .values(clean.map((e) => ({ userId: e.userId, source: e.source, itemKey: e.itemKey })))
      .onConflictDoNothing();
    await emitUnseenCountToUsers(clean.map((e) => e.userId));
  } catch {
    /* best-effort */
  }
}

export async function markMeetingsSeenForUser(
  userId: string,
  input: MarkMeetingsSeenInput,
): Promise<number> {
  if (input.all) {
    await db.delete(userUnseenMeetings).where(eq(userUnseenMeetings.userId, userId));
  } else {
    const ops: Promise<unknown>[] = [];
    if (input.meetingIds && input.meetingIds.length > 0) {
      ops.push(
        db
          .delete(userUnseenMeetings)
          .where(
            and(
              eq(userUnseenMeetings.userId, userId),
              eq(userUnseenMeetings.source, "lsm"),
              inArray(userUnseenMeetings.itemKey, input.meetingIds),
            ),
          ),
      );
    }
    if (input.externalEventIds && input.externalEventIds.length > 0) {
      ops.push(
        db
          .delete(userUnseenMeetings)
          .where(
            and(
              eq(userUnseenMeetings.userId, userId),
              eq(userUnseenMeetings.source, "exchange"),
              inArray(userUnseenMeetings.itemKey, input.externalEventIds),
            ),
          ),
      );
    }
    if (ops.length > 0) await Promise.all(ops);
  }
  const unseenCount = await countUnseenMeetingsForUser(userId);
  getSocketServer()?.to(`user:${userId}`).emit("calendar:unseen_updated", { unseenCount });
  return unseenCount;
}

export async function clearUnseenMeetingForAllUsers(
  source: "lsm" | "exchange",
  itemKey: string,
): Promise<void> {
  if (!itemKey) return;
  try {
    const removed = await db
      .delete(userUnseenMeetings)
      .where(and(eq(userUnseenMeetings.source, source), eq(userUnseenMeetings.itemKey, itemKey)))
      .returning({ userId: userUnseenMeetings.userId });
    if (removed.length > 0) {
      await emitUnseenCountToUsers(removed.map((r) => r.userId));
    }
  } catch {
    /* best-effort */
  }
}

export async function clearUnseenMeetingForUsers(
  source: "lsm" | "exchange",
  itemKey: string,
  userIds: string[],
): Promise<void> {
  const uniq = Array.from(new Set(userIds.filter(Boolean)));
  if (!itemKey || uniq.length === 0) return;
  try {
    await db
      .delete(userUnseenMeetings)
      .where(
        and(
          eq(userUnseenMeetings.source, source),
          eq(userUnseenMeetings.itemKey, itemKey),
          inArray(userUnseenMeetings.userId, uniq),
        ),
      );
    await emitUnseenCountToUsers(uniq);
  } catch {
    /* best-effort */
  }
}

interface DueReminderCandidate {
  userId: string;
  source: "lsm" | "exchange";
  eventKey: string;
  occurrenceStartAt: Date;
  offsetMinutes: number;
  actualRemainingMinutes: number;
  title: string;
  body: string;
  meetingId?: string;
  slug?: string;
  externalEventId?: string;
  ewsItemId?: string;
  location?: string | null;
}

function fmtMeetingTimeInTz(date: Date, timeZone: string): string {
  try {
    return date.toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: normalizeTimezone(timeZone),
    });
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

async function claimAndDispatchReminder(candidate: DueReminderCandidate): Promise<boolean> {
  const [claimed] = await db
    .insert(meetingReminderDeliveries)
    .values({
      userId: candidate.userId,
      source: candidate.source,
      eventKey: candidate.eventKey,
      occurrenceStartAt: candidate.occurrenceStartAt,
      minutesBefore: candidate.offsetMinutes,
    })
    .onConflictDoNothing()
    .returning({ id: meetingReminderDeliveries.id });
  if (!claimed) return false;

  const io = getSocketServer();
  const startAtIso = candidate.occurrenceStartAt.toISOString();
  await createAndEmitUserNotification(io, {
    userId: candidate.userId,
    type: "meeting_reminder",
    title: candidate.title,
    body: candidate.body,
    payload: {
      source: candidate.source,
      startAt: startAtIso,
      minutesBefore: candidate.actualRemainingMinutes,
      ...(candidate.meetingId ? { meetingId: candidate.meetingId } : {}),
      ...(candidate.slug ? { slug: candidate.slug } : {}),
      ...(candidate.externalEventId ? { externalEventId: candidate.externalEventId } : {}),
      ...(candidate.ewsItemId ? { ewsItemId: candidate.ewsItemId } : {}),
      ...(candidate.location ? { location: candidate.location } : {}),
    },
  });
  await sendMeetingReminderPush({
    userIds: [candidate.userId],
    title: candidate.title,
    body: candidate.body,
    tag: `meeting-rem-${candidate.source}-${candidate.eventKey}-${candidate.offsetMinutes}`,
    meetingId: candidate.meetingId,
    externalEventId: candidate.externalEventId ?? candidate.ewsItemId,
    startAt: startAtIso,
  }).catch(() => {});
  return true;
}

let lastCleanupMs = 0;

async function cleanupOldDeliveriesIfNeeded(nowMs: number): Promise<void> {
  if (nowMs - lastCleanupMs < CLEANUP_INTERVAL_MS) return;
  lastCleanupMs = nowMs;
  const cutoff = new Date(nowMs - 2 * 86_400_000);
  await db
    .delete(meetingReminderDeliveries)
    .where(lt(meetingReminderDeliveries.occurrenceStartAt, cutoff))
    .catch(() => {});
}

export async function pollDueMeetingReminders(nowMs = Date.now()): Promise<number> {
  await cleanupOldDeliveriesIfNeeded(nowMs);

  const customPrefRows = await db.select().from(userMeetingNotificationPrefs);
  const prefsByUser = new Map<string, MeetingNotificationPreferencesDTO>();
  let maxOffsetMinutes = 15;
  for (const row of customPrefRows) {
    const dto = toPrefsDto(row);
    prefsByUser.set(row.userId, dto);
    if (dto.remindersEnabled) {
      for (const m of dto.reminderMinutes) {
        if (m > maxOffsetMinutes) maxOffsetMinutes = m;
      }
    }
  }
  maxOffsetMinutes = Math.min(MAX_MEETING_REMINDER_MINUTES, Math.max(15, maxOffsetMinutes));

  const getPrefsFor = (userId: string): MeetingNotificationPreferencesDTO =>
    prefsByUser.get(userId) ?? DEFAULT_MEETING_NOTIFICATION_PREFERENCES;

  const nowDate = new Date(nowMs);
  const windowEnd = new Date(nowMs + maxOffsetMinutes * 60_000 + 60_000);

  const [meetingRows, extRows] = await Promise.all([
    db
      .select()
      .from(callSessions)
      .where(
        and(
          eq(callSessions.kind, "meeting"),
          ne(callSessions.status, "ended"),
          isNotNull(callSessions.scheduledAt),
          or(
            isNotNull(callSessions.recurrence),
            and(gt(callSessions.scheduledAt, nowDate), lte(callSessions.scheduledAt, windowEnd)),
          ),
        ),
      ),
    db
      .select()
      .from(exchangeExternalEvents)
      .where(
        and(
          eq(exchangeExternalEvents.isCancelled, false),
          eq(exchangeExternalEvents.isAllDay, false),
          gt(exchangeExternalEvents.startAt, nowDate),
          lte(exchangeExternalEvents.startAt, windowEnd),
        ),
      ),
  ]);

  const candidates: DueReminderCandidate[] = [];

  if (meetingRows.length > 0) {
    const meetingIds = meetingRows.map((m) => m.id);
    const [partRows, overrideRows] = await Promise.all([
      db
        .select({
          callSessionId: meetingParticipants.callSessionId,
          userId: meetingParticipants.userId,
          rsvpStatus: meetingParticipants.rsvpStatus,
        })
        .from(meetingParticipants)
        .where(
          and(
            inArray(meetingParticipants.callSessionId, meetingIds),
            ne(meetingParticipants.rsvpStatus, "declined"),
          ),
        ),
      db
        .select()
        .from(meetingOccurrenceOverrides)
        .where(inArray(meetingOccurrenceOverrides.callSessionId, meetingIds)),
    ]);

    const partsByMeeting = new Map<string, Set<string>>();
    for (const p of partRows) {
      let set = partsByMeeting.get(p.callSessionId);
      if (!set) {
        set = new Set();
        partsByMeeting.set(p.callSessionId, set);
      }
      set.add(p.userId);
    }
    const overridesByMeeting = new Map<string, MeetingOccurrenceOverrideDTO[]>();
    for (const o of overrideRows) {
      const list = overridesByMeeting.get(o.callSessionId) ?? [];
      list.push(toOverrideDto(o));
      overridesByMeeting.set(o.callSessionId, list);
    }

    for (const meeting of meetingRows) {
      const recipients = partsByMeeting.get(meeting.id);
      if (!recipients || recipients.size === 0) continue;
      const occurrences = expandMeetingOccurrences({
        meetingId: meeting.id,
        scheduledAt: toIso(meeting.scheduledAt!),
        createdAt: toIso(meeting.createdAt),
        durationMinutes: meeting.durationMinutes,
        timezone: meeting.timezone,
        recurrence: meeting.recurrence,
        overrides: overridesByMeeting.get(meeting.id),
        rangeStart: nowDate,
        rangeEnd: windowEnd,
        includeUnscheduled: false,
      });
      for (const occ of occurrences) {
        const startMs = Date.parse(occ.startAt);
        if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
        const startDate = new Date(startMs);
        const effTitle = occ.overrideTitle ?? meeting.title;
        const timeStr = fmtMeetingTimeInTz(startDate, meeting.timezone);
        for (const userId of recipients) {
          const prefs = getPrefsFor(userId);
          if (!prefs.remindersEnabled || prefs.reminderMinutes.length === 0) continue;
          for (const offsetMin of prefs.reminderMinutes) {
            if (!isMeetingReminderDue({ startMs, nowMs, offsetMinutes: offsetMin })) continue;
            const actualRem = Math.max(1, Math.round((startMs - nowMs) / 60_000));
            candidates.push({
              userId,
              source: "lsm",
              eventKey: `${meeting.id}:${occ.originalStartAt}`,
              occurrenceStartAt: startDate,
              offsetMinutes: offsetMin,
              actualRemainingMinutes: actualRem,
              title: formatMeetingReminderTitleRu(actualRem),
              body: `«${effTitle}» • начало в ${timeStr}`,
              meetingId: meeting.id,
              slug: meeting.inviteSlug,
            });
          }
        }
      }
    }
  }

  for (const ext of extRows) {
    if (ext.myResponseType?.trim().toLowerCase() === "decline") continue;
    const prefs = getPrefsFor(ext.userId);
    if (!prefs.remindersEnabled || prefs.reminderMinutes.length === 0) continue;
    const startMs = ext.startAt.getTime();
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
    for (const offsetMin of prefs.reminderMinutes) {
      if (!isMeetingReminderDue({ startMs, nowMs, offsetMinutes: offsetMin })) continue;
      const actualRem = Math.max(1, Math.round((startMs - nowMs) / 60_000));
      const loc = ext.location?.trim();
      const bodyParts = [`«${ext.subject}»`];
      if (loc) bodyParts.push(loc.slice(0, 80));
      bodyParts.push("Почта / Exchange");
      candidates.push({
        userId: ext.userId,
        source: "exchange",
        eventKey: ext.ewsItemId,
        occurrenceStartAt: ext.startAt,
        offsetMinutes: offsetMin,
        actualRemainingMinutes: actualRem,
        title: formatMeetingReminderTitleRu(actualRem),
        body: bodyParts.join(" • "),
        externalEventId: ext.id,
        ewsItemId: ext.ewsItemId,
        location: ext.location,
      });
    }
  }

  let dispatched = 0;
  for (const cand of candidates) {
    try {
      if (await claimAndDispatchReminder(cand)) dispatched += 1;
    } catch {
      /* continue with other reminders */
    }
  }
  return dispatched;
}

let reminderTimer: ReturnType<typeof setInterval> | null = null;
let reminderRunning = false;

export function startMeetingReminderScheduler(): void {
  if (reminderTimer || process.env.NODE_ENV === "test") return;
  const runTick = async () => {
    if (reminderRunning) return;
    reminderRunning = true;
    try {
      await pollDueMeetingReminders();
    } catch {
      /* ignore transient DB errors */
    } finally {
      reminderRunning = false;
    }
  };
  reminderTimer = setInterval(() => {
    fireAndForget(runTick(), undefined, "pollDueMeetingReminders");
  }, POLL_INTERVAL_MS);
  reminderTimer.unref?.();
}

export function stopMeetingReminderScheduler(): void {
  if (!reminderTimer) return;
  clearInterval(reminderTimer);
  reminderTimer = null;
}
