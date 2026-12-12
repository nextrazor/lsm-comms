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
const expectInvalid = (
  schema: { safeParse: (v: unknown) => { success: boolean } },
  ...cases: unknown[]
) => {
  for (const c of cases) assert.equal(schema.safeParse(c).success, false);
};

test("createMeetingSchema & updateMeetingSchema: breakoutRoomsEnabled defaults and validation", () => {
  assert.equal(createMeetingSchema.parse({ title: "Daily Sync" }).breakoutRoomsEnabled, false);
  assert.equal(
    createMeetingSchema.parse({ title: "Workshop", breakoutRoomsEnabled: true })
      .breakoutRoomsEnabled,
    true,
  );
  assert.equal(
    createMeetingSchema.parse({ title: "Briefing", breakoutRoomsEnabled: false })
      .breakoutRoomsEnabled,
    false,
  );
  expectInvalid(createMeetingSchema, { title: "Bad Meeting", breakoutRoomsEnabled: "true" });

  assert.equal(updateMeetingSchema.parse({}).breakoutRoomsEnabled, undefined);
  assert.equal(
    updateMeetingSchema.parse({ breakoutRoomsEnabled: true }).breakoutRoomsEnabled,
    true,
  );
  assert.equal(
    updateMeetingSchema.parse({ breakoutRoomsEnabled: false }).breakoutRoomsEnabled,
    false,
  );
  expectInvalid(updateMeetingSchema, { breakoutRoomsEnabled: "yes" });
});

test("breakout enum schemas validate known values and reject unknown ones", () => {
  for (const s of ["draft", "open", "closing", "closed"])
    assert.equal(breakoutSessionStatusSchema.parse(s), s);
  expectInvalid(breakoutSessionStatusSchema, "paused");
  for (const m of ["automatic", "manual", "self_select"])
    assert.equal(breakoutAssignmentModeSchema.parse(m), m);
  expectInvalid(breakoutAssignmentModeSchema, "random");
  for (const h of ["open", "resolved"]) assert.equal(breakoutHelpStatusSchema.parse(h), h);
  expectInvalid(breakoutHelpStatusSchema, "pending");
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

  const maxBound = createBreakoutSessionSchema.parse({
    roomCount: 20,
    countdownSeconds: 300,
    durationMinutes: 240,
    assignmentMode: "self_select",
    roomNames: Array.from({ length: 20 }, (_, i) => `  Room ${i + 1}  `),
  });
  assert.equal(maxBound.roomCount, 20);
  assert.equal(maxBound.countdownSeconds, 300);
  assert.equal(maxBound.durationMinutes, 240);
  assert.equal(maxBound.roomNames?.length, 20);
  assert.equal(maxBound.roomNames?.[0], "Room 1");
  assert.equal(createBreakoutSessionSchema.parse({ durationMinutes: null }).durationMinutes, null);

  expectInvalid(
    createBreakoutSessionSchema,
    { roomCount: 0 },
    { roomCount: 21 },
    { roomCount: 2.5 },
    { countdownSeconds: -1 },
    { countdownSeconds: 301 },
    { countdownSeconds: 15.5 },
    { durationMinutes: 0 },
    { durationMinutes: 241 },
    { durationMinutes: 10.5 },
    { roomNames: ["   "] },
    { roomNames: ["x".repeat(61)] },
    { roomNames: Array.from({ length: 21 }, (_, i) => `Room ${i + 1}`) },
    { assignmentMode: "invalid" },
  );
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
  expectInvalid(
    updateBreakoutOptionsSchema,
    { durationMinutes: 0 },
    { durationMinutes: 241 },
    { countdownSeconds: -1 },
    { countdownSeconds: 301 },
    { assignmentMode: "other" },
  );
});

