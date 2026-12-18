import {
  type CalendarEventDTO,
  type DayCalendarEntry,
  type ExchangeExternalEventDTO,
  type ExchangeNotifyMode,
  MONTH_NAMES,
  makeUnseenMeetingKey,
} from "@lsm/shared/client";
import type { CalendarViewMode } from "../../lib/calendarViewMode";
import {
  formatTimeHM,
  formatZonedDateStr,
  formatZonedTimeStr,
  getBrowserTimezone,
  splitIntervalIntoDaySegments,
} from "../../lib/dateTime";

export function formatWeekBlockTimeParts(
  isContinuation: boolean,
  continuesNextDay: boolean,
  startAt: string,
  endAt: string,
): { start: string; end?: string } {
  if (isContinuation) {
    return {
      start: "↳ 00:00",
      end: `–${continuesNextDay ? "24:00" : formatTimeHM(new Date(endAt))}`,
    };
  }
  return {
    start: formatTimeHM(new Date(startAt)),
    end: continuesNextDay ? "+1 д." : undefined,
  };
}

export function buildAgendaDayGroups(entriesByDay: Map<string, DayCalendarEntry[]>) {
  return [...entriesByDay.entries()]
    .map(([dateKey, items]) => {
      const [y, m, d] = dateKey.split("-").map(Number);
      return { dateKey, date: new Date(y!, m! - 1, d!), items };
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function formatCalendarHeaderTitle(
  anchorDate: Date,
  viewMode: CalendarViewMode,
  weekDays: readonly Date[],
): string {
  if (viewMode === "assistant")
    return anchorDate.toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  if (viewMode === "week") {
    const f = weekDays[0]!;
    const l = weekDays[6]!;
    return f.getMonth() === l.getMonth()
      ? `${f.getDate()}–${l.getDate()} ${MONTH_NAMES[f.getMonth()]} ${f.getFullYear()}`
      : `${f.getDate()} ${f.toLocaleDateString("ru-RU", { month: "short" })} – ${l.getDate()} ${l.toLocaleDateString("ru-RU", { month: "short" })} ${l.getFullYear()}`;
  }
  return `${MONTH_NAMES[anchorDate.getMonth()]} ${anchorDate.getFullYear()}`;
}

export function stepCalendarAnchorDate(
  anchorDate: Date,
  viewMode: CalendarViewMode,
  dir: -1 | 1,
): Date {
  return viewMode === "month"
    ? new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1)
    : new Date(
        anchorDate.getFullYear(),
        anchorDate.getMonth(),
        anchorDate.getDate() + dir * (viewMode === "assistant" ? 1 : viewMode === "week" ? 7 : 14),
      );
}

export type WeekSegmentBlock =
  | {
      kind: "lsm";
      id: string;
      startMin: number;
      dur: number;
      isContinuation: boolean;
      continuesNextDay: boolean;
      ev: CalendarEventDTO;
    }
  | {
      kind: "outlook";
      id: string;
      startMin: number;
      dur: number;
      isContinuation: boolean;
      continuesNextDay: boolean;
      ext: ExchangeExternalEventDTO;
    };

/** Groups calendar events into per-day visual segments using exact end timestamps before splitting. */
export function buildWeekBlocksByDay(
  events: readonly CalendarEventDTO[],
  externalEvents: readonly ExchangeExternalEventDTO[],
): Map<string, WeekSegmentBlock[]> {
  const map = new Map<string, WeekSegmentBlock[]>();
  const append = (key: string, blk: WeekSegmentBlock) => {
    const list = map.get(key);
    if (list) list.push(blk);
    else map.set(key, [blk]);
  };
  for (const ev of events) {
    const sMs = Date.parse(ev.startAt);
    const parsedEnd = Date.parse(ev.endAt);
    const eMs =
      Number.isFinite(parsedEnd) && parsedEnd > sMs
        ? parsedEnd
        : sMs + Math.max(1, ev.effectiveDurationMinutes || 60) * 60_000;
    for (const seg of splitIntervalIntoDaySegments(sMs, eMs)) {
      append(seg.dayKey, {
        kind: "lsm",
        id: `${ev.occurrenceId}:${seg.dayKey}`,
        startMin: seg.startMin,
        dur: Math.max(seg.isContinuation ? 15 : 20, seg.durationMin),
        isContinuation: seg.isContinuation,
        continuesNextDay: seg.continuesNextDay,
        ev,
      });
    }
  }
  for (const ext of externalEvents) {
    if (ext.isCancelled) continue;
    const sMs = Date.parse(ext.startAt);
    const eMs = Date.parse(ext.endAt);
    const safeEnd = Number.isFinite(eMs) && eMs > sMs ? eMs : sMs + 60 * 60_000;
    for (const seg of splitIntervalIntoDaySegments(sMs, safeEnd)) {
      append(seg.dayKey, {
        kind: "outlook",
        id: `ext-${ext.id}:${seg.dayKey}`,
        startMin: seg.startMin,
        dur: Math.max(seg.isContinuation ? 15 : 20, seg.durationMin),
        isContinuation: seg.isContinuation,
        continuesNextDay: seg.continuesNextDay,
        ext,
      });
    }
  }
  return map;
}

export { buildMonthGrid, MONTH_NAMES, RSVP_META, WEEKDAY_HEADERS } from "@lsm/shared/client";

export const NEW_MEETING_HIGHLIGHT_RING =
  "border-amber-500/85! dark:border-amber-400/90! ring-1 ring-inset ring-amber-500/60 dark:ring-amber-400/75 shadow-[inset_0_0_14px_rgba(245,158,11,0.16)]";

export const NEW_MEETING_PILL_HIGHLIGHT_RING =
  "border-amber-500/85! dark:border-amber-400/90! ring-1 ring-inset ring-amber-500/55 dark:ring-amber-400/75";

const WEEK_BLOCK_TITLE_CLAMP_CLASSES: Record<number, string> = {
  1: "truncate",
  2: "line-clamp-2 break-words",
  3: "line-clamp-3 break-words",
  4: "line-clamp-4 break-words",
  5: "line-clamp-5 break-words",
  6: "line-clamp-6 break-words",
};

export function getWeekBlockTitleClampClass(maxLines: number): string {
  const clamped = Math.max(1, Math.min(6, Math.trunc(maxLines)));
  return WEEK_BLOCK_TITLE_CLAMP_CLASSES[clamped] ?? "truncate";
}

export function isNewMeetingHighlighted(
  source: "lsm" | "exchange",
  id: string,
  isNew: boolean | undefined,
  highlightedKeys?: ReadonlySet<string>,
): boolean {
  return Boolean(isNew || highlightedKeys?.has(makeUnseenMeetingKey(source, id)));
}

export interface RescheduleFormSnapshot {
  date: string;
  time: string;
  duration: number;
  title: string;
  scope: "single" | "series";
  notify: ExchangeNotifyMode;
}

export function isRescheduleFormDirty(
  target: CalendarEventDTO | null,
  current: RescheduleFormSnapshot,
): boolean {
  if (!target) return false;
  const tz = target.meeting.timezone || getBrowserTimezone();
  const s = new Date(target.startAt);
  const initDate = formatZonedDateStr(s, tz);
  const initTime = formatZonedTimeStr(s, tz);
  const initDur = target.effectiveDurationMinutes || target.meeting.durationMinutes || 60;
  return (
    current.date !== initDate ||
    current.time !== initTime ||
    current.duration !== initDur ||
    current.title !== target.effectiveTitle ||
    current.scope !== (target.isRecurring ? "single" : "series") ||
    current.notify !== "auto"
  );
}

export type UpcomingMixedEvent =
  | { kind: "lsm"; startMs: number; ev: CalendarEventDTO }
  | { kind: "outlook"; startMs: number; ext: ExchangeExternalEventDTO };

export type CalendarEventVisualTone =
  | "selected"
  | "modified"
  | "organizer"
  | "participant"
  | "other";

export function resolveCalendarEventTone(opts: {
  selected: boolean;
  isModifiedOccurrence: boolean;
  isOrganizer: boolean;
  isParticipant: boolean;
}): CalendarEventVisualTone {
  if (opts.selected) return "selected";
  if (opts.isModifiedOccurrence) return "modified";
  if (opts.isOrganizer) return "organizer";
  if (opts.isParticipant) return "participant";
  return "other";
}

export function getCalendarEventPillClass(tone: CalendarEventVisualTone): string {
  switch (tone) {
    case "selected":
      return "bg-accent-fill text-white ring-1 ring-inset ring-sky-300";
    case "modified":
      return "border border-amber-300 bg-amber-100 text-amber-950 hover:bg-amber-200/80 dark:border-amber-500/35 dark:bg-amber-500/20 dark:text-amber-100 dark:hover:bg-amber-500/30";
    case "organizer":
      return "border border-sky-300 bg-sky-100 text-sky-950 hover:bg-sky-200/80 dark:border-sky-500/30 dark:bg-sky-500/20 dark:text-sky-100 dark:hover:bg-sky-500/30";
    case "participant":
      return "border border-emerald-300 bg-emerald-100 text-emerald-950 hover:bg-emerald-200/80 dark:border-emerald-500/30 dark:bg-emerald-500/18 dark:text-emerald-100 dark:hover:bg-emerald-500/28";
    default:
      return "border border-line-strong bg-surface-elevated text-fg hover:bg-surface-hover dark:border-white/[0.06] dark:text-slate-200";
  }
}

export function getCalendarOutlookPillClass(selected: boolean): string {
  return selected
    ? "bg-cyan-700 text-white ring-1 ring-inset ring-cyan-300"
    : "border border-cyan-300 bg-cyan-100 text-cyan-950 hover:bg-cyan-200/80 dark:border-cyan-500/35 dark:bg-cyan-500/18 dark:text-cyan-100 dark:hover:bg-cyan-500/30";
}

export function getCalendarEventBlockClass(tone: CalendarEventVisualTone): string {
  switch (tone) {
    case "selected":
      return "border-sky-300 bg-accent-fill text-white shadow-lg";
    case "modified":
      return "border-amber-300 bg-amber-100 text-amber-950 hover:bg-amber-200/80 dark:border-amber-400/50 dark:bg-amber-500/25 dark:text-amber-50 dark:hover:bg-amber-500/35";
    case "organizer":
      return "border-sky-300 bg-sky-100 text-sky-950 hover:bg-sky-200/80 dark:border-sky-400/40 dark:bg-sky-500/25 dark:text-sky-50 dark:hover:bg-sky-500/35";
    default:
      return "border-emerald-300 bg-emerald-100 text-emerald-950 hover:bg-emerald-200/80 dark:border-emerald-400/35 dark:bg-emerald-500/20 dark:text-emerald-50 dark:hover:bg-emerald-500/30";
  }
}

export function getCalendarOutlookBlockClass(selected: boolean): string {
  return selected
    ? "border-cyan-300 bg-cyan-700 text-white shadow-lg"
    : "border-cyan-300 bg-cyan-100 text-cyan-950 hover:bg-cyan-200/80 dark:border-cyan-400/45 dark:bg-cyan-500/20 dark:text-cyan-50 dark:hover:bg-cyan-500/30";
}

export function buildUpcomingMixedEvents(
  events: CalendarEventDTO[],
  externalEvents: ExchangeExternalEventDTO[],
  limit = 8,
): UpcomingMixedEvent[] {
  const nowMs = Date.now() - 30 * 60_000;
  return [
    ...events
      .filter((ev) => Date.parse(ev.endAt) >= nowMs)
      .map((ev) => ({ kind: "lsm" as const, startMs: Date.parse(ev.startAt), ev })),
    ...externalEvents
      .filter((ext) => !ext.isCancelled && Date.parse(ext.endAt) >= nowMs)
      .map((ext) => ({ kind: "outlook" as const, startMs: Date.parse(ext.startAt), ext })),
  ]
    .sort((a, b) => a.startMs - b.startMs)
    .slice(0, limit);
}
