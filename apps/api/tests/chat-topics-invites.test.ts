import assert from "node:assert/strict";
import test, { after, mock, type TestContext } from "node:test";
import { db, pool } from "../src/db/index.js";
import { HttpError } from "../src/lib/http.js";
import {
  buildInvitePath,
  computeInviteExpiry,
  describeInviteLinkProblem,
  evaluateInviteLinkJoinState,
  generateInviteCode,
  INVITE_PATH_PREFIX,
  JOIN_REQUEST_REJECT_COOLDOWN_MS,
  memberColumnsFromRestriction,
  parseInviteCode,
  toInviteLinkDto,
  toJoinRequestDto,
} from "../src/services/chat-invites.js";
import {
  assertTopicWritable,
  canModerateTopics,
  isCosmeticTopicPatch,
  toTopicDto,
} from "../src/services/chat-topics.js";
import { isMemberNotificationMuted } from "../src/services/message-events.js";

after(async () => {
  await pool.end().catch(() => {});
});

const NOW = new Date("2026-06-01T12:00:00.000Z");
const NOW_MS = NOW.getTime();
const ID_A = "00000000-0000-4000-8000-00000000000a";
const ID_B = "00000000-0000-4000-8000-00000000000b";
const CONV_ID = "00000000-0000-4000-8000-0000000000c1";
const USER_ID = "00000000-0000-4000-8000-0000000000d1";

function topicRow(over: Partial<Parameters<typeof toTopicDto>[0]> = {}) {
  return {
    id: ID_A,
    conversationId: CONV_ID,
    title: "Релизы",
    iconEmoji: "🚀",
    iconColor: "#10b981",
    isGeneral: false,
    isPinned: true,
    isClosed: false,
    createdById: USER_ID,
    messageCount: 0,
    lastMessageId: null,
    lastMessageAt: new Date("2026-05-31T10:00:00.000Z"),
    createdAt: new Date("2026-05-01T08:00:00.000Z"),
    updatedAt: new Date("2026-05-02T09:30:00.000Z"),
    ...over,
  };
}

function linkRow(over: Partial<Parameters<typeof toInviteLinkDto>[0]> = {}) {
  return {
    id: ID_A,
    conversationId: CONV_ID,
    code: "AbCdEfGhIjKl",
    label: "Новички",
    createdById: USER_ID,
    requiresApproval: false,
    expiresAt: null,
    maxUses: null,
    useCount: 0,
    revokedAt: null,
    createdAt: new Date("2026-05-01T08:00:00.000Z"),
    ...over,
  };
}

/** Replaces `db.select` so each awaited chain resolves to the next queued row set. */
function queueSelects(t: TestContext, results: unknown[][]): { callCount: () => number } {
  const queue = [...results];
  const selectMock = mock.method(db, "select", () => {
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {
      from: () => chain,
      where: () => chain,
      limit: () => chain,
      then: (resolve: (v: unknown[]) => void) => resolve(rows),
    };
    return chain as unknown as ReturnType<typeof db.select>;
  });
  t.after(() => selectMock.mock.restore());
  return { callCount: () => selectMock.mock.callCount() };
}

async function assertHttpError(promise: Promise<unknown>, status: number, message?: string) {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof HttpError);
    assert.equal(err.statusCode, status);
    if (message) assert.equal(err.message, message);
    return true;
  });
}

test("isCosmeticTopicPatch: only pin/close changes require moderation rights", () => {
  const cases: Array<[Parameters<typeof isCosmeticTopicPatch>[0], boolean]> = [
    [{ title: "Новое имя" }, true],
    [{ iconEmoji: "🔥", iconColor: "#ef4444" }, true],
    [{ title: "x", isPinned: true }, false],
    [{ isClosed: false }, false],
    [{ isPinned: false }, false],
  ];
  for (const [patch, expected] of cases) {
    assert.equal(isCosmeticTopicPatch(patch), expected, JSON.stringify(patch));
  }
});

