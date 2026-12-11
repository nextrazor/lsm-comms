import assert from "node:assert/strict";
import test from "node:test";
import {
  canParticipantEnterRoom,
  computeEstimatedPerRoom,
  formatBreakoutCountdown,
  getBreakoutDisplayTitle,
  resolveBreakoutMoveAction,
} from "../src/breakouts.js";
import {
  addBreakoutRoomSchema,
  assignBreakoutParticipantsSchema,
  autoAssignBreakoutSchema,
  breakoutAssignmentModeSchema,
  breakoutHelpStatusSchema,
  breakoutSessionStatusSchema,
  broadcastBreakoutSchema,
  closeBreakoutSessionSchema,
  createBreakoutSessionSchema,
  createMeetingSchema,
  joinBreakoutRoomSchema,
  renameBreakoutRoomSchema,
  requestBreakoutHelpSchema,
  updateBreakoutOptionsSchema,
  updateMeetingSchema,
} from "../src/schemas.js";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

test("createMeetingSchema & updateMeetingSchema: breakoutRoomsEnabled defaults and validation", () => {
  const defaultMeeting = createMeetingSchema.parse({ title: "Daily Sync" });
  assert.equal(defaultMeeting.breakoutRoomsEnabled, false);

  const enabledMeeting = createMeetingSchema.parse({
    title: "Workshop",
    breakoutRoomsEnabled: true,
  });
  assert.equal(enabledMeeting.breakoutRoomsEnabled, true);

  const disabledMeeting = createMeetingSchema.parse({
    title: "Briefing",
    breakoutRoomsEnabled: false,
  });
  assert.equal(disabledMeeting.breakoutRoomsEnabled, false);

  assert.equal(
    createMeetingSchema.safeParse({
      title: "Bad Meeting",
      breakoutRoomsEnabled: "true",
    }).success,
    false,
  );

  const emptyUpdate = updateMeetingSchema.parse({});
  assert.equal(emptyUpdate.breakoutRoomsEnabled, undefined);

  assert.equal(updateMeetingSchema.parse({ breakoutRoomsEnabled: true }).breakoutRoomsEnabled, true);
  assert.equal(
    updateMeetingSchema.parse({ breakoutRoomsEnabled: false }).breakoutRoomsEnabled,
    false,
  );
  assert.equal(
    updateMeetingSchema.safeParse({ breakoutRoomsEnabled: "yes" }).success,
    false,
  );
});

test("breakout enum schemas validate known values and reject unknown ones", () => {
  for (const status of ["draft", "open", "closing", "closed"]) {
    assert.equal(breakoutSessionStatusSchema.parse(status), status);
  }
  assert.equal(breakoutSessionStatusSchema.safeParse("paused").success, false);

  for (const mode of ["automatic", "manual", "self_select"]) {
    assert.equal(breakoutAssignmentModeSchema.parse(mode), mode);
  }
  assert.equal(breakoutAssignmentModeSchema.safeParse("random").success, false);

  for (const helpStatus of ["open", "resolved"]) {
    assert.equal(breakoutHelpStatusSchema.parse(helpStatus), helpStatus);
  }
  assert.equal(breakoutHelpStatusSchema.safeParse("pending").success, false);
});

