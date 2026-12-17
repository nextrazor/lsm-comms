import assert from "node:assert/strict";
import type { LookupAddress } from "node:dns";
import test, { after, beforeEach, mock, type TestContext } from "node:test";
import { getTableName, type Table } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { db, pool } from "../src/db/index.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerChatBotRoutes } from "../src/routes/chat-bots.js";
import { registerChatInviteRoutes } from "../src/routes/chat-invites.js";
import { registerChatTopicsRoutes } from "../src/routes/chat-topics.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";
import { registerGroupVideoChatRoutes } from "../src/routes/group-video-chat.js";
import { registerMessengerRoutes } from "../src/routes/messenger.js";
import { signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";
import { dispatchConnectedChatBots } from "../src/services/chat-bot-dispatch.js";
import {
  hashBotToken,
  invalidateBotFreeConversationCache,
} from "../src/services/chat-bot-registry.js";
import { callBotWebhook, resetBotWebhookFailures } from "../src/services/chat-bot-webhook.js";
import { chatRateLimits } from "../src/services/rate-limit.js";

after(async () => {
  stopSocketTimers();
  stopAuthCacheCleanup();
  await pool.end().catch(() => {});
});

beforeEach(() => {
  for (const limiter of Object.values(chatRateLimits)) limiter.reset();
  invalidateBotFreeConversationCache();
});

const CONV_ID = "c0000000-0000-4000-8000-000000000001";
const TOPIC_ID = "70000000-0000-4000-8000-000000000001";
const BOT_ID = "b0000000-0000-4000-8000-000000000001";
const BOT_USER_ID = "b0000000-0000-4000-8000-0000000000aa";
const LINK_ID = "10000000-0000-4000-8000-000000000001";
const OUTSIDER = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "a0000000-0000-4000-8000-000000000002";
const OWNER = "a0000000-0000-4000-8000-000000000003";
const BOT_TOKEN = "lsmbot_route_test_token_value";

// --- Fake Drizzle DB --------------------------------------------------------
type Op = "select" | "insert" | "update" | "delete";
interface DbCall {
  op: Op;
  table: string;
  joins: string[];
  values?: unknown;
  set?: unknown;
}
type Responder = (call: DbCall) => unknown[] | undefined;

const tableName = (t: unknown): string => {
  try {
    return getTableName(t as Table);
  } catch {
    return "unknown";
  }
};

/** Replaces db query builders with a chain whose awaited result comes from `responder`. */
function installFakeDb(t: TestContext, responder: Responder): { calls: DbCall[] } {
  const calls: DbCall[] = [];
  const build = (op: Op, table?: unknown): unknown => {
    const call: DbCall = { op, table: table ? tableName(table) : "", joins: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    for (const m of ["where", "limit", "orderBy", "groupBy", "offset", "for", "returning"])
      chain[m] = self;
    for (const m of ["onConflictDoNothing", "onConflictDoUpdate"]) chain[m] = self;
    chain.from = (tb: unknown) => {
      call.table = tableName(tb);
      return chain;
    };
    chain.innerJoin = chain.leftJoin = (tb: unknown) => {
      call.joins.push(tableName(tb));
      return chain;
    };
    chain.values = (v: unknown) => {
      call.values = v;
      return chain;
    };
    chain.set = (v: unknown) => {
      call.set = v;
      return chain;
    };
    chain.then = (resolve: (rows: unknown[]) => void, reject: (e: unknown) => void) => {
      try {
        resolve(responder(call) ?? []);
      } catch (err) {
        reject(err);
      }
    };
    return chain;
  };
  const mocks = [
    mock.method(db, "select", () => build("select") as ReturnType<typeof db.select>),
    mock.method(
      db,
      "selectDistinctOn",
      () => build("select") as ReturnType<typeof db.selectDistinctOn>,
    ),
    mock.method(db, "insert", (tb: unknown) => build("insert", tb) as ReturnType<typeof db.insert>),
    mock.method(db, "update", (tb: unknown) => build("update", tb) as ReturnType<typeof db.update>),
    mock.method(db, "delete", (tb: unknown) => build("delete", tb) as ReturnType<typeof db.delete>),
    mock.method(db, "execute", async () => ({ rows: [] })),
    mock.method(pool, "query", async () => ({ rows: [] })),
    mock.method(db, "transaction", async (cb: (tx: typeof db) => Promise<unknown>) => cb(db)),
  ];
  t.after(() => {
    for (const m of mocks) m.mock.restore();
  });
  return { calls };
}

const conversation = (over: Record<string, unknown> = {}) => ({
  id: CONV_ID,
  type: "group",
  title: "Команда",
  topicsEnabled: true,
  isBroadcast: false,
  commentsEnabled: false,
  isPublic: false,
  createdById: OWNER,
  dmKey: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

const userState = (role = "employee") => [{ role, displayName: "Тест", isBlocked: false }];

/** Access row consumed by `assertConversationsAccessBatch`. */
const accessRow = (memberRole: string | null, convOver: Record<string, unknown> = {}) => [
  {
    conversation: conversation(convOver),
    memberId: memberRole ? "m-1" : null,
    memberRole,
    memberChatMutedUntil: null,
    mtgCreatedById: null,
    participantId: null,
    participantRole: null,
  },
];

const isAccessQuery = (c: DbCall) =>
  c.op === "select" && c.table === "conversations" && c.joins.includes("call_sessions");

async function buildApp(
  ...registrars: Array<(app: FastifyInstance) => Promise<void>>
): Promise<FastifyInstance> {
  const app = Fastify();
  registerApiErrorHandler(app);
  for (const register of registrars) await register(app);
  return app;
}

const bearer = async (id: string, role: "employee" | "admin" = "employee") => ({
  authorization: `Bearer ${await signUserToken({ id, role, displayName: "Тест" })}`,
});

// --- IDOR -------------------------------------------------------------------
test("non-members get 403 on topics, invite links, bots and video chat of a foreign group", async (t) => {
  installFakeDb(t, (c) => {
    if (c.op === "select" && c.table === "users") return userState();
    if (isAccessQuery(c)) return accessRow(null);
    return [];
  });
  const app = await buildApp(
    registerChatTopicsRoutes,
    registerChatInviteRoutes,
    registerChatBotRoutes,
    registerGroupVideoChatRoutes,
  );
  t.after(() => app.close());
  const headers = await bearer(OUTSIDER);
  const probes: Array<[string, string]> = [
    ["GET", `/api/v1/conversations/${CONV_ID}/topics`],
    ["POST", `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/read`],
    ["GET", `/api/v1/conversations/${CONV_ID}/invite-links`],
    ["GET", `/api/v1/conversations/${CONV_ID}/join-requests`],
    ["GET", `/api/v1/conversations/${CONV_ID}/bots`],
    ["GET", `/api/v1/conversations/${CONV_ID}/video-chat`],
    ["POST", `/api/v1/conversations/${CONV_ID}/video-chat/join`],
  ];
  for (const [method, url] of probes) {
    const res = await app.inject({ method: method as "GET" | "POST", url, headers });
    assert.equal(res.statusCode, 403, `${method} ${url}`);
    assert.equal(res.json().error, "Нет доступа к этому чату", `${method} ${url}`);
  }
});

// --- Bot API ----------------------------------------------------------------
const botRow = (over: Record<string, unknown> = {}) => ({
  id: BOT_ID,
  userId: BOT_USER_ID,
  username: "deploy_bot",
  displayName: "Deploy",
  kind: "api",
  webhookUrl: null,
  webhookSecret: null,
  tokenHash: hashBotToken(BOT_TOKEN),
  isEnabled: true,
  isPublic: false,
  createdById: OWNER,
  ...over,
});

function botApiResponder(opts: { botIsMember: boolean; topicClosed: boolean }): Responder {
  return (c) => {
    if (c.op === "select" && c.table === "chat_bots") return [botRow()];
    if (c.op === "select" && c.table === "conversations") return [conversation()];
    if (c.op === "select" && c.table === "conversation_bots") {
      // The stale link row exists; only the membership join can hide it.
      return c.joins.includes("conversation_members") && !opts.botIsMember
        ? []
        : [{ canPost: true }];
    }
    if (c.op === "select" && c.table === "conversation_topics")
      return [{ id: TOPIC_ID, conversationId: CONV_ID, isClosed: opts.topicClosed }];
    if (c.op === "insert" && c.table === "messages")
      return [{ id: "m-new", conversationId: CONV_ID, createdAt: new Date(), topicId: TOPIC_ID }];
    return [];
  };
}

const postAsBot = (app: FastifyInstance, body: Record<string, unknown>) =>
  app.inject({
    method: "POST",
    url: "/api/v1/bot-api/messages",
    headers: { authorization: `Bot ${BOT_TOKEN}` },
    payload: { conversationId: CONV_ID, content: "Сборка готова", ...body },
  });

test("a bot removed from members loses /bot-api/messages even if its link row is stale", async (t) => {
  const { calls } = installFakeDb(t, botApiResponder({ botIsMember: false, topicClosed: false }));
  const app = await buildApp(registerChatBotRoutes);
  t.after(() => app.close());
  const res = await postAsBot(app, {});
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error, "Бот не может писать в этот чат");
  assert.equal(calls.filter((c) => c.op === "insert" && c.table === "messages").length, 0);
});

test("bots cannot post into a closed topic (403) but may post into an open one", async (t) => {
  installFakeDb(t, botApiResponder({ botIsMember: true, topicClosed: true }));
  const app = await buildApp(registerChatBotRoutes);
  t.after(() => app.close());
  const closed = await postAsBot(app, { topicId: TOPIC_ID });
  assert.equal(closed.statusCode, 403);
  assert.equal(closed.json().error, "Тема закрыта для новых сообщений");
});

test("bots post into an open topic and the message keeps its topic id", async (t) => {
  const { calls } = installFakeDb(t, botApiResponder({ botIsMember: true, topicClosed: false }));
  const app = await buildApp(registerChatBotRoutes);
  t.after(() => app.close());
  const res = await postAsBot(app, { topicId: TOPIC_ID });
  assert.equal(res.statusCode, 201, res.body);
  const insert = calls.find((c) => c.op === "insert" && c.table === "messages");
  assert.ok(insert, "message row inserted");
  assert.equal((insert.values as { topicId?: string }).topicId, TOPIC_ID);
});

test("closed topics reject plain members but accept moderators/owners", async (t) => {
  let role = "member";
  const { calls } = installFakeDb(t, (c) => {
    if (c.op === "select" && c.table === "users") return userState();
    if (isAccessQuery(c)) return accessRow(role);
    if (c.op === "select" && c.table === "conversations") return [conversation()];
    if (c.op === "select" && c.table === "conversation_topics")
      return [{ id: TOPIC_ID, conversationId: CONV_ID, isClosed: true }];
    if (c.op === "insert" && c.table === "messages")
      return [
        {
          id: "m-1",
          conversationId: CONV_ID,
          type: "text",
          content: "итоги",
          createdAt: new Date(),
          topicId: TOPIC_ID,
          threadRootId: null,
        },
      ];
    return [];
  });
  const app = await buildApp(registerConversationRoutes);
  t.after(() => app.close());
  const send = async (userId: string) =>
    app.inject({
      method: "POST",
      url: `/api/v1/conversations/${CONV_ID}/messages`,
      headers: await bearer(userId),
      payload: { content: "итоги", type: "text", topicId: TOPIC_ID },
    });
  const asMember = await send(MEMBER);
  assert.equal(asMember.statusCode, 403);
  assert.equal(asMember.json().error, "Тема закрыта для новых сообщений");
  assert.equal(calls.filter((c) => c.op === "insert" && c.table === "messages").length, 0);
  role = "moderator";
  const asModerator = await send(OWNER);
  assert.equal(asModerator.statusCode, 201, asModerator.body);
  assert.equal(calls.filter((c) => c.op === "insert" && c.table === "messages").length, 1);
});

test("Bot API enforces the per-bot rate limit with HTTP 429", async (t) => {
  installFakeDb(t, botApiResponder({ botIsMember: false, topicClosed: false }));
  const app = await buildApp(registerChatBotRoutes);
  t.after(() => app.close());
  const statuses: number[] = [];
  for (let i = 0; i < 61; i += 1) statuses.push((await postAsBot(app, {})).statusCode);
  assert.equal(statuses.filter((s) => s === 403).length, 60);
  assert.equal(statuses.at(-1), 429);
});

test("removing a bot account from members also deletes its conversation_bots link", async (t) => {
  const { calls } = installFakeDb(t, (c) => {
    if (c.op === "select" && c.table === "users") return userState();
    if (isAccessQuery(c)) return accessRow("owner");
    if (c.op === "select" && c.table === "conversation_members")
      return [
        { id: "mem-owner", userId: OWNER, role: "owner", chatMutedUntil: null },
        { id: "mem-bot", userId: BOT_USER_ID, role: "member", chatMutedUntil: null },
      ];
    if (c.op === "select" && c.table === "chat_bots") return [{ id: BOT_ID }];
    if (c.op === "delete" && c.table === "conversation_bots") return [{ id: "link-1" }];
    if (c.op === "select" && c.table === "conversation_bots") return [{ n: 0 }];
    return [];
  });
  const app = await buildApp(registerMessengerRoutes);
  t.after(() => app.close());
  const res = await app.inject({
    method: "DELETE",
    url: `/api/v1/conversations/${CONV_ID}/members/${BOT_USER_ID}`,
    headers: await bearer(OWNER),
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(
    calls.filter((c) => c.op === "delete" && c.table === "conversation_members").length,
    1,
  );
  assert.equal(calls.filter((c) => c.op === "delete" && c.table === "conversation_bots").length, 1);
});

// --- Invites ----------------------------------------------------------------
const linkJoinRow = (over: Record<string, unknown> = {}) => ({
  link: {
    id: LINK_ID,
    conversationId: CONV_ID,
    code: "AbCdEfGhIjKl",
    requiresApproval: false,
    revokedAt: null,
    expiresAt: null,
    maxUses: null,
    useCount: 0,
    ...over,
  },
  convType: "group",
  convTitle: "Команда",
});

test("a rejected requester hits a 24h cooldown instead of spamming managers", async (t) => {
  const { calls } = installFakeDb(t, (c) => {
    if (c.op === "select" && c.table === "users") return userState();
    if (c.op === "select" && c.table === "conversation_invite_links")
      return [linkJoinRow({ requiresApproval: true })];
    if (c.op === "select" && c.table === "conversations")
      return [
        {
          memberId: null,
          requestId: "req-1",
          requestStatus: "rejected",
          reviewedAt: new Date(Date.now() - 3_600_000),
        },
      ];
    return [];
  });
  const app = await buildApp(registerChatInviteRoutes);
  t.after(() => app.close());
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/invite-links/AbCdEfGhIjKl/join",
    headers: await bearer(MEMBER),
  });
  assert.equal(res.statusCode, 429);
  assert.match(res.json().error, /Повторить можно через 23 ч/);
  assert.equal(
    calls.filter((c) => c.op === "insert").length,
    0,
    "no new request, no notifications",
  );
});

// --- Webhook SSRF -----------------------------------------------------------
const privateLookup = async (): Promise<LookupAddress[]> => [{ address: "10.0.0.5", family: 4 }];

test("callBotWebhook blocks DNS names resolving to private networks before connecting", async () => {
  await assert.rejects(
    callBotWebhook(
      { id: BOT_ID, webhookUrl: "http://hooks.rebind.example/bot", webhookSecret: null },
      { event: "message" },
      { lookupImpl: privateLookup },
    ),
    /Webhook delivery failed: Адрес назначения указывает на запрещённую сеть/,
  );
  await assert.rejects(
    callBotWebhook(
      { id: BOT_ID, webhookUrl: "http://169.254.169.254/latest", webhookSecret: null },
      { event: "message" },
    ),
    /Запрещённый IP-адрес назначения/,
  );
});

test("dispatchConnectedChatBots reports a blocked webhook as a failure for that bot", async (t) => {
  resetBotWebhookFailures(BOT_ID);
  installFakeDb(t, (c) => {
    if (c.op === "select" && c.table === "conversation_bots")
      return [
        {
          bot: botRow({ kind: "webhook", webhookUrl: "http://hooks.rebind.example/bot" }),
          receiveAllMessages: true,
        },
      ];
    return [];
  });
  const result = await dispatchConnectedChatBots({
    auth: { kind: "user", sub: MEMBER, role: "employee", displayName: "Анна" },
    conversation: conversation() as unknown as Parameters<
      typeof dispatchConnectedChatBots
    >[0]["conversation"],
    message: {
      id: "msg-1",
      type: "text",
      content: "релиз в 18:00",
      senderRole: "employee",
      replyToId: null,
      topicId: null,
      threadRootId: null,
      createdAt: new Date(),
    } as unknown as Parameters<typeof dispatchConnectedChatBots>[0]["message"],
    lookupImpl: privateLookup,
  });
  assert.deepEqual(result.dispatched, []);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0]?.botUsername, "deploy_bot");
  assert.match(result.failed[0]?.error ?? "", /запрещённую сеть/);
  resetBotWebhookFailures(BOT_ID);
});

test("bot-free conversations are cached so the next message costs zero bot queries", async (t) => {
  const { calls } = installFakeDb(t, () => []);
  const args = {
    auth: { kind: "user" as const, sub: MEMBER, role: "employee" as const, displayName: "Анна" },
    conversation: conversation() as unknown as Parameters<
      typeof dispatchConnectedChatBots
    >[0]["conversation"],
    message: {
      id: "msg-2",
      type: "text",
      content: "обычное сообщение",
      senderRole: "employee",
      replyToId: null,
    } as unknown as Parameters<typeof dispatchConnectedChatBots>[0]["message"],
  };
  await dispatchConnectedChatBots(args);
  const afterFirst = calls.length;
  assert.ok(afterFirst > 0, "first message checks the DB once");
  await dispatchConnectedChatBots(args);
  assert.equal(calls.length, afterFirst, "second message hits the bot-free cache");
  invalidateBotFreeConversationCache(CONV_ID);
  await dispatchConnectedChatBots(args);
  assert.ok(calls.length > afterFirst, "invalidation (attach/detach) re-checks the DB");
});

test("PATCH /topics/:topicId/preferences lets any member mute/unmute a topic and blocks outsiders or plain groups", async (t) => {
  let memberRole: string | null = "member";
  let topicsEnabled = true;
  let topicExists = true;
  const { calls } = installFakeDb(t, (c) => {
    if (c.op === "select" && c.table === "users") return userState();
    if (isAccessQuery(c)) return accessRow(memberRole, { topicsEnabled });
    if (c.op === "select" && c.table === "conversation_topics")
      return topicExists
        ? [
            {
              id: TOPIC_ID,
              conversationId: CONV_ID,
              title: "Общий чат",
              iconEmoji: "💬",
              iconColor: "#3b82f6",
              isGeneral: true,
              isPinned: false,
              isClosed: false,
              messageCount: 0,
              lastMessageId: null,
              createdById: OWNER,
              lastMessageAt: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ]
        : [];
    return [];
  });
  const app = await buildApp(registerChatTopicsRoutes);
  t.after(() => app.close());

  const forever = "2099-12-31T23:59:59.000Z";
  const mutedRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/preferences`,
    headers: await bearer(MEMBER),
    payload: { mutedUntil: forever },
  });
  assert.equal(mutedRes.statusCode, 200);
  assert.deepEqual(mutedRes.json(), { ok: true, preferences: { mutedUntil: forever } });
  const prefInsert = calls.find(
    (c) => c.op === "insert" && c.table === "conversation_topic_preferences",
  );
  assert.ok(prefInsert, "persists preference row");

  const unmutedRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/preferences`,
    headers: await bearer(MEMBER),
    payload: { mutedUntil: null },
  });
  assert.equal(unmutedRes.statusCode, 200);
  assert.deepEqual(unmutedRes.json(), { ok: true, preferences: { mutedUntil: null } });

  const invalidRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/preferences`,
    headers: await bearer(MEMBER),
    payload: { mutedUntil: "invalid-date" },
  });
  assert.equal(invalidRes.statusCode, 400);

  memberRole = null;
  const outsiderRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/preferences`,
    headers: await bearer(OUTSIDER),
    payload: { mutedUntil: forever },
  });
  assert.equal(outsiderRes.statusCode, 403);

  memberRole = "member";
  topicsEnabled = false;
  const plainRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/preferences`,
    headers: await bearer(MEMBER),
    payload: { mutedUntil: forever },
  });
  assert.equal(plainRes.statusCode, 400);

  topicsEnabled = true;
  topicExists = false;
  const missingRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/conversations/${CONV_ID}/topics/${TOPIC_ID}/preferences`,
    headers: await bearer(MEMBER),
    payload: { mutedUntil: forever },
  });
  assert.equal(missingRes.statusCode, 404);
});
