import { expandMeetingOccurrences } from "./recurrence.js";
import type { CallStatus, MeetingOccurrenceOverrideDTO, MeetingRecurrenceRule } from "./types.js";

export const SCHEDULED_MEETING_EARLY_JOIN_MINUTES = 30;
export const SCHEDULED_MEETING_EARLY_JOIN_MS = SCHEDULED_MEETING_EARLY_JOIN_MINUTES * 60_000;
export const EMPTY_MEETING_AUTO_END_MINUTES = 5;
export const EMPTY_MEETING_AUTO_END_MS = EMPTY_MEETING_AUTO_END_MINUTES * 60_000;

export interface MeetingScheduleInput {
  id?: string;
  kind?: string;
  status?: CallStatus;
  scheduledAt: Date | string | null;
  createdAt?: Date | string | null;
  durationMinutes?: number | null;
  timezone?: string | null;
  recurrence?: MeetingRecurrenceRule | null;
  overrides?: MeetingOccurrenceOverrideDTO[];
}

export type MeetingJoinAvailability =
  | { status: "available"; opensAt: string | null; startsAt: string | null; message: null }
  | { status: "too_early"; opensAt: string; startsAt: string; message: string }
  | { status: "ended"; opensAt: null; startsAt: string | null; message: string };

function toMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function isRecurringRule(rule: MeetingRecurrenceRule | null | undefined): boolean {
  return Boolean(rule && rule.frequency !== "none");
}

