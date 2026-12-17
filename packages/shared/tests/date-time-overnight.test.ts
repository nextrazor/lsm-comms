import assert from "node:assert/strict";
import test from "node:test";
import {
  type CalendarEventDTO,
  computeDurationFromStartEnd,
  computeEndTimeFromDuration,
  computeRescheduledSeriesStartIso,
  type ExchangeExternalEventDTO,
  formatLocalEquivalentTimeRange,
  getZonedTimelineMinuteMs,
  getZonedTimelineMinutesFromTimestamp,
  groupCalendarEventsByDay,
  parseDateInTimezone,
  splitIntervalIntoDaySegments,
} from "../src/client.js";

test("splitIntervalIntoDaySegments avoids phantom next-day segment for pre-midnight meetings", () => {
  const start = new Date(2026, 11, 18, 23, 50, 0, 0).getTime();
  const tenMinEnd = start + 10 * 60_000;
  const singleDaySegs = splitIntervalIntoDaySegments(start, tenMinEnd);
  assert.equal(singleDaySegs.length, 1);
  assert.equal(singleDaySegs[0]?.dayKey, "2026-12-18");
  assert.equal(singleDaySegs[0]?.durationMin, 10);
  assert.equal(singleDaySegs[0]?.continuesNextDay, false);

  const fourHourEnd = new Date(2026, 11, 18, 22, 0, 0, 0).getTime() + 240 * 60_000;
  const overnightSegs = splitIntervalIntoDaySegments(
    new Date(2026, 11, 18, 22, 0, 0, 0).getTime(),
    fourHourEnd,
  );
  assert.equal(overnightSegs.length, 2);
  assert.equal(overnightSegs[0]?.continuesNextDay, true);
  assert.equal(overnightSegs[1]?.dayKey, "2026-12-19");
  assert.equal(overnightSegs[1]?.isContinuation, true);
  assert.equal(overnightSegs[1]?.startMin, 0);
  assert.equal(overnightSegs[1]?.durationMin, 120);
});

test("computeRescheduledSeriesStartIso preserves anchor week delta when moving a later occurrence", () => {
  const seriesAnchor = "2026-12-11T07:00:00.000Z";
  const occStart = "2026-12-18T07:00:00.000Z";
  const pickedNewOccStart = "2026-12-19T08:30:00.000Z";
  const shiftedAnchor = computeRescheduledSeriesStartIso(
    occStart,
    seriesAnchor,
    pickedNewOccStart,
    true,
  );
  assert.equal(shiftedAnchor, "2026-12-12T08:30:00.000Z");

  assert.equal(
    computeRescheduledSeriesStartIso(occStart, seriesAnchor, pickedNewOccStart, false),
    pickedNewOccStart,
  );
});

test("getZonedTimelineMinuteMs uses exact wall-clock instants across DST spring-forward", () => {
  const fallbackBaseMs = Date.parse("2026-03-08T05:00:00.000Z");
  const midnight = getZonedTimelineMinuteMs("2026-03-08", 0, "America/New_York", fallbackBaseMs);
  const eightAm = getZonedTimelineMinuteMs("2026-03-08", 480, "America/New_York", fallbackBaseMs);
  const nextMidnight = getZonedTimelineMinuteMs(
    "2026-03-08",
    1440,
    "America/New_York",
    fallbackBaseMs,
  );
  assert.equal(new Date(midnight).toISOString(), "2026-03-08T05:00:00.000Z");
  assert.equal(new Date(eightAm).toISOString(), "2026-03-08T12:00:00.000Z");
  assert.equal(new Date(nextMidnight).toISOString(), "2026-03-09T04:00:00.000Z");
  assert.equal(nextMidnight - midnight, 23 * 3600_000);
});

test("computeEndTimeFromDuration & computeDurationFromStartEnd account for DST transitions", () => {
  const endSpring = computeEndTimeFromDuration("01:00", 120, {
    dateStr: "2026-03-08",
    timeZone: "America/New_York",
  });
  assert.equal(endSpring.endTimeStr, "04:00");
  assert.equal(endSpring.dayOffset, 0);
  assert.equal(
    computeDurationFromStartEnd("01:00", "04:00", {
      dateStr: "2026-03-08",
      timeZone: "America/New_York",
    }),
    120,
  );
  // True spring-forward gap (02:30 does not exist) still settles cleanly on post-transition 03:30 EDT
  assert.equal(
    parseDateInTimezone("2026-03-08", "02:30", "America/New_York")?.toISOString(),
    "2026-03-08T07:30:00.000Z",
  );
});

