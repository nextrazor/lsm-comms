import { splitIntervalIntoDaySegments, toLocalDateKey } from "./date-time.js";
import type {
  CalendarEventDTO,
  ExchangeCalendarAttendeeDTO,
  ExchangeExternalEventDTO,
  MeetingRecurrenceRule,
  MeetingRsvpStatus,
} from "./types.js";

export type PersistableCalendarViewMode = "month" | "week" | "agenda";
export type CalendarViewMode = PersistableCalendarViewMode | "assistant";
export type CalendarScope = "mine" | "organized";

export interface MeetingModalDraft {
  title?: string;
  description?: string;
  participantIds?: string[];
  externalAttendeeEmails?: string[];
  durationMinutes?: number;
  timezone?: string;
  recurrence?: MeetingRecurrenceRule | null;
  allowExternalGuests?: boolean;
}

export type MailMeetingDraft = MeetingModalDraft;

export const toDateKey = toLocalDateKey;
export const CALENDAR_VIEW_MODE_STORAGE_KEY = "lsm_comms_calendar_view_mode";
export const DEFAULT_CALENDAR_VIEW_MODE: PersistableCalendarViewMode = "month";

export const WEEKDAY_HEADERS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

export const MONTH_NAMES = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
] as const;

export const RSVP_META: Record<
  MeetingRsvpStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  accepted: {
    label: "Пойдёт",
    badgeClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    dotClass: "bg-emerald-400",
  },
  tentative: {
    label: "Под вопросом",
    badgeClass: "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300",
    dotClass: "bg-amber-400",
  },
  declined: {
    label: "Не сможет",
    badgeClass: "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    dotClass: "bg-rose-400",
  },
  pending: {
    label: "Нет ответа",
    badgeClass: "border-line bg-tint text-fg-muted",
    dotClass: "bg-slate-500",
  },
};

export function startOfIsoWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() === 0 ? 7 : d.getDay()) - 1));
  return d;
}

export function getCalendarQueryRange(
  anchorDate: Date,
  viewMode: CalendarViewMode,
): { from: Date; to: Date } {
  const dayRange = (d: Date, fromOffset: number, toOffset: number) => ({
    from: new Date(d.getFullYear(), d.getMonth(), d.getDate() + fromOffset, 0, 0, 0),
    to: new Date(d.getFullYear(), d.getMonth(), d.getDate() + toOffset, 23, 59, 59),
  });
  if (viewMode === "week") return dayRange(startOfIsoWeek(anchorDate), -1, 8);
  if (viewMode === "agenda") return dayRange(anchorDate, -3, 45);
  return dayRange(
    startOfIsoWeek(new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1)),
    -1,
    43,
  );
}

export const isPersistableCalendarViewMode = (
  value: unknown,
): value is PersistableCalendarViewMode =>
  value === "month" || value === "week" || value === "agenda";

export function buildMonthGrid(anchorDate: Date): Date[] {
  const s = startOfIsoWeek(new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1));
  return Array.from(
    { length: 42 },
    (_, i) => new Date(s.getFullYear(), s.getMonth(), s.getDate() + i),
  );
}

export type ExternalRsvpTone = "success" | "warning" | "danger" | "neutral";

const EXTERNAL_RSVP_META: Record<string, { label: string; tone: ExternalRsvpTone }> = {
  accept: { label: "Принято", tone: "success" },
  accepted: { label: "Принято", tone: "success" },
  tentative: { label: "Под вопросом", tone: "warning" },
  decline: { label: "Отклонено", tone: "danger" },
  declined: { label: "Отклонено", tone: "danger" },
  organizer: { label: "Организатор", tone: "neutral" },
  unknown: { label: "Без ответа", tone: "neutral" },
  noresponsereceived: { label: "Без ответа", tone: "neutral" },
};

export function formatExternalRsvpStatus(raw: string | null | undefined): {
  label: string;
  tone: ExternalRsvpTone;
} {
  const trimmed = raw?.trim();
  if (!trimmed) return { label: "Без ответа", tone: "neutral" };
  return EXTERNAL_RSVP_META[trimmed.toLowerCase()] ?? { label: trimmed, tone: "neutral" };
}

