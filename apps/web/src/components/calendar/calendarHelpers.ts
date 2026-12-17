import type {
  CalendarEventDTO,
  ExchangeExternalEventDTO,
  ExchangeNotifyMode,
} from "@lsm/shared/client";
import { toDateKey } from "../../lib/calendarViewMode";

export { buildMonthGrid, MONTH_NAMES, RSVP_META, WEEKDAY_HEADERS } from "@lsm/shared/client";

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
  const s = new Date(target.startAt);
  const initTime = `${String(s.getHours()).padStart(2, "0")}:${String(s.getMinutes()).padStart(2, "0")}`;
  const initDur = target.effectiveDurationMinutes || target.meeting.durationMinutes || 60;
  return (
    current.date !== toDateKey(s) ||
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
      return "bg-accent-fill text-white ring-1 ring-sky-300";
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
    ? "bg-cyan-700 text-white ring-1 ring-cyan-300"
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