test("formatLocalEquivalentTimeRange includes shifted local date when crossing midnight", () => {
  assert.equal(
    formatLocalEquivalentTimeRange(
      "2026-12-18T20:30:00.000Z",
      "2026-12-18T21:30:00.000Z",
      "Europe/Moscow",
      "Europe/Moscow",
    ),
    null,
  );
  // 23:30 MSK (Dec 18) = 00:30 Dec 19 in Europe/Samara
  const shifted = formatLocalEquivalentTimeRange(
    "2026-12-18T20:30:00.000Z",
    "2026-12-18T21:30:00.000Z",
    "Europe/Moscow",
    "Europe/Samara",
  );
  assert.ok(shifted?.startsWith("19 дек"), `Expected shifted Dec 19 prefix, got "${shifted}"`);
  assert.ok(shifted?.includes("00:30 – 01:30"), `Expected 00:30–01:30 range, got "${shifted}"`);

  // 14:00 MSK -> 02:00 MSK (+1d) = 15:00 Dec 18 -> 03:00 Dec 19 in Europe/Samara (+1 d.)
  const overnightSameStart = formatLocalEquivalentTimeRange(
    "2026-12-18T11:00:00.000Z",
    "2026-12-18T23:00:00.000Z",
    "Europe/Moscow",
    "Europe/Samara",
  );
  assert.equal(overnightSameStart, "15:00 – 03:00 (+1 д.)");
});

test("groupCalendarEventsByDay propagates overnight LSM and Exchange events onto continuation days", () => {
  const start = new Date(2026, 11, 18, 22, 0, 0, 0);
  const end = new Date(start.getTime() + 240 * 60_000);
  const d1 = splitIntervalIntoDaySegments(start.getTime(), end.getTime())[0]!.dayKey;
  const d2 = splitIntervalIntoDaySegments(start.getTime(), end.getTime())[1]!.dayKey;
  const ev = {
    meetingId: "m-over",
    occurrenceId: "occ-over",
    occurrenceIndex: 0,
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    effectiveDurationMinutes: 240,
    effectiveTitle: "Ночной релиз",
  } as unknown as CalendarEventDTO;
  const extActive = {
    id: "ext-1",
    isCancelled: false,
    startAt: new Date(2026, 11, 18, 23, 0, 0, 0).toISOString(),
    endAt: new Date(2026, 11, 19, 1, 0, 0, 0).toISOString(),
    subject: "External overnight",
  } as unknown as ExchangeExternalEventDTO;
  const extCancelled = {
    id: "ext-cancel",
    isCancelled: true,
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    subject: "Cancelled",
  } as unknown as ExchangeExternalEventDTO;

  const grouped = groupCalendarEventsByDay([ev], [extActive, extCancelled]);
  const day1 = grouped.get(d1) ?? [];
  const day2 = grouped.get(d2) ?? [];
  assert.equal(day1.length, 2);
  assert.equal(day1[0]?.isContinuation, false);
  assert.equal(day1[0]?.continuesNextDay, true);
  assert.equal(day2.length, 2);
  assert.equal(day2[0]?.isContinuation, true);
  assert.equal(day2[0]?.sortMin, 0);
  assert.equal(day1[0]?.spanDayOffset, 1);

  const threeDayExt = {
    id: "ext-3d",
    isCancelled: false,
    startAt: new Date(2026, 11, 20, 10, 0, 0, 0).toISOString(),
    endAt: new Date(2026, 11, 22, 12, 0, 0, 0).toISOString(),
    subject: "Conference 3d",
  } as unknown as ExchangeExternalEventDTO;
  const multiGrouped = groupCalendarEventsByDay([], [threeDayExt]);
  const multiKey = splitIntervalIntoDaySegments(
    Date.parse(threeDayExt.startAt),
    Date.parse(threeDayExt.endAt),
  )[0]!.dayKey;
  assert.equal(multiGrouped.get(multiKey)?.[0]?.spanDayOffset, 2);
});

test("computeRescheduledSeriesStartIso preserves wall-clock time across DST when timezone is given", () => {
  // Series anchor: 2026-03-01 10:00 CET (UTC+1 = 09:00Z); occurrence: 2026-04-05 10:00 CEST (UTC+2 = 08:00Z)
  const seriesAnchor = "2026-03-01T09:00:00.000Z";
  const occStart = "2026-04-05T08:00:00.000Z";
  // Moved by +1 day keeping 10:00 CEST wall-clock -> anchor must be 2026-03-02 10:00 CET (09:00Z)
  const shifted = computeRescheduledSeriesStartIso(
    occStart,
    seriesAnchor,
    "2026-04-06T08:00:00.000Z",
    true,
    "Europe/Berlin",
  );
  assert.equal(shifted, "2026-03-02T09:00:00.000Z");
});

test("getZonedTimelineMinutesFromTimestamp maps DST spring-forward and +1d wall clocks accurately", () => {
  // 2026-03-29 Europe/Berlin springs forward at 02:00 CET -> 03:00 CEST
  assert.equal(
    getZonedTimelineMinutesFromTimestamp(
      Date.parse("2026-03-29T10:00:00.000Z"), // 12:00 CEST
      "2026-03-29",
      "Europe/Berlin",
    ),
    720,
  );
  assert.equal(
    getZonedTimelineMinutesFromTimestamp(
      Date.parse("2026-03-29T22:30:00.000Z"), // 00:30 CEST Mar 30 (+1d)
      "2026-03-29",
      "Europe/Berlin",
    ),
    1470,
  );
});