test("toTopicDto: serializes dates to ISO and applies per-user stats", () => {
  const lastMessage = {
    id: ID_B,
    senderName: "Анна",
    content: "Готово",
    type: "text" as const,
    createdAt: "2026-05-31T10:00:00.000Z",
  };
  const dto = toTopicDto(topicRow(), { messageCount: 12, unreadCount: 3, lastMessage });
  assert.equal(dto.title, "Релизы");
  assert.equal(dto.isPinned, true);
  assert.equal(dto.createdById, USER_ID);
  assert.equal(dto.messageCount, 12);
  assert.equal(dto.unreadCount, 3);
  assert.deepEqual(dto.lastMessage, lastMessage);
  assert.equal(dto.lastMessageAt, "2026-05-31T10:00:00.000Z");
  assert.equal(dto.createdAt, "2026-05-01T08:00:00.000Z");
  assert.equal(dto.updatedAt, "2026-05-02T09:30:00.000Z");
});

test("toTopicDto: defaults to zero stats and null lastMessageAt for a fresh topic", () => {
  const dto = toTopicDto(topicRow({ lastMessageAt: null, isPinned: false }));
  assert.equal(dto.messageCount, 0);
  assert.equal(dto.unreadCount, 0);
  assert.equal(dto.lastMessage, null);
  assert.equal(dto.lastMessageAt, null);
});

test("assertTopicWritable: conversations without topics skip topic validation entirely", async (t) => {
  const selects = queueSelects(t, [[{ topicsEnabled: false }]]);
  assert.equal(await assertTopicWritable(CONV_ID, ID_A), null);
  assert.equal(selects.callCount(), 1);
});

test("assertTopicWritable: unknown conversation behaves like topics disabled", async (t) => {
  queueSelects(t, [[]]);
  assert.equal(await assertTopicWritable(CONV_ID, ID_A), null);
});

test("assertTopicWritable: missing or foreign topic yields 404", async (t) => {
  queueSelects(t, [[{ topicsEnabled: true }], []]);
  await assertHttpError(assertTopicWritable(CONV_ID, ID_A), 404, "Тема не найдена");
});

test("assertTopicWritable: closed topic yields 403 with a user-facing message", async (t) => {
  queueSelects(t, [[{ topicsEnabled: true }], [{ id: ID_A, isClosed: true }]]);
  await assertHttpError(
    assertTopicWritable(CONV_ID, ID_A),
    403,
    "Тема закрыта для новых сообщений",
  );
});

test("assertTopicWritable: open topic resolves to its own id", async (t) => {
  queueSelects(t, [[{ topicsEnabled: true }], [{ id: ID_A, isClosed: false }]]);
  assert.equal(await assertTopicWritable(CONV_ID, ID_A), ID_A);
});

test("assertTopicWritable: omitted topicId resolves General, tolerates absence, rejects closed General", async (t) => {
  queueSelects(t, [
    [{ topicsEnabled: true }],
    [{ id: ID_B, isGeneral: true, isClosed: false }],
    [{ topicsEnabled: true }],
    [],
    [{ topicsEnabled: true }],
    [{ id: ID_B, isGeneral: true, isClosed: true }],
  ]);
  assert.equal(await assertTopicWritable(CONV_ID, undefined), ID_B);
  assert.equal(await assertTopicWritable(CONV_ID, null), null);
  await assertHttpError(
    assertTopicWritable(CONV_ID, null),
    403,
    "Тема закрыта для новых сообщений",
  );
});

test("generateInviteCode: 12-char URL-safe codes that do not collide", () => {
  const codes = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const code = generateInviteCode();
    assert.match(code, /^[A-Za-z0-9_-]{12}$/);
    assert.equal(parseInviteCode(code), code);
    codes.add(code);
  }
  assert.equal(codes.size, 500);
});

test("parseInviteCode: rejects malformed codes before they reach the database", () => {
  assert.equal(parseInviteCode("AbCdEf12-_"), "AbCdEf12-_");
  for (const raw of [
    undefined,
    "",
    "short",
    "has space!",
    "a/b/c/d/e/f",
    "x".repeat(65),
    "кириллица123",
  ]) {
    assert.equal(parseInviteCode(raw), null, String(raw));
  }
});

test("buildInvitePath: prefixes the code with the invite route", () => {
  assert.equal(INVITE_PATH_PREFIX, "/join/");
  assert.equal(buildInvitePath("AbCdEfGhIjKl"), "/join/AbCdEfGhIjKl");
});

