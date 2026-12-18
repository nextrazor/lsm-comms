import assert from "node:assert/strict";
import test from "node:test";
import type { AttendeeAvailabilityDTO } from "@lsm/shared";
import { parseMeetingPromptHeuristic } from "../src/services/ai-meeting-draft.js";
import {
  buildAiDayAvailability,
  clampAiDraftDuration,
  isAiCandidateSlotInWindow,
  parseClockRangeMinutes,
  parseExplicitDurationMinutes,
  scanCandidateSlotsInAvailability,
} from "../src/services/ai-meeting-draft-utils.js";
import {
  computeSuggestedSlots,
  resolveAvailabilityQueryEndMs,
} from "../src/services/availability.js";
import { defaultWorkingHours } from "../src/services/calendar-expansion.js";

function makeAttendee(
  id: string,
  opts?: Partial<AttendeeAvailabilityDTO>,
): AttendeeAvailabilityDTO {
  return {
    key: `user:${id}`,
    userId: id,
    email: `${id}@company.local`,
    displayName: id,
    isOrganizer: id === "u1",
    isExternalMailbox: false,
    sourceFlags: { lsm: true, exchangeEws: false, exchangeCache: false },
    ewsError: null,
    workingHours: defaultWorkingHours("Europe/Moscow"),
    blocks: [],
    selectedSlotStatus: "free",
    ...opts,
  };
}

test("resolveAvailabilityQueryEndMs extends overnight end and clamps at 7 days", () => {
  const fromMs = Date.parse("2026-12-18T00:00:00.000Z");
  const clampedToMs = Date.parse("2026-12-19T00:00:00.000Z");
  const overnightEndMs = Date.parse("2026-12-19T02:00:00.000Z");

  assert.equal(resolveAvailabilityQueryEndMs(fromMs, clampedToMs, null), clampedToMs);
  assert.equal(
    resolveAvailabilityQueryEndMs(fromMs, clampedToMs, Date.parse("2026-12-18T15:00:00.000Z")),
    clampedToMs,
  );
  assert.equal(resolveAvailabilityQueryEndMs(fromMs, clampedToMs, overnightEndMs), overnightEndMs);

  const overWeekEndMs = fromMs + 10 * 86_400_000;
  assert.equal(
    resolveAvailabilityQueryEndMs(fromMs, clampedToMs, overWeekEndMs),
    fromMs + 7 * 86_400_000,
  );
});

test("computeSuggestedSlots excludes no_data attendees from availableCount consistently with summary", () => {
  const fromMs = Date.parse("2026-12-18T06:00:00.000Z"); // 09:00 MSK
  const toMs = Date.parse("2026-12-18T15:00:00.000Z"); // 18:00 MSK
  const attendees: AttendeeAvailabilityDTO[] = [
    makeAttendee("u1"),
    makeAttendee("u2"),
    makeAttendee("ext", {
      key: "email:ext@partner.ru",
      userId: null,
      email: "ext@partner.ru",
      displayName: "ext@partner.ru",
      isExternalMailbox: true,
      sourceFlags: { lsm: false, exchangeEws: false, exchangeCache: false },
      ewsError: "Нет Exchange",
    }),
  ];

  const slots = computeSuggestedSlots({
    attendees,
    fromMs,
    toMs,
    durationMinutes: 60,
    slotStepMinutes: 60,
    timezone: "Europe/Moscow",
    proposedStartMs: fromMs,
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });

  assert.ok(slots.length > 0);
  for (const s of slots) {
    assert.equal(s.allFree, true);
    assert.equal(s.availableCount, 2);
    assert.equal(s.totalCount, 3);
  }
});

test("computeSuggestedSlots supports full 24h (1440m) meetings starting at 00:00 and surfaces conflicts", () => {
  const fromMs = Date.parse("2026-12-17T21:00:00.000Z"); // 00:00 MSK Dec 18
  const toMs = Date.parse("2026-12-18T21:00:00.000Z"); // 00:00 MSK Dec 19
  const freeOnly = computeSuggestedSlots({
    attendees: [makeAttendee("u1")],
    fromMs,
    toMs,
    durationMinutes: 1440,
    slotStepMinutes: 30,
    timezone: "Europe/Moscow",
    proposedStartMs: fromMs,
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });
  assert.equal(freeOnly.length, 1);
  assert.equal(freeOnly[0]?.allFree, true);
  assert.equal(freeOnly[0]?.startAt, new Date(fromMs).toISOString());

  const withConflict = computeSuggestedSlots({
    attendees: [
      makeAttendee("u1"),
      makeAttendee("u2", {
        blocks: [
          {
            startAt: "2026-12-18T11:00:00.000Z",
            endAt: "2026-12-18T12:00:00.000Z",
            busyType: "busy",
            source: "lsm",
            subject: "Busy",
            location: null,
            isPrivate: false,
            meetingId: "m-busy",
          },
        ],
      }),
    ],
    fromMs,
    toMs,
    durationMinutes: 1440,
    slotStepMinutes: 30,
    timezone: "Europe/Moscow",
    proposedStartMs: fromMs,
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });
  assert.equal(withConflict.length, 1);
  assert.equal(withConflict[0]?.allFree, false);
  assert.equal(withConflict[0]?.availableCount, 1);
  assert.equal(withConflict[0]?.conflictAttendees[0]?.key, "user:u2");
});

