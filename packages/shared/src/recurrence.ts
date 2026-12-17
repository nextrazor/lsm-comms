import type {
  MeetingAccessPolicy,
  MeetingOccurrenceOverrideDTO,
  MeetingRecurrenceRule,
} from "./types.js";

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}
export interface ExpandedOccurrence {
  occurrenceId: string;
  meetingId: string;
  originalStartAt: string;
  startAt: string;
  endAt: string;
  occurrenceIndex: number;
  isRecurring: boolean;
  isScheduled: boolean;
  isModifiedOccurrence: boolean;
  overrideTitle: string | null;
  overrideDescription: string | null;
  overrideDurationMinutes: number | null;
}

export const ISO_WEEKDAY_SHORT_RU: Record<number, string> = {
  1: "Пн",
  2: "Вт",
  3: "Ср",
  4: "Чт",
  5: "Пт",
  6: "Сб",
  7: "Вс",
};
export const ACCESS_POLICY_LABELS_RU: Record<MeetingAccessPolicy, string> = {
  organizer_only: "Только организатор",
  participants: "Участники встречи",
  all_employees: "Все сотрудники",
  selected_users: "Выбранные сотрудники",
};

export function normalizeTimezone(tz?: string | null): string {
  const c = tz?.trim();
  if (!c) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: c });
    return c;
  } catch {
    return "UTC";
  }
}

export function getZonedParts(date: Date, timeZone: string): ZonedDateParts {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: normalizeTimezone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const m: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) if (p.type !== "literal") m[p.type] = Number(p.value);
  return {
    year: m.year ?? date.getUTCFullYear(),
    month: m.month ?? date.getUTCMonth() + 1,
    day: m.day ?? date.getUTCDate(),
    hour: (m.hour ?? 0) % 24,
    minute: m.minute ?? 0,
    second: m.second ?? 0,
  };
}

export function zonedPartsToUtcDate(p: ZonedDateParts, timeZone: string): Date {
  const tz = normalizeTimezone(timeZone);
  const desiredUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  let guessMs = desiredUtcMs;
  let prevDiff: number | null = null;
  for (let i = 0; i < 6; i++) {
    const a = getZonedParts(new Date(guessMs), tz);
    const diff = desiredUtcMs - Date.UTC(a.year, a.month - 1, a.day, a.hour, a.minute, a.second);
    if (diff === 0) break;
    // DST spring-forward gap: settle on the post-transition instant on true +/- diff cycle
    if (prevDiff !== null && prevDiff === -diff) {
      if (diff > 0) guessMs += diff;
      break;
    }
    prevDiff = diff;
    guessMs += diff;
  }
  return new Date(guessMs);
}

