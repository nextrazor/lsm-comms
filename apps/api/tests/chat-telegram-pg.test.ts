/**
 * Real PostgreSQL integration tests for the Telegram-style chat features (no fake Drizzle):
 * row locks, atomic counters, bans, forum unread SQL, bot posting rules and webhook signing.
 * Every test creates its own users/conversations and removes them in `after`. When the local
 * database is down (ECONNREFUSED) the suite is not registered and a warning is printed instead.
 */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, beforeEach } from "node:test";
import { BOT_SIGNATURE_HEADER, BOT_TIMESTAMP_HEADER } from "@lsm/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { db, pool } from "../src/db/index.js";
import {
  conversationMembers,
  conversationRestrictions,
  conversations,
  conversationTopics,
  messages,
  scheduledMessages,
  users,
} from "../src/db/schema.js";
import { chatBots, conversationBots } from "../src/db/schema-chat-telegram.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerChatBotRoutes } from "../src/routes/chat-bots.js";
import { registerChatInviteRoutes } from "../src/routes/chat-invites.js";
import { registerChatTopicsRoutes } from "../src/routes/chat-topics.js";
import { registerMessengerRoutes } from "../src/routes/messenger.js";
import {
  signUserToken,
  stopAuthCacheCleanup,
  type UserTokenPayload,
} from "../src/services/auth.js";
import {
  dispatchConnectedChatBots,
  ensureBuiltInChatBots,
} from "../src/services/chat-bot-dispatch.js";
import { invalidateBotFreeConversationCache } from "../src/services/chat-bot-registry.js";
import {
  MAX_CONCURRENT_WEBHOOKS_PER_BOT,
  MAX_QUEUED_WEBHOOKS_PER_BOT,
  resetBotWebhookFailures,
  WEBHOOK_FAILURES_BEFORE_DISABLE,
  withBotWebhookSlot,
} from "../src/services/chat-bot-webhook.js";
import {
  deleteTopicSafely,
  loadTopicDtos,
  touchTopicLastMessage,
} from "../src/services/chat-topics.js";
import { softDeleteMessages } from "../src/services/conversation-messages.js";
import { buildConversationSummariesBatch } from "../src/services/conversation-summary.js";
import { chatRateLimits } from "../src/services/rate-limit.js";

type Conversation = typeof conversations.$inferSelect;
type Message = typeof messages.$inferSelect;
interface TestUser {
  id: string;
  name: string;
  auth: UserTokenPayload;
  headers: { authorization: string };
}

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds = new Set<string>();
const createdConversationIds = new Set<string>();
const HOUR_MS = 3_600_000;
const uniq = () => randomUUID().slice(0, 8);

