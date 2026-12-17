import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { EMPTY_MEETING_AUTO_END_MS } from "@lsm/shared";
import { eq } from "drizzle-orm";
import { db, pool } from "../src/db/index.js";
import { auditLogs, callSessions, conversations, type recordings } from "../src/db/schema.js";
import type { PausedRecordingState } from "../src/db/schema-columns.js";
import { createDefaultEmptyMeetingDeps } from "../src/services/meeting-empty-adapters.js";
import {
  cancelEmptyMeetingTimers,
  clearPausedRecordingState,
  type EmptyMeetingLifecycleDeps,
  evaluateEmptyMeetingNow,
  executeEmptyMeetingAutoEnd,
  handleHumanParticipantJoined,
  type MeetingHumanPresence,
  stopEmptyMeetingLifecycleTimers,
} from "../src/services/meeting-empty-lifecycle.js";
import { recoverPrematurelyEndedScheduledMeetings } from "../src/services/meeting-join.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

after(async () => {
  stopEmptyMeetingLifecycleTimers();
  await pool.end().catch(() => {});
});

type CallSessionRow = typeof callSessions.$inferSelect;
type RecordingRow = typeof recordings.$inferSelect;

function makeMeeting(overrides: Partial<CallSessionRow> = {}): CallSessionRow {
  const now = new Date("2026-06-15T12:00:00.000Z");
  return {
    id: "00000000-0000-4000-8000-000000000001",
    conversationId: "00000000-0000-4000-8000-000000000002",
    kind: "meeting",
    title: "Weekly Sync",
    description: null,
    inviteSlug: "abc-1234-xyz",
    livekitRoomName: "lsm-meet-abc-1234-xyz",
    status: "active",
    scheduledAt: null,
    durationMinutes: 60,
    timezone: "UTC",
    recurrence: null,
    allowExternalGuests: true,
    lobbyEnabled: false,
    breakoutRoomsEnabled: false,
    recordingMode: "audio_video",
    recordingLayout: "smart",
    autoStartRecording: false,
    autoGenerateSummary: false,
    sendSummaryByEmail: false,
    emptyRoomSince: null,
    pausedRecordingState: null,
    recordingAccess: "participants",
    recordingAccessUserIds: [],
    transcriptAccess: "participants",
    transcriptAccessUserIds: [],
    externalAttendeeEmails: [],
    optionalExternalAttendeeEmails: [],
    createdById: "00000000-0000-4000-8000-000000000099",
    createdAt: now,
    endedAt: null,
    ...overrides,
  };
}

function makeRecording(overrides: Partial<RecordingRow> = {}): RecordingRow {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    callSessionId: "00000000-0000-4000-8000-000000000001",
    egressId: "EG_12345",
    mode: "audio_video",
    layout: "speaker",
    status: "active",
    s3Key: "recordings/m1/1.mp4",
    sizeBytes: null,
    durationSec: null,
    startedById: "00000000-0000-4000-8000-000000000077",
    createdAt: new Date("2026-06-15T12:01:00.000Z"),
    completedAt: null,
    ...overrides,
  };
}