test("createBreakoutSessionSchema: defaults, boundaries and roomNames normalization", () => {
  const defaults = createBreakoutSessionSchema.parse({});
  assert.deepEqual(defaults, {
    roomCount: 2,
    assignmentMode: "automatic",
    allowReturnToMain: true,
    autoMoveParticipants: true,
    countdownSeconds: 30,
    includeManagersInAutoAssign: false,
    openImmediately: false,
  });
  assert.equal(defaults.roomNames, undefined);
  assert.equal(defaults.allowSelfSelect, undefined);
  assert.equal(defaults.durationMinutes, undefined);

  // Valid boundary values
  const minBound = createBreakoutSessionSchema.parse({
    roomCount: 1,
    countdownSeconds: 0,
    durationMinutes: 1,
    assignmentMode: "manual",
    allowSelfSelect: true,
    allowReturnToMain: false,
    autoMoveParticipants: false,
    includeManagersInAutoAssign: true,
    openImmediately: true,
    roomNames: ["  Зал Альфа  ", "Зал Бета"],
  });
  assert.equal(minBound.roomCount, 1);
  assert.equal(minBound.countdownSeconds, 0);
  assert.equal(minBound.durationMinutes, 1);
  assert.deepEqual(minBound.roomNames, ["Зал Альфа", "Зал Бета"]);

  const maxNames = Array.from({ length: 20 }, (_, i) => `  Room ${i + 1}  `);
  const maxBound = createBreakoutSessionSchema.parse({
    roomCount: 20,
    countdownSeconds: 300,
    durationMinutes: 240,
    assignmentMode: "self_select",
    roomNames: maxNames,
  });
  assert.equal(maxBound.roomCount, 20);
  assert.equal(maxBound.countdownSeconds, 300);
  assert.equal(maxBound.durationMinutes, 240);
  assert.equal(maxBound.roomNames?.length, 20);
  assert.equal(maxBound.roomNames?.[0], "Room 1");

  // durationMinutes accepts null
  assert.equal(createBreakoutSessionSchema.parse({ durationMinutes: null }).durationMinutes, null);

  // Reject out-of-range boundaries and invalid formats
  assert.equal(createBreakoutSessionSchema.safeParse({ roomCount: 0 }).success, false);
  assert.equal(createBreakoutSessionSchema.safeParse({ roomCount: 21 }).success, false);
  assert.equal(createBreakoutSessionSchema.safeParse({ roomCount: 2.5 }).success, false);

  assert.equal(createBreakoutSessionSchema.safeParse({ countdownSeconds: -1 }).success, false);
  assert.equal(createBreakoutSessionSchema.safeParse({ countdownSeconds: 301 }).success, false);
  assert.equal(createBreakoutSessionSchema.safeParse({ countdownSeconds: 15.5 }).success, false);

  assert.equal(createBreakoutSessionSchema.safeParse({ durationMinutes: 0 }).success, false);
  assert.equal(createBreakoutSessionSchema.safeParse({ durationMinutes: 241 }).success, false);
  assert.equal(createBreakoutSessionSchema.safeParse({ durationMinutes: 10.5 }).success, false);

  assert.equal(createBreakoutSessionSchema.safeParse({ roomNames: ["   "] }).success, false);
  assert.equal(
    createBreakoutSessionSchema.safeParse({ roomNames: ["x".repeat(61)] }).success,
    false,
  );
  assert.equal(
    createBreakoutSessionSchema.safeParse({
      roomNames: Array.from({ length: 21 }, (_, i) => `Room ${i + 1}`),
    }).success,
    false,
  );
  assert.equal(createBreakoutSessionSchema.safeParse({ assignmentMode: "invalid" }).success, false);
});

test("updateBreakoutOptionsSchema: optional updates and bounds validation", () => {
  assert.deepEqual(updateBreakoutOptionsSchema.parse({}), {});

  const valid = updateBreakoutOptionsSchema.parse({
    assignmentMode: "self_select",
    allowSelfSelect: true,
    allowReturnToMain: false,
    autoMoveParticipants: false,
    durationMinutes: 45,
    countdownSeconds: 120,
  });
  assert.equal(valid.assignmentMode, "self_select");
  assert.equal(valid.allowSelfSelect, true);
  assert.equal(valid.allowReturnToMain, false);
  assert.equal(valid.autoMoveParticipants, false);
  assert.equal(valid.durationMinutes, 45);
  assert.equal(valid.countdownSeconds, 120);

  assert.equal(updateBreakoutOptionsSchema.parse({ durationMinutes: null }).durationMinutes, null);
  assert.equal(updateBreakoutOptionsSchema.parse({ durationMinutes: 1 }).durationMinutes, 1);
  assert.equal(updateBreakoutOptionsSchema.parse({ durationMinutes: 240 }).durationMinutes, 240);
  assert.equal(updateBreakoutOptionsSchema.parse({ countdownSeconds: 0 }).countdownSeconds, 0);
  assert.equal(updateBreakoutOptionsSchema.parse({ countdownSeconds: 300 }).countdownSeconds, 300);

  assert.equal(updateBreakoutOptionsSchema.safeParse({ durationMinutes: 0 }).success, false);
  assert.equal(updateBreakoutOptionsSchema.safeParse({ durationMinutes: 241 }).success, false);
  assert.equal(updateBreakoutOptionsSchema.safeParse({ countdownSeconds: -1 }).success, false);
  assert.equal(updateBreakoutOptionsSchema.safeParse({ countdownSeconds: 301 }).success, false);
  assert.equal(updateBreakoutOptionsSchema.safeParse({ assignmentMode: "other" }).success, false);
});

