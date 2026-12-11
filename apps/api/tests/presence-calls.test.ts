import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import {
  createMeetingSchema,
  markNotificationsReadSchema,
  updateMeetingSchema,
  userNotificationTypeSchema,
} from "@lsm/shared";
import { db, pool } from "../src/db/index.js";
import {
  clearCallPresence,
  getUserPresence,
  isUserInActiveCall,
  markUserInLivekitCall,
  unmarkUserInLivekitCall,
} from "../src/realtime/socket.js";
import { canManageCallAgent } from "../src/routes/meetings.js";
import type { UserTokenPayload } from "../src/services/auth.js";

after(async () => {
  await pool.end().catch(() => {});
});

function mockSelectSequence(results: unknown[]): ReturnType<typeof mock.method> {
  let idx = 0;
  return mock.method(db, "select", () => {
    const rows = (results[idx++] ?? []) as unknown[];
    const chain = {
      from: () => chain,
      where: () => chain,
      limit: async () => rows,
    };
    return chain as unknown as ReturnType<typeof db.select>;
  });
}

test("LiveKit presence tracking: marks in_call across multiple rooms and cleans up cleanly", () => {
  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";
  const call1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const call2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  assert.equal(getUserPresence(userA).status, "offline");
  assert.equal(isUserInActiveCall(userA), false);

  markUserInLivekitCall(userA, call1, "lsm-main");
  assert.equal(getUserPresence(userA).status, "in_call");
  assert.equal(getUserPresence(userA).lastSeenAt, null);
  assert.equal(isUserInActiveCall(userA), true);

  // Joining a breakout room for the same call keeps in_call until all rooms are left
  markUserInLivekitCall(userA, call1, "lsm-bo-1");
  unmarkUserInLivekitCall(userA, call1, "lsm-main");
  assert.equal(getUserPresence(userA).status, "in_call");
  assert.equal(isUserInActiveCall(userA), true);

  unmarkUserInLivekitCall(userA, call1, "lsm-bo-1");
  assert.equal(getUserPresence(userA).status, "offline");
  assert.equal(isUserInActiveCall(userA), false);

  // clearCallPresence clears only the ended call without disturbing other calls
  markUserInLivekitCall(userA, call1, "lsm-main");
  markUserInLivekitCall(userB, call1, "lsm-main");
  markUserInLivekitCall(userB, call2, "lsm-other");

  clearCallPresence(call1);

  assert.equal(getUserPresence(userA).status, "offline");
  assert.equal(isUserInActiveCall(userA), false);
  assert.equal(getUserPresence(userB).status, "in_call");
  assert.equal(isUserInActiveCall(userB), true);

  clearCallPresence(call2);
  assert.equal(getUserPresence(userB).status, "offline");
});

test("canManageCallAgent: enforces host/admin for meetings and allows call participants/members for direct calls", async () => {
  const hostId = "11111111-1111-4111-8111-111111111111";
  const peerId = "22222222-2222-4222-8222-222222222222";
  const outsiderId = "33333333-3333-4333-8333-333333333333";

  const makeAuth = (sub: string, role: UserTokenPayload["role"]): UserTokenPayload => ({
    kind: "user",
    sub,
    email: `${sub}@example.com`,
    displayName: "Test User",
    role,
  });

  const meetingSession = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    kind: "meeting" as const,
    conversationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    createdById: hostId,
  };
  assert.equal(await canManageCallAgent(makeAuth(hostId, "employee"), meetingSession), true);
  assert.equal(await canManageCallAgent(makeAuth(peerId, "admin"), meetingSession), true);
  assert.equal(await canManageCallAgent(makeAuth(peerId, "employee"), meetingSession), false);

  const directCallSession = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    kind: "direct_call" as const,
    conversationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    createdById: hostId,
  };
  assert.equal(await canManageCallAgent(makeAuth(peerId, "guest"), directCallSession), false);
  assert.equal(await canManageCallAgent(makeAuth(hostId, "employee"), directCallSession), true);

  // Callee who is a member of the DM conversation
  let restore = mockSelectSequence([[], [{ type: "dm" }], [{ id: "member-row" }]]);
  try {
    assert.equal(await canManageCallAgent(makeAuth(peerId, "employee"), directCallSession), true);
  } finally {
    restore.mock.restore();
  }

  // Passive member of a group conversation who has NOT joined the direct_call
  restore = mockSelectSequence([[], [{ type: "group" }], [{ id: "member-row" }]]);
  try {
    assert.equal(await canManageCallAgent(makeAuth(peerId, "employee"), directCallSession), false);
  } finally {
    restore.mock.restore();
  }

  // Active participant of a group conversation who joined the direct_call
  restore = mockSelectSequence([
    [{ id: "participant-row" }],
    [{ type: "group" }],
    [{ id: "member-row" }],
  ]);
  try {
    assert.equal(await canManageCallAgent(makeAuth(peerId, "employee"), directCallSession), true);
  } finally {
    restore.mock.restore();
  }

  // Non-member outsider
  restore = mockSelectSequence([[], [{ type: "dm" }], []]);
  try {
    assert.equal(
      await canManageCallAgent(makeAuth(outsiderId, "employee"), directCallSession),
      false,
    );
  } finally {
    restore.mock.restore();
  }
});

test("shared schemas validate ring flags and notification schemas", () => {
  const created = createMeetingSchema.safeParse({
    title: "Quick Sync",
    ringParticipants: true,
  });
  assert.equal(created.success, true);
  assert.equal(created.data.ringParticipants, true);

  const updated = updateMeetingSchema.safeParse({
    ringAdded: false,
  });
  assert.equal(updated.success, true);
  assert.equal(updated.data.ringAdded, false);

  for (const validType of [
    "missed_call",
    "meeting_invited",
    "meeting_deleted",
    "added_to_conversation",
    "lobby_request",
    "system",
  ]) {
    assert.equal(userNotificationTypeSchema.safeParse(validType).success, true);
  }
  assert.equal(userNotificationTypeSchema.safeParse("unknown_event").success, false);

  assert.equal(markNotificationsReadSchema.safeParse({ all: true }).success, true);
  assert.equal(
    markNotificationsReadSchema.safeParse({
      ids: ["11111111-1111-4111-8111-111111111111"],
    }).success,
    true,
  );
  assert.equal(markNotificationsReadSchema.safeParse({ ids: ["not-a-uuid"] }).success, false);
});
