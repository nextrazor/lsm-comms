import assert from "node:assert/strict";
import test from "node:test";
import {
  canParticipantEnterRoom,
  computeEstimatedPerRoom,
  formatBreakoutCountdown,
  getBreakoutDisplayTitle,
  resolveBreakoutMoveAction,
} from "../src/breakoutRooms.js";
import type { BreakoutSessionPublicDTO } from "../src/types.js";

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

test("mobile computeEstimatedPerRoom: handles zero, invalid, exact division, and uneven ranges", () => {
  assert.equal(computeEstimatedPerRoom(0, 3), "Нет участников для распределения");
  assert.equal(computeEstimatedPerRoom(-5, 2), "Нет участников для распределения");
  assert.equal(computeEstimatedPerRoom(Number.NaN, 2), "Нет участников для распределения");
  assert.equal(
    computeEstimatedPerRoom(Number.POSITIVE_INFINITY, 2),
    "Нет участников для распределения",
  );

  // Zero / invalid roomCount clamps to 1 room
  assert.equal(computeEstimatedPerRoom(4, 0), "По 4 уч. в зале");
  assert.equal(computeEstimatedPerRoom(5, -2), "По 5 уч. в зале");
  assert.equal(computeEstimatedPerRoom(5, Number.NaN), "По 5 уч. в зале");

  // Exact division
  assert.equal(computeEstimatedPerRoom(6, 3), "По 2 уч. в зале");
  assert.equal(computeEstimatedPerRoom(8, 2), "По 4 уч. в зале");

  // Uneven division -> range N–M
  assert.equal(computeEstimatedPerRoom(5, 2), "2–3 уч. в зале");
  assert.equal(computeEstimatedPerRoom(1, 3), "0–1 уч. в зале");
  assert.equal(computeEstimatedPerRoom(5.9, 2.9), "2–3 уч. в зале");
});

test("mobile formatBreakoutCountdown: handles null/invalid, expired clamping, MM:SS and H:MM:SS", () => {
  const nowMs = Date.parse("2026-12-11T12:00:00.000Z");

  assert.equal(formatBreakoutCountdown(null, nowMs), null);
  assert.equal(formatBreakoutCountdown(undefined, nowMs), null);
  assert.equal(formatBreakoutCountdown("", nowMs), null);
  assert.equal(formatBreakoutCountdown("invalid-iso", nowMs), null);

  // Expired or exact match clamps to 00:00
  assert.equal(formatBreakoutCountdown("2026-12-11T11:59:30.000Z", nowMs), "00:00");
  assert.equal(formatBreakoutCountdown("2026-12-11T12:00:00.000Z", nowMs), "00:00");

  // Sub-hour formatting (Math.ceil)
  assert.equal(formatBreakoutCountdown("2026-12-11T12:00:01.200Z", nowMs), "00:02");
  assert.equal(formatBreakoutCountdown("2026-12-11T12:01:35.000Z", nowMs), "01:35");

  // >= 1 hour formatting uses H:MM:SS
  assert.equal(formatBreakoutCountdown("2026-12-11T13:01:05.000Z", nowMs), "1:01:05");
});

test("mobile canParticipantEnterRoom: enforces manager, session status, main-room return, and self-select rules", () => {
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
      session: makeSession({ status: "closing", allowReturnToMain: false }),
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
  // Unassigned participant or manager or allowReturnToMain=true can enter main room
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openRestricted,
      myAssignedRoomId: null,
      targetRoomId: null,
    }),
    true,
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
      targetRoomId: "missing-room",
    }),
    false,
  );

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
      session: makeSession({ status: "closing", allowSelfSelect: true }),
      myAssignedRoomId: "room-1",
      targetRoomId: "room-2",
    }),
    true,
  );
});

test("mobile resolveBreakoutMoveAction: handles unrelated identity, no-op, main return, autoMove, and forced reasons", () => {
  // Unrelated identity -> none
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:other", targetRoomId: "room-1", targetRoomName: "Зал 1" }],
      autoMove: true,
      reason: "opened",
      myIdentity: "user:me",
      activeBreakoutRoomId: null,
    }),
    { action: "none" },
  );

  // Already in target room -> none
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-1", targetRoomName: "Зал 1" }],
      autoMove: true,
      reason: "reassigned",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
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
    }),
    { action: "none" },
  );

  // Returning to main room -> switch
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: null, targetRoomName: "Общий зал" }],
      autoMove: false,
      reason: "closed",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
    }),
    { action: "switch", targetRoomId: null, targetRoomName: "Общий зал" },
  );

  // Target breakout room with autoMove=true -> switch
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: true,
      reason: "opened",
      myIdentity: "user:me",
      activeBreakoutRoomId: null,
    }),
    { action: "switch", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );

  // Target breakout room with autoMove=false & opened/reassigned -> prompt
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: false,
      reason: "opened",
      myIdentity: "user:me",
      activeBreakoutRoomId: null,
    }),
    { action: "prompt", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: false,
      reason: "reassigned",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
    }),
    { action: "prompt", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );

  // Target breakout room with autoMove=false & room_deleted/closed -> forced switch
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: false,
      reason: "room_deleted",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
    }),
    { action: "switch", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "user:me", targetRoomId: "room-2", targetRoomName: "Зал 2" }],
      autoMove: false,
      reason: "closed",
      myIdentity: "user:me",
      activeBreakoutRoomId: "room-1",
    }),
    { action: "switch", targetRoomId: "room-2", targetRoomName: "Зал 2" },
  );
});

test("mobile getBreakoutDisplayTitle: formats room name prefix when active", () => {
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", null), "Weekly Sync");
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", ""), "Weekly Sync");
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", "   "), "Weekly Sync");
  assert.equal(getBreakoutDisplayTitle("Weekly Sync", "  Зал 1  "), "Зал 1 · Weekly Sync");
});