test("ai-meeting-draft-utils supports 5..1440m durations and overnight clock ranges", () => {
  assert.equal(clampAiDraftDuration(5), 5);
  assert.equal(clampAiDraftDuration(720), 720);
  assert.equal(clampAiDraftDuration(1440), 1440);
  assert.equal(clampAiDraftDuration(2000), 1440);
  assert.equal(clampAiDraftDuration(0), 60);
  assert.equal(clampAiDraftDuration(Number.NaN), 60);

  assert.equal(parseClockRangeMinutes(10, 0, 22, 0), 720);
  assert.equal(parseClockRangeMinutes(22, 0, 2, 0), 240);
  assert.equal(parseClockRangeMinutes(10, 0, 10, 0), 1440);
  assert.equal(parseClockRangeMinutes(10, 0, 10, 2), null);

  // Overnight 22:00-02:00 MSK matches explicit evening preference (>=18:00), rejected without preference
  assert.equal(
    isAiCandidateSlotInWindow({
      startMs: Date.parse("2026-12-18T19:00:00.000Z"),
      endMs: Date.parse("2026-12-18T23:00:00.000Z"),
      timezone: "Europe/Moscow",
      preferredTimeFromMinutes: 19 * 60,
      preferredTimeToMinutes: null,
      withinWorkingHours: false,
      durationMinutes: 240,
    }),
    true,
  );
  assert.equal(
    isAiCandidateSlotInWindow({
      startMs: Date.parse("2026-12-18T19:00:00.000Z"),
      endMs: Date.parse("2026-12-18T23:00:00.000Z"),
      timezone: "Europe/Moscow",
      preferredTimeFromMinutes: null,
      preferredTimeToMinutes: null,
      withinWorkingHours: false,
      durationMinutes: 240,
    }),
    false,
  );
  // Full-day 12h+ meetings stay eligible across midnight even when withinWorkingHours is false
  assert.equal(
    isAiCandidateSlotInWindow({
      startMs: Date.parse("2026-12-17T21:00:00.000Z"),
      endMs: Date.parse("2026-12-18T21:00:00.000Z"),
      timezone: "Europe/Moscow",
      preferredTimeFromMinutes: null,
      preferredTimeToMinutes: null,
      withinWorkingHours: false,
      durationMinutes: 1440,
    }),
    true,
  );
  // Explicit 17:00 start with 8h (480m) crossing midnight stays eligible for <12h auto-pick
  assert.equal(
    isAiCandidateSlotInWindow({
      startMs: Date.parse("2026-12-18T14:00:00.000Z"),
      endMs: Date.parse("2026-12-18T22:00:00.000Z"),
      timezone: "Europe/Moscow",
      preferredTimeFromMinutes: 17 * 60,
      preferredTimeToMinutes: null,
      withinWorkingHours: false,
      durationMinutes: 480,
    }),
    true,
  );
});

test("computeSuggestedSlots offers evening 12h starts and daytime 24h starts when extended past midnight", () => {
  const fromMs = Date.parse("2026-12-17T21:00:00.000Z"); // 00:00 MSK Dec 18
  const clampedToMs = Date.parse("2026-12-18T21:00:00.000Z"); // 00:00 MSK Dec 19
  const query12ToMs = resolveAvailabilityQueryEndMs(fromMs, clampedToMs, null, 720);
  const slots12h = computeSuggestedSlots({
    attendees: [makeAttendee("u1")],
    fromMs,
    toMs: query12ToMs,
    lastStartMs: clampedToMs,
    durationMinutes: 720,
    slotStepMinutes: 60,
    timezone: "Europe/Moscow",
    proposedStartMs: Date.parse("2026-12-18T15:00:00.000Z"), // 18:00 MSK
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });
  assert.ok(
    slots12h.some((s) => Date.parse(s.endAt) > clampedToMs && Date.parse(s.startAt) < clampedToMs),
    "12h slots should include evening/overnight starts on selected day",
  );

  const query24ToMs = resolveAvailabilityQueryEndMs(fromMs, clampedToMs, null, 1440);
  const slots24h = computeSuggestedSlots({
    attendees: [makeAttendee("u1")],
    fromMs,
    toMs: query24ToMs,
    lastStartMs: clampedToMs,
    durationMinutes: 1440,
    slotStepMinutes: 60,
    timezone: "Europe/Moscow",
    proposedStartMs: Date.parse("2026-12-18T07:00:00.000Z"), // 10:00 MSK
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });
  assert.ok(
    slots24h.some((s) => s.startAt === "2026-12-18T07:00:00.000Z"),
    "24h slots should allow daytime 10:00 MSK start when extended",
  );
});