export interface GroupedExternalAttendees {
  required: ExchangeCalendarAttendeeDTO[];
  optional: ExchangeCalendarAttendeeDTO[];
  resources: ExchangeCalendarAttendeeDTO[];
  total: number;
  allEmails: string[];
}

export function groupExternalAttendees(
  attendees: readonly ExchangeCalendarAttendeeDTO[],
): GroupedExternalAttendees {
  const required: ExchangeCalendarAttendeeDTO[] = [];
  const optional: ExchangeCalendarAttendeeDTO[] = [];
  const resources: ExchangeCalendarAttendeeDTO[] = [];
  const emailSet = new Set<string>();
  const allEmails: string[] = [];

  for (const att of attendees) {
    if (att.type === "optional") optional.push(att);
    else if (att.type === "resource") resources.push(att);
    else required.push(att);

    const normEmail = att.email.trim().toLowerCase();
    if (normEmail.includes("@") && !emailSet.has(normEmail)) {
      emailSet.add(normEmail);
      allEmails.push(att.email.trim());
    }
  }

  return {
    required,
    optional,
    resources,
    total: required.length + optional.length + resources.length,
    allEmails,
  };
}

export type DayCalendarEntry =
  | {
      kind: "lsm";
      dayKey: string;
      sortMin: number;
      startMs: number;
      isContinuation: boolean;
      continuesNextDay: boolean;
      spanDayOffset: number;
      ev: CalendarEventDTO;
    }
  | {
      kind: "outlook";
      dayKey: string;
      sortMin: number;
      startMs: number;
      isContinuation: boolean;
      continuesNextDay: boolean;
      spanDayOffset: number;
      ext: ExchangeExternalEventDTO;
    };

/** Groups calendar and external Exchange events into per-day entries, splitting multi-day/overnight spans across midnight. */
export function groupCalendarEventsByDay(
  events: readonly CalendarEventDTO[],
  externalEvents: readonly ExchangeExternalEventDTO[],
): Map<string, DayCalendarEntry[]> {
  const byDay = new Map<string, DayCalendarEntry[]>();
  const append = (entry: DayCalendarEntry) => {
    const list = byDay.get(entry.dayKey);
    if (list) list.push(entry);
    else byDay.set(entry.dayKey, [entry]);
  };
  for (const ev of events) {
    const sMs = Date.parse(ev.startAt);
    const parsedEnd = Date.parse(ev.endAt);
    const eMs =
      Number.isFinite(parsedEnd) && parsedEnd > sMs
        ? parsedEnd
        : sMs + Math.max(1, ev.effectiveDurationMinutes || 60) * 60_000;
    const segs = splitIntervalIntoDaySegments(sMs, eMs);
    const spanDayOffset = Math.max(0, segs.length - 1);
    for (const seg of segs) {
      append({
        kind: "lsm",
        dayKey: seg.dayKey,
        sortMin: seg.startMin,
        startMs: sMs,
        isContinuation: seg.isContinuation,
        continuesNextDay: seg.continuesNextDay,
        spanDayOffset,
        ev,
      });
    }
  }
  for (const ext of externalEvents) {
    if (ext.isCancelled) continue;
    const sMs = Date.parse(ext.startAt);
    const parsedEnd = Date.parse(ext.endAt);
    const eMs = Number.isFinite(parsedEnd) && parsedEnd > sMs ? parsedEnd : sMs + 60 * 60_000;
    const segs = splitIntervalIntoDaySegments(sMs, eMs);
    const spanDayOffset = Math.max(0, segs.length - 1);
    for (const seg of segs) {
      append({
        kind: "outlook",
        dayKey: seg.dayKey,
        sortMin: seg.startMin,
        startMs: sMs,
        isContinuation: seg.isContinuation,
        continuesNextDay: seg.continuesNextDay,
        spanDayOffset,
        ext,
      });
    }
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => a.sortMin - b.sortMin || a.startMs - b.startMs);
  }
  return byDay;
}

