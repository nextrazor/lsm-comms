import { getZonedParts, zonedPartsToUtcDate } from "./recurrence.js";

export const COMMON_TIMEZONES = [
  "Europe/Moscow",
  "Europe/Samara",
  "Asia/Dubai",
  "Asia/Yekaterinburg",
  "Asia/Novosibirsk",
  "Asia/Krasnoyarsk",
  "Asia/Vladivostok",
  "Europe/Minsk",
  "Asia/Almaty",
  "Europe/London",
  "Europe/Berlin",
  "UTC",
] as const;

export const MEETING_DURATION_MIN_MINUTES = 5;
export const MEETING_DURATION_MAX_MINUTES = 1440;

export const DURATION_PRESETS = [
  { label: "15 м", minutes: 15 },
  { label: "30 м", minutes: 30 },
  { label: "45 м", minutes: 45 },
  { label: "1 ч", minutes: 60 },
  { label: "1.5 ч", minutes: 90 },
  { label: "2 ч", minutes: 120 },
  { label: "3 ч", minutes: 180 },
  { label: "4 ч", minutes: 240 },
  { label: "8 ч", minutes: 480 },
] as const;

export const MEETING_DURATION_OPTIONS = [
  { label: "5 мин", minutes: 5 },
  { label: "15 мин", minutes: 15 },
  { label: "30 мин", minutes: 30 },
  { label: "45 мин", minutes: 45 },
  { label: "1 час", minutes: 60 },
  { label: "1 ч 30 мин", minutes: 90 },
  { label: "2 часа", minutes: 120 },
  { label: "3 часа", minutes: 180 },
  { label: "4 часа", minutes: 240 },
  { label: "6 часов", minutes: 360 },
  { label: "8 часов", minutes: 480 },
  { label: "12 часов", minutes: 720 },
  { label: "16 часов", minutes: 960 },
  { label: "24 часа", minutes: 1440 },
] as const;

export const RESCHEDULE_DURATION_PRESETS = [30, 60, 120, 180, 240] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");

export function clampMeetingDuration(minutes: number, fallback = 60): number {
  if (!Number.isFinite(minutes)) return fallback;
  return Math.max(
    MEETING_DURATION_MIN_MINUTES,
    Math.min(MEETING_DURATION_MAX_MINUTES, Math.round(minutes)),
  );
}