test("resolveAvailabilityQueryEndMs extends 6h (360m) evening-to-overnight slots past midnight", () => {
  const fromMs = Date.parse("2026-12-17T21:00:00.000Z"); // 00:00 MSK Dec 18
  const clampedToMs = Date.parse("2026-12-18T21:00:00.000Z"); // 00:00 MSK Dec 19
  const extendedToMs = resolveAvailabilityQueryEndMs(fromMs, clampedToMs, null, 360);
  assert.equal(extendedToMs, clampedToMs + 360 * 60_000);

  // Daytime slots busy 08:00..20:00 MSK, free 20:00..02:00 (+1d) MSK
  const dayBusyAtt = makeAttendee("u2", {
    blocks: [
      {
        startAt: "2026-12-18T05:00:00.000Z", // 08:00 MSK
        endAt: "2026-12-18T17:00:00.000Z", // 20:00 MSK
        busyType: "busy",
        source: "lsm",
        subject: "All day",
        location: null,
        isPrivate: false,
        meetingId: "m-day",
      },
    ],
  });
  const slots6h = computeSuggestedSlots({
    attendees: [makeAttendee("u1"), dayBusyAtt],
    fromMs,
    toMs: extendedToMs,
    lastStartMs: clampedToMs,
    durationMinutes: 360,
    slotStepMinutes: 60,
    timezone: "Europe/Moscow",
    proposedStartMs: Date.parse("2026-12-18T07:00:00.000Z"), // daytime proposed start
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });
  const overnightFree = slots6h.find(
    (s) => s.allFree && s.startAt === "2026-12-18T17:00:00.000Z", // 20:00–02:00 MSK
  );
  assert.ok(overnightFree, "Should find free 20:00–02:00 (+1 d.) slot even for <12h meeting");
});

test("AI draft slot scanner and buildAiDayAvailability support overnight/24h slots and +1d conflicts", () => {
  const fromMs = Date.parse("2026-12-17T21:00:00.000Z"); // 00:00 MSK Dec 18
  const dayEndMs = Date.parse("2026-12-18T21:00:00.000Z"); // 00:00 MSK Dec 19
  const nextDayEndMs = resolveAvailabilityQueryEndMs(fromMs, dayEndMs, null, 1440);
  const nowMs = Date.parse("2026-12-17T20:00:00.000Z");

  // 24h slots should include starts after 00:00 when extended past midnight, capped before +1d
  const ai24Slots = scanCandidateSlotsInAvailability({
    attendees: [makeAttendee("u1")],
    fromMs,
    toMs: nextDayEndMs,
    lastStartMs: dayEndMs,
    durationMinutes: 1440,
    timezone: "Europe/Moscow",
    nowMs,
    maxSlots: 24,
    maxPerDay: 24,
  });
  assert.ok(ai24Slots.some((s) => s.startAt === "2026-12-18T06:00:00.000Z")); // 09:00 MSK start
  assert.ok(ai24Slots.every((s) => Date.parse(s.startAt) < dayEndMs));

  // buildAiDayAvailability preserves +1d blocks intersecting overnight tail (22:00..02:00 MSK)
  const nextDayBlockAtt = makeAttendee("u2", {
    blocks: [
      {
        startAt: "2026-12-18T21:30:00.000Z", // 00:30 MSK Dec 19 (+1d)
        endAt: "2026-12-18T22:30:00.000Z", // 01:30 MSK Dec 19 (+1d)
        busyType: "busy",
        source: "lsm",
        subject: "Late night incident",
        location: null,
        isPrivate: false,
        meetingId: "m-next",
      },
    ],
  });
  const dayAvail = buildAiDayAvailability(
    {
      from: new Date(fromMs).toISOString(),
      to: new Date(nextDayEndMs).toISOString(),
      timezone: "Europe/Moscow",
      exchangeConnected: false,
      ewsUsed: false,
      ewsWarning: null,
      fetchedAt: new Date(nowMs).toISOString(),
      attendees: [makeAttendee("u1"), nextDayBlockAtt],
      suggestedSlots: [],
      proposedSummary: null,
    },
    { from: new Date(fromMs), to: new Date(dayEndMs) },
    new Date("2026-12-18T19:00:00.000Z"), // 22:00 MSK
    240,
    "Europe/Moscow",
  );
  assert.equal(dayAvail.proposedSummary?.conflictCount, 1);
  assert.equal(dayAvail.attendees[1]?.blocks.length, 1);
  assert.equal(dayAvail.attendees[1]?.selectedSlotStatus, "busy");
});