after(async () => {
  try {
    if (createdConversationIds.size > 0)
      await db.delete(conversations).where(inArray(conversations.id, [...createdConversationIds]));
    if (createdUserIds.size > 0)
      await db.delete(users).where(inArray(users.id, [...createdUserIds]));
  } finally {
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

beforeEach(() => {
  for (const limiter of Object.values(chatRateLimits)) limiter.reset();
  invalidateBotFreeConversationCache();
});

async function makeUser(name: string, role: "employee" | "admin" = "employee"): Promise<TestUser> {
  const [row] = await db
    .insert(users)
    .values({ email: `pg-${uniq()}@test.lsm.local`, displayName: name, role })
    .returning({ id: users.id });
  createdUserIds.add(row!.id);
  const token = await signUserToken({ id: row!.id, role, displayName: name });
  return {
    id: row!.id,
    name,
    auth: { kind: "user", sub: row!.id, role, displayName: name },
    headers: { authorization: `Bearer ${token}` },
  };
}

const C = (id: string, rest = "") => `/api/v1/conversations/${id}${rest}`;
const call = (
  app: FastifyInstance,
  user: TestUser,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: Record<string, unknown>,
) => app.inject({ method, url, headers: user.headers, ...(payload ? { payload } : {}) });

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify();
  registerApiErrorHandler(app);
  for (const register of [
    registerMessengerRoutes,
    registerChatTopicsRoutes,
    registerChatInviteRoutes,
    registerChatBotRoutes,
  ])
    await register(app);
  return app;
}

async function createGroup(
  app: FastifyInstance,
  owner: TestUser,
  body: { memberIds?: string[]; topicsEnabled?: boolean; isPublic?: boolean },
): Promise<Conversation> {
  const res = await call(app, owner, "POST", "/api/v1/conversations/groups", {
    title: `PG ${uniq()}`,
    memberIds: [],
    ...body,
  });
  assert.equal(res.statusCode, 201, res.body);
  const id = res.json().conversation.id as string;
  createdConversationIds.add(id);
  // Backdate markers with the JS clock so message timestamps never race the DB clock.
  const past = new Date(Date.now() - 2 * HOUR_MS);
  await db
    .update(conversationMembers)
    .set({ joinedAt: past, lastReadAt: past })
    .where(eq(conversationMembers.conversationId, id));
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
  return conv!;
}

async function postAs(
  conv: Conversation,
  sender: TestUser,
  content: string,
  extra: Partial<typeof messages.$inferInsert> = {},
): Promise<Message> {
  const [row] = await db
    .insert(messages)
    .values({
      conversationId: conv.id,
      senderId: sender.id,
      senderName: sender.name,
      senderRole: "employee",
      type: "text",
      content,
      createdAt: new Date(Date.now() - HOUR_MS),
      ...extra,
    })
    .returning();
  if (extra.topicId && !extra.threadRootId) {
    await touchTopicLastMessage(extra.topicId, row!.createdAt, row!.id);
  }
  return row!;
}

async function unreadOf(conversationId: string, userId: string): Promise<number> {
  const [summary] = await buildConversationSummariesBatch([conversationId], userId);
  return summary!.unreadCount;
}

async function topicIdsOf(conversationId: string) {
  const rows = await db
    .select({ id: conversationTopics.id, isGeneral: conversationTopics.isGeneral })
    .from(conversationTopics)
    .where(eq(conversationTopics.conversationId, conversationId));
  return { generalId: rows.find((r) => r.isGeneral)!.id };
}

const setTopic = (topicId: string, patch: Partial<typeof conversationTopics.$inferInsert>) =>
  db.update(conversationTopics).set(patch).where(eq(conversationTopics.id, topicId));

const botMessagesIn = async (conversationId: string, botUserId: string) =>
  db
    .select({ id: messages.id, content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.senderId, botUserId)));

async function attachBot(
  conv: Conversation,
  bot: { id: string; userId: string },
  opts: { canPost: boolean; receiveAllMessages: boolean },
): Promise<void> {
  await db.insert(conversationBots).values({ conversationId: conv.id, botId: bot.id, ...opts });
  await db
    .insert(conversationMembers)
    .values({ conversationId: conv.id, userId: bot.userId, role: "member" })
    .onConflictDoNothing();
}

const dispatchAs = (
  sender: TestUser,
  conv: Conversation,
  message: Message,
  extra: Partial<Parameters<typeof dispatchConnectedChatBots>[0]> = {},
) =>
  dispatchConnectedChatBots({
    auth: sender.auth as Parameters<typeof dispatchConnectedChatBots>[0]["auth"],
    conversation: conv,
    message,
    ...extra,
  });

/** Loopback webhook receiver that verifies the HMAC over `${timestamp}.${body}`. */
async function startWebhookReceiver(reply: string) {
  const deliveries: Array<{ headers: IncomingHttpHeaders; body: string }> = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      deliveries.push({ headers: req.headers, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ reply }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const verify = (index: number, secret: string): boolean => {
    const d = deliveries[index]!;
    const ts = String(d.headers[BOT_TIMESTAMP_HEADER.toLowerCase()] ?? "");
    const expected = `sha256=${createHmac("sha256", secret).update(`${ts}.${d.body}`).digest("hex")}`;
    return ts.length > 0 && d.headers[BOT_SIGNATURE_HEADER.toLowerCase()] === expected;
  };
  return {
    url: `http://127.0.0.1:${port}/hook`,
    deliveries,
    verify,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function registerPgSuite(): void {
  test("concurrent joins on a maxUses=1 invite link: exactly one 200 and one 410", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const [owner, a, b] = await Promise.all([
      makeUser("Владелец"),
      makeUser("Анна"),
      makeUser("Борис"),
    ]);
    const conv = await createGroup(app, owner, {});
    const created = await call(app, owner, "POST", C(conv.id, "/invite-links"), { maxUses: 1 });
    assert.equal(created.statusCode, 201, created.body);
    const code = created.json().link.code as string;

    const results = await Promise.all(
      [a, b].map((u) => call(app, u, "POST", `/api/v1/invite-links/${code}/join`)),
    );
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 410]);
    const joined = await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conv.id),
          inArray(conversationMembers.userId, [a.id, b.id]),
        ),
      );
    assert.equal(joined.length, 1, "only the winner becomes a member");
    const { rows } = await pool.query<{ use_count: number }>(
      "select use_count from conversation_invite_links where code = $1",
      [code],
    );
    assert.equal(rows[0]?.use_count, 1);
  });

  test("moderator removal bans: invite link and /join are refused until an admin re-adds", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const [owner, member] = await Promise.all([makeUser("Владелец"), makeUser("Анна")]);
    const conv = await createGroup(app, owner, { memberIds: [member.id], isPublic: true });
    const link = await call(app, owner, "POST", C(conv.id, "/invite-links"), {});
    const code = link.json().link.code as string;

    const removed = await call(app, owner, "DELETE", C(conv.id, `/members/${member.id}`));
    assert.equal(removed.statusCode, 200, removed.body);
    const [ban] = await db
      .select({ bannedAt: conversationRestrictions.bannedAt })
      .from(conversationRestrictions)
      .where(
        and(
          eq(conversationRestrictions.conversationId, conv.id),
          eq(conversationRestrictions.userId, member.id),
        ),
      );
    assert.ok(ban?.bannedAt instanceof Date, "moderator removal stores bannedAt");

    const viaLink = await call(app, member, "POST", `/api/v1/invite-links/${code}/join`);
    assert.equal(viaLink.statusCode, 403);
    assert.equal(viaLink.json().error, "Доступ к группе ограничен администратором");
    const viaJoin = await call(app, member, "POST", C(conv.id, "/join"));
    assert.equal(viaJoin.statusCode, 403);

    const readded = await call(app, owner, "POST", C(conv.id, "/members"), {
      userIds: [member.id],
    });
    assert.equal(readded.statusCode, 200, readded.body);
    const left = await call(app, member, "DELETE", C(conv.id, `/members/${member.id}`));
    assert.equal(left.statusCode, 200, "self-leave never bans");

    const joinSystemPosts = async () =>
      (
        await db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conv.id),
              eq(messages.content, `${member.name} присоединился к группе`),
            ),
          )
      ).length;
    const rejoin = await call(app, member, "POST", C(conv.id, "/join"));
    assert.equal(rejoin.statusCode, 200, rejoin.body);
    assert.equal(await joinSystemPosts(), 1);
    const again = await call(app, member, "POST", C(conv.id, "/join"));
    assert.equal(again.statusCode, 200);
    assert.equal(await joinSystemPosts(), 1, "already-a-member join is idempotent");
  });

  test("forum /read clears every topic; topic read keeps others unread; plain chat counts exactly", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const [owner, member] = await Promise.all([makeUser("Владелец"), makeUser("Анна")]);
    const forum = await createGroup(app, owner, { memberIds: [member.id], topicsEnabled: true });
    const topicRes = await call(app, owner, "POST", C(forum.id, "/topics"), {
      title: "Релизы",
    });
    assert.equal(topicRes.statusCode, 201, topicRes.body);
    const releasesId = topicRes.json().topic.id as string;
    const { generalId } = await topicIdsOf(forum.id);
    await postAs(forum, owner, "общий 1", { topicId: generalId });
    await postAs(forum, owner, "общий 2", { topicId: generalId });
    await postAs(forum, owner, "релиз 1", { topicId: releasesId });
    await postAs(forum, member, "своё не считается", { topicId: releasesId });
    assert.equal(await unreadOf(forum.id, member.id), 3);

    const readGeneral = await call(app, member, "POST", C(forum.id, `/topics/${generalId}/read`));
    assert.equal(readGeneral.statusCode, 200);
    assert.equal(await unreadOf(forum.id, member.id), 1, "Релизы stays unread");
    const perTopic = new Map(
      (await loadTopicDtos(forum.id, member.id)).map((d) => [d.id, d.unreadCount]),
    );
    assert.deepEqual([perTopic.get(generalId), perTopic.get(releasesId)], [0, 1]);

    const readAll = await call(app, member, "POST", C(forum.id, "/read"));
    assert.equal(readAll.statusCode, 200);
    assert.equal(await unreadOf(forum.id, member.id), 0);
    const afterAll = await loadTopicDtos(forum.id, member.id);
    assert.deepEqual(
      afterAll.map((d) => d.unreadCount),
      afterAll.map(() => 0),
    );

    const plain = await createGroup(app, owner, { memberIds: [member.id] });
    await postAs(plain, owner, "раз");
    await postAs(plain, owner, "два");
    await postAs(plain, member, "моё");
    const [forumSummary, plainSummary] = await buildConversationSummariesBatch(
      [forum.id, plain.id],
      member.id,
    );
    assert.deepEqual([forumSummary?.unreadCount, plainSummary?.unreadCount], [0, 2]);
  });

  test("bots with canPost=false or in a closed topic never post (webhook reply and @helper_bot)", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const receiver = await startWebhookReceiver("ответ вебхука");
    t.after(() => receiver.close());
    await ensureBuiltInChatBots();
    const [helper] = await db.select().from(chatBots).where(eq(chatBots.username, "helper_bot"));
    const [owner, botUser] = await Promise.all([makeUser("Владелец"), makeUser("Хук")]);
    const [hook] = await db
      .insert(chatBots)
      .values({
        userId: botUser.id,
        username: `pg_hook_${uniq()}`,
        displayName: "Хук",
        kind: "webhook",
        webhookUrl: receiver.url,
        webhookSecret: "a".repeat(64),
      })
      .returning();
    const forum = await createGroup(app, owner, { topicsEnabled: true });
    const { generalId } = await topicIdsOf(forum.id);
    await attachBot(forum, helper!, { canPost: false, receiveAllMessages: false });
    await attachBot(forum, hook!, { canPost: false, receiveAllMessages: true });
    const loopback = { allowPrivateWebhookNetwork: true };

    const ping = await postAs(forum, owner, "/ping@helper_bot", { topicId: generalId });
    await dispatchAs(owner, forum, ping, loopback);
    assert.equal(receiver.deliveries.length, 1, "read-only bots still receive events");
    assert.equal((await botMessagesIn(forum.id, helper!.userId)).length, 0);
    assert.equal((await botMessagesIn(forum.id, botUser.id)).length, 0);

    await db
      .update(conversationBots)
      .set({ canPost: true })
      .where(eq(conversationBots.conversationId, forum.id));
    await setTopic(generalId, { isClosed: true });
    const closedPing = await postAs(forum, owner, "/ping@helper_bot", { topicId: generalId });
    await dispatchAs(owner, forum, closedPing, loopback);
    assert.equal((await botMessagesIn(forum.id, helper!.userId)).length, 0);
    assert.equal((await botMessagesIn(forum.id, botUser.id)).length, 0);

    await setTopic(generalId, { isClosed: false });
    const openPing = await postAs(forum, owner, "/ping@helper_bot", { topicId: generalId });
    await dispatchAs(owner, forum, openPing, loopback);
    assert.match((await botMessagesIn(forum.id, helper!.userId))[0]?.content ?? "", /pong/);
    assert.deepEqual(
      (await botMessagesIn(forum.id, botUser.id)).map((m) => m.content),
      ["ответ вебхука"],
    );
  });

  test("BackpressureError never trips the breaker; consecutive network errors disable the bot", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const [owner, botUser] = await Promise.all([makeUser("Владелец"), makeUser("Хук")]);
    const closedPort = await startWebhookReceiver("");
    const deadUrl = closedPort.url;
    await closedPort.close();
    const [bot] = await db
      .insert(chatBots)
      .values({
        userId: botUser.id,
        username: `pg_flaky_${uniq()}`,
        displayName: "Хук",
        kind: "webhook",
        webhookUrl: deadUrl,
        webhookSecret: "b".repeat(64),
      })
      .returning();
    const conv = await createGroup(app, owner, {});
    await attachBot(conv, bot!, { canPost: true, receiveAllMessages: true });
    resetBotWebhookFailures(bot!.id);
    const isEnabled = async () =>
      (await db.select().from(chatBots).where(eq(chatBots.id, bot!.id)))[0]?.isEnabled;

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hold = MAX_CONCURRENT_WEBHOOKS_PER_BOT + MAX_QUEUED_WEBHOOKS_PER_BOT;
    const held = Array.from({ length: hold }, () => withBotWebhookSlot(bot!.id, () => gate));
    for (let i = 0; i < WEBHOOK_FAILURES_BEFORE_DISABLE + 1; i += 1) {
      const msg = await postAs(conv, owner, `флуд ${i}`);
      const result = await dispatchAs(owner, conv, msg, { allowPrivateWebhookNetwork: true });
      assert.deepEqual(result.failed, [], "queue overflow is load shedding, not a failure");
    }
    release();
    await Promise.all(held);
    assert.equal(await isEnabled(), true);

    for (let i = 0; i < WEBHOOK_FAILURES_BEFORE_DISABLE; i += 1) {
      const msg = await postAs(conv, owner, `сбой ${i}`);
      const result = await dispatchAs(owner, conv, msg, { allowPrivateWebhookNetwork: true });
      assert.equal(result.failed.length, 1);
    }
    assert.equal(await isEnabled(), false, "5 real delivery errors disable the bot");
    resetBotWebhookFailures(bot!.id);
  });

  test("deleteTopicSafely closes, cancels scheduled posts and leaves zero orphaned messages", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const owner = await makeUser("Владелец");
    const forum = await createGroup(app, owner, { topicsEnabled: true });
    const created = await call(app, owner, "POST", C(forum.id, "/topics"), {
      title: "Временная",
    });
    const topicId = created.json().topic.id as string;
    const root = await postAs(forum, owner, "корень", { topicId });
    const reply = await postAs(forum, owner, "ответ в треде", { topicId, threadRootId: root.id });
    const older = await postAs(forum, owner, "второе", {
      topicId,
      createdAt: new Date(Date.now() - 2 * HOUR_MS + 1000),
    });
    await setTopic(topicId, { messageCount: 2, lastMessageId: root.id });
    await softDeleteMessages({
      conversationId: forum.id,
      messageIds: [root.id],
      deletedById: owner.id,
    });
    const [afterOne] = await loadTopicDtos(forum.id, owner.id, topicId);
    assert.deepEqual([afterOne?.messageCount, afterOne?.lastMessage?.id], [1, older.id]);

    await db.insert(scheduledMessages).values({
      conversationId: forum.id,
      senderId: owner.id,
      senderName: owner.name,
      content: "позже",
      topicId,
      scheduledFor: new Date(Date.now() + HOUR_MS),
    });
    const result = await deleteTopicSafely(forum.id, topicId, owner.id);
    assert.deepEqual(result, { deletedMessages: 2, cancelledScheduled: 1 });
    const orphans = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.topicId, topicId));
    assert.equal(orphans.length, 0);
    const alive = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(inArray(messages.id, [root.id, reply.id, older.id]), isNull(messages.deletedAt)));
    assert.equal(alive.length, 0, "every topic message is soft-deleted");
    const [sched] = await db
      .select({ status: scheduledMessages.status })
      .from(scheduledMessages)
      .where(eq(scheduledMessages.conversationId, forum.id));
    assert.equal(sched?.status, "cancelled");
    const [gone] = await db
      .select()
      .from(conversationTopics)
      .where(eq(conversationTopics.id, topicId));
    assert.equal(gone, undefined);
  });

  test("webhook secrets: auto-generated once, signed with X-LSM-Bot-Timestamp, rotation re-keys", async (t) => {
    const app = await buildApp();
    t.after(() => app.close());
    const receiver = await startWebhookReceiver("");
    t.after(() => receiver.close());
    const owner = await makeUser("Владелец");
    const createdRes = await call(app, owner, "POST", "/api/v1/bots", {
      username: `pg_sig_${uniq()}`,
      displayName: "Подписант",
      webhookUrl: "https://93.184.216.34/hook",
    });
    assert.equal(createdRes.statusCode, 201, createdRes.body);
    const { bot, webhookSecret } = createdRes.json() as {
      bot: { id: string; userId: string };
      webhookSecret: string;
    };
    createdUserIds.add(bot.userId);
    assert.match(webhookSecret, /^[0-9a-f]{64}$/);
    const listed = await call(app, owner, "GET", "/api/v1/bots");
    assert.ok(!listed.body.includes(webhookSecret), "the secret is never listed again");

    await db.update(chatBots).set({ webhookUrl: receiver.url }).where(eq(chatBots.id, bot.id));
    const conv = await createGroup(app, owner, {});
    await attachBot(conv, bot, { canPost: true, receiveAllMessages: true });
    const first = await postAs(conv, owner, "подпиши меня");
    await dispatchAs(owner, conv, first, { allowPrivateWebhookNetwork: true });
    assert.equal(receiver.verify(0, webhookSecret), true);

    const rotated = await call(app, owner, "POST", `/api/v1/bots/${bot.id}/rotate-webhook-secret`);
    assert.equal(rotated.statusCode, 200, rotated.body);
    const nextSecret = rotated.json().webhookSecret as string;
    assert.match(nextSecret, /^[0-9a-f]{64}$/);
    assert.notEqual(nextSecret, webhookSecret);
    const second = await postAs(conv, owner, "и меня");
    await dispatchAs(owner, conv, second, { allowPrivateWebhookNetwork: true });
    assert.deepEqual(
      [receiver.verify(1, nextSecret), receiver.verify(1, webhookSecret)],
      [true, false],
    );
  });
}

if (pgUnavailable) {
  console.warn(
    `[chat-telegram-pg] PostgreSQL unreachable (${pgUnavailable}); suite not registered.`,
  );
} else {
  registerPgSuite();
}
