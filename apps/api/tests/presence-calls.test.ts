import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import {
  createMeetingSchema,
  markNotificationsReadSchema,
  updateMeetingSchema,
  userNotificationTypeSchema,
} from "@lsm/shared";
import Fastify from "fastify";
import { db, pool } from "../src/db/index.js";
import { registerApiErrorHandler } from "../src/index.js";
import {
  clearCallPresence,
  getUserPresence,
  isUserInActiveCall,
  markUserInLivekitCall,
  stopSocketTimers,
  unmarkUserInLivekitCall,
} from "../src/realtime/socket.js";
import { canManageCallAgent, registerMeetingRoutes } from "../src/routes/meetings.js";
import {
  invalidateUserAuthCache,
  signGuestToken,
  signUserToken,
  stopAuthCacheCleanup,
  type UserTokenPayload,
} from "../src/services/auth.js";

after(async () => {
  stopSocketTimers();
  stopAuthCacheCleanup();
  await pool.end().catch(() => {});
});

function mockSelectSequence(results: unknown[]): ReturnType<typeof mock.method> {
  let idx = 0;
  return mock.method(db, "select", () => {
    const rows = (results[idx++] ?? []) as unknown[];
    const chain = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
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

  markUserInLivekitCall(userA, call1, "lsm-bo-1");
  unmarkUserInLivekitCall(userA, call1, "lsm-main");
  assert.equal(getUserPresence(userA).status, "in_call");
  assert.equal(isUserInActiveCall(userA), true);

  unmarkUserInLivekitCall(userA, call1, "lsm-bo-1");
  assert.equal(getUserPresence(userA).status, "offline");
  assert.equal(isUserInActiveCall(userA), false);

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
  const [hostId, peerId, outsiderId] = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
  ];
  const makeAuth = (sub: string, role: UserTokenPayload["role"]): UserTokenPayload => ({
    kind: "user",
    sub,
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

  for (const [seq, userId, expected] of [
    [[[], [{ type: "dm" }], [{ id: "member-row" }]], peerId, true],
    [[[], [{ type: "group" }], [{ id: "member-row" }]], peerId, false],
    [[[{ id: "participant-row" }], [{ type: "group" }], [{ id: "member-row" }]], peerId, true],
    [[[], [{ type: "dm" }], []], outsiderId, false],
  ] as const) {
    const restore = mockSelectSequence([...seq]);
    try {
      assert.equal(
        await canManageCallAgent(makeAuth(userId, "employee"), directCallSession),
        expected,
      );
    } finally {
      restore.mock.restore();
    }
  }
});

test("shared schemas validate ring flags and notification schemas", () => {
  const created = createMeetingSchema.safeParse({ title: "Quick Sync", ringParticipants: true });
  assert.equal(created.success, true);
  assert.equal(created.data.ringParticipants, true);

  const updated = updateMeetingSchema.safeParse({ ringAdded: false });
  assert.equal(updated.success, true);
  assert.equal(updated.data.ringAdded, false);

  for (const validType of [
    "missed_call",
    "meeting_invited",
    "meeting_rescheduled",
    "meeting_reminder",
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
    markNotificationsReadSchema.safeParse({ ids: ["11111111-1111-4111-8111-111111111111"] })
      .success,
    true,
  );
  assert.equal(markNotificationsReadSchema.safeParse({ ids: ["not-a-uuid"] }).success, false);
});

test("GET /api/v1/meetings/:id/transcript blocks external guests and unauthorized employees", async (t) => {
  const app = Fastify({ logger: false });
  registerApiErrorHandler(app);
  await registerMeetingRoutes(app);
  await app.ready();
  t.after(async () => {
    await app.close();
  });

  const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const conversationId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const organizerId = "11111111-1111-4111-8111-111111111111";
  const outsiderId = "33333333-3333-4333-8333-333333333333";
  const meetingRow = {
    id: meetingId,
    conversationId,
    createdById: organizerId,
    status: "live",
    recordingAccess: "participants",
    recordingAccessUserIds: [],
    transcriptAccess: "participants",
    transcriptAccessUserIds: [],
  };

  const guestToken = await signGuestToken({
    identity: "guest:external-1",
    displayName: "Внешний Гость",
    meetingId,
    conversationId,
  });
  const outsiderToken = await signUserToken({
    id: outsiderId,
    role: "employee",
    displayName: "Неучастник",
  });
  const organizerToken = await signUserToken({
    id: organizerId,
    role: "employee",
    displayName: "Организатор",
  });

  invalidateUserAuthCache();
  const mockGuestSelect = mockSelectSequence([[meetingRow]]);
  try {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/meetings/${meetingId}/transcript`,
      headers: { authorization: `Bearer ${guestToken}` },
    });
    assert.equal(res.statusCode, 403);
  } finally {
    mockGuestSelect.mock.restore();
  }

  invalidateUserAuthCache();
  const mockOutsiderSelect = mockSelectSequence([
    [{ role: "employee", displayName: "Неучастник", isBlocked: false }],
    [meetingRow],
    [],
    [],
  ]);
  try {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/meetings/${meetingId}/transcript`,
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    assert.equal(res.statusCode, 403);
  } finally {
    mockOutsiderSelect.mock.restore();
  }

  invalidateUserAuthCache();
  const mockOrgSelect = mockSelectSequence([
    [{ role: "employee", displayName: "Организатор", isBlocked: false }],
    [meetingRow],
    [],
    [],
  ]);
  try {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/meetings/${meetingId}/transcript`,
      headers: { authorization: `Bearer ${organizerToken}` },
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { segments: [], latestHeartbeat: null, toolLogs: [] });
  } finally {
    mockOrgSelect.mock.restore();
    invalidateUserAuthCache();
  }
});
