import {
  type AvailabilityBlockDTO,
  type AvailabilityBusyType,
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  expandMeetingOccurrences,
  getZonedParts,
  type MeetingOccurrenceOverrideDTO,
  type MeetingSummary,
  type WorkingHoursDTO,
} from "@lsm/shared";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import { db } from "../db/index.js";
import { exchangeExternalEvents, meetingOccurrenceOverrides } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { toExternalEventDto, toOverrideDto } from "../lib/serializers.js";
import { getUnseenMeetingKeysForUser } from "./meeting-reminders.js";

const BUSY_SEVERITY: Record<AvailabilityBusyType, number> = {
  free: 0,
  working_elsewhere: 1,
  no_data: 2,
  tentative: 3,
  busy: 4,
  oof: 5,
};

function worseBusyType(a: AvailabilityBusyType, b: AvailabilityBusyType): AvailabilityBusyType {
  return BUSY_SEVERITY[b] > BUSY_SEVERITY[a] ? b : a;
}

export function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function isNearDuplicateBlock(
  existing: AvailabilityBlockDTO[],
  startMs: number,
  endMs: number,
): boolean {
  return existing.some((b) => {
    const bStart = Date.parse(b.startAt);
    const bEnd = Date.parse(b.endAt);
    return Math.abs(bStart - startMs) <= 60_000 && Math.abs(bEnd - endMs) <= 60_000;
  });
}

export function defaultWorkingHours(timezone: string): WorkingHoursDTO {
  return {
    daysOfWeek: [1, 2, 3, 4, 5],
    startMinutes: 9 * 60,
    endMinutes: 18 * 60,
    timezone,
  };
}

export function evaluateAttendeeStatusForRange(
  attendee: {
    blocks: AvailabilityBlockDTO[];
    isExternalMailbox: boolean;
    ewsError: string | null;
    sourceFlags: { lsm: boolean; exchangeEws: boolean; exchangeCache: boolean };
  },
  rangeStartMs: number,
  rangeEndMs: number,
): AvailabilityBusyType {
  let worst: AvailabilityBusyType = "free";
  for (const block of attendee.blocks) {
    const bStart = Date.parse(block.startAt);
    const bEnd = Date.parse(block.endAt);
    if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) continue;
    if (intervalsOverlap(rangeStartMs, rangeEndMs, bStart, bEnd)) {
      worst = worseBusyType(worst, block.busyType);
    }
  }
  if (
    worst === "free" &&
    attendee.isExternalMailbox &&
    (!attendee.sourceFlags.exchangeEws || Boolean(attendee.ewsError))
  ) {
    return "no_data";
  }
  return worst;
}

export function isWithinWorkingHours(
  slotStartMs: number,
  slotEndMs: number,
  workingHoursList: WorkingHoursDTO[],
  timezone: string,
): boolean {
  const sp = getZonedParts(new Date(slotStartMs), timezone);
  const ep = getZonedParts(new Date(slotEndMs - 1000), timezone);
  if (sp.year !== ep.year || sp.month !== ep.month || sp.day !== ep.day) {
    return false;
  }
  const startMin = sp.hour * 60 + sp.minute;
  const endMin = ep.hour * 60 + ep.minute + 1;
  const utcDow = new Date(Date.UTC(sp.year, sp.month - 1, sp.day)).getUTCDay();
  const isoWeekday = utcDow === 0 ? 7 : utcDow;

  for (const wh of workingHoursList) {
    if (!wh.daysOfWeek.includes(isoWeekday)) return false;
    if (startMin < wh.startMinutes || endMin > wh.endMinutes) return false;
  }
  return true;
}

export function clampCalendarRange(rawFrom?: string, rawTo?: string): { from: Date; to: Date } {
  const now = new Date();
  const defaultFrom = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 7 * 86_400_000,
  );
  const defaultTo = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) + 14 * 86_400_000,
  );
  const from = rawFrom ? new Date(rawFrom) : defaultFrom;
  const parsedTo = rawTo ? new Date(rawTo) : defaultTo;

  if (!Number.isFinite(from.getTime()) || !Number.isFinite(parsedTo.getTime())) {
    throw new HttpError(400, "Некорректный диапазон дат from/to");
  }
  if (parsedTo.getTime() <= from.getTime()) {
    throw new HttpError(400, "Дата окончания должна быть позже даты начала");
  }
  const maxSpanMs = 400 * 86_400_000;
  const to =
    parsedTo.getTime() - from.getTime() > maxSpanMs
      ? new Date(from.getTime() + maxSpanMs)
      : parsedTo;
  return { from, to };
}

export type SlimCalendarEventDTO = Omit<CalendarEventDTO, "meeting">;

export async function expandMeetingsToCalendarEvents(params: {
  meetings: MeetingSummary[];
  rangeStart: Date;
  rangeEnd: Date;
  includeUnscheduled: boolean;
}): Promise<SlimCalendarEventDTO[]> {
  const { meetings, rangeStart, rangeEnd, includeUnscheduled } = params;
  const meetingIds = meetings.map((m) => m.id);
  const overrideRows =
    meetingIds.length > 0
      ? await db
          .select()
          .from(meetingOccurrenceOverrides)
          .where(inArray(meetingOccurrenceOverrides.callSessionId, meetingIds))
      : [];

  const overridesByMeeting = new Map<string, MeetingOccurrenceOverrideDTO[]>();
  for (const row of overrideRows) {
    const list = overridesByMeeting.get(row.callSessionId) ?? [];
    list.push(toOverrideDto(row));
    overridesByMeeting.set(row.callSessionId, list);
  }

  const events: SlimCalendarEventDTO[] = [];
  for (const meeting of meetings) {
    const occurrences = expandMeetingOccurrences({
      meetingId: meeting.id,
      scheduledAt: meeting.scheduledAt,
      createdAt: meeting.createdAt,
      durationMinutes: meeting.durationMinutes,
      timezone: meeting.timezone,
      recurrence: meeting.recurrence,
      overrides: overridesByMeeting.get(meeting.id),
      rangeStart,
      rangeEnd,
      includeUnscheduled,
    });
    for (const occ of occurrences) {
      events.push({
        occurrenceId: occ.occurrenceId,
        meetingId: occ.meetingId,
        originalStartAt: occ.originalStartAt,
        startAt: occ.startAt,
        endAt: occ.endAt,
        occurrenceIndex: occ.occurrenceIndex,
        isRecurring: occ.isRecurring,
        isScheduled: occ.isScheduled,
        isModifiedOccurrence: occ.isModifiedOccurrence,
        effectiveTitle: occ.overrideTitle ?? meeting.title,
        effectiveDescription:
          occ.overrideDescription !== null ? occ.overrideDescription : meeting.description,
        effectiveDurationMinutes: occ.overrideDurationMinutes ?? meeting.durationMinutes,
      });
    }
  }
  events.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  return events;
}

export async function fetchUserExternalEvents(
  userId: string,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<ExchangeExternalEventDTO[]> {
  const [extRows, unseen] = await Promise.all([
    db
      .select()
      .from(exchangeExternalEvents)
      .where(
        and(
          eq(exchangeExternalEvents.userId, userId),
          lt(exchangeExternalEvents.startAt, rangeEnd),
          gt(exchangeExternalEvents.endAt, rangeStart),
        ),
      )
      .orderBy(asc(exchangeExternalEvents.startAt)),
    getUnseenMeetingKeysForUser(userId),
  ]);

  return extRows.map((row) => {
    const dto = toExternalEventDto(row);
    return unseen.externalEventIds.has(row.ewsItemId) ? { ...dto, isNew: true } : dto;
  });
}