function parseClockMinutes(timeStr: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(timeStr.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function formatClockMinutesHM(totalMinutes: number): {
  timeStr: string;
  dayOffset: number;
} {
  const safe = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
  const dayOffset = Math.floor(safe / 1440);
  const minuteOfDay = safe % 1440;
  return {
    timeStr: `${pad2(Math.floor(minuteOfDay / 60))}:${pad2(minuteOfDay % 60)}`,
    dayOffset,
  };
}

/** Computes end HH:MM and day offset from start time & duration, using true DST instant math when date & timezone are given. */
export function computeEndTimeFromDuration(
  startTimeStr: string,
  durationMinutes: number,
  opts?: { dateStr?: string; timeZone?: string },
): { endTimeStr: string; dayOffset: number } {
  const clamped = clampMeetingDuration(durationMinutes);
  if (opts?.dateStr && opts?.timeZone) {
    const start = parseDateInTimezone(opts.dateStr, startTimeStr, opts.timeZone);
    if (start) {
      const end = new Date(start.getTime() + clamped * 60_000);
      return {
        endTimeStr: formatZonedTimeStr(end, opts.timeZone),
        dayOffset: getZonedDayOffset(start.toISOString(), end.toISOString(), opts.timeZone),
      };
    }
  }
  const startTotal = parseClockMinutes(startTimeStr) ?? 0;
  const formatted = formatClockMinutesHM(startTotal + clamped);
  return {
    endTimeStr: formatted.timeStr,
    dayOffset: formatted.dayOffset,
  };
}

/** Computes clamped `[5, 1440]` duration in minutes from start/end HH:MM (accounting for DST when date & timezone are given). */
export function computeDurationFromStartEnd(
  startTimeStr: string,
  endTimeStr: string,
  opts?: { dateStr?: string; timeZone?: string },
): number {
  if (opts?.dateStr && opts?.timeZone) {
    const start = parseDateInTimezone(opts.dateStr, startTimeStr, opts.timeZone);
    if (start) {
      const endSame = parseDateInTimezone(opts.dateStr, endTimeStr, opts.timeZone);
      if (endSame && endSame.getTime() > start.getTime()) {
        return clampMeetingDuration((endSame.getTime() - start.getTime()) / 60_000);
      }
      const endNext = parseDateInTimezone(shiftDateStr(opts.dateStr, 1), endTimeStr, opts.timeZone);
      if (endNext && endNext.getTime() > start.getTime()) {
        return clampMeetingDuration((endNext.getTime() - start.getTime()) / 60_000);
      }
    }
  }
  const startTotal = parseClockMinutes(startTimeStr);
  const endTotal = parseClockMinutes(endTimeStr);
  if (startTotal === null || endTotal === null) return 60;
  const diff = endTotal - startTotal;
  const wrapped = diff <= 0 ? diff + 1440 : diff;
  return clampMeetingDuration(wrapped);
}

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function parseDateInTimezone(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const tm = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeStr);
  if (!dm || !tm) return null;
  const d = zonedPartsToUtcDate(
    {
      year: Number(dm[1]),
      month: Number(dm[2]),
      day: Number(dm[3]),
      hour: Number(tm[1]),
      minute: Number(tm[2]),
      second: tm[3] ? Number(tm[3]) : 0,
    },
    timeZone,
  );
  return Number.isFinite(d.getTime()) ? d : null;
}

export function shiftDateStr(dateStr: string, deltaDays: number): string {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dm) return dateStr;
  const d = new Date(Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]) + deltaDays));
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function getDayWindowInTimezone(
  dateStr: string,
  timeZone: string,
): { from: Date; to: Date; isoWeekday: number } | null {
  const start = parseDateInTimezone(dateStr, "00:00", timeZone);
  if (!start || !/^(\d{4})-(\d{2})-(\d{2})$/.test(dateStr)) return null;
  const end =
    parseDateInTimezone(shiftDateStr(dateStr, 1), "00:00", timeZone) ??
    new Date(start.getTime() + 86_400_000);
  const sp = getZonedParts(new Date(start.getTime() + 12 * 3_600_000), timeZone);
  const utcDow = new Date(Date.UTC(sp.year, sp.month - 1, sp.day)).getUTCDay();
  return { from: start, to: end, isoWeekday: utcDow === 0 ? 7 : utcDow };
}

export const formatZonedDateStr = (date: Date, timeZone: string): string => {
  const p = getZonedParts(date, timeZone);
  return `${String(p.year).padStart(4, "0")}-${pad2(p.month)}-${pad2(p.day)}`;
};

export const formatZonedTimeStr = (date: Date, timeZone: string): string => {
  const p = getZonedParts(date, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
};

export const formatZonedHM = (iso: string, timeZone: string): string => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? formatZonedTimeStr(d, timeZone) : "--:--";
};

export const toLocalDateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export const toLocalTimeInput = (date: Date): string =>
  `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

export const formatTimeHM = (date: Date): string =>
  date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

export function formatDurationRu(minutes: number): string {
  if (minutes < 60) return `${minutes} мин`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} ч` : `${h} ч ${m} мин`;
}

