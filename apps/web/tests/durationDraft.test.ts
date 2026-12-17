import assert from "node:assert/strict";
import test from "node:test";
import { type CalendarEventDTO, toLocalDateKey } from "@lsm/shared/client";
import {
  buildWeekBlocksByDay,
  isRescheduleFormDirty,
} from "../src/components/calendar/calendarHelpers.js";
import { resolveInitialRecurrenceState } from "../src/components/meeting/meetingDraftHelpers.js";
import { resolveEndTimeChange } from "../src/lib/useDurationDraft.js";

test("resolveEndTimeChange handles arbitrary minutes, overnight wrap, and equal start/end gating", () => {
  assert.equal(resolveEndTimeChange("14:00", "14:42", false), 42);
  assert.equal(resolveEndTimeChange("23:00", "01:00", false), 120);
  assert.equal(resolveEndTimeChange("14:00", "14:00", false), null);
  assert.equal(resolveEndTimeChange("14:00", "14:00", true), 1440);
  assert.equal(resolveEndTimeChange("14:00", "invalid", true), null);
});

test("isRescheduleFormDirty compares date and time in meeting timezone instead of local TZ", () => {
  const target = {
    startAt: "2026-06-15T11:30:00.000Z", // 14:30 Europe/Moscow, 21:30 Asia/Vladivostok
    effectiveDurationMinutes: 42,
    effectiveTitle: "Синк архитектуры",
    isRecurring: false,
    meeting: { durationMinutes: 60, timezone: "Asia/Vladivostok" },
  } as unknown as CalendarEventDTO;

  const clean = {
    date: "2026-06-15",
    time: "21:30",
    duration: 42,
    title: "Синк архитектуры",
    scope: "series" as const,
    notify: "auto" as const,
  };
  assert.equal(isRescheduleFormDirty(target, clean), false);
  assert.equal(isRescheduleFormDirty(target, { ...clean, time: "14:30" }), true);
  assert.equal(isRescheduleFormDirty(target, { ...clean, duration: 45 }), true);
});

test("buildWeekBlocksByDay splits 22:00 240m overnight meetings cleanly without phantom 10m spillover", () => {
  const shortStart = new Date(2026, 11, 18, 23, 50, 0, 0);
  const shortEnd = new Date(shortStart.getTime() + 10 * 60_000);
  const longStart = new Date(2026, 11, 18, 22, 0, 0, 0);
  const longEnd = new Date(longStart.getTime() + 240 * 60_000);
  const dayKey = toLocalDateKey(longStart);
  const nextDayKey = toLocalDateKey(longEnd);

  const byDay = buildWeekBlocksByDay(
    [
      {
        occurrenceId: "occ-short",
        meetingId: "m-short",
        startAt: shortStart.toISOString(),
        endAt: shortEnd.toISOString(),
        effectiveDurationMinutes: 10,
      } as CalendarEventDTO,
      {
        occurrenceId: "occ-long",
        meetingId: "m-long",
        startAt: longStart.toISOString(),
        endAt: longEnd.toISOString(),
        effectiveDurationMinutes: 240,
      } as CalendarEventDTO,
    ],
    [],
  );

  const dec18 = byDay.get(dayKey) ?? [];
  const dec19 = byDay.get(nextDayKey) ?? [];
  assert.equal(
    dec18.some((b) => b.id === `occ-short:${dayKey}` && b.dur === 20),
    true,
  );
  assert.equal(
    dec19.some((b) => b.id.startsWith("occ-short:")),
    false,
  );
  const primaryLong = dec18.find((b) => b.id === `occ-long:${dayKey}`);
  const contLong = dec19.find((b) => b.id === `occ-long:${nextDayKey}`);
  assert.equal(primaryLong?.continuesNextDay, true);
  assert.equal(primaryLong?.dur, 120);
  assert.equal(contLong?.isContinuation, true);
  assert.equal(contLong?.startMin, 0);
  assert.equal(contLong?.dur, 120);
});

test("resolveInitialRecurrenceState preserves until date and count from AI draft recurrence", () => {
  const res = resolveInitialRecurrenceState(
    {
      frequency: "weekly",
      interval: 2,
      byWeekday: [5],
      endType: "until",
      until: "2027-02-01T21:00:00.000Z", // 2027-02-02 in Europe/Moscow
      count: 6,
    },
    "2026-12-18",
    "Europe/Moscow",
    "2027-03-18",
  );
  assert.equal(res.preset, "biweekly");
  assert.equal(res.interval, 2);
  assert.deepEqual(res.byWeekday, [5]);
  assert.equal(res.endType, "until");
  assert.equal(res.untilDate, "2027-02-02");
  assert.equal(res.count, 6);
});
