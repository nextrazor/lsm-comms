import type { MeetingListEntry } from "./meetings-list.js";
import { getZonedParts, normalizeTimezone } from "./recurrence.js";

function getFallbackTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function formatMeetingTimeHM(
  iso: string | null | undefined,
  timezone?: string | null,
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  const tz = normalizeTimezone(timezone ?? getFallbackTimezone());
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: tz,
    }).format(d);
  } catch {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatMeetingRelativeDay(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
  timezone?: string | null,
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const tz = normalizeTimezone(timezone ?? getFallbackTimezone());
  const target = getZonedParts(d, tz);
  const now = getZonedParts(new Date(nowMs), tz);
  const dayDiff = Math.round(
    (Date.UTC(target.year, target.month - 1, target.day) -
      Date.UTC(now.year, now.month - 1, now.day)) /
      86_400_000,
  );
  if (dayDiff === 0) return "Сегодня";
  if (dayDiff === 1) return "Завтра";
  if (dayDiff === -1) return "Вчера";
  try {
    const sameYear = target.year === now.year;
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: tz,
    })
      .format(d)
      .replace(/\.$/, "");
  } catch {
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
  }
}

export function formatUpcomingMeetingsTitle(
  upcomingDayIso: string | null | undefined,
  nowMs: number = Date.now(),
  timezone?: string | null,
): string {
  if (!upcomingDayIso) return "Предстоящие";
  const d = new Date(upcomingDayIso);
  if (!Number.isFinite(d.getTime())) return "Предстоящие";
  const tz = normalizeTimezone(timezone ?? getFallbackTimezone());
  const target = getZonedParts(d, tz);
  const now = getZonedParts(new Date(nowMs), tz);
  const dayDiff = Math.round(
    (Date.UTC(target.year, target.month - 1, target.day) -
      Date.UTC(now.year, now.month - 1, now.day)) /
      86_400_000,
  );
  const sameYear = target.year === now.year;
  try {
    const datePart = new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: tz,
    })
      .format(d)
      .replace(/\s*г\.$/, "")
      .replace(/\.(\s+\d{4})$/, "$1")
      .replace(/\.$/, "");
    if (dayDiff === 1) return `Предстоящие · завтра, ${datePart}`;
    const weekdayPart = new Intl.DateTimeFormat("ru-RU", {
      weekday: "short",
      timeZone: tz,
    })
      .format(d)
      .replace(/\.$/, "");
    return `Предстоящие · ${weekdayPart}, ${datePart}`;
  } catch {
    const fallback = formatMeetingRelativeDay(upcomingDayIso, nowMs, tz);
    return fallback ? `Предстоящие · ${fallback.toLowerCase()}` : "Предстоящие";
  }
}

export function formatMeetingCountdownLabel(
  entry: Pick<MeetingListEntry, "isLiveNow" | "isOpenForJoin" | "minutesUntilStart">,
): string | null {
  if (entry.isLiveNow) return "Идёт";
  const mins = entry.minutesUntilStart;
  if (mins === null) return null;
  if (mins <= 0) return null;
  if (mins < 60) return `Через ${mins} мин`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs <= 6) return rem >= 10 ? `Через ${hrs} ч ${rem} м` : `Через ${hrs} ч`;
  return null;
}

export function formatCallDurationShort(durationSec: number | null | undefined): string {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec < 0) {
    return "";
  }
  const sec = Math.round(durationSec);
  if (sec < 60) return `${sec} сек`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} мин`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs} ч ${remMin} мин` : `${hrs} ч`;
}
