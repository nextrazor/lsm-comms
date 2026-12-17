import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_MEETING_AUTO_END_MINUTES,
  EMPTY_MEETING_AUTO_END_MS,
  getMeetingJoinAvailability,
  SCHEDULED_MEETING_EARLY_JOIN_MINUTES,
  shouldAutoEndMeetingAfterEmptyTimeout,
  shouldAutoEndOnRoomFinished,
  shouldRecoverPrematurelyEndedMeeting,
} from "../src/meeting-schedule.js";

test("instant meetings are always available until explicitly ended", () => {
  const now = Date.parse("2026-06-15T10:00:00.000Z");
  const active = getMeetingJoinAvailability({ status: "active", scheduledAt: null }, now);
  assert.equal(active.status, "available");
  assert.equal(active.opensAt, null);

  const ended = getMeetingJoinAvailability({ status: "ended", scheduledAt: null }, now);
  assert.equal(ended.status, "ended");
  assert.match(ended.message, /завершена/i);
});

test("single scheduled meeting opens exactly 30 minutes before start", () => {
  const startIso = "2026-06-15T12:00:00.000Z";
  const startMs = Date.parse(startIso);
  const meeting = {
    status: "active" as const,
    scheduledAt: startIso,
    durationMinutes: 60,
    timezone: "UTC",
  };

  assert.equal(SCHEDULED_MEETING_EARLY_JOIN_MINUTES, 30);

  // 31 minutes before start -> too early
  const tooEarly = getMeetingJoinAvailability(meeting, startMs - 31 * 60_000);
  assert.equal(tooEarly.status, "too_early");
  assert.equal(tooEarly.opensAt, "2026-06-15T11:30:00.000Z");
  assert.equal(tooEarly.startsAt, startIso);
  assert.match(tooEarly.message, /30 минут/i);

  // Exactly 30 minutes before start -> available
  const atBoundary = getMeetingJoinAvailability(meeting, startMs - 30 * 60_000);
  assert.equal(atBoundary.status, "available");

  // 10 minutes before start -> available
  const beforeStart = getMeetingJoinAvailability(meeting, startMs - 10 * 60_000);
  assert.equal(beforeStart.status, "available");

  // After start (during meeting) -> available
  const during = getMeetingJoinAvailability(meeting, startMs + 20 * 60_000);
  assert.equal(during.status, "available");

  // After scheduled end (overrun, not explicitly ended) -> still available
  const overrun = getMeetingJoinAvailability(meeting, startMs + 90 * 60_000);
  assert.equal(overrun.status, "available");
});

test("recurring meeting enforces 30-minute early window per occurrence", () => {
  const startIso = "2026-06-15T10:00:00.000Z"; // Monday
  const meeting = {
    id: "rec-1",
    status: "active" as const,
    scheduledAt: startIso,
    durationMinutes: 30,
    timezone: "UTC",
    recurrence: {
      frequency: "daily" as const,
      interval: 1,
      endType: "count" as const,
      count: 3,
    },
  };

  // 2 hours before first occurrence -> too early
  const beforeFirst = getMeetingJoinAvailability(meeting, Date.parse("2026-06-15T08:00:00.000Z"));
  assert.equal(beforeFirst.status, "too_early");
  assert.equal(beforeFirst.opensAt, "2026-06-15T09:30:00.000Z");

  // 20 minutes before first occurrence -> available
  const soonFirst = getMeetingJoinAvailability(meeting, Date.parse("2026-06-15T09:40:00.000Z"));
  assert.equal(soonFirst.status, "available");

  // Evening between day 1 and day 2 (well after overrun grace) -> too early for day 2
  const betweenDays = getMeetingJoinAvailability(meeting, Date.parse("2026-06-15T18:00:00.000Z"));
  assert.equal(betweenDays.status, "too_early");
  assert.equal(betweenDays.startsAt, "2026-06-16T10:00:00.000Z");
  assert.equal(betweenDays.opensAt, "2026-06-16T09:30:00.000Z");

  // 15 minutes before day 2 -> available
  const soonSecond = getMeetingJoinAvailability(meeting, Date.parse("2026-06-16T09:45:00.000Z"));
  assert.equal(soonSecond.status, "available");
});

test("shouldAutoEndOnRoomFinished protects scheduled and recurring meetings from premature ending", () => {
  const startIso = "2026-06-15T12:00:00.000Z";
  const startMs = Date.parse(startIso);

  // Instant meeting & direct call auto-end on room_finished
  assert.equal(shouldAutoEndOnRoomFinished({ kind: "meeting", scheduledAt: null }, startMs), true);
  assert.equal(
    shouldAutoEndOnRoomFinished({ kind: "direct_call", scheduledAt: startIso }, startMs - 60_000),
    true,
  );

  // Single scheduled meeting must NOT auto-end before scheduled end time
  const scheduled = {
    kind: "meeting",
    scheduledAt: startIso,
    durationMinutes: 60,
  };
  assert.equal(shouldAutoEndOnRoomFinished(scheduled, startMs - 20 * 60_000), false);
  assert.equal(shouldAutoEndOnRoomFinished(scheduled, startMs + 30 * 60_000), false);
  assert.equal(shouldAutoEndOnRoomFinished(scheduled, startMs + 59 * 60_000), false);
  // Once scheduled end time has passed, room_finished can end it
  assert.equal(shouldAutoEndOnRoomFinished(scheduled, startMs + 60 * 60_000), true);

  // Recurring meeting never auto-ends on room_finished
  const recurring = {
    kind: "meeting",
    scheduledAt: startIso,
    durationMinutes: 60,
    recurrence: {
      frequency: "weekly" as const,
      interval: 1,
      endType: "never" as const,
    },
  };
  assert.equal(shouldAutoEndOnRoomFinished(recurring, startMs - 10 * 60_000), false);
  assert.equal(shouldAutoEndOnRoomFinished(recurring, startMs + 120 * 60_000), false);
});

