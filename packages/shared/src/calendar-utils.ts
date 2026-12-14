import { toLocalDateKey } from "./date-time.js";
import type { MeetingRecurrenceRule, MeetingRsvpStatus } from "./types.js";

export type PersistableCalendarViewMode = "month" | "week" | "agenda";
export type CalendarViewMode = PersistableCalendarViewMode | "assistant";
export type CalendarScope = "mine" | "organized";

export interface MeetingModalDraft {
  title?: string;
  description?: string;
  participantIds?: string[];
  externalAttendeeEmails?: string[];
  durationMinutes?: number;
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
    badgeClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
    dotClass: "bg-emerald-400",
  },
  tentative: {
    label: "Под вопросом",
    badgeClass: "border-amber-500/35 bg-amber-500/15 text-amber-300",
    dotClass: "bg-amber-400",
  },
  declined: {
    label: "Не сможет",
    badgeClass: "border-rose-500/35 bg-rose-500/15 text-rose-300",
    dotClass: "bg-rose-400",
  },
  pending: {
    label: "Нет ответа",
    badgeClass: "border-white/10 bg-white/[0.05] text-slate-400",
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
