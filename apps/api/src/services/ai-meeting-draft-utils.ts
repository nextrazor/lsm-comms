import {
  type AttendeeAvailabilityDTO,
  type CalendarAvailabilityResponseDTO,
  getZonedParts,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared";
import { resolveAvailabilityQueryEndMs } from "./availability-slots.js";
import { evaluateAttendeeStatusForRange, isWithinWorkingHours } from "./calendar-expansion.js";

export const WB = "(?<![а-яёa-z0-9])";
export const WE = "(?![а-яёa-z0-9])";
export const rx = (p: string): RegExp => new RegExp(`${WB}(?:${p})${WE}`, "i");

export const TIME_WINDOWS: ReadonlyArray<readonly [RegExp, number, number]> = [
  [rx("утром|в\\s+первой\\s+половине\\s+дня"), 540, 750],
  [rx("после\\s+обеда|во\\s+второй\\s+половине\\s+дня"), 780, 1080],
  [rx("днем"), 720, 960],
  [rx("вечером"), 960, 1200],
];

export const TITLE_STRIP: ReadonlyArray<RegExp> = [
  "(?:сегодня|завтра|послезавтра)",
  "через\\s+\\d+\\s*(?:дн(?:я|ей)|день|час(?:а|ов)?|мин(?:ут[уы]?)?)",
  "(?:в|во|после|со?)\\s+(?:понедельник|вторник|среду|среды|четверг|четверга|пятницу|пятницы|субботу|субботы|воскресенье|воскресенья)",
  "на\\s+(?:следующей|этой)\\s+неделе",
  "(?:с\\s+)?\\d{1,2}[:.]\\d{2}\\s*(?:до|[-–—])\\s*\\d{1,2}[:.]\\d{2}",
  "(?:в|после|до)\\s+\\d{1,2}(?:[:.]\\d{2})?(?:\\s*(?:утра|дня|вечера|ночи))?",
  "на\\s+(?:\\d+(?:[.,]\\d+)?\\s*(?:час(?:а|ов)?|ч|мин(?:ут[уы]?)?|м)|полчаса|полтора\\s+часа|час)",
  "(?:каждый\\s+день|ежедневно|по\\s+будням|каждую\\s+неделю|еженедельно|каждый\\s+месяц)",
  "(?:утром|днём|днем|вечером|в\\s+полдень)",
].map((p) => new RegExp(`${WB}${p}${WE}`, "gi"));

/** Clamps an AI meeting draft duration into the 5..1440 minute range rounded to 5m. */
export function clampAiDraftDuration(mins: number): number {
  return !Number.isFinite(mins) || mins <= 0
    ? 60
    : Math.max(5, Math.min(1440, Math.round(mins / 5) * 5));
}

export function pluralRu(n: number): string {
  const a = Math.abs(n) % 100;
  const l = a % 10;
  return `${n} ${a >= 11 && a <= 19 ? "участников" : l === 1 ? "участник" : l >= 2 && l <= 4 ? "участника" : "участников"}`;
}

export function sumNames(names: string[]): string {
  return names.length <= 3
    ? names.join(", ")
    : `${names.slice(0, 3).join(", ")} и ещё ${names.length - 3}`;
}

/** Extracts explicit meeting duration (`5..1440` min) while ignoring clock-time bounds like `"до 18 часов"`. */
export function parseExplicitDurationMinutes(lower: string): number | null {
  if (rx("полтора\\s+часа").test(lower)) return 90;
  if (rx("полчаса").test(lower)) return 30;
  const prefMin = rx(
    "(?:на|длительностью|продолжительностью)\\s+(\\d{1,4})\\s*(?:минут[уы]?|мин|м)",
  ).exec(lower);
  if (prefMin) return clampAiDraftDuration(+prefMin[1]!);
  const prefHr = rx(
    "(?:на|длительностью|продолжительностью)\\s+(\\d+(?:[.,]\\d+)?)\\s*(?:час(?:а|ов)?|ч)",
  ).exec(lower);
  if (prefHr) return clampAiDraftDuration(+prefHr[1]!.replace(",", ".") * 60);
  if (rx("(?:на|длительностью|продолжительностью)\\s+час").test(lower)) return 60;

  const clockPrepRe = /(?:^|[\s,(])(?:в|во|с|со|до|после|к|около)\s+$/i;
  const minRe = new RegExp(`${WB}(\\d{1,4})\\s*(?:минут[уы]?|мин|м)${WE}`, "gi");
  for (const m of lower.matchAll(minRe)) {
    if (!clockPrepRe.test(lower.slice(0, m.index ?? 0))) return clampAiDraftDuration(+m[1]!);
  }
  const hrRe = new RegExp(`${WB}(\\d+(?:[.,]\\d+)?)\\s*(?:час(?:а|ов)?|ч)${WE}`, "gi");
  for (const m of lower.matchAll(hrRe)) {
    if (!clockPrepRe.test(lower.slice(0, m.index ?? 0))) {
      return clampAiDraftDuration(+m[1]!.replace(",", ".") * 60);
    }
  }
  return null;
}

/** Resolves explicit `HH:MM–HH:MM` clock ranges (including overnight/24h wrap) to minutes. */
export function parseClockRangeMinutes(
  startH: number,
  startM: number,
  endH: number,
  endM: number,
): number | null {
  const raw = endH * 60 + endM - (startH * 60 + startM);
  const diff = raw <= 0 ? raw + 1440 : raw;
  return diff >= 5 && diff <= 1440 ? clampAiDraftDuration(diff) : null;
}

/** Validates whether a candidate slot is eligible given preferred time bounds and overnight/24h durations. */
export function isAiCandidateSlotInWindow(args: {
  startMs: number;
  endMs: number;
  durationMinutes: number;
  timezone: string;
  preferredTimeFromMinutes: number | null;
  preferredTimeToMinutes: number | null;
  withinWorkingHours: boolean;
}): boolean {
  const {
    startMs,
    endMs,
    durationMinutes,
    timezone,
    preferredTimeFromMinutes,
    preferredTimeToMinutes,
    withinWorkingHours,
  } = args;
  const sp = getZonedParts(new Date(startMs), timezone);
  const ep = getZonedParts(new Date(endMs - 1000), timezone);
  const sameDay = sp.year === ep.year && sp.month === ep.month && sp.day === ep.day;
  const sMin = sp.hour * 60 + sp.minute;
  const eMin = (sameDay ? 0 : 1440) + ep.hour * 60 + ep.minute + 1;
  const isOvernightWindow =
    preferredTimeFromMinutes !== null &&
    preferredTimeToMinutes !== null &&
    preferredTimeToMinutes <= preferredTimeFromMinutes;
  const effectiveToMin = isOvernightWindow ? preferredTimeToMinutes + 1440 : preferredTimeToMinutes;
  const sMinAdj = isOvernightWindow && sMin < preferredTimeToMinutes ? sMin + 1440 : sMin;
  const eMinAdj =
    isOvernightWindow && sameDay && sMin < preferredTimeToMinutes ? eMin + 1440 : eMin;
  if (preferredTimeFromMinutes !== null && sMinAdj < preferredTimeFromMinutes) return false;
  if (effectiveToMin !== null && eMinAdj > effectiveToMin) return false;
  if (durationMinutes < 720) {
    const allowsEveningOvernight =
      isOvernightWindow ||
      (preferredTimeFromMinutes !== null &&
        (preferredTimeFromMinutes >= 18 * 60 || preferredTimeFromMinutes + durationMinutes > 1440));
    if (!sameDay && !allowsEveningOvernight) return false;
    if (
      !withinWorkingHours &&
      preferredTimeFromMinutes === null &&
      (sp.hour < 8 || sp.hour >= 21)
    ) {
      return false;
    }
  }
  return true;
}

function formatZonedDateKey(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Scans half-hour candidate slots across `[fromMs, lastStartMs)` while allowing tails through `toMs`. */
export function scanCandidateSlotsInAvailability(p: {
  attendees: AttendeeAvailabilityDTO[];
  fromMs: number;
  toMs: number;
  lastStartMs?: number;
  durationMinutes: number;
  timezone: string;
  nowMs: number;
  preferredTimeFromMinutes?: number | null;
  preferredTimeToMinutes?: number | null;
  excludeStartMs?: number | null;
  maxSlots?: number;
  maxPerDay?: number;
}): SuggestedTimeSlotDTO[] {
  const {
    attendees,
    fromMs,
    toMs,
    lastStartMs = toMs,
    durationMinutes,
    timezone,
    nowMs,
    preferredTimeFromMinutes = null,
    preferredTimeToMinutes = null,
    excludeStartMs = null,
    maxSlots = 10,
    maxPerDay = 3,
  } = p;
  if (attendees.length === 0) return [];
  const durMs = durationMinutes * 60_000;
  const stepMs = 30 * 60_000;
  const whList = attendees.map((a) => a.workingHours);
  const all: SuggestedTimeSlotDTO[] = [];
  for (
    let startMs = Math.ceil(fromMs / stepMs) * stepMs;
    startMs < lastStartMs && startMs + durMs <= toMs;
    startMs += stepMs
  ) {
    const endMs = startMs + durMs;
    if (
      startMs < nowMs - 60_000 ||
      (excludeStartMs !== null && Math.abs(startMs - excludeStartMs) < 60_000)
    )
      continue;
    const sp = getZonedParts(new Date(startMs), timezone);
    const withinWh = isWithinWorkingHours(startMs, endMs, whList, timezone);
    if (
      !isAiCandidateSlotInWindow({
        startMs,
        endMs,
        durationMinutes,
        timezone,
        preferredTimeFromMinutes,
        preferredTimeToMinutes,
        withinWorkingHours: withinWh,
      })
    ) {
      continue;
    }
    const conflictAttendees: SuggestedTimeSlotDTO["conflictAttendees"] = [];
    let hard = 0;
    let soft = 0;
    let noData = 0;
    for (const att of attendees) {
      const st = evaluateAttendeeStatusForRange(att, startMs, endMs);
      if (st === "busy" || st === "oof") {
        hard++;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: st });
      } else if (st === "tentative") {
        soft++;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: st });
      } else if (st === "no_data") noData++;
    }
    const allFree = hard === 0 && soft === 0;
    const score = Math.round(
      (allFree ? 1000 : 0) -
        hard * 300 -
        soft * 120 -
        noData * 20 +
        (withinWh ? 250 : 0) +
        (sp.minute === 0 ? 12 : sp.minute === 30 ? 6 : 0) +
        (sp.hour >= 10 && sp.hour <= 16 ? 15 : 0),
    );
    all.push({
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      availableCount: attendees.length - hard - soft - noData,
      totalCount: attendees.length,
      conflictAttendees,
      allFree,
      withinWorkingHours: withinWh,
      score,
    });
  }
  all.sort((a, b) =>
    a.allFree !== b.allFree
      ? a.allFree
        ? -1
        : 1
      : a.withinWorkingHours !== b.withinWorkingHours
        ? a.withinWorkingHours
          ? -1
          : 1
        : a.conflictAttendees.length !== b.conflictAttendees.length
          ? a.conflictAttendees.length - b.conflictAttendees.length
          : a.allFree
            ? Date.parse(a.startAt) - Date.parse(b.startAt)
            : b.score !== a.score
              ? b.score - a.score
              : Date.parse(a.startAt) - Date.parse(b.startAt),
  );

  const res: SuggestedTimeSlotDTO[] = [];
  const byDay = new Map<string, number>();
  for (const s of all) {
    if (res.length >= maxSlots) break;
    const dk = formatZonedDateKey(new Date(s.startAt), timezone);
    const dc = byDay.get(dk) ?? 0;
    if (
      dc >= maxPerDay ||
      (all.length > maxSlots * 2 &&
        res.some(
          (r) =>
            formatZonedDateKey(new Date(r.startAt), timezone) === dk &&
            Math.abs(Date.parse(r.startAt) - Date.parse(s.startAt)) < 3_600_000,
        ))
    )
      continue;
    res.push(s);
    byDay.set(dk, dc + 1);
  }
  const picked = new Set(res.map((r) => r.startAt));
  for (const s of all) {
    if (res.length >= maxSlots) break;
    if (!picked.has(s.startAt)) {
      res.push(s);
      picked.add(s.startAt);
    }
  }
  return res;
}