test("computeInviteExpiry: adds whole hours and ignores empty or non-positive values", () => {
  assert.equal(computeInviteExpiry(24, NOW)?.toISOString(), "2026-06-02T12:00:00.000Z");
  assert.equal(computeInviteExpiry(1, NOW)?.toISOString(), "2026-06-01T13:00:00.000Z");
  for (const hours of [null, undefined, 0, -5]) {
    assert.equal(computeInviteExpiry(hours, NOW), null, String(hours));
  }
});

test("describeInviteLinkProblem: reports the precise reason a link is dead", () => {
  const live = { revokedAt: null, expiresAt: null, maxUses: null, useCount: 0 };
  const cases: Array<[Parameters<typeof describeInviteLinkProblem>[0], string | null]> = [
    [live, null],
    [{ ...live, maxUses: 3, useCount: 2 }, null],
    [{ ...live, expiresAt: new Date(NOW_MS + 1000) }, null],
    [{ ...live, revokedAt: new Date(NOW_MS - 1000) }, "Ссылка отозвана"],
    [{ ...live, expiresAt: new Date(NOW_MS - 1) }, "Срок действия ссылки истёк"],
    [{ ...live, expiresAt: new Date(NOW_MS) }, "Срок действия ссылки истёк"],
    [{ ...live, maxUses: 3, useCount: 3 }, "Достигнут лимит использований ссылки"],
    [
      { revokedAt: new Date(NOW_MS - 5), expiresAt: new Date(NOW_MS - 5), maxUses: 1, useCount: 1 },
      "Ссылка отозвана",
    ],
  ];
  for (const [link, expected] of cases) {
    assert.equal(describeInviteLinkProblem(link, NOW_MS), expected, JSON.stringify(link));
  }
});

test("evaluateInviteLinkJoinState: decision table for join, approval, membership and dead links", () => {
  const live = {
    revokedAt: null,
    expiresAt: null,
    maxUses: null,
    useCount: 0,
    requiresApproval: false,
  };
  const base = {
    link: live,
    conversationType: "group",
    alreadyMember: false,
    pendingRequest: false,
  };
  const cases: Array<[string, Parameters<typeof evaluateInviteLinkJoinState>[0], string, boolean]> =
    [
      ["open group link", base, "join", true],
      ["open channel link", { ...base, conversationType: "channel" }, "join", true],
      ["approval link", { ...base, link: { ...live, requiresApproval: true } }, "request", true],
      [
        "approval link with pending request",
        { ...base, link: { ...live, requiresApproval: true }, pendingRequest: true },
        "already_pending",
        true,
      ],
      [
        "open link supersedes a stale pending request",
        { ...base, pendingRequest: true },
        "join",
        true,
      ],
      [
        "approval link within the rejection cooldown",
        {
          ...base,
          link: { ...live, requiresApproval: true },
          rejectedAt: new Date(NOW_MS - JOIN_REQUEST_REJECT_COOLDOWN_MS + 60_000),
        },
        "cooldown",
        true,
      ],
      [
        "approval link after the rejection cooldown",
        {
          ...base,
          link: { ...live, requiresApproval: true },
          rejectedAt: new Date(NOW_MS - JOIN_REQUEST_REJECT_COOLDOWN_MS - 1),
        },
        "request",
        true,
      ],
      [
        "open link ignores an old rejection",
        { ...base, rejectedAt: new Date(NOW_MS - 1_000) },
        "join",
        true,
      ],
      ["existing member", { ...base, alreadyMember: true }, "already_member", true],
      [
        "existing member of revoked link",
        { ...base, alreadyMember: true, link: { ...live, revokedAt: new Date(NOW_MS) } },
        "already_member",
        false,
      ],
      [
        "revoked link",
        { ...base, link: { ...live, revokedAt: new Date(NOW_MS) } },
        "unavailable",
        false,
      ],
      [
        "exhausted link",
        { ...base, link: { ...live, maxUses: 2, useCount: 2 } },
        "unavailable",
        false,
      ],
      ["DM conversation", { ...base, conversationType: "dm" }, "unavailable", false],
      ["missing conversation", { ...base, conversationType: null }, "unavailable", false],
    ];
  for (const [name, input, outcome, valid] of cases) {
    const state = evaluateInviteLinkJoinState({ ...input, nowMs: NOW_MS });
    assert.equal(state.outcome, outcome, name);
    assert.equal(state.valid, valid, name);
  }
});