function createHarness(initialMeeting: CallSessionRow, initialRecs: RecordingRow[] = []) {
  let currentNow = new Date("2026-06-15T12:10:00.000Z");
  let meeting: CallSessionRow = { ...initialMeeting };
  let activeRecs: RecordingRow[] = initialRecs.map((r) => ({ ...r }));
  let presence: MeetingHumanPresence = { status: "empty" };
  const stoppingIds = new Set<string>();
  const stoppedRecIds: string[] = [];
  const startedCalls: Array<{
    mode: string;
    layout: string;
    startedById: string | null;
  }> = [];
  let autoStartCount = 0;
  let endMeetingCount = 0;
  let teardownIdleCount = 0;
  let startFailuresRemaining = 0;

  const deps: Partial<EmptyMeetingLifecycleDeps> = {
    now: () => new Date(currentNow.getTime()),
    loadMeeting: async () => ({ ...meeting }),
    checkHumanPresence: async () => presence,
    listActiveRecordings: async () => activeRecs.map((r) => ({ ...r })),
    savePausedRecordingState: async (_id, state) => {
      meeting = { ...meeting, pausedRecordingState: state };
    },
    consumePausedRecordingState: async () => {
      const current = meeting.pausedRecordingState;
      meeting = { ...meeting, pausedRecordingState: null };
      return current;
    },
    markEmptySinceIfUnset: async (_id, now) => {
      if (!meeting.emptyRoomSince) {
        meeting = { ...meeting, emptyRoomSince: now };
      }
      return meeting.emptyRoomSince;
    },
    clearEmptySince: async () => {
      meeting = { ...meeting, emptyRoomSince: null };
    },
    stopRecording: async ({ recording }) => {
      stoppingIds.add(recording.id);
      stoppedRecIds.push(recording.id);
    },
    startRecording: async ({ mode, layout, startedById }) => {
      if (startFailuresRemaining > 0) {
        startFailuresRemaining -= 1;
        throw new Error("Transient Egress error");
      }
      startedCalls.push({ mode, layout, startedById });
      const newRec = makeRecording({
        id: `00000000-0000-4000-8000-00000000020${startedCalls.length}`,
        egressId: `EG_RESUMED_${startedCalls.length}`,
        mode,
        layout,
        startedById,
      });
      activeRecs = [newRec, ...activeRecs];
      return { started: true, recording: newRec };
    },
    autoStartRecording: async () => {
      autoStartCount += 1;
    },
    hasOpenBreakout: async () => false,
    loadOccurrenceOverrides: async () => [],
    endMeeting: async () => {
      endMeetingCount += 1;
      meeting = {
        ...meeting,
        status: "ended",
        endedAt: currentNow,
        emptyRoomSince: null,
        pausedRecordingState: null,
      };
    },
    teardownIdleSession: async () => {
      teardownIdleCount += 1;
      meeting = { ...meeting, emptyRoomSince: null, pausedRecordingState: null };
    },
    isRecordingStopping: (id) => stoppingIds.has(id),
    resumeRetryDelayMs: 0,
  };

  return {
    deps,
    get meeting() {
      return meeting;
    },
    setNow: (isoOrMs: string | number) => {
      currentNow = new Date(isoOrMs);
    },
    setPresence: (next: MeetingHumanPresence) => {
      presence = next;
    },
    setStartFailures: (count: number) => {
      startFailuresRemaining = count;
    },
    stoppedRecIds,
    startedCalls,
    get autoStartCount() {
      return autoStartCount;
    },
    get endMeetingCount() {
      return endMeetingCount;
    },
    get teardownIdleCount() {
      return teardownIdleCount;
    },
  };
}

test("empty room immediately stops active recording and auto-resumes when a human returns", async () => {
  const m = makeMeeting({ id: "00000000-0000-4000-8000-000000000010" });
  const rec = makeRecording({
    id: "00000000-0000-4000-8000-000000000110",
    callSessionId: m.id,
    mode: "audio_video",
    layout: "speaker",
    startedById: "00000000-0000-4000-8000-000000000077",
  });
  const h = createHarness(m, [rec]);
  try {
    // 1. All humans leave -> recording stops immediately, paused state & emptyRoomSince saved
    const leftRes = await evaluateEmptyMeetingNow(m.id, { scheduleTimer: false, deps: h.deps });
    assert.equal(leftRes.outcome, "marked_empty");
    assert.equal(leftRes.recordingPaused, true);
    assert.deepEqual(h.stoppedRecIds, [rec.id]);
    assert.ok(h.meeting.emptyRoomSince instanceof Date);
    assert.deepEqual(
      {
        mode: h.meeting.pausedRecordingState?.mode,
        layout: h.meeting.pausedRecordingState?.layout,
        startedById: h.meeting.pausedRecordingState?.startedById,
      },
      {
        mode: "audio_video",
        layout: "speaker",
        startedById: "00000000-0000-4000-8000-000000000077",
      },
    );

    // 2. Human returns 2 minutes later (even while old recording is still in stopping state!)
    h.setNow("2026-06-15T12:12:00.000Z");
    h.setPresence({ status: "occupied", mainHumans: 1, breakoutHumans: 0 });
    const joinRes = await handleHumanParticipantJoined(m.id, { direct: true, deps: h.deps });
    assert.equal(joinRes.resumedRecording, true);
    assert.equal(joinRes.autoStartedRecording, false);
    assert.equal(h.meeting.emptyRoomSince, null);
    assert.equal(h.meeting.pausedRecordingState, null);
    assert.deepEqual(h.startedCalls, [
      {
        mode: "audio_video",
        layout: "speaker",
        startedById: "00000000-0000-4000-8000-000000000077",
      },
    ]);
  } finally {
    cancelEmptyMeetingTimers(m.id);
  }
});

