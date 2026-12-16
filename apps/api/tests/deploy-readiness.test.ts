import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_AI_SESSION_STATUSES,
  type DeployReadinessDbCounts,
  evaluateDeployReadiness,
  isLoopbackAddress,
} from "../src/services/deploy-readiness.js";

const EMPTY_DB: DeployReadinessDbCounts = {
  activeRecordings: 0,
  ringingCalls: 0,
  waitingLobby: 0,
  activeAiSessions: 0,
};

const FIXED_NOW = new Date("2026-12-16T12:00:00.000Z");

test("deploy-readiness: safeToDeploy=true when all channels are idle (ignores empty LiveKit rooms)", async () => {
  const result = await evaluateDeployReadiness({
    now: () => FIXED_NOW,
    listLivekitRooms: async () => [
      { name: "meeting-empty-1", numParticipants: 0, activeRecording: false },
    ],
    queryDbCounts: async () => EMPTY_DB,
    getInMemoryActiveCalls: () => 0,
  });

  assert.equal(result.safeToDeploy, true);
  assert.equal(result.livekitReachable, true);
  assert.deepEqual(result.blockingReasons, []);
  assert.equal(result.counts.livekitRooms, 0);
  assert.equal(result.counts.livekitParticipants, 0);
  assert.equal(result.rooms.length, 0);
  assert.equal(result.checkedAt, FIXED_NOW.toISOString());
});

test("deploy-readiness: blocks deploy when LiveKit has active participants or recording", async () => {
  const withParticipants = await evaluateDeployReadiness({
    now: () => FIXED_NOW,
    listLivekitRooms: async () => [
      { name: "meeting-standup", numParticipants: 4, activeRecording: false },
      { name: "meeting-idle", numParticipants: 0, activeRecording: false },
    ],
    queryDbCounts: async () => EMPTY_DB,
    getInMemoryActiveCalls: () => 0,
  });

  assert.equal(withParticipants.safeToDeploy, false);
  assert.deepEqual(withParticipants.blockingReasons, ["livekit_active_rooms"]);
  assert.equal(withParticipants.counts.livekitRooms, 1);
  assert.equal(withParticipants.counts.livekitParticipants, 4);
  assert.equal(withParticipants.rooms[0]?.name, "meeting-standup");
  assert.match(withParticipants.summary, /1 active room\(s\) \(4 participant\(s\)\)/);

  const recordingOnly = await evaluateDeployReadiness({
    now: () => FIXED_NOW,
    listLivekitRooms: async () => [
      { name: "meeting-rec", numParticipants: 0, activeRecording: true },
    ],
    queryDbCounts: async () => EMPTY_DB,
    getInMemoryActiveCalls: () => 0,
  });

  assert.equal(recordingOnly.safeToDeploy, false);
  assert.deepEqual(recordingOnly.blockingReasons, [
    "livekit_active_rooms",
    "livekit_active_recordings",
  ]);
  assert.equal(recordingOnly.counts.livekitRecordings, 1);
});

test("deploy-readiness: fails safe when LiveKit RPC is unreachable", async () => {
  const result = await evaluateDeployReadiness({
    now: () => FIXED_NOW,
    listLivekitRooms: async () => {
      throw new Error("ECONNREFUSED livekit:7880");
    },
    queryDbCounts: async () => EMPTY_DB,
    getInMemoryActiveCalls: () => 0,
  });

  assert.equal(result.safeToDeploy, false);
  assert.equal(result.livekitReachable, false);
  assert.deepEqual(result.blockingReasons, ["livekit_unreachable"]);
  assert.match(result.summary, /LiveKit unreachable/);
});

test("deploy-readiness: blocks deploy on active DB recordings, ringing calls, lobby waits, AI sessions, or call sockets", async () => {
  const cases: Array<{
    name: string;
    db?: Partial<DeployReadinessDbCounts>;
    inMemory?: number;
    expectedReason: string;
  }> = [
    { name: "recording", db: { activeRecordings: 1 }, expectedReason: "db_active_recordings" },
    { name: "ringing", db: { ringingCalls: 2 }, expectedReason: "ringing_calls" },
    { name: "lobby", db: { waitingLobby: 1 }, expectedReason: "waiting_lobby" },
    { name: "ai", db: { activeAiSessions: 1 }, expectedReason: "active_ai_sessions" },
    { name: "sockets", inMemory: 1, expectedReason: "in_memory_active_calls" },
  ];

  for (const tc of cases) {
    const res = await evaluateDeployReadiness({
      now: () => FIXED_NOW,
      listLivekitRooms: async () => [],
      queryDbCounts: async () => ({ ...EMPTY_DB, ...(tc.db ?? {}) }),
      getInMemoryActiveCalls: () => tc.inMemory ?? 0,
    });
    assert.equal(res.safeToDeploy, false, `expected ${tc.name} to block deploy`);
    assert.deepEqual(res.blockingReasons, [tc.expectedReason]);
  }
});

test("isLoopbackAddress: permits only loopback addresses", () => {
  assert.equal(isLoopbackAddress("127.0.0.1"), true);
  assert.equal(isLoopbackAddress("::1"), true);
  assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackAddress("127.0.1.1"), true);
  assert.equal(isLoopbackAddress("10.0.0.1"), false);
  assert.equal(isLoopbackAddress("172.18.0.5"), false);
  assert.equal(isLoopbackAddress("95.213.206.163"), false);
  assert.equal(isLoopbackAddress(""), false);
  assert.equal(isLoopbackAddress(undefined), false);
});

test("ACTIVE_AI_SESSION_STATUSES: covers all live/summarizing AI states and excludes terminal states", () => {
  for (const live of ["requested", "joining", "listening", "thinking", "speaking", "summarizing"]) {
    assert.ok(
      ACTIVE_AI_SESSION_STATUSES.includes(live as (typeof ACTIVE_AI_SESSION_STATUSES)[number]),
      `expected ${live} to be treated as active`,
    );
  }
  assert.equal(ACTIVE_AI_SESSION_STATUSES.includes("disconnected"), false);
  assert.equal(ACTIVE_AI_SESSION_STATUSES.includes("error"), false);
});
