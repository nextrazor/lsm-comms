import { getZonedParts, zonedPartsToUtcDate } from "@lsm/shared/client";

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

const pad2 = (n: number) => String(n).padStart(2, "0");

export function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function parseDateInTimezone(dateStr: string, timeStr: string, timeZone: string): Date | null {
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

export function getDayWindowInTimezone(
  dateStr: string,
  timeZone: string,
): { from: Date; to: Date; isoWeekday: number } | null {
  const start = parseDateInTimezone(dateStr, "00:00", timeZone);
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!start || !dm) return null;
  const nextUtc = new Date(Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]) + 1));
  const nextStr = `${String(nextUtc.getUTCFullYear()).padStart(4, "0")}-${pad2(nextUtc.getUTCMonth() + 1)}-${pad2(nextUtc.getUTCDate())}`;
  const end = parseDateInTimezone(nextStr, "00:00", timeZone) ?? new Date(start.getTime() + 86_400_000);
  const sp = getZonedParts(new Date(start.getTime() + 12 * 3_600_000), timeZone);
  const utcDow = new Date(Date.UTC(sp.year, sp.month - 1, sp.day)).getUTCDay();
  return { from: start, to: end, isoWeekday: utcDow === 0 ? 7 : utcDow };
}

export function shiftDateStr(dateStr: string, deltaDays: number): string {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dm) return dateStr;
  const d = new Date(Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]) + deltaDays));
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function formatZonedDateStr(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.year).padStart(4, "0")}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function formatZonedTimeStr(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function formatZonedHM(iso: string, timeZone: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? formatZonedTimeStr(d, timeZone) : "--:--";
}

export function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function toLocalTimeInput(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatTimeHM(date: Date): string {
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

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
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 1;
  const dow = new Date(parts[0]!, parts[1]! - 1, parts[2]!).getDay();
  return dow === 0 ? 7 : dow;
}