test("resume retries once on transient Egress failure and succeeds", async () => {
  const paused: PausedRecordingState = {
    mode: "audio_only",
    layout: "smart",
    startedById: "00000000-0000-4000-8000-000000000088",
    pausedAt: "2026-06-15T12:10:00.000Z",
  };
  const m = makeMeeting({
    id: "00000000-0000-4000-8000-000000000011",
    emptyRoomSince: new Date("2026-06-15T12:10:00.000Z"),
    pausedRecordingState: paused,
  });
  const h = createHarness(m);
  h.setPresence({ status: "occupied", mainHumans: 1, breakoutHumans: 0 });
  h.setStartFailures(1);
  try {
    const res = await handleHumanParticipantJoined(m.id, { direct: true, deps: h.deps });
    assert.equal(res.resumedRecording, true);
    assert.equal(h.startedCalls.length, 1);
    assert.equal(h.startedCalls[0]?.mode, "audio_only");
  } finally {
    cancelEmptyMeetingTimers(m.id);
  }
});

test("instant meeting ends automatically 5 minutes after all humans leave, not before", async () => {
  const m = makeMeeting({ id: "00000000-0000-4000-8000-000000000012" });
  const h = createHarness(m);
  try {
    await evaluateEmptyMeetingNow(m.id, { scheduleTimer: false, deps: h.deps });
    const emptyAtMs = h.meeting.emptyRoomSince!.getTime();

    // At 4 min 30 sec -> rescheduled, NOT ended
    h.setNow(emptyAtMs + 4 * 60_000 + 30_000);
    const early = await executeEmptyMeetingAutoEnd(m.id, h.deps);
    assert.equal(early, "rescheduled");
    assert.equal(h.endMeetingCount, 0);
    assert.equal(h.meeting.status, "active");

    // At exactly 5 min -> ended!
    h.setNow(emptyAtMs + EMPTY_MEETING_AUTO_END_MS);
    const done = await executeEmptyMeetingAutoEnd(m.id, h.deps);
    assert.equal(done, "ended");
    assert.equal(h.endMeetingCount, 1);
    assert.equal(h.meeting.status, "ended");
  } finally {
    cancelEmptyMeetingTimers(m.id);
  }
});