test("parseExplicitDurationMinutes ignores clock prepositions and computeSuggestedSlots allows early-morning proposed slots", () => {
  assert.equal(parseExplicitDurationMinutes("до 18 часов на 1 час"), 60);
  assert.equal(parseExplicitDurationMinutes("до 18 часов"), null);
  assert.equal(parseExplicitDurationMinutes("в 10 часов"), null);
  assert.equal(parseExplicitDurationMinutes("встреча на 12 часов"), 720);
  assert.equal(parseExplicitDurationMinutes("встреча длительностью 45 минут"), 45);
  assert.equal(parseExplicitDurationMinutes("на полтора часа"), 90);
  assert.equal(parseExplicitDurationMinutes("митап 3 часа"), 180);

  const fromMs = Date.parse("2026-12-17T21:00:00.000Z"); // 00:00 MSK Dec 18
  const clampedToMs = Date.parse("2026-12-18T21:00:00.000Z"); // 00:00 MSK Dec 19
  const earlySlots = computeSuggestedSlots({
    attendees: [makeAttendee("u1")],
    fromMs,
    toMs: clampedToMs,
    durationMinutes: 120,
    slotStepMinutes: 60,
    timezone: "Europe/Moscow",
    proposedStartMs: Date.parse("2026-12-17T23:00:00.000Z"), // 02:00 MSK
    nowMs: Date.parse("2026-12-17T20:00:00.000Z"),
  });
  assert.ok(
    earlySlots.some((s) => s.startAt === "2026-12-17T23:00:00.000Z"),
    "Early-morning proposed start (02:00) should retain early-morning candidates (<07:00)",
  );
});

test("nighttime bounds (20:00-23:59) stay soft constraints and overnight candidate windows allow midnight wrap", () => {
  const refNow = new Date("2026-12-18T09:00:00.000Z");
  const after22 = parseMeetingPromptHeuristic(
    "Найди слот завтра после 22:00 на 2 часа — ночной релиз",
    [],
    "u1",
    "Europe/Moscow",
    refNow,
  );
  assert.equal(after22.timeExplicit, false);
  assert.equal(after22.preferredTimeFromMinutes, 22 * 60);

  const notBefore2130 = parseMeetingPromptHeuristic(
    "Поставь созвон завтра не раньше 21:30 на 1 час — дежурство",
    [],
    "u1",
    "Europe/Moscow",
    refNow,
  );
  assert.equal(notBefore2130.timeExplicit, false);
  assert.equal(notBefore2130.preferredTimeFromMinutes, 21 * 60 + 30);

  const checkWindow = (startIso: string, endIso: string, durationMinutes: number) =>
    isAiCandidateSlotInWindow({
      startMs: Date.parse(startIso),
      endMs: Date.parse(endIso),
      timezone: "Europe/Moscow",
      preferredTimeFromMinutes: 22 * 60,
      preferredTimeToMinutes: 3 * 60,
      withinWorkingHours: false,
      durationMinutes,
    });

  assert.equal(checkWindow("2026-12-18T19:00:00.000Z", "2026-12-18T21:00:00.000Z", 120), true); // 22:00-00:00 MSK
  assert.equal(checkWindow("2026-12-18T20:00:00.000Z", "2026-12-18T23:00:00.000Z", 180), true); // 23:00-02:00 MSK
  assert.equal(checkWindow("2026-12-18T21:30:00.000Z", "2026-12-18T23:30:00.000Z", 120), true); // 00:30-02:30 MSK
  assert.equal(checkWindow("2026-12-18T20:30:00.000Z", "2026-12-19T00:30:00.000Z", 240), false); // 23:30-03:30 MSK
  assert.equal(checkWindow("2026-12-18T07:00:00.000Z", "2026-12-18T09:00:00.000Z", 120), false); // 10:00-12:00 MSK
});