test("shouldRecoverPrematurelyEndedMeeting revives system-ended upcoming/ongoing meetings only", () => {
  const startIso = "2026-06-15T12:00:00.000Z";
  const startMs = Date.parse(startIso);
  const singleEnded = {
    id: "m-1",
    kind: "meeting",
    status: "ended" as const,
    scheduledAt: startIso,
    durationMinutes: 60,
    timezone: "UTC",
  };

  // System-ended before start or during meeting -> recover
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(singleEnded, {
      endedByActorRole: "system",
      nowMs: startMs - 60 * 60_000,
    }),
    true,
  );
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(singleEnded, {
      endedByActorRole: null,
      nowMs: startMs + 20 * 60_000,
    }),
    true,
  );

  // Explicitly ended by organizer/admin -> keep ended
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(singleEnded, {
      endedByActorRole: "employee",
      nowMs: startMs - 10 * 60_000,
    }),
    false,
  );
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(singleEnded, {
      endedByActorRole: "admin",
      nowMs: startMs + 10 * 60_000,
    }),
    false,
  );

  // Past scheduled end -> keep ended
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(singleEnded, {
      endedByActorRole: "system",
      nowMs: startMs + 90 * 60_000,
    }),
    false,
  );

  // Recurring with future occurrences -> recover; exhausted past series -> keep ended
  const recurringEnded = {
    ...singleEnded,
    recurrence: {
      frequency: "daily" as const,
      interval: 1,
      endType: "count" as const,
      count: 3,
    },
  };
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(recurringEnded, {
      endedByActorRole: "system",
      nowMs: Date.parse("2026-06-16T08:00:00.000Z"),
    }),
    true,
  );
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(recurringEnded, {
      endedByActorRole: "system",
      nowMs: Date.parse("2026-06-25T08:00:00.000Z"),
    }),
    false,
  );

  // Intentionally ended by 5-minute empty-room timeout -> never resurrect on startup
  assert.equal(
    shouldRecoverPrematurelyEndedMeeting(singleEnded, {
      endedByActorRole: "system",
      endedReason: "empty_timeout",
      nowMs: startMs + 25 * 60_000,
    }),
    false,
  );
});

test("shouldAutoEndMeetingAfterEmptyTimeout enforces 5-minute empty delay and protects pre-start/recurring", () => {
  const startIso = "2026-06-15T12:00:00.000Z";
  const startMs = Date.parse(startIso);
  assert.equal(EMPTY_MEETING_AUTO_END_MINUTES, 5);
  assert.equal(EMPTY_MEETING_AUTO_END_MS, 5 * 60_000);

  // Instant meeting: false before 5 min, true at/after 5 min
  const instant = { kind: "meeting", scheduledAt: null };
  assert.equal(
    shouldAutoEndMeetingAfterEmptyTimeout(instant, startMs, startMs + 4 * 60_000 + 59_000),
    false,
  );
  assert.equal(shouldAutoEndMeetingAfterEmptyTimeout(instant, startMs, startMs + 5 * 60_000), true);

  // Single scheduled meeting (12:00–13:00):
  // - Early device check (left at 11:41): must NOT end at 11:46 before start
  const scheduled = { kind: "meeting", scheduledAt: startIso, durationMinutes: 60 };
  const earlyLeft = startMs - 19 * 60_000;
  assert.equal(
    shouldAutoEndMeetingAfterEmptyTimeout(scheduled, earlyLeft, earlyLeft + 5 * 60_000),
    false,
  );
  // - Actual meeting ended early (left at 12:20): MUST end at 12:25 (5 min after everyone left)
  const midLeft = startMs + 20 * 60_000;
  assert.equal(
    shouldAutoEndMeetingAfterEmptyTimeout(scheduled, midLeft, midLeft + 4 * 60_000),
    false,
  );
  assert.equal(
    shouldAutoEndMeetingAfterEmptyTimeout(scheduled, midLeft, midLeft + 5 * 60_000),
    true,
  );

  // Recurring meeting with future occurrences stays open for future slots
  const recurring = {
    id: "rec-auto",
    kind: "meeting",
    scheduledAt: startIso,
    durationMinutes: 60,
    timezone: "UTC",
    recurrence: {
      frequency: "daily" as const,
      interval: 1,
      endType: "count" as const,
      count: 2,
    },
  };
  assert.equal(
    shouldAutoEndMeetingAfterEmptyTimeout(recurring, midLeft, midLeft + 5 * 60_000),
    false,
  );
  // After the final occurrence of a bounded series has passed, it can auto-end
  const afterFinalLeft = Date.parse("2026-06-16T13:10:00.000Z");
  assert.equal(
    shouldAutoEndMeetingAfterEmptyTimeout(recurring, afterFinalLeft, afterFinalLeft + 5 * 60_000),
    true,
  );
});
