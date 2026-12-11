import assert from "node:assert/strict";
import test from "node:test";
import type { BreakoutSessionPublicDTO } from "@lsm/shared";
import {
  canParticipantEnterRoom,
  computeEstimatedPerRoom,
  formatBreakoutCountdown,
  getBreakoutDisplayTitle,
  resolveBreakoutMoveAction,
} from "../src/lib/breakoutRooms.js";

function makeSession(overrides: Partial<BreakoutSessionPublicDTO> = {}): BreakoutSessionPublicDTO {
  return {
    id: "session-1",
    status: "open",
    assignmentMode: "automatic",
    allowSelfSelect: false,
    allowReturnToMain: true,
    autoMoveParticipants: true,
    durationMinutes: null,
    countdownSeconds: 30,
    openedAt: "2026-12-11T10:00:00.000Z",
    autoCloseAt: null,
    closingStartedAt: null,
    closingEndsAt: null,
    closedAt: null,
    lastBroadcast: null,
    rooms: [
      {
        id: "room-1",
        name: "Зал 1",
        sortOrder: 0,
        livekitRoomName: "lsm-bo-1",
        assignedIdentities: [],
        connectedIdentities: [],
        openHelpRequestCount: 0,
      },
      {
        id: "room-2",
        name: "Зал 2",
        sortOrder: 1,
        livekitRoomName: "lsm-bo-2",
        assignedIdentities: [],
        connectedIdentities: [],
        openHelpRequestCount: 0,
      },
    ],
    participants: [],
    helpRequests: [],
    ...overrides,
  };
}

test("web computeEstimatedPerRoom: handles zero, invalid, exact division, and uneven ranges", () => {
  assert.equal(computeEstimatedPerRoom(0, 3), "0 чел.");
  assert.equal(computeEstimatedPerRoom(-4, 2), "0 чел.");
  assert.equal(computeEstimatedPerRoom(Number.NaN, 2), "0 чел.");
  assert.equal(computeEstimatedPerRoom(Number.POSITIVE_INFINITY, 2), "0 чел.");

  // Zero / invalid roomCount clamps to 1 room
  assert.equal(computeEstimatedPerRoom(4, 0), "~4 чел. на зал");
  assert.equal(computeEstimatedPerRoom(5, -3), "~5 чел. на зал");
  assert.equal(computeEstimatedPerRoom(5, Number.NaN), "~5 чел. на зал");

  // Exact division
  assert.equal(computeEstimatedPerRoom(6, 3), "~2 чел. на зал");
  assert.equal(computeEstimatedPerRoom(8, 2), "~4 чел. на зал");

  // Uneven division -> range N–M
  assert.equal(computeEstimatedPerRoom(5, 2), "~2–3 чел. на зал");
  assert.equal(computeEstimatedPerRoom(1, 3), "~0–1 чел. на зал");
  assert.equal(computeEstimatedPerRoom(5.9, 2.9), "~2–3 чел. на зал");
});

test("web formatBreakoutCountdown: handles null/invalid, expired clamping, and MM:SS formatting", () => {
  const nowMs = Date.parse("2026-12-11T12:00:00.000Z");

  assert.equal(formatBreakoutCountdown(null, nowMs), null);
  assert.equal(formatBreakoutCountdown(undefined, nowMs), null);
  assert.equal(formatBreakoutCountdown("", nowMs), null);
  assert.equal(formatBreakoutCountdown("not-a-timestamp", nowMs), null);

  // Expired or exact match clamps to 00:00
  assert.equal(formatBreakoutCountdown("2026-12-11T11:59:45.000Z", nowMs), "00:00");
  assert.equal(formatBreakoutCountdown("2026-12-11T12:00:00.000Z", nowMs), "00:00");

  // Future timestamps formatted as MM:SS with Math.ceil rounding
  assert.equal(formatBreakoutCountdown("2026-12-11T12:00:01.200Z", nowMs), "00:02");
  assert.equal(formatBreakoutCountdown("2026-12-11T12:01:35.000Z", nowMs), "01:35");
  assert.equal(formatBreakoutCountdown("2026-12-11T13:01:05.000Z", nowMs), "61:05");
});