export function getIsoWeekday(year: number, month: number, day: number): number {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

type Ymd = { year: number; month: number; day: number };
const addCalendarDays = (y: number, m: number, d: number, delta: number): Ymd => {
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
};
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const compareYmd = (a: Ymd, b: Ymd) =>
  a.year !== b.year ? a.year - b.year : a.month !== b.month ? a.month - b.month : a.day - b.day;
const daysBetweenYmd = (a: Ymd, b: Ymd) =>
  Math.floor(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );

export function expandMeetingOccurrences(params: {
  meetingId: string;
  scheduledAt: Date | string | null;
  createdAt: Date | string;
  durationMinutes: number;
  timezone: string;
  recurrence: MeetingRecurrenceRule | null;
  overrides?: MeetingOccurrenceOverrideDTO[];
  rangeStart: Date;
  rangeEnd: Date;
  includeUnscheduled?: boolean;
  maxOccurrences?: number;
}): ExpandedOccurrence[] {
  const baseDurationMinutes = Math.max(5, params.durationMinutes || 60);
  const durationMs = baseDurationMinutes * 60_000;
  const rangeStartMs = params.rangeStart.getTime();
  const rangeEndMs = params.rangeEnd.getTime();
  const maxOccurrences = params.maxOccurrences ?? 250;

  const makeOcc = (
    idx: number,
    origIso: string,
    startAt: string,
    endAt: string,
    isRecurring: boolean,
    isScheduled: boolean,
    ov?: MeetingOccurrenceOverrideDTO,
  ): ExpandedOccurrence => ({
    occurrenceId: `${params.meetingId}:${idx}`,
    meetingId: params.meetingId,
    originalStartAt: origIso,
    startAt,
    endAt,
    occurrenceIndex: idx,
    isRecurring,
    isScheduled,
    isModifiedOccurrence: Boolean(ov),
    overrideTitle: ov?.overrideTitle ?? null,
    overrideDescription: ov?.overrideDescription ?? null,
    overrideDurationMinutes: ov?.overrideDurationMinutes ?? null,
  });

  if (!params.scheduledAt) {
    if (!params.includeUnscheduled) return [];
    const sMs = new Date(params.createdAt).getTime();
    const eMs = sMs + durationMs;
    if (eMs <= rangeStartMs || sMs >= rangeEndMs) return [];
    const iso = new Date(sMs).toISOString();
    return [makeOcc(0, iso, iso, new Date(eMs).toISOString(), false, false)];
  }

  const baseStartMs = new Date(params.scheduledAt).getTime();
  if (!Number.isFinite(baseStartMs)) return [];
  const rule = params.recurrence;
  if (!rule || rule.frequency === "none") {
    const eMs = baseStartMs + durationMs;
    if (eMs <= rangeStartMs || baseStartMs >= rangeEndMs) return [];
    const iso = new Date(baseStartMs).toISOString();
    return [makeOcc(0, iso, iso, new Date(eMs).toISOString(), false, true)];
  }

  const overrides = params.overrides ?? [];
  const consumed = new Set<string>();
  const findOverride = (ms: number) =>
    overrides.find((ov) => {
      const ovMs = Date.parse(ov.originalStartAt);
      return Number.isFinite(ovMs) && Math.abs(ovMs - ms) <= 60_000;
    });

  const tz = normalizeTimezone(params.timezone);
  const startParts = getZonedParts(new Date(baseStartMs), tz);
  const interval = Math.max(1, Math.min(52, rule.interval || 1));
  const endType = rule.endType ?? "never";
  const untilMs =
    endType === "until" && rule.until ? new Date(rule.until).getTime() : Number.POSITIVE_INFINITY;
  const maxCount =
    endType === "count" && rule.count
      ? Math.max(1, Math.min(365, rule.count))
      : Number.POSITIVE_INFINITY;
  const hardStopMs = Math.min(rangeEndMs, untilMs);
  const results: ExpandedOccurrence[] = [];

  const pushOverride = (
    ov: MeetingOccurrenceOverrideDTO,
    origIso: string,
    idx: number,
    effStartMs: number,
  ) => {
    const effEndMs =
      effStartMs + Math.max(5, ov.overrideDurationMinutes ?? baseDurationMinutes) * 60_000;
    if (effEndMs > rangeStartMs && effStartMs < rangeEndMs) {
      results.push(
        makeOcc(
          idx,
          origIso,
          new Date(effStartMs).toISOString(),
          new Date(effEndMs).toISOString(),
          true,
          true,
          ov,
        ),
      );
    }
  };

  const emitIfInRange = (occStart: Date, idx: number): boolean => {
    const origMs = occStart.getTime();
    if (origMs > untilMs) return false;
    const origIso = occStart.toISOString();
    const ov = findOverride(origMs);
    if (ov) {
      consumed.add(ov.id);
      if (ov.isCancelled) return origMs < rangeEndMs;
      pushOverride(ov, origIso, idx, ov.overrideStartAt ? Date.parse(ov.overrideStartAt) : origMs);
      return results.length < maxOccurrences && origMs < rangeEndMs;
    }
    if (origMs >= rangeEndMs) return false;
    const endMs = origMs + durationMs;
    if (endMs > rangeStartMs && origMs < rangeEndMs)
      results.push(makeOcc(idx, origIso, origIso, new Date(endMs).toISOString(), true, true));
    return results.length < maxOccurrences;
  };

  const finish = (): ExpandedOccurrence[] => {
    for (const ov of overrides) {
      if (ov.isCancelled || consumed.has(ov.id) || !ov.overrideStartAt) continue;
      const effMs = Date.parse(ov.overrideStartAt);
      if (Number.isFinite(effMs)) pushOverride(ov, ov.originalStartAt, ov.occurrenceIndex, effMs);
    }
    return results.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  };

  if (baseStartMs > hardStopMs) return finish();

  if (rule.frequency === "daily") {
    let step =
      endType !== "count" && baseStartMs < rangeStartMs - durationMs
        ? Math.max(
            0,
            Math.floor(
              Math.floor((rangeStartMs - durationMs - baseStartMs) / 86_400_000) / interval,
            ) - 1,
          )
        : 0;
    for (let s = 0; s < 2000 && step < maxCount; s++, step++) {
      const occ = zonedPartsToUtcDate(
        {
          ...startParts,
          ...addCalendarDays(startParts.year, startParts.month, startParts.day, step * interval),
        },
        tz,
      );
      if (occ.getTime() > hardStopMs || !emitIfInRange(occ, step)) break;
    }
  } else if (rule.frequency === "weekdays") {
    let emitted = 0;
    let dayOffset = 0;
    if (endType !== "count" && baseStartMs < rangeStartMs - durationMs) {
      dayOffset = Math.max(
        0,
        Math.floor((rangeStartMs - durationMs - baseStartMs) / 86_400_000) - 2,
      );
      let remWeekdays = 0;
      for (let r = 0; r < dayOffset % 7; r++) {
        const y = addCalendarDays(startParts.year, startParts.month, startParts.day, r);
        if (getIsoWeekday(y.year, y.month, y.day) <= 5) remWeekdays += 1;
      }
      emitted = Math.floor(dayOffset / 7) * 5 + remWeekdays;
    }
    for (let s = 0; s < 4000 && emitted < maxCount; s++, dayOffset++) {
      const y = addCalendarDays(startParts.year, startParts.month, startParts.day, dayOffset);
      if (getIsoWeekday(y.year, y.month, y.day) > 5) continue;
      const occ = zonedPartsToUtcDate({ ...startParts, ...y }, tz);
      if (occ.getTime() > hardStopMs || !emitIfInRange(occ, emitted)) break;
      emitted += 1;
    }
  } else if (rule.frequency === "weekly") {
    const startDow = getIsoWeekday(startParts.year, startParts.month, startParts.day);
    const weekdays = rule.byWeekday?.length
      ? Array.from(new Set(rule.byWeekday.filter((d) => d >= 1 && d <= 7))).sort((a, b) => a - b)
      : [startDow];
    const startMonday = addCalendarDays(
      startParts.year,
      startParts.month,
      startParts.day,
      -(startDow - 1),
    );
    const startYmd: Ymd = { year: startParts.year, month: startParts.month, day: startParts.day };
    let weekIdx = 0;
    let emitted = 0;
    if (endType !== "count" && baseStartMs < rangeStartMs - durationMs) {
      const weeks = Math.floor(
        daysBetweenYmd(startMonday, getZonedParts(new Date(rangeStartMs - durationMs), tz)) /
          (7 * interval),
      );
      if (weeks > 1) {
        weekIdx = weeks - 1;
        emitted = Math.max(
          0,
          weekIdx * weekdays.length - weekdays.filter((d) => d < startDow).length,
        );
      }
    }
    for (let s = 0, exceeded = false; s < 1000 && emitted < maxCount && !exceeded; s++, weekIdx++) {
      const wkMon = addCalendarDays(
        startMonday.year,
        startMonday.month,
        startMonday.day,
        weekIdx * interval * 7,
      );
      for (const dow of weekdays) {
        if (emitted >= maxCount) {
          exceeded = true;
          break;
        }
        const ymd = addCalendarDays(wkMon.year, wkMon.month, wkMon.day, dow - 1);
        if (compareYmd(ymd, startYmd) < 0) continue;
        const occ = zonedPartsToUtcDate({ ...startParts, ...ymd }, tz);
        if (occ.getTime() > hardStopMs || !emitIfInRange(occ, emitted)) {
          exceeded = true;
          break;
        }
        emitted += 1;
      }
    }
  } else if (rule.frequency === "monthly") {
    let step = 0;
    if (endType !== "count" && baseStartMs < rangeStartMs - durationMs) {
      const rp = getZonedParts(new Date(rangeStartMs - durationMs), tz);
      step = Math.max(
        0,
        Math.floor(((rp.year - startParts.year) * 12 + (rp.month - startParts.month)) / interval) -
          1,
      );
    }
    for (let s = 0; s < 500 && step < maxCount; s++, step++) {
      const totalMonths = startParts.year * 12 + (startParts.month - 1) + step * interval;
      const year = Math.floor(totalMonths / 12);
      const month = (totalMonths % 12) + 1;
      const occ = zonedPartsToUtcDate(
        { ...startParts, year, month, day: Math.min(startParts.day, daysInMonth(year, month)) },
        tz,
      );
      if (occ.getTime() > hardStopMs || !emitIfInRange(occ, step)) break;
    }
  }

  return finish();
}

export function formatRecurrenceSummary(
  rule: MeetingRecurrenceRule | null | undefined,
  scheduledAt?: string | null,
  timezone?: string | null,
): string {
  if (!rule || rule.frequency === "none") return "Без повторения";
  const interval = Math.max(1, rule.interval || 1);
  const tz = timezone ? normalizeTimezone(timezone) : undefined;
  let base = "";
  if (rule.frequency === "daily") base = interval === 1 ? "Ежедневно" : `Каждые ${interval} дн.`;
  else if (rule.frequency === "weekdays") base = "По будням (Пн–Пт)";
  else if (rule.frequency === "monthly")
    base = interval === 1 ? "Ежемесячно" : `Каждые ${interval} мес.`;
  else if (rule.frequency === "weekly") {
    let days = "";
    if (rule.byWeekday?.length) {
      days = Array.from(new Set(rule.byWeekday))
        .sort((a, b) => a - b)
        .map((d) => ISO_WEEKDAY_SHORT_RU[d] ?? "")
        .filter(Boolean)
        .join(", ");
    } else if (scheduledAt) {
      const d = new Date(scheduledAt);
      if (Number.isFinite(d.getTime())) {
        const dow = tz
          ? (() => {
              const p = getZonedParts(d, tz);
              return getIsoWeekday(p.year, p.month, p.day);
            })()
          : d.getDay() === 0
            ? 7
            : d.getDay();
        days = ISO_WEEKDAY_SHORT_RU[dow] ?? "";
      }
    }
    const prefix =
      interval === 1
        ? "Еженедельно"
        : interval === 2
          ? "Раз в 2 недели"
          : `Каждые ${interval} нед.`;
    base = days ? `${prefix} (${days})` : prefix;
  }
  if (rule.endType === "until" && rule.until) {
    const d = new Date(rule.until);
    if (Number.isFinite(d.getTime())) {
      return `${base}, до ${d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", ...(tz ? { timeZone: tz } : {}) })}`;
    }
  } else if (rule.endType === "count" && rule.count) {
    return `${base}, ${rule.count} раз(а)`;
  }
  return base;
}
