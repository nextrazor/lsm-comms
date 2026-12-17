import { type MeetingSummary, normalizeTimezone } from "@lsm/shared";
import type { callSessions } from "../db/schema.js";
import { toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { UserTokenPayload } from "./auth.js";
import { sendNewMeetingPush } from "./meeting-push.js";
import {
  getUnseenMeetingKeysForUser,
  getUserMeetingNotificationPreferences,
  getUsersMeetingNotificationPreferencesMap,
  markMeetingsUnseenForUsers,
} from "./meeting-reminders.js";
import {
  createAndEmitUserNotification,
  createAndEmitUserNotificationsBatch,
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

export function deduplicateNewExchangeMeetingsForNotice(
  events: NewlySyncedExchangeEvent[],
): NewlySyncedExchangeEvent[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const seenRecurring = new Set<string>();
  const out: NewlySyncedExchangeEvent[] = [];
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