test("scheduled meeting pre-start check tears down idle session without ending; post-start empty ends meeting", async () => {
  const scheduledAt = new Date("2026-06-15T14:00:00.000Z");
  const m = makeMeeting({
    id: "00000000-0000-4000-8000-000000000013",
    scheduledAt,
    durationMinutes: 60,
  });
  const h = createHarness(m);
  try {
    // Early mic test at 13:40 -> left at 13:41 -> 5m later (13:46) tears down live session but stays active
    h.setNow("2026-06-15T13:41:00.000Z");
    await evaluateEmptyMeetingNow(m.id, { scheduleTimer: false, deps: h.deps });
    h.setNow("2026-06-15T13:46:00.000Z");
    const preStartRes = await executeEmptyMeetingAutoEnd(m.id, h.deps);
    assert.equal(preStartRes, "torn_down_idle");
    assert.equal(h.teardownIdleCount, 1);
    assert.equal(h.endMeetingCount, 0);
    assert.equal(h.meeting.status, "active");

    // Actual meeting starts at 14:00, everyone leaves at 14:20 -> 5m later (14:25) ends meeting!
    h.setNow("2026-06-15T14:20:00.000Z");
    await evaluateEmptyMeetingNow(m.id, { scheduleTimer: false, deps: h.deps });
    h.setNow("2026-06-15T14:25:00.000Z");
    const postStartRes = await executeEmptyMeetingAutoEnd(m.id, h.deps);
    assert.equal(postStartRes, "ended");
    assert.equal(h.endMeetingCount, 1);
    assert.equal(h.meeting.status, "ended");
  } finally {
    cancelEmptyMeetingTimers(m.id);
  }
});

test("recurring meeting with future occurrences tears down idle session after 5m without ending series", async () => {
  const m = makeMeeting({
    id: "00000000-0000-4000-8000-000000000014",
    scheduledAt: new Date("2026-06-15T10:00:00.000Z"),
    durationMinutes: 30,
    recurrence: { frequency: "daily", interval: 1, endType: "never" },
  });
  const h = createHarness(m);
  try {
    h.setNow("2026-06-15T10:15:00.000Z");
    await evaluateEmptyMeetingNow(m.id, { scheduleTimer: false, deps: h.deps });
    h.setNow("2026-06-15T10:20:00.000Z");
    const res = await executeEmptyMeetingAutoEnd(m.id, h.deps);
    assert.equal(res, "torn_down_idle");
    assert.equal(h.teardownIdleCount, 1);
    assert.equal(h.endMeetingCount, 0);
    assert.equal(h.meeting.status, "active");
  } finally {
    cancelEmptyMeetingTimers(m.id);
  }
});

test("uncertain LiveKit state fails safe without stopping recording or ending meeting", async () => {
  const m = makeMeeting({
    id: "00000000-0000-4000-8000-000000000015",
    emptyRoomSince: new Date("2026-06-15T12:00:00.000Z"),
  });
  const rec = makeRecording({ id: "00000000-0000-4000-8000-000000000115", callSessionId: m.id });
  const h = createHarness(m, [rec]);
  h.setPresence({ status: "uncertain" });
  try {
    const evalRes = await evaluateEmptyMeetingNow(m.id, { scheduleTimer: false, deps: h.deps });
    assert.equal(evalRes.outcome, "uncertain");
    assert.equal(evalRes.recordingPaused, false);
    assert.equal(h.stoppedRecIds.length, 0);

    h.setNow("2026-06-15T12:10:00.000Z");
    const endRes = await executeEmptyMeetingAutoEnd(m.id, h.deps);
    assert.equal(endRes, "uncertain");
    assert.equal(h.endMeetingCount, 0);
    assert.equal(h.meeting.status, "active");
  } finally {
    cancelEmptyMeetingTimers(m.id);
  }
});

test("human join without paused recording falls back to autoStartRecording only when enabled", async () => {
  const mAuto = makeMeeting({
    id: "00000000-0000-4000-8000-000000000016",
    autoStartRecording: true,
  });
  const hAuto = createHarness(mAuto);
  hAuto.setPresence({ status: "occupied", mainHumans: 1, breakoutHumans: 0 });
  const r1 = await handleHumanParticipantJoined(mAuto.id, { direct: true, deps: hAuto.deps });
  assert.equal(r1.resumedRecording, false);
  assert.equal(r1.autoStartedRecording, true);
  assert.equal(hAuto.autoStartCount, 1);

  const mManual = makeMeeting({
    id: "00000000-0000-4000-8000-000000000017",
    autoStartRecording: false,
  });
  const hManual = createHarness(mManual);
  hManual.setPresence({ status: "occupied", mainHumans: 1, breakoutHumans: 0 });
  const r2 = await handleHumanParticipantJoined(mManual.id, { direct: true, deps: hManual.deps });
  assert.equal(r2.resumedRecording, false);
  assert.equal(r2.autoStartedRecording, false);
  assert.equal(hManual.autoStartCount, 0);
});