test("addBreakoutRoomSchema & renameBreakoutRoomSchema: trimming and length constraints", () => {
  assert.deepEqual(addBreakoutRoomSchema.parse({}), {});
  assert.deepEqual(addBreakoutRoomSchema.parse({ name: "  Зал 3  " }), { name: "Зал 3" });
  assert.equal(addBreakoutRoomSchema.parse({ name: "A".repeat(60) }).name, "A".repeat(60));
  expectInvalid(addBreakoutRoomSchema, { name: "" }, { name: "   " }, { name: "A".repeat(61) });

  assert.deepEqual(renameBreakoutRoomSchema.parse({ name: "  Дизайн  " }), { name: "Дизайн" });
  assert.equal(renameBreakoutRoomSchema.parse({ name: "B".repeat(60) }).name, "B".repeat(60));
  expectInvalid(
    renameBreakoutRoomSchema,
    {},
    { name: "" },
    { name: "   " },
    { name: "B".repeat(61) },
  );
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
  expectInvalid(
    assignBreakoutParticipantsSchema,
    { assignments: [] },
    {
      assignments: Array.from({ length: 301 }, (_, i) => ({ identity: `user:${i}`, roomId: null })),
    },
    { assignments: [{ identity: "   ", roomId: UUID_1 }] },
    { assignments: [{ identity: "x".repeat(129), roomId: UUID_1 }] },
    { assignments: [{ identity: "user:1", roomId: "not-a-uuid" }] },
  );
});

test("autoAssignBreakoutSchema & closeBreakoutSessionSchema: defaults and boolean flags", () => {
  assert.deepEqual(autoAssignBreakoutSchema.parse({}), {
    onlyUnassigned: false,
    includeManagers: false,
  });
  assert.deepEqual(
    autoAssignBreakoutSchema.parse({ onlyUnassigned: true, includeManagers: true }),
    { onlyUnassigned: true, includeManagers: true },
  );
  expectInvalid(autoAssignBreakoutSchema, { onlyUnassigned: "yes" });
  assert.deepEqual(closeBreakoutSessionSchema.parse({}), { immediate: false });
  assert.deepEqual(closeBreakoutSessionSchema.parse({ immediate: true }), { immediate: true });
  expectInvalid(closeBreakoutSessionSchema, { immediate: 1 });
});

test("joinBreakoutRoomSchema: accepts null or valid UUID and rejects invalid strings", () => {
  assert.deepEqual(joinBreakoutRoomSchema.parse({ roomId: null }), { roomId: null });
  assert.deepEqual(joinBreakoutRoomSchema.parse({ roomId: UUID_1 }), { roomId: UUID_1 });
  expectInvalid(
    joinBreakoutRoomSchema,
    { roomId: "invalid-room-id" },
    { roomId: "" },
    {},
    { roomId: undefined },
  );
});

test("broadcastBreakoutSchema: trims message and enforces 1..500 character bounds", () => {
  assert.deepEqual(broadcastBreakoutSchema.parse({ message: "  Осталась 1 минута!  " }), {
    message: "Осталась 1 минута!",
  });
  assert.equal(broadcastBreakoutSchema.parse({ message: "!" }).message, "!");
  assert.equal(broadcastBreakoutSchema.parse({ message: "x".repeat(500) }).message.length, 500);
  expectInvalid(
    broadcastBreakoutSchema,
    { message: "" },
    { message: "    " },
    { message: "x".repeat(501) },
    {},
  );
});

test("requestBreakoutHelpSchema: optional roomId UUID validation", () => {
  assert.deepEqual(requestBreakoutHelpSchema.parse({}), {});
  assert.deepEqual(requestBreakoutHelpSchema.parse({ roomId: UUID_1 }), { roomId: UUID_1 });
  expectInvalid(requestBreakoutHelpSchema, { roomId: "bad-id" }, { roomId: null });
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
    status: "open" as const,
    assignmentMode: "manual" as const,
    allowSelfSelect: false,
    allowReturnToMain: false,
    autoMoveParticipants: true,
    durationMinutes: 15,
    countdownSeconds: 60,
    openedAt: null,
    autoCloseAt: null,
    closingStartedAt: null,
    closingEndsAt: null,
    closedAt: null,
    lastBroadcast: null,
    rooms: [
      {
        id: UUID_1,
        name: "Зал 1",
        sortOrder: 0,
        livekitRoomName: "r1",
        assignedIdentities: [],
        connectedIdentities: [],
        openHelpRequestCount: 0,
      },
    ],
    participants: [],
    helpRequests: [],
  };
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openSession,
      myAssignedRoomId: UUID_1,
      targetRoomId: null,
    }),
    false,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: true,
      session: openSession,
      myAssignedRoomId: UUID_1,
      targetRoomId: null,
    }),
    true,
  );
  assert.equal(
    canParticipantEnterRoom({
      canManage: false,
      session: openSession,
      myAssignedRoomId: UUID_1,
      targetRoomId: UUID_1,
    }),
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