export const CALENDAR_WEEK_HOUR_HEIGHT = 72;
export const CALENDAR_WEEK_MIN_BLOCK_HEIGHT = 22;

export type WeekBlockDensity = "inline" | "compact" | "standard";

export interface WeekBlockGeometry {
  top: number;
  height: number;
  density: WeekBlockDensity;
  titleMaxLines: number;
}

/** Computes week-grid pixel geometry and adaptive text layout so short blocks never clip text mid-line. */
export function computeWeekBlockGeometry(
  startMin: number,
  dur: number,
  hourHeight = CALENDAR_WEEK_HOUR_HEIGHT,
): WeekBlockGeometry {
  const safeStart = Math.max(0, Math.min(1439, startMin));
  const safeDur = Math.max(1, dur);
  const top = (safeStart / 60) * hourHeight;
  const maxH = Math.max(16, ((1440 - safeStart) / 60) * hourHeight - 2);
  const height = Math.min(
    maxH,
    Math.max(CALENDAR_WEEK_MIN_BLOCK_HEIGHT, (safeDur / 60) * hourHeight - 2),
  );

  if (height < 32) {
    return { top, height, density: "inline", titleMaxLines: 1 };
  }
  if (height < 48) {
    return { top, height, density: "compact", titleMaxLines: 1 };
  }
  const chromePx = height < 64 ? 22 : 24;
  const titleMaxLines = Math.max(1, Math.min(6, Math.floor((height - chromePx) / 14)));
  return { top, height, density: "standard", titleMaxLines };
}

export interface WeekBlockInterval {
  id: string;
  startMin: number;
  dur: number;
}

export interface LaidOutWeekBlock<T extends WeekBlockInterval> {
  block: T;
  col: number;
  totalCols: number;
  colSpan: number;
}

/** Places overlapping week-day events into non-overlapping columns per connected overlap cluster. */
export function layoutWeekDayBlocks<T extends WeekBlockInterval>(
  blocks: readonly T[],
): LaidOutWeekBlock<T>[] {
  if (blocks.length === 0) return [];
  const sorted = [...blocks].sort(
    (a, b) => a.startMin - b.startMin || b.dur - a.dur || a.id.localeCompare(b.id),
  );

  const clusters: T[][] = [];
  let current: T[] = [sorted[0]!];
  let clusterEnd = sorted[0]!.startMin + sorted[0]!.dur;
  for (let i = 1; i < sorted.length; i++) {
    const blk = sorted[i]!;
    if (blk.startMin < clusterEnd) {
      current.push(blk);
      clusterEnd = Math.max(clusterEnd, blk.startMin + blk.dur);
    } else {
      clusters.push(current);
      current = [blk];
      clusterEnd = blk.startMin + blk.dur;
    }
  }
  clusters.push(current);

  const out: LaidOutWeekBlock<T>[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const placed: Array<{ block: T; col: number }> = [];
    for (const blk of cluster) {
      let assigned = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c]! <= blk.startMin) {
          assigned = c;
          break;
        }
      }
      if (assigned === -1) {
        assigned = colEnds.length;
        colEnds.push(blk.startMin + blk.dur);
      } else {
        colEnds[assigned] = blk.startMin + blk.dur;
      }
      placed.push({ block: blk, col: assigned });
    }
    const totalCols = Math.max(1, colEnds.length);
    for (const item of placed) {
      const start = item.block.startMin;
      const end = start + item.block.dur;
      let colSpan = 1;
      for (let nextCol = item.col + 1; nextCol < totalCols; nextCol++) {
        const occupied = placed.some(
          (other) =>
            other.col === nextCol &&
            other.block.startMin < end &&
            other.block.startMin + other.block.dur > start,
        );
        if (occupied) break;
        colSpan += 1;
      }
      out.push({ block: item.block, col: item.col, totalCols, colSpan });
    }
  }
  return out;
}
