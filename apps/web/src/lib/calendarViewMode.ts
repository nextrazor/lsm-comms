import { toLocalDateKey } from "./dateTime";

export type PersistableCalendarViewMode = "month" | "week" | "agenda";
export type CalendarViewMode = PersistableCalendarViewMode | "assistant";
export type CalendarScope = "mine" | "organized";
export const toDateKey = toLocalDateKey;
export const CALENDAR_VIEW_MODE_STORAGE_KEY = "lsm_comms_calendar_view_mode";
export const DEFAULT_CALENDAR_VIEW_MODE: PersistableCalendarViewMode = "month";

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

function resolveStorage(storage?: Pick<Storage, "getItem" | "setItem"> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSavedCalendarViewMode(
  storage?: Pick<Storage, "getItem"> | null,
): PersistableCalendarViewMode {
  const target = storage === undefined ? resolveStorage() : storage;
  if (!target) return DEFAULT_CALENDAR_VIEW_MODE;
  try {
    const saved = target.getItem(CALENDAR_VIEW_MODE_STORAGE_KEY);
    return isPersistableCalendarViewMode(saved) ? saved : DEFAULT_CALENDAR_VIEW_MODE;
  } catch {
    return DEFAULT_CALENDAR_VIEW_MODE;
  }
}

export function saveCalendarViewMode(
  mode: CalendarViewMode,
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  if (!isPersistableCalendarViewMode(mode)) return false;
  const target = storage === undefined ? resolveStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(CALENDAR_VIEW_MODE_STORAGE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}
