export type PersistableCalendarViewMode = "month" | "week" | "agenda";
export type CalendarViewMode = PersistableCalendarViewMode | "assistant";

export const CALENDAR_VIEW_MODE_STORAGE_KEY = "lsm_comms_calendar_view_mode";
export const DEFAULT_CALENDAR_VIEW_MODE: PersistableCalendarViewMode = "month";

export function isPersistableCalendarViewMode(
  value: unknown,
): value is PersistableCalendarViewMode {
  return value === "month" || value === "week" || value === "agenda";
}

function getDefaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSavedCalendarViewMode(
  storage?: Pick<Storage, "getItem"> | null,
): PersistableCalendarViewMode {
  const target = storage === undefined ? getDefaultStorage() : storage;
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
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(CALENDAR_VIEW_MODE_STORAGE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}