test("evaluateInviteLinkJoinState: exposes a reason only when the link or chat is unusable", () => {
  const live = {
    revokedAt: null,
    expiresAt: null,
    maxUses: 1,
    useCount: 0,
    requiresApproval: false,
  };
  const ok = evaluateInviteLinkJoinState({
    link: live,
    conversationType: "group",
    alreadyMember: false,
    pendingRequest: false,
    nowMs: NOW_MS,
  });
  assert.equal(ok.reason, undefined);

  const used = evaluateInviteLinkJoinState({
    link: { ...live, useCount: 1 },
    conversationType: "group",
    alreadyMember: false,
    pendingRequest: false,
    nowMs: NOW_MS,
  });
  assert.equal(used.reason, "Достигнут лимит использований ссылки");

  const noChat = evaluateInviteLinkJoinState({
    link: live,
    conversationType: "meeting",
    alreadyMember: false,
    pendingRequest: false,
    nowMs: NOW_MS,
  });
  assert.equal(noChat.reason, "Чат недоступен");
});

test("memberColumnsFromRestriction: rejoining users keep readonly role and active mutes", () => {
  const future = new Date(NOW_MS + 60_000);
  assert.deepEqual(memberColumnsFromRestriction(undefined, NOW_MS), {
    role: "member",
    chatMutedUntil: null,
    chatMutedById: null,
  });
  assert.deepEqual(
    memberColumnsFromRestriction(
      { restrictedRole: "readonly", chatMutedUntil: future, updatedById: ID_B },
      NOW_MS,
    ),
    { role: "readonly", chatMutedUntil: future, chatMutedById: ID_B },
  );
  assert.deepEqual(
    memberColumnsFromRestriction(
      { restrictedRole: "member", chatMutedUntil: new Date(NOW_MS - 1), updatedById: ID_B },
      NOW_MS,
    ),
    { role: "member", chatMutedUntil: null, chatMutedById: null },
  );
});

test("toInviteLinkDto: builds invitePath and serializes lifecycle fields", () => {
  const dto = toInviteLinkDto(
    linkRow({
      requiresApproval: true,
      expiresAt: new Date("2026-07-01T00:00:00.000Z"),
      maxUses: 10,
      useCount: 4,
      revokedAt: new Date("2026-06-15T00:00:00.000Z"),
    }),
    "Роман",
  );
  assert.equal(dto.invitePath, "/join/AbCdEfGhIjKl");
  assert.equal(dto.createdByName, "Роман");
  assert.equal(dto.expiresAt, "2026-07-01T00:00:00.000Z");
  assert.equal(dto.revokedAt, "2026-06-15T00:00:00.000Z");
  assert.equal(dto.createdAt, "2026-05-01T08:00:00.000Z");
  assert.equal(dto.maxUses, 10);
  assert.equal(dto.useCount, 4);
  assert.equal(dto.requiresApproval, true);

  const open = toInviteLinkDto(linkRow({ createdById: null }), null);
  assert.equal(open.createdByName, null);
  assert.equal(open.expiresAt, null);
  assert.equal(open.revokedAt, null);
  assert.equal(open.maxUses, null);
});

test("toJoinRequestDto: maps requester identity and keeps external avatar urls untouched", () => {
  const dto = toJoinRequestDto({
    id: ID_A,
    conversationId: CONV_ID,
    inviteLinkId: ID_B,
    userId: USER_ID,
    status: "pending",
    createdAt: new Date("2026-05-20T07:00:00.000Z"),
    displayName: "Мария",
    email: "maria@example.com",
    avatarUrl: "https://cdn.example.com/a.png",
  });
  assert.deepEqual(dto, {
    id: ID_A,
    conversationId: CONV_ID,
    inviteLinkId: ID_B,
    userId: USER_ID,
    displayName: "Мария",
    email: "maria@example.com",
    avatarUrl: "https://cdn.example.com/a.png",
    status: "pending",
    createdAt: "2026-05-20T07:00:00.000Z",
  });
  const bare = toJoinRequestDto({
    id: ID_A,
    conversationId: CONV_ID,
    inviteLinkId: null,
    userId: USER_ID,
    status: "approved",
    createdAt: NOW,
    displayName: "Без аватара",
    email: null,
    avatarUrl: null,
  });
  assert.equal(bare.avatarUrl, null);
  assert.equal(bare.inviteLinkId, null);
  assert.equal(bare.status, "approved");
});

