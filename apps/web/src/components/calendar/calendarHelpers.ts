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