/** Slices range availability into a single-day view while retaining overnight `+1 д.` tails and conflicts. */
export function buildAiDayAvailability(
  rangeAvail: CalendarAvailabilityResponseDTO,
  dayWindow: { from: Date; to: Date } | null,
  start: Date,
  durMin: number,
  tz: string,
): CalendarAvailabilityResponseDTO {
  const startMs = start.getTime();
  const endMs = startMs + durMin * 60_000;
  const fromMs = dayWindow?.from.getTime() ?? Date.parse(rangeAvail.from);
  const dayEndMs = dayWindow?.to.getTime() ?? Date.parse(rangeAvail.to);
  const extEndMs = resolveAvailabilityQueryEndMs(fromMs, dayEndMs, endMs, durMin);
  let freeCount = 0;
  let conflictCount = 0;
  let tentativeCount = 0;
  let noDataCount = 0;
  const attendees = rangeAvail.attendees.map((att) => {
    const st = evaluateAttendeeStatusForRange(att, startMs, endMs);
    if (st === "free" || st === "working_elsewhere") freeCount++;
    else if (st === "busy" || st === "oof") conflictCount++;
    else if (st === "tentative") tentativeCount++;
    else noDataCount++;
    return {
      ...att,
      blocks: att.blocks.filter(
        (b) => Date.parse(b.startAt) < extEndMs && Date.parse(b.endAt) > fromMs,
      ),
      selectedSlotStatus: st,
    };
  });
  return {
    ...rangeAvail,
    from: new Date(fromMs).toISOString(),
    to: new Date(dayEndMs).toISOString(),
    attendees,
    suggestedSlots: scanCandidateSlotsInAvailability({
      attendees,
      fromMs,
      toMs: extEndMs,
      lastStartMs: dayEndMs,
      durationMinutes: durMin,
      timezone: tz,
      nowMs: Date.now(),
      maxSlots: 8,
      maxPerDay: 8,
    }),
    proposedSummary: {
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      allFree: conflictCount === 0 && tentativeCount === 0,
      freeCount,
      conflictCount,
      tentativeCount,
      noDataCount,
      totalCount: attendees.length,
    },
  };
}