test("addBreakoutRoomSchema & renameBreakoutRoomSchema: trimming and length constraints", () => {
  assert.deepEqual(addBreakoutRoomSchema.parse({}), {});
  assert.deepEqual(addBreakoutRoomSchema.parse({ name: "  Зал 3  " }), { name: "Зал 3" });
  assert.equal(addBreakoutRoomSchema.parse({ name: "A".repeat(60) }).name, "A".repeat(60));
  assert.equal(addBreakoutRoomSchema.safeParse({ name: "" }).success, false);
  assert.equal(addBreakoutRoomSchema.safeParse({ name: "   " }).success, false);
  assert.equal(addBreakoutRoomSchema.safeParse({ name: "A".repeat(61) }).success, false);

  assert.deepEqual(renameBreakoutRoomSchema.parse({ name: "  Дизайн  " }), { name: "Дизайн" });
  assert.equal(renameBreakoutRoomSchema.parse({ name: "B".repeat(60) }).name, "B".repeat(60));
  assert.equal(renameBreakoutRoomSchema.safeParse({}).success, false);
  assert.equal(renameBreakoutRoomSchema.safeParse({ name: "" }).success, false);
  assert.equal(renameBreakoutRoomSchema.safeParse({ name: "   " }).success, false);
  assert.equal(renameBreakoutRoomSchema.safeParse({ name: "B".repeat(61) }).success, false);
});

test("assignBreakoutParticipantsSchema: validates array bounds, identity trim and roomId UUID/null", () => {
  const parsed = assignBreakoutParticipantsSchema.parse({
    assignments: [
      { identity: `  user:${UUID_1}  `, roomId: UUID_2 },
      { identity: "guest:abc", roomId: null },
    ],
  });
  assert.deepEqual(parsed.assignments, [
    { identity: `user:${UUID_1}`, roomId: UUID_2 },
    { identity: "guest:abc", roomId: null },
  ]);

  assert.equal(assignBreakoutParticipantsSchema.safeParse({ assignments: [] }).success, false);
  assert.equal(
    assignBreakoutParticipantsSchema.safeParse({
      assignments: Array.from({ length: 301 }, (_, i) => ({
        identity: `user:${i}`,
        roomId: null,
      })),
    }).success,
    false,
  );
  assert.equal(
    assignBreakoutParticipantsSchema.safeParse({
      assignments: [{ identity: "   ", roomId: UUID_1 }],
    }).success,
    false,
  );
  assert.equal(
    assignBreakoutParticipantsSchema.safeParse({
      assignments: [{ identity: "x".repeat(129), roomId: UUID_1 }],
    }).success,
    false,
  );
  assert.equal(
    assignBreakoutParticipantsSchema.safeParse({
      assignments: [{ identity: "user:1", roomId: "not-a-uuid" }],
    }).success,
    false,
  );
});

test("autoAssignBreakoutSchema & closeBreakoutSessionSchema: defaults and boolean flags", () => {
  assert.deepEqual(autoAssignBreakoutSchema.parse({}), {
    onlyUnassigned: false,
    includeManagers: false,
  });
  assert.deepEqual(
    autoAssignBreakoutSchema.parse({ onlyUnassigned: true, includeManagers: true }),
    {
      onlyUnassigned: true,
      includeManagers: true,
    },
  );
  assert.equal(autoAssignBreakoutSchema.safeParse({ onlyUnassigned: "yes" }).success, false);

  assert.deepEqual(closeBreakoutSessionSchema.parse({}), { immediate: false });
  assert.deepEqual(closeBreakoutSessionSchema.parse({ immediate: true }), { immediate: true });
  assert.equal(closeBreakoutSessionSchema.safeParse({ immediate: 1 }).success, false);
});

test("joinBreakoutRoomSchema: accepts null or valid UUID and rejects invalid strings", () => {
  assert.deepEqual(joinBreakoutRoomSchema.parse({ roomId: null }), { roomId: null });
  assert.deepEqual(joinBreakoutRoomSchema.parse({ roomId: UUID_1 }), { roomId: UUID_1 });

  assert.equal(joinBreakoutRoomSchema.safeParse({ roomId: "invalid-room-id" }).success, false);
  assert.equal(joinBreakoutRoomSchema.safeParse({ roomId: "" }).success, false);
  assert.equal(joinBreakoutRoomSchema.safeParse({}).success, false);
  assert.equal(joinBreakoutRoomSchema.safeParse({ roomId: undefined }).success, false);
});

