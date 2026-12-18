import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  getCalendarEventBlockClass,
  getCalendarEventPillClass,
  getCalendarOutlookBlockClass,
  getCalendarOutlookPillClass,
  getWeekBlockTitleClampClass,
  NEW_MEETING_HIGHLIGHT_RING,
  NEW_MEETING_PILL_HIGHLIGHT_RING,
  resolveCalendarEventTone,
} from "../src/components/calendar/calendarHelpers.js";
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

test("calendar event markers keep high-contrast dark ink in light mode and dark: overrides for dark mode", () => {
  assert.equal(
    resolveCalendarEventTone({
      selected: true,
      isModifiedOccurrence: true,
      isOrganizer: true,
      isParticipant: true,
    }),
    "selected",
  );
  assert.equal(
    resolveCalendarEventTone({
      selected: false,
      isModifiedOccurrence: true,
      isOrganizer: true,
      isParticipant: false,
    }),
    "modified",
  );
  assert.equal(
    resolveCalendarEventTone({
      selected: false,
      isModifiedOccurrence: false,
      isOrganizer: true,
      isParticipant: false,
    }),
    "organizer",
  );
  assert.equal(
    resolveCalendarEventTone({
      selected: false,
      isModifiedOccurrence: false,
      isOrganizer: false,
      isParticipant: true,
    }),
    "participant",
  );

  const unselectedToneClasses = [
    getCalendarEventPillClass("modified"),
    getCalendarEventPillClass("organizer"),
    getCalendarEventPillClass("participant"),
    getCalendarEventBlockClass("modified"),
    getCalendarEventBlockClass("organizer"),
    getCalendarEventBlockClass("participant"),
    getCalendarOutlookPillClass(false),
    getCalendarOutlookBlockClass(false),
  ];
  for (const cls of unselectedToneClasses) {
    const tokens = cls.split(/\s+/);
    // Light mode must never emit unprefixed pale text-*-50/100/200/300 shades that blend into tinted backgrounds.
    const paleUnprefixed = tokens.filter((t) =>
      /^text-(sky|blue|cyan|teal|emerald|amber|rose|red|violet|indigo|purple)-(50|100|200|300)$/.test(
        t,
      ),
    );
    assert.deepEqual(paleUnprefixed, [], `unexpected pale light-mode text in "${cls}"`);
    assert.ok(
      tokens.some((t) => /^text-(sky|emerald|amber|cyan)-(900|950)$/.test(t)),
      `expected dark ink text-*-900/950 in light mode for "${cls}"`,
    );
    assert.ok(
      tokens.some((t) => /^dark:text-/.test(t)),
      `expected dark:text-* override for dark mode in "${cls}"`,
    );
  }

  for (const cls of [
    getCalendarEventPillClass("selected"),
    getCalendarEventBlockClass("selected"),
    getCalendarOutlookPillClass(true),
    getCalendarOutlookBlockClass(true),
  ]) {
    assert.match(cls, /\btext-white\b/);
  }
});

test("calendar highlight and selection rings stay inset so overflow containers never clip them", () => {
  for (const cls of [
    NEW_MEETING_HIGHLIGHT_RING,
    NEW_MEETING_PILL_HIGHLIGHT_RING,
    getCalendarEventPillClass("selected"),
    getCalendarOutlookPillClass(true),
  ]) {
    assert.match(cls, /\bring-inset\b/, `expected inset ring in "${cls}"`);
    assert.doesNotMatch(
      cls,
      /\bshadow-\[(?!inset_)/,
      `outer box-shadow in "${cls}" would bleed or clip in overflow containers`,
    );
  }
});

test("getWeekBlockTitleClampClass maps line budgets to static Tailwind clamp utilities", () => {
  assert.equal(getWeekBlockTitleClampClass(0), "truncate");
  assert.equal(getWeekBlockTitleClampClass(1), "truncate");
  assert.equal(getWeekBlockTitleClampClass(2), "line-clamp-2 break-words");
  assert.equal(getWeekBlockTitleClampClass(3), "line-clamp-3 break-words");
  assert.equal(getWeekBlockTitleClampClass(5), "line-clamp-5 break-words");
  assert.equal(getWeekBlockTitleClampClass(9), "line-clamp-6 break-words");
});

test("index.css light-mode safeguards cover text-*-50 shades and calendar solid fills", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  for (const selector of [
    ".text-sky-50",
    ".text-emerald-50",
    ".text-amber-50",
    ".text-rose-50",
    ".text-cyan-50",
    ".text-purple-300",
    ".bg-cyan-700",
    ".bg-rose-600\\/90",
  ]) {
    assert.ok(css.includes(selector), `expected ${selector} in index.css light-mode safeguards`);
  }
});
