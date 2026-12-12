import assert from "node:assert/strict";
import test from "node:test";
import {
  CALENDAR_VIEW_MODE_STORAGE_KEY,
  DEFAULT_CALENDAR_VIEW_MODE,
  isPersistableCalendarViewMode,
  loadSavedCalendarViewMode,
  saveCalendarViewMode,
} from "../src/lib/calendarViewMode.js";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => (store.has(k) ? (store.get(k) ?? null) : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    snapshot: () => Object.fromEntries(store.entries()),
  };
}

test("calendarViewMode: isPersistableCalendarViewMode accepts only month/week/agenda", () => {
  assert.equal(isPersistableCalendarViewMode("month"), true);
  assert.equal(isPersistableCalendarViewMode("week"), true);
  assert.equal(isPersistableCalendarViewMode("agenda"), true);
  assert.equal(isPersistableCalendarViewMode("assistant"), false);
  assert.equal(isPersistableCalendarViewMode(""), false);
  assert.equal(isPersistableCalendarViewMode(null), false);
  assert.equal(isPersistableCalendarViewMode(undefined), false);
});

test("calendarViewMode: defaults to month when storage is empty or invalid", () => {
  assert.equal(loadSavedCalendarViewMode(null), DEFAULT_CALENDAR_VIEW_MODE);
  assert.equal(loadSavedCalendarViewMode(createMemoryStorage()), "month");
  assert.equal(
    loadSavedCalendarViewMode(
      createMemoryStorage({ [CALENDAR_VIEW_MODE_STORAGE_KEY]: "assistant" }),
    ),
    "month",
  );
  assert.equal(
    loadSavedCalendarViewMode(
      createMemoryStorage({ [CALENDAR_VIEW_MODE_STORAGE_KEY]: "unknown-mode" }),
    ),
    "month",
  );
});

test("calendarViewMode: saves month/week/agenda and ignores assistant", () => {
  const storage = createMemoryStorage();
  assert.equal(saveCalendarViewMode("week", storage), true);
  assert.equal(loadSavedCalendarViewMode(storage), "week");
  assert.equal(saveCalendarViewMode("assistant", storage), false);
  assert.equal(loadSavedCalendarViewMode(storage), "week");
  assert.equal(saveCalendarViewMode("agenda", storage), true);
  assert.equal(loadSavedCalendarViewMode(storage), "agenda");
  assert.equal(saveCalendarViewMode("assistant", storage), false);
  assert.equal(loadSavedCalendarViewMode(storage), "agenda");
  assert.equal(saveCalendarViewMode("month", storage), true);
  assert.equal(loadSavedCalendarViewMode(storage), "month");
});

test("calendarViewMode: handles throwing storage gracefully", () => {
  const throwingStorage = {
    getItem(): string | null {
      throw new Error("QuotaExceeded / SecurityError");
    },
    setItem(): void {
      throw new Error("QuotaExceeded / SecurityError");
    },
  };
  assert.equal(loadSavedCalendarViewMode(throwingStorage), "month");
  assert.equal(saveCalendarViewMode("week", throwingStorage), false);
});