test("broadcastBreakoutSchema: trims message and enforces 1..500 character bounds", () => {
  assert.deepEqual(broadcastBreakoutSchema.parse({ message: "  Осталась 1 минута!  " }), {
    message: "Осталась 1 минута!",
  });
  assert.equal(broadcastBreakoutSchema.parse({ message: "!" }).message, "!");
  assert.equal(broadcastBreakoutSchema.parse({ message: "x".repeat(500) }).message.length, 500);

  assert.equal(broadcastBreakoutSchema.safeParse({ message: "" }).success, false);
  assert.equal(broadcastBreakoutSchema.safeParse({ message: "    " }).success, false);
  assert.equal(broadcastBreakoutSchema.safeParse({ message: "x".repeat(501) }).success, false);
  assert.equal(broadcastBreakoutSchema.safeParse({}).success, false);
});

test("requestBreakoutHelpSchema: optional roomId UUID validation", () => {
  assert.deepEqual(requestBreakoutHelpSchema.parse({}), {});
  assert.deepEqual(requestBreakoutHelpSchema.parse({ roomId: UUID_1 }), { roomId: UUID_1 });

  assert.equal(requestBreakoutHelpSchema.safeParse({ roomId: "bad-id" }).success, false);
  assert.equal(requestBreakoutHelpSchema.safeParse({ roomId: null }).success, false);
});

test("breakout helpers: estimation, countdown formatting, room access, move actions and titles", () => {
  assert.equal(computeEstimatedPerRoom(0, 3), "0 чел.");
  assert.equal(computeEstimatedPerRoom(0, 3, "mobile"), "Нет участников для распределения");
  assert.equal(computeEstimatedPerRoom(6, 2), "~3 чел. на зал");
  assert.equal(computeEstimatedPerRoom(7, 3, "mobile"), "2–3 уч. в зале");

  const baseNow = Date.parse("2026-06-15T12:00:00.000Z");
  assert.equal(formatBreakoutCountdown(null, baseNow), null);
  assert.equal(formatBreakoutCountdown("bad-date", baseNow), null);
  assert.equal(formatBreakoutCountdown("2026-06-15T11:59:00.000Z", baseNow), "00:00");
  assert.equal(formatBreakoutCountdown("2026-06-15T13:01:05.000Z", baseNow), "61:05");
  assert.equal(
    formatBreakoutCountdown("2026-06-15T13:01:05.000Z", baseNow, { allowHours: true }),
    "1:01:05",
  );

  const openSession = {
    id: UUID_1,
    meetingId: UUID_2,
    status: "open" as const,
    assignmentMode: "manual" as const,
    allowSelfSelect: false,
    allowReturnToMain: false,
    autoMove: true,
    durationMinutes: 15,
    countdownSeconds: 60,
    openedAt: null,
    endsAt: null,
    closingEndsAt: null,
    closedAt: null,
    rooms: [{ id: UUID_1, sessionId: UUID_1, name: "Зал 1", sortOrder: 0, livekitRoomName: "r1", participantCount: 1 }],
    assignments: [],
    myRoomId: UUID_1,
  };
  assert.equal(
    canParticipantEnterRoom({ canManage: false, session: openSession, myAssignedRoomId: UUID_1, targetRoomId: null }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({ canManage: true, session: openSession, myAssignedRoomId: UUID_1, targetRoomId: null }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({ canManage: false, session: openSession, myAssignedRoomId: UUID_1, targetRoomId: UUID_1 }),
    true,
  );

  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "u1", targetRoomId: UUID_1, targetRoomName: "Зал 1" }],
      autoMove: false,
      reason: "opened",
      myIdentity: "u1",
      activeBreakoutRoomId: null,
    }),
    { action: "prompt", targetRoomId: UUID_1, targetRoomName: "Зал 1" },
  );
  assert.deepEqual(
    resolveBreakoutMoveAction({
      moves: [{ targetIdentity: "u1", targetRoomId: null, targetRoomName: "" }],
      autoMove: false,
      reason: "closed",
      myIdentity: "u1",
      activeBreakoutRoomId: UUID_1,
    }),
    { action: "switch", targetRoomId: null, targetRoomName: "Общий зал" },
  );

  assert.equal(getBreakoutDisplayTitle("Ретро", "Зал 1"), "Ретро · Зал 1");
  assert.equal(getBreakoutDisplayTitle("Ретро", "Зал 1", "room-first"), "Зал 1 · Ретро");
  assert.equal(getBreakoutDisplayTitle("Ретро", null), "Ретро");
});