if (!pgUnavailable) {
  test("PostgreSQL integration: empty_room_since COALESCE, atomic pausedRecordingState consume & empty_timeout recovery guard", async () => {
    const deps = createDefaultEmptyMeetingDeps();
    const suffix = randomUUID().slice(0, 8);
    const [conv] = await db
      .insert(conversations)
      .values({ type: "meeting", title: `EmptyPG ${suffix}` })
      .returning();
    const convId = conv!.id;

    try {
      const now = new Date();
      const [session] = await db
        .insert(callSessions)
        .values({
          conversationId: convId,
          kind: "meeting",
          title: `EmptyPG ${suffix}`,
          inviteSlug: `epg-${suffix}`,
          livekitRoomName: `lsm-epg-${suffix}`,
          status: "active",
          scheduledAt: new Date(now.getTime() - 10 * 60_000),
          durationMinutes: 60,
          timezone: "UTC",
        })
        .returning();
      const meetingId = session!.id;

      // 1. markEmptySinceIfUnset preserves first timestamp via COALESCE
      const t1 = new Date(now.getTime() - 60_000);
      const t2 = new Date(now.getTime());
      const firstMarked = await deps.markEmptySinceIfUnset(meetingId, t1);
      const secondMarked = await deps.markEmptySinceIfUnset(meetingId, t2);
      assert.ok(firstMarked instanceof Date);
      assert.ok(secondMarked instanceof Date);
      assert.equal(firstMarked.getTime(), secondMarked.getTime());
      assert.ok(Math.abs(firstMarked.getTime() - t1.getTime()) < 5);

      // 2. clearEmptySince clears column back to null
      await deps.clearEmptySince(meetingId);
      const afterClear = await deps.loadMeeting(meetingId);
      assert.equal(afterClear?.emptyRoomSince, null);

      // 3. savePausedRecordingState + atomic consumePausedRecordingState
      const paused: PausedRecordingState = {
        mode: "audio_video",
        layout: "speaker",
        startedById: null,
        pausedAt: t2.toISOString(),
      };
      await deps.savePausedRecordingState(meetingId, paused);
      const consumed1 = await deps.consumePausedRecordingState(meetingId);
      const consumed2 = await deps.consumePausedRecordingState(meetingId);
      assert.deepEqual(consumed1, paused);
      assert.equal(consumed2, null);

      // 4. clearPausedRecordingState helper clears stored JSONB
      await deps.savePausedRecordingState(meetingId, paused);
      await clearPausedRecordingState(meetingId);
      const afterClearPaused = await deps.loadMeeting(meetingId);
      assert.equal(afterClearPaused?.pausedRecordingState, null);

      // 5. Meeting ended by empty_timeout must NOT be resurrected by recoverPrematurelyEndedScheduledMeetings
      await db
        .update(callSessions)
        .set({ status: "ended", endedAt: now })
        .where(eq(callSessions.id, meetingId));
      await db.insert(auditLogs).values({
        actorId: null,
        actorName: "Система",
        actorRole: "system",
        action: "meeting.ended",
        targetType: "meeting",
        targetId: meetingId,
        summary: "Test empty_timeout auto-end",
        metadata: { reason: "empty_timeout" },
      });

      await recoverPrematurelyEndedScheduledMeetings(now.getTime());
      const afterRecover = await deps.loadMeeting(meetingId);
      assert.equal(afterRecover?.status, "ended");
    } finally {
      await db.delete(auditLogs).where(eq(auditLogs.summary, "Test empty_timeout auto-end"));
      await db.delete(conversations).where(eq(conversations.id, convId));
    }
  });
}