function formatOpenTimeLabel(opensAtMs: number, nowMs: number, timezone?: string | null): string {
  const openDate = new Date(opensAtMs);
  const nowDate = new Date(nowMs);
  const optsBase: Intl.DateTimeFormatOptions = timezone ? { timeZone: timezone } : {};
  try {
    const dayFmt = new Intl.DateTimeFormat("ru-RU", {
      ...optsBase,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const sameDay = dayFmt.format(openDate) === dayFmt.format(nowDate);
    if (sameDay) {
      return new Intl.DateTimeFormat("ru-RU", {
        ...optsBase,
        hour: "2-digit",
        minute: "2-digit",
      }).format(openDate);
    }
    return new Intl.DateTimeFormat("ru-RU", {
      ...optsBase,
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(openDate);
  } catch {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(openDate);
  }
}

export function formatMeetingTooEarlyMessage(
  opensAtMs: number,
  nowMs: number = Date.now(),
  timezone?: string | null,
): string {
  const label = formatOpenTimeLabel(opensAtMs, nowMs, timezone);
  return `Встреча ещё не началась. Подключиться можно за ${SCHEDULED_MEETING_EARLY_JOIN_MINUTES} минут до начала (с ${label}).`;
}

export function getMeetingJoinAvailability(
  meeting: MeetingScheduleInput,
  nowMs: number = Date.now(),
): MeetingJoinAvailability {
  const baseStartMs = toMs(meeting.scheduledAt);
  const baseStartIso = baseStartMs !== null ? new Date(baseStartMs).toISOString() : null;

  if (meeting.status === "ended") {
    return {
      status: "ended",
      opensAt: null,
      startsAt: baseStartIso,
      message: "Встреча уже завершена",
    };
  }

  if (baseStartMs === null) {
    return { status: "available", opensAt: null, startsAt: null, message: null };
  }

  const durationMinutes = Math.max(5, meeting.durationMinutes || 60);
  const durationMs = durationMinutes * 60_000;

  if (!isRecurringRule(meeting.recurrence)) {
    const opensAtMs = baseStartMs - SCHEDULED_MEETING_EARLY_JOIN_MS;
    const opensAtIso = new Date(opensAtMs).toISOString();
    if (nowMs < opensAtMs) {
      return {
        status: "too_early",
        opensAt: opensAtIso,
        startsAt: baseStartIso!,
        message: formatMeetingTooEarlyMessage(opensAtMs, nowMs, meeting.timezone),
      };
    }
    return {
      status: "available",
      opensAt: opensAtIso,
      startsAt: baseStartIso,
      message: null,
    };
  }

  // Recurring meeting: check if any occurrence is currently active, recently ended (2h grace for
  // overrun discussions), or starting within the early-join window.
  const overrunGraceMs = 2 * 60 * 60_000;
  const searchBackMs = durationMs + overrunGraceMs;
  const activeOrSoon = expandMeetingOccurrences({
    meetingId: meeting.id ?? "meeting",
    scheduledAt: new Date(baseStartMs),
    createdAt: meeting.createdAt ?? new Date(baseStartMs),
    durationMinutes,
    timezone: meeting.timezone || "UTC",
    recurrence: meeting.recurrence ?? null,
    overrides: meeting.overrides,
    rangeStart: new Date(nowMs - searchBackMs),
    rangeEnd: new Date(nowMs + SCHEDULED_MEETING_EARLY_JOIN_MS + 60_000),
    maxOccurrences: 32,
  });

  for (const occ of activeOrSoon) {
    const occStartMs = Date.parse(occ.startAt);
    const occEndMs = Date.parse(occ.endAt);
    if (!Number.isFinite(occStartMs) || !Number.isFinite(occEndMs)) continue;
    const occOpensAtMs = occStartMs - SCHEDULED_MEETING_EARLY_JOIN_MS;
    if (nowMs >= occOpensAtMs && nowMs <= occEndMs + overrunGraceMs) {
      return {
        status: "available",
        opensAt: new Date(occOpensAtMs).toISOString(),
        startsAt: occ.startAt,
        message: null,
      };
    }
  }

  // Otherwise look for the next upcoming occurrence (up to 400 days ahead).
  const upcoming = expandMeetingOccurrences({
    meetingId: meeting.id ?? "meeting",
    scheduledAt: new Date(baseStartMs),
    createdAt: meeting.createdAt ?? new Date(baseStartMs),
    durationMinutes,
    timezone: meeting.timezone || "UTC",
    recurrence: meeting.recurrence ?? null,
    overrides: meeting.overrides,
    rangeStart: new Date(Math.min(nowMs, baseStartMs)),
    rangeEnd: new Date(Math.max(nowMs, baseStartMs) + 400 * 86_400_000),
    maxOccurrences: 50,
  });

  const nextOcc = upcoming.find((occ) => {
    const sMs = Date.parse(occ.startAt);
    return Number.isFinite(sMs) && sMs - SCHEDULED_MEETING_EARLY_JOIN_MS > nowMs;
  });

  if (nextOcc) {
    const nextStartMs = Date.parse(nextOcc.startAt);
    const nextOpensAtMs = nextStartMs - SCHEDULED_MEETING_EARLY_JOIN_MS;
    return {
      status: "too_early",
      opensAt: new Date(nextOpensAtMs).toISOString(),
      startsAt: nextOcc.startAt,
      message: formatMeetingTooEarlyMessage(nextOpensAtMs, nowMs, meeting.timezone),
    };
  }

  // No future occurrences left in the series: don't claim "too early".
  return {
    status: "available",
    opensAt: null,
    startsAt: baseStartIso,
    message: null,
  };
}

/**
 * Determines whether a LiveKit `room_finished` webhook should permanently mark
 * the call session as `ended`.
 *
 * - Direct calls and instant (unscheduled) meetings end when the SFU room closes.
 * - Recurring meetings never auto-end on `room_finished` (each occurrence reuses the room).
 * - Single scheduled meetings only auto-end on `room_finished` after their scheduled end time
 *   so early joins (e.g. testing mic 25 min before start) or mid-meeting reconnects don't kill
 *   the meeting permanently.
 */
export function shouldAutoEndOnRoomFinished(
  meeting: Pick<MeetingScheduleInput, "kind" | "scheduledAt" | "durationMinutes" | "recurrence">,
  nowMs: number = Date.now(),
): boolean {
  if (meeting.kind === "direct_call") return true;
  const startMs = toMs(meeting.scheduledAt);
  if (startMs === null) return true;
  if (isRecurringRule(meeting.recurrence)) return false;
  const durationMinutes = Math.max(5, meeting.durationMinutes || 60);
  const scheduledEndMs = startMs + durationMinutes * 60_000;
  return nowMs >= scheduledEndMs;
}

export function hasFutureRecurringOccurrence(
  meeting: Pick<
    MeetingScheduleInput,
    "id" | "scheduledAt" | "createdAt" | "durationMinutes" | "timezone" | "recurrence" | "overrides"
  >,
  nowMs: number = Date.now(),
): boolean {
  const startMs = toMs(meeting.scheduledAt);
  if (startMs === null || !isRecurringRule(meeting.recurrence)) return false;
  const durationMinutes = Math.max(5, meeting.durationMinutes || 60);
  const futureOccs = expandMeetingOccurrences({
    meetingId: meeting.id ?? "meeting",
    scheduledAt: new Date(startMs),
    createdAt: meeting.createdAt ?? new Date(startMs),
    durationMinutes,
    timezone: meeting.timezone || "UTC",
    recurrence: meeting.recurrence ?? null,
    overrides: meeting.overrides,
    rangeStart: new Date(nowMs - durationMinutes * 60_000),
    rangeEnd: new Date(Math.max(nowMs, startMs) + 400 * 86_400_000),
    maxOccurrences: 5,
  });
  return futureOccs.some((occ) => {
    const endMs = Date.parse(occ.endAt);
    return Number.isFinite(endMs) && endMs > nowMs;
  });
}

/**
 * Determines whether a call/meeting should permanently transition to `ended` after all human
 * participants have left and the room stayed empty for at least `EMPTY_MEETING_AUTO_END_MS` (5 min).
 *
 * - Direct calls and instant (unscheduled) meetings always auto-end after 5 min empty.
 * - Single scheduled meetings auto-end 5 min after everyone leaves once the meeting has actually
 *   started (`emptySinceMs >= scheduledAt`) or after the scheduled end time; early pre-start
 *   device checks (`emptySinceMs < scheduledAt`) do not kill the upcoming meeting.
 * - Recurring meetings stay open while future occurrences remain; only the live session is torn
 *   down after 5 min empty (unless the series has no remaining future occurrences).
 */
export function shouldAutoEndMeetingAfterEmptyTimeout(
  meeting: Pick<
    MeetingScheduleInput,
    | "id"
    | "kind"
    | "scheduledAt"
    | "createdAt"
    | "durationMinutes"
    | "timezone"
    | "recurrence"
    | "overrides"
  >,
  emptySinceMs: number,
  nowMs: number = Date.now(),
): boolean {
  if (!Number.isFinite(emptySinceMs) || nowMs - emptySinceMs < EMPTY_MEETING_AUTO_END_MS) {
    return false;
  }
  if (meeting.kind === "direct_call") return true;
  const startMs = toMs(meeting.scheduledAt);
  if (startMs === null) return true;
  if (isRecurringRule(meeting.recurrence)) {
    return !hasFutureRecurringOccurrence(meeting, nowMs) && emptySinceMs >= startMs;
  }
  if (emptySinceMs >= startMs) return true;
  const durationMinutes = Math.max(5, meeting.durationMinutes || 60);
  const scheduledEndMs = startMs + durationMinutes * 60_000;
  return nowMs >= scheduledEndMs;
}

/**
 * Determines whether an existing `ended` scheduled meeting should be automatically
 * recovered back to `active` on server startup (fixing meetings prematurely closed
 * by legacy `room_finished` auto-end behavior).
 */
export function shouldRecoverPrematurelyEndedMeeting(
  meeting: Pick<
    MeetingScheduleInput,
    | "id"
    | "kind"
    | "status"
    | "scheduledAt"
    | "createdAt"
    | "durationMinutes"
    | "timezone"
    | "recurrence"
  >,
  opts: { endedByActorRole?: string | null; endedReason?: string | null; nowMs?: number } = {},
): boolean {
  if (meeting.kind === "direct_call" || meeting.status !== "ended") return false;
  if (opts.endedByActorRole && opts.endedByActorRole !== "system") return false;
  if (opts.endedReason === "empty_timeout") return false;
  const startMs = toMs(meeting.scheduledAt);
  if (startMs === null) return false;
  const nowMs = opts.nowMs ?? Date.now();
  if (shouldAutoEndOnRoomFinished(meeting, nowMs)) return false;

  if (!isRecurringRule(meeting.recurrence)) return true;

  return hasFutureRecurringOccurrence(meeting, nowMs);
}