export function formatCallDuration(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m} мин ${s} с` : `${s} с`;
}

export function getIsoDowFromDateStr(dateStr: string): number {
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3) return 1;
  const [y, m, d] = parts;
  if (
    y === undefined ||
    m === undefined ||
    d === undefined ||
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d)
  ) {
    return 1;
  }
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 0 ? 7 : dow;
}

const isSameLocalDate = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export function isSameCalendarDay(aIso: string, bIso: string): boolean {
  const a = new Date(aIso);
  const b = new Date(bIso);
  return !Number.isNaN(a.getTime()) && !Number.isNaN(b.getTime()) && isSameLocalDate(a, b);
}

function formatDayRel(
  iso: string,
  onToday: (d: Date) => string,
  onOlder: (d: Date, now: Date) => string,
  now = new Date(),
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (isSameLocalDate(date, now)) return onToday(date);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return isSameLocalDate(date, yesterday) ? "Вчера" : onOlder(date, now);
}

export const formatDateSeparator = (iso: string, now = new Date()): string =>
  formatDayRel(
    iso,
    () => "Сегодня",
    (date, ref) =>
      date.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
        ...(date.getFullYear() !== ref.getFullYear() ? { year: "numeric" } : {}),
      }),
    now,
  );

export const formatConversationTime = (iso: string, now = new Date()): string =>
  formatDayRel(
    iso,
    (date) => date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
    (date) => `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}`,
    now,
  );

export function formatMailListDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  if (isSameLocalDate(d, now)) {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDate(d, yesterday)) return "Вчера";
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(/\.$/, "");
  }
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

export function formatMailCardDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  if (isSameLocalDate(d, now)) {
    return `Сегодня, ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  }
  const datePart = d
    .toLocaleDateString("ru-RU", { day: "numeric", month: "short" })
    .replace(/\.$/, "");
  const timePart = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${datePart}, ${timePart}`;
}

export interface DaySegment {
  dayKey: string;
  startMin: number;
  durationMin: number;
  isContinuation: boolean;
  continuesNextDay: boolean;
}

/** Splits `[startMs, endMs)` into local calendar day segments (up to 8 days). */
export function splitIntervalIntoDaySegments(startMs: number, endMs: number): DaySegment[] {
  if (!Number.isFinite(startMs)) return [];
  const resolvedEnd = Number.isFinite(endMs) && endMs > startMs ? endMs : startMs + 60 * 60_000;
  const endDate = new Date(resolvedEnd);
  const segments: DaySegment[] = [];
  let cur = new Date(startMs);
  for (let idx = 0; idx < 8; idx++) {
    const dayStart = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), 0, 0, 0, 0);
    const nextDayStart = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1, 0, 0, 0, 0);
    const segStartMin = idx === 0 ? cur.getHours() * 60 + cur.getMinutes() : 0;
    if (resolvedEnd <= nextDayStart.getTime()) {
      const segEndMin =
        resolvedEnd === nextDayStart.getTime()
          ? 1440
          : Math.min(
              1440,
              endDate.getHours() * 60 + endDate.getMinutes() + (endDate.getSeconds() > 0 ? 1 : 0),
            );
      segments.push({
        dayKey: toLocalDateKey(dayStart),
        startMin: segStartMin,
        durationMin: Math.max(1, segEndMin - segStartMin),
        isContinuation: idx > 0,
        continuesNextDay: false,
      });
      break;
    }
    segments.push({
      dayKey: toLocalDateKey(dayStart),
      startMin: segStartMin,
      durationMin: Math.max(1, 1440 - segStartMin),
      isContinuation: idx > 0,
      continuesNextDay: true,
    });
    cur = nextDayStart;
  }
  return segments;
}

function diffCalendarDays(fromDateStr: string, toDateStr: string): number {
  const fm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDateStr);
  const tm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDateStr);
  if (!fm || !tm) return 0;
  return Math.round(
    (Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3])) -
      Date.UTC(Number(fm[1]), Number(fm[2]) - 1, Number(fm[3]))) /
      86_400_000,
  );
}

/** Returns non-negative calendar day offset between two ISO timestamps in `timezone`. */
export function getZonedDayOffset(startIso: string, endIso: string, timezone: string): number {
  const sMs = Date.parse(startIso);
  const eMs = Date.parse(endIso);
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) return 0;
  return Math.max(
    0,
    diffCalendarDays(
      formatZonedDateStr(new Date(sMs), timezone),
      formatZonedDateStr(new Date(eMs), timezone),
    ),
  );
}

/** Computes non-working timeline bands `[startMin, endMin]` across 1+ calendar days. */
export function computeNonWorkingBands(
  startMin: number,
  endMin: number,
  baseIsoWeekday: number,
  workingHours: { daysOfWeek: readonly number[]; startMinutes: number; endMinutes: number },
): Array<{ startMin: number; endMin: number }> {
  if (endMin <= startMin) return [];
  const raw: Array<{ startMin: number; endMin: number }> = [];
  const firstDay = Math.floor(startMin / 1440);
  const lastDay = Math.floor((endMin - 1) / 1440);
  for (let dayOffset = firstDay; dayOffset <= lastDay; dayOffset++) {
    const dayBase = dayOffset * 1440;
    const segS = Math.max(startMin, dayBase);
    const segE = Math.min(endMin, dayBase + 1440);
    const isoDow = ((((baseIsoWeekday - 1 + dayOffset) % 7) + 7) % 7) + 1;
    if (!workingHours.daysOfWeek.includes(isoDow)) {
      raw.push({ startMin: segS, endMin: segE });
      continue;
    }
    const whS = dayBase + workingHours.startMinutes;
    const whE = dayBase + workingHours.endMinutes;
    if (segS < Math.min(segE, whS)) raw.push({ startMin: segS, endMin: Math.min(segE, whS) });
    if (Math.max(segS, whE) < segE) raw.push({ startMin: Math.max(segS, whE), endMin: segE });
  }
  const merged: Array<{ startMin: number; endMin: number }> = [];
  for (const band of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.endMin === band.startMin) prev.endMin = band.endMin;
    else merged.push({ ...band });
  }
  return merged;
}

/** Shifts a recurring series anchor by calendar day delta and new wall-clock time across DST when timezone is given. */
export function computeRescheduledSeriesStartIso(
  eventStartIso: string,
  meetingScheduledAtIso: string | null | undefined,
  nextStartIso: string,
  isRecurring: boolean,
  timeZone?: string,
): string {
  if (!isRecurring || !meetingScheduledAtIso) return nextStartIso;
  const eventMs = Date.parse(eventStartIso);
  const nextMs = Date.parse(nextStartIso);
  const baseMs = Date.parse(meetingScheduledAtIso);
  if (!Number.isFinite(eventMs) || !Number.isFinite(nextMs) || !Number.isFinite(baseMs)) {
    return nextStartIso;
  }
  if (timeZone) {
    const dayDelta = diffCalendarDays(
      formatZonedDateStr(new Date(eventMs), timeZone),
      formatZonedDateStr(new Date(nextMs), timeZone),
    );
    const shiftedAnchorDate = shiftDateStr(
      formatZonedDateStr(new Date(baseMs), timeZone),
      dayDelta,
    );
    const resolved = parseDateInTimezone(
      shiftedAnchorDate,
      formatZonedTimeStr(new Date(nextMs), timeZone),
      timeZone,
    );
    if (resolved) return resolved.toISOString();
  }
  return new Date(baseMs + (nextMs - eventMs)).toISOString();
}

/** Resolves a wall-clock timeline minute (`0..2880`) in `timeZone` accurately across DST days. */
export function getZonedTimelineMinuteMs(
  dateStr: string,
  minuteOfDay: number,
  timeZone: string,
  fallbackBaseMs: number,
): number {
  const dayOffset = Math.floor(minuteOfDay / 1440);
  const localMin = ((minuteOfDay % 1440) + 1440) % 1440;
  const targetDate = dayOffset === 0 ? dateStr : shiftDateStr(dateStr, dayOffset);
  const hm = `${pad2(Math.floor(localMin / 60))}:${pad2(localMin % 60)}`;
  return (
    parseDateInTimezone(targetDate, hm, timeZone)?.getTime() ??
    fallbackBaseMs + minuteOfDay * 60_000
  );
}

/** Maps a UTC epoch timestamp to wall-clock timeline minutes relative to `anchorDateStr` in `timeZone`. */
export function getZonedTimelineMinutesFromTimestamp(
  tsMs: number,
  anchorDateStr: string,
  timeZone: string,
): number {
  if (!Number.isFinite(tsMs)) return 0;
  const p = getZonedParts(new Date(tsMs), timeZone);
  const zonedDateStr = `${String(p.year).padStart(4, "0")}-${pad2(p.month)}-${pad2(p.day)}`;
  const dayOffset = diffCalendarDays(anchorDateStr, zonedDateStr);
  return dayOffset * 1440 + p.hour * 60 + p.minute + p.second / 60;
}

/** Formats local equivalent range with shifted short start date when `localTz` crosses midnight relative to `meetingTz`. */
export function formatLocalEquivalentTimeRange(
  startAtIso: string,
  endAtIso: string,
  meetingTz: string,
  localTz: string,
): string | null {
  if (!localTz || !meetingTz || localTz === meetingTz) return null;
  const start = new Date(startAtIso);
  const end = new Date(endAtIso);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;
  const meetingStartDate = formatZonedDateStr(start, meetingTz);
  const localStartDate = formatZonedDateStr(start, localTz);
  let datePrefix = "";
  if (localStartDate !== meetingStartDate) {
    try {
      datePrefix = `${start
        .toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: localTz })
        .replace(/\.$/, "")}, `;
    } catch {
      datePrefix = `${localStartDate}, `;
    }
  }
  const localDayOff = getZonedDayOffset(startAtIso, endAtIso, localTz);
  const daySuffix = localDayOff > 0 ? ` (+${localDayOff} д.)` : "";
  return `${datePrefix}${formatZonedHM(startAtIso, localTz)} – ${formatZonedHM(endAtIso, localTz)}${daySuffix}`;
}
