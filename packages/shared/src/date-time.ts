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

export const DURATION_PRESETS = [
  { label: "15 м", minutes: 15 },
  { label: "30 м", minutes: 30 },
  { label: "45 м", minutes: 45 },
  { label: "1 ч", minutes: 60 },
  { label: "1.5 ч", minutes: 90 },
  { label: "2 ч", minutes: 120 },
] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");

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
