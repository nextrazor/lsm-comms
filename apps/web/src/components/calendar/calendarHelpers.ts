import type { MeetingRsvpStatus } from "@lsm/shared/client";
import { startOfIsoWeek } from "../../lib/calendarViewMode";

export const WEEKDAY_HEADERS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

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
];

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

export function buildMonthGrid(anchorDate: Date): Date[] {
  const s = startOfIsoWeek(new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1));
  return Array.from(
    { length: 42 },
    (_, i) => new Date(s.getFullYear(), s.getMonth(), s.getDate() + i),
  );
}