test("evaluateInviteLinkJoinState: cooldown explains when the user may request again", () => {
  const state = evaluateInviteLinkJoinState({
    link: { revokedAt: null, expiresAt: null, maxUses: null, useCount: 0, requiresApproval: true },
    conversationType: "group",
    alreadyMember: false,
    pendingRequest: false,
    rejectedAt: new Date(NOW_MS - 2 * 3_600_000),
    nowMs: NOW_MS,
  });
  assert.equal(state.outcome, "cooldown");
  assert.equal(state.reason, "Заявка недавно отклонена. Повторить можно через 22 ч.");
});

test("canModerateTopics: owners, admins, moderators and platform admins bypass closed topics", () => {
  const user = (role: "admin" | "employee") => ({
    kind: "user" as const,
    sub: USER_ID,
    role,
    displayName: "Анна",
  });
  const guest = {
    kind: "guest" as const,
    sub: "guest:1",
    displayName: "Гость",
    meetingId: "",
    conversationId: CONV_ID,
  };
  assert.equal(canModerateTopics(user("employee"), "owner"), true);
  assert.equal(canModerateTopics(user("employee"), "admin"), true);
  assert.equal(canModerateTopics(user("employee"), "moderator"), true);
  assert.equal(canModerateTopics(user("employee"), "member"), false);
  assert.equal(canModerateTopics(user("employee"), "readonly"), false);
  assert.equal(canModerateTopics(user("employee"), null), false);
  assert.equal(canModerateTopics(user("admin"), "member"), true);
  assert.equal(canModerateTopics(guest, null), false);
});

test("assertTopicWritable: moderators may post into a closed topic, members may not", async (t) => {
  queueSelects(t, [
    [{ topicsEnabled: true }],
    [{ id: ID_A, isClosed: true }],
    [{ topicsEnabled: true }],
    [{ id: ID_A, isClosed: true }],
  ]);
  assert.equal(await assertTopicWritable(CONV_ID, ID_A, { canModerate: true }), ID_A);
  await assertHttpError(
    assertTopicWritable(CONV_ID, ID_A, { canModerate: false }),
    403,
    "Тема закрыта для новых сообщений",
  );
});

test("toTopicDto: falls back to the stored message counter when no live stats are passed", () => {
  const dto = toTopicDto(topicRow({ messageCount: 42, lastMessageId: ID_B }));
  assert.equal(dto.messageCount, 42);
  assert.equal(dto.unreadCount, 0);
  assert.equal(
    toTopicDto(topicRow({ messageCount: 42 }), {
      messageCount: 7,
      unreadCount: 1,
      mutedUntil: "2099-12-31T23:59:59.000Z",
      lastMessage: null,
    }).mutedUntil,
    "2099-12-31T23:59:59.000Z",
  );
  assert.equal(dto.mutedUntil, null);
});

test("isMemberNotificationMuted: suppresses notifications when either conversation or topic is actively muted", () => {
  const future = new Date(NOW_MS + 60_000);
  const past = new Date(NOW_MS - 60_000);
  assert.equal(isMemberNotificationMuted(null, null, NOW_MS), false);
  assert.equal(isMemberNotificationMuted(past, past, NOW_MS), false);
  assert.equal(isMemberNotificationMuted(future, null, NOW_MS), true);
  assert.equal(isMemberNotificationMuted(null, future, NOW_MS), true);
  assert.equal(isMemberNotificationMuted(past, future, NOW_MS), true);
  assert.equal(isMemberNotificationMuted(future, past, NOW_MS), true);
});
