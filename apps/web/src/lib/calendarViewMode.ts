import {
  CALENDAR_VIEW_MODE_STORAGE_KEY,
  type CalendarScope,
  type CalendarViewMode,
  DEFAULT_CALENDAR_VIEW_MODE,
  getCalendarQueryRange,
  isPersistableCalendarViewMode,
  type PersistableCalendarViewMode,
  startOfIsoWeek,
  toDateKey,
} from "@lsm/shared/client";

export {
  CALENDAR_VIEW_MODE_STORAGE_KEY,
  type CalendarScope,
  type CalendarViewMode,
  DEFAULT_CALENDAR_VIEW_MODE,
  getCalendarQueryRange,
  isPersistableCalendarViewMode,
  type PersistableCalendarViewMode,
  startOfIsoWeek,
  toDateKey,
};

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