test("web canParticipantEnterRoom: enforces manager, session status, main-room return, and self-select rules", () => {
  const openRestricted = makeSession({
    status: "open",
    allowReturnToMain: false,
    allowSelfSelect: false,
  });

  // Main room (targetRoomId === null)
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: null,
      myAssignedRoomId: null,
      targetRoomId: null,
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: makeSession({ status: "draft", allowReturnToMain: false }),
      myAssignedRoomId: "room-1",
      targetRoomId: null,
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: makeSession({ status: "closed", allowReturnToMain: false }),
      myAssignedRoomId: "room-1",
      targetRoomId: null,
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openRestricted,
      myAssignedRoomId: "room-1",
      targetRoomId: null,
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: openRestricted,
      myAssignedRoomId: "room-1",
      targetRoomId: null,
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: makeSession({ status: "open", allowReturnToMain: true }),
      myAssignedRoomId: "room-1",
      targetRoomId: null,
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: makeSession({ status: "closing", allowReturnToMain: false }),
      myAssignedRoomId: "room-1",
      targetRoomId: null,
    }),
    true,
  );

  // Breakout room (targetRoomId !== null)
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: null,
      myAssignedRoomId: null,
      targetRoomId: "room-1",
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: makeSession({ status: "draft" }),
      myAssignedRoomId: "room-1",
      targetRoomId: "room-1",
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: makeSession({ status: "closed" }),
      myAssignedRoomId: "room-1",
      targetRoomId: "room-1",
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: openRestricted,
      myAssignedRoomId: "room-1",
      targetRoomId: "room-nonexistent",
    }),
    false,
  );

  // Manager can enter any existing open/closing room
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: openRestricted,
      myAssignedRoomId: null,
      targetRoomId: "room-2",
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: makeSession({ status: "closing", allowSelfSelect: false }),
      myAssignedRoomId: null,
      targetRoomId: "room-2",
    }),
    true,
  );

  // Regular participant: assigned room allowed, other room blocked unless allowSelfSelect
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openRestricted,
      myAssignedRoomId: "room-1",
      targetRoomId: "room-1",
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openRestricted,
      myAssignedRoomId: "room-1",
      targetRoomId: "room-2",
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openRestricted,
      myAssignedRoomId: null,
      targetRoomId: "room-1",
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: makeSession({ status: "open", allowSelfSelect: true }),
      myAssignedRoomId: "room-1",
      targetRoomId: "room-2",
    }),
    true,
  );
});

test("web resolveBreakoutMoveAction: handles unrelated identity, no-op, main return, switch vs prompt", () => {
  // Move is for another participant -> none
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:other", targetRoomId: "room-1", targetRoomName: "Зал 1" }],
      autoMove: true,
      reason: "opened",
      myIdentity: "user:me",
      activeBreakoutRoomId: null,
      canManage: false,
    }),
    { action: "none" },
  );

  // Already in target room (either same breakout room or both in main room) -> none
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-1", targetRoomName: "Зал 1" }],
      autoMove: true,
      reason: "reassigned",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
      canManage: false,
    }),
    { action: "none" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: null, targetRoomName: "Общий зал" }],
      autoMove: false,
      reason: "closed",
      myIdentity: "user:me",
      activeBreakoutRoomId: null,
      canManage: true,
    }),
    { action: "none" },
  );

  // Returning to main room from a breakout room -> always switch, with fallback room name
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: null, targetRoomName: "" }],
      autoMove: false,
      reason: "closed",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
      canManage: false,
    }),
    { action: "switch", targetRoomId: null, targetRoomName: "Общий зал" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: null, targetRoomName: "Основная встреча" }],
      autoMove: false,
      reason: "reassigned",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-2",
      canManage: true,
    }),
    { action: "switch", targetRoomId: null, targetRoomName: "Основная встреча" },
  );

  // Moving to a breakout room: autoMove true -> switch, autoMove false -> prompt
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: true,
      reason: "opened",
      myIdentity: "user:me",
      activeBreakoutRoomId: null,
      canManage: false,
    }),
    { action: "switch", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: false,
      reason: "opened",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
      canManage: false,
    }),
    { action: "prompt", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:mgr", targetRoomId: "room-1", targetRoomName: "Зал 1" }],
      autoMove: true,
      reason: "reassigned",
      myIdentity: "user:mgr",
      activeBreakoutRoomId: null,
      canManage: true,
    }),
    { action: "switch", targetRoomId: "room-1", targetRoomName: "Зал 1" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:mgr", targetRoomId: "room-1", targetRoomName: "Зал 1" }],
      autoMove: false,
      reason: "reassigned",
      myIdentity: "user:mgr",
      activeBreakoutRoomId: null,
      canManage: true,
    }),
    { action: "prompt", targetRoomId: "room-1", targetRoomName: "Зал 1" },
  );
});

test("web getBreakoutDisplayTitle: formats meeting title with optional active room name", () => {
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", null), "Weekly Sync");
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", ""), "Weekly Sync");
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", "   "), "Weekly Sync");
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", "  Зал 1  "), "Weekly Sync · Зал 1");
});
