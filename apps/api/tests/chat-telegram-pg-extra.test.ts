/**
 * Real PostgreSQL integration tests for Iteration 4 backend hardening:
 * topics-enable unread preservation, atomic topic counters, mid-flight bot auth races,
 * confusable impersonation, Plushkin gating & topic-scoped context, encrypted webhook secrets,
 * ban management API, and revoked-invite join-request rejection.
 */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, beforeEach } from "node:test";
import { BOT_SIGNATURE_HEADER, BOT_TIMESTAMP_HEADER } from "@lsm/shared";
import { and, eq, inArray } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { db, pool } from "../src/db/index.js";
import {
  conversationMembers,
  conversationRestrictions,
  conversations,
  messages,
  users,
} from "../src/db/schema.js";
import { chatBots, conversationBots } from "../src/db/schema-chat-telegram.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerChatBanRoutes } from "../src/routes/chat-bans.js";
import { registerChatBotRoutes } from "../src/routes/chat-bots.js";
import { registerChatInviteRoutes } from "../src/routes/chat-invites.js";
import { registerChatTopicsRoutes } from "../src/routes/chat-topics.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";
import { registerMessengerRoutes } from "../src/routes/messenger.js";
import { registerPlushkinChatRoutes } from "../src/routes/plushkin-chat.js";
import { loadRecentMessagesForPlushkin } from "../src/routes/plushkin-chat-extras.js";
import {
  signConnectorToken,
  signUserToken,
  stopAuthCacheCleanup,
  type UserTokenPayload,
} from "../src/services/auth.js";
import {
  dispatchConnectedChatBots,
  ensureBuiltInChatBots,
} from "../src/services/chat-bot-dispatch.js";
import {
  canPlushkinReplyInConversation,
  invalidateBotFreeConversationCache,
  isReservedBotUsername,
  normalizeIdentitySkeleton,
} from "../src/services/chat-bot-registry.js";
import { resolveBotWebhookSigningKey } from "../src/services/chat-bot-webhook.js";
import { loadTopicDtos, touchTopicLastMessage } from "../src/services/chat-topics.js";
import { softDeleteMessages } from "../src/services/conversation-messages.js";
import { buildConversationSummariesBatch } from "../src/services/conversation-summary.js";
import { chatRateLimits } from "../src/services/rate-limit.js";
import { postSystemMessage } from "../src/services/system-message.js";

type Conversation = typeof conversations.$inferSelect;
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
const C = (id: string, rest = "") => `/api/v1/conversations/${id}${rest}`;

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
    .values({ email: `pgx-${uniq()}@test.lsm.local`, displayName: name, role })
    .returning({ id: users.id });
  createdUserIds.add(row!.id);
  const token = await signUserToken({ id: row!.id, role, displayName: name });
  const auth: UserTokenPayload = { kind: "user", sub: row!.id, role, displayName: name };
  return { id: row!.id, name, auth, headers: { authorization: `Bearer ${token}` } };
}

const req = (
  app: FastifyInstance,
  user: TestUser,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: Record<string, unknown>,
) => app.inject({ method, url, headers: user.headers, ...(payload ? { payload } : {}) });

const postMsg = (
  app: FastifyInstance,
  u: TestUser,
  id: string,
  content: string,
  topicId?: string,
) => req(app, u, "POST", C(id, "/messages"), { content, ...(topicId ? { topicId } : {}) });

const attachBotReq = (
  app: FastifyInstance,
  u: TestUser,
  id: string,
  botId: string,
  opts: { canPost?: boolean; receiveAllMessages?: boolean } = {},
) => req(app, u, "POST", C(id, "/bots"), { botId, ...opts });

const findBot = async (username: string) =>
  (await db.select().from(chatBots).where(eq(chatBots.username, username)).limit(1))[0];

async function buildApp(t: { after: (fn: () => Promise<void>) => void }): Promise<FastifyInstance> {
  const app = Fastify();
  registerApiErrorHandler(app);
  for (const reg of [
    registerMessengerRoutes,
    registerConversationRoutes,
    registerChatTopicsRoutes,
    registerChatInviteRoutes,
    registerChatBanRoutes,
    registerChatBotRoutes,
    registerPlushkinChatRoutes,
  ])
    await reg(app);
  t.after(() => app.close());
  return app;
}

async function createGroup(
  app: FastifyInstance,
  owner: TestUser,
  body: { memberIds?: string[]; topicsEnabled?: boolean },
): Promise<Conversation> {
  const res = await req(app, owner, "POST", "/api/v1/conversations/groups", {
    title: `PGX ${uniq()}`,
    memberIds: [],
    ...body,
  });
  assert.equal(res.statusCode, 201, res.body);
  const id = res.json().conversation.id as string;
  createdConversationIds.add(id);
  const past = new Date(Date.now() - 2 * HOUR_MS);
  await db
    .update(conversationMembers)
    .set({ joinedAt: past, lastReadAt: past })
    .where(eq(conversationMembers.conversationId, id));
  return (await db.select().from(conversations).where(eq(conversations.id, id)))[0]!;
}

async function insertText(
  conv: Conversation,
  sender: TestUser,
  content: string,
  extra?: { topicId?: string | null; createdAt?: Date },
) {
  const [row] = await db
    .insert(messages)
    .values({
      conversationId: conv.id,
      senderId: sender.id,
      senderName: sender.name,
      senderRole: "employee",
      type: "text",
      content,
      ...(extra?.topicId !== undefined ? { topicId: extra.topicId } : {}),
      ...(extra?.createdAt ? { createdAt: extra.createdAt } : {}),
    })
    .returning();
  return row!;
}

async function startGatedWebhook(
  replyText: string,
  t: { after: (fn: () => Promise<void>) => void },
) {
  const received: Array<{ raw: string; headers: IncomingHttpHeaders }> = [];
  let releaseGate: (() => void) | null = null;
  let onEntered: (() => void) | null = null;
  let holdNext = false;
  const server = createServer((httpReq, res) => {
    const chunks: Buffer[] = [];
    httpReq.on("data", (c: Buffer) => chunks.push(c));
    httpReq.on("end", () => {
      received.push({ raw: Buffer.concat(chunks).toString("utf8"), headers: httpReq.headers });
      const finish = () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ reply: replyText }));
      };
      if (holdNext) {
        holdNext = false;
        releaseGate = finish;
        onEntered?.();
      } else finish();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    armGate: () =>
      new Promise<void>((resolve) => {
        holdNext = true;
        onEntered = resolve;
      }),
    release: () => {
      releaseGate?.();
      releaseGate = null;
    },
    verifyHmac: (idx: number, secret: string) => {
      const hit = received[idx]!;
      const ts = String(hit.headers[BOT_TIMESTAMP_HEADER.toLowerCase()] ?? "");
      const expected = `sha256=${createHmac("sha256", secret).update(`${ts}.${hit.raw}`).digest("hex")}`;
      return hit.headers[BOT_SIGNATURE_HEADER.toLowerCase()] === expected;
    },
  };
}

function registerPgExtraSuite(): void {
  test("1. enabling topics preserves read history as 0 unread and counts only newer posts", async (t) => {
    const app = await buildApp(t);
    const [owner, reader] = await Promise.all([makeUser("Владелец"), makeUser("Читатель")]);
    const group = await createGroup(app, owner, { memberIds: [reader.id], topicsEnabled: false });
    assert.equal((await postMsg(app, owner, group.id, "старое 1")).statusCode, 201);
    assert.equal((await postMsg(app, owner, group.id, "старое 2")).statusCode, 201);
    await db
      .update(conversationMembers)
      .set({ lastReadAt: new Date(Date.now() + 5_000) })
      .where(
        and(
          eq(conversationMembers.conversationId, group.id),
          eq(conversationMembers.userId, reader.id),
        ),
      );
    assert.equal((await buildConversationSummariesBatch([group.id], reader.id))[0]?.unreadCount, 0);

    assert.equal(
      (await req(app, owner, "PATCH", C(group.id), { topicsEnabled: true })).statusCode,
      200,
    );
    assert.equal((await buildConversationSummariesBatch([group.id], reader.id))[0]?.unreadCount, 0);
    const general = (await loadTopicDtos(group.id, reader.id)).find((tp) => tp.isGeneral);
    assert.ok(general);
    assert.equal(general.unreadCount, 0);

    await insertText(group, owner, "новое после включения тем", {
      topicId: general.id,
      createdAt: new Date(Date.now() + 15_000),
    });
    assert.equal((await buildConversationSummariesBatch([group.id], reader.id))[0]?.unreadCount, 1);
    assert.equal((await loadTopicDtos(group.id, reader.id, general.id))[0]?.unreadCount, 1);
  });

  test("2. atomic send + touchTopicLastMessage, tx rollback, system topic & soft-delete", async (t) => {
    const app = await buildApp(t);
    const owner = await makeUser("Владелец");
    const forum = await createGroup(app, owner, { topicsEnabled: true });
    const topicId = (
      await req(app, owner, "POST", C(forum.id, "/topics"), { title: "Релиз" })
    ).json().topic.id as string;
    const firstId = (await postMsg(app, owner, forum.id, "первое", topicId)).json().message
      .id as string;
    const secondId = (await postMsg(app, owner, forum.id, "второе", topicId)).json().message
      .id as string;

    const [before] = await loadTopicDtos(forum.id, owner.id, topicId);
    assert.deepEqual(
      [before?.messageCount, before?.lastMessage?.id, before?.lastMessage?.senderRole],
      [2, secondId, "employee"],
    );

    await assert.rejects(
      db.transaction(async (tx) => {
        const [tmp] = await tx
          .insert(messages)
          .values({
            conversationId: forum.id,
            senderId: owner.id,
            senderName: owner.name,
            senderRole: "employee",
            type: "text",
            content: "откат",
            topicId,
          })
          .returning();
        await touchTopicLastMessage(topicId, tmp!.createdAt, tmp!.id, tx);
        throw new Error("simulated-tx-failure");
      }),
      /simulated-tx-failure/,
    );
    const [afterRollback] = await loadTopicDtos(forum.id, owner.id, topicId);
    assert.deepEqual([afterRollback?.messageCount, afterRollback?.lastMessage?.id], [2, secondId]);

    await softDeleteMessages({
      conversationId: forum.id,
      messageIds: [secondId],
      deletedById: owner.id,
    });
    const [afterDel] = await loadTopicDtos(forum.id, owner.id, topicId);
    assert.deepEqual([afterDel?.messageCount, afterDel?.lastMessage?.id], [1, firstId]);

    const sys = await postSystemMessage(forum.id, "системное событие", { emitSocket: false });
    const general = (await loadTopicDtos(forum.id, owner.id)).find((tp) => tp.isGeneral);
    assert.deepEqual([sys.topicId, general?.lastMessage?.id], [general?.id, sys.id]);
  });

  test("3. mid-flight detach/canPost/disable block reply; slash targeting isolates bots", async (t) => {
    const app = await buildApp(t);
    const receiver = await startGatedWebhook("не должно появиться", t);
    await ensureBuiltInChatBots();
    const owner = await makeUser("Владелец");
    const group = await createGroup(app, owner, {});
    const created = await req(app, owner, "POST", "/api/v1/bots", {
      username: `pgx_race_${uniq()}`,
      displayName: "Гонщик",
      webhookUrl: "https://93.184.216.34/hook",
      commands: [{ command: "/weather", description: "Погода" }],
    });
    assert.equal(created.statusCode, 201, created.body);
    const bot = created.json().bot as { id: string; userId: string };
    createdUserIds.add(bot.userId);
    await db.update(chatBots).set({ webhookUrl: receiver.url }).where(eq(chatBots.id, bot.id));
    await attachBotReq(app, owner, group.id, bot.id, { receiveAllMessages: true, canPost: true });

    const linkWhere = and(
      eq(conversationBots.conversationId, group.id),
      eq(conversationBots.botId, bot.id),
    );
    const runMidFlight = async (label: string, mutate: () => Promise<unknown>) => {
      const entered = receiver.armGate();
      const pending = dispatchConnectedChatBots({
        auth: owner.auth,
        conversation: group,
        message: await insertText(group, owner, label),
        allowPrivateWebhookNetwork: true,
      });
      await entered;
      await mutate();
      receiver.release();
      await pending;
    };

    await runMidFlight("race-canpost", () =>
      db.update(conversationBots).set({ canPost: false }).where(linkWhere),
    );
    await db.update(conversationBots).set({ canPost: true }).where(linkWhere);
    await runMidFlight("race-disable", () =>
      db.update(chatBots).set({ isEnabled: false }).where(eq(chatBots.id, bot.id)),
    );
    await db.update(chatBots).set({ isEnabled: true }).where(eq(chatBots.id, bot.id));
    await runMidFlight("race-detach", () => db.delete(conversationBots).where(linkWhere));

    const replies = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.conversationId, group.id), eq(messages.senderId, bot.userId)));
    assert.equal(replies.length, 0);

    const hitsBefore = receiver.received.length;
    const helper = await findBot("helper_bot");
    assert.ok(helper);
    for (const botId of [bot.id, helper.id])
      await attachBotReq(app, owner, group.id, botId, { receiveAllMessages: false, canPost: true });
    const res = await dispatchConnectedChatBots({
      auth: owner.auth,
      conversation: group,
      message: await insertText(group, owner, "/ping"),
      allowPrivateWebhookNetwork: true,
    });
    assert.deepEqual(res.dispatched, ["helper_bot"]);
    assert.equal(receiver.received.length, hitsBefore);
  });

  test("4. confusable/zero-width/helper/employee displayNames blocked; lsmith_bot allowed", async (t) => {
    const app = await buildApp(t);
    const owner = await makeUser("Иван Петров");
    assert.equal(
      normalizeIdentitySkeleton("П\u200Bомощник"),
      normalizeIdentitySkeleton("помощник"),
    );
    assert.deepEqual(
      ["lsmith_bot", "systemd_bot", "lsm_comms", "admin_bot", "p1ushkin_x"].map(
        isReservedBotUsername,
      ),
      [false, false, true, true, true],
    );
    for (const bad of ["П\u200Bлюшкин", "Помощник", "Пoмощник", "P1ushkin", "@dmin"]) {
      const r = await req(app, owner, "POST", "/api/v1/bots", {
        username: `ok_${uniq()}`,
        displayName: bad,
      });
      assert.equal(r.statusCode, 400, `expected 400 for "${bad}"`);
    }
    const dup = await req(app, owner, "POST", "/api/v1/bots", {
      username: `ok_${uniq()}`,
      displayName: "  иван петров  ",
    });
    assert.equal(dup.statusCode, 409);

    const allowed = await req(app, owner, "POST", "/api/v1/bots", {
      username: (await findBot("lsmith_bot")) ? `lsmith_bot_${uniq()}` : "lsmith_bot",
      displayName: "Кузнец Бот",
    });
    assert.equal(allowed.statusCode, 201, allowed.body);
    createdUserIds.add(allowed.json().bot.userId as string);
  });

  test("5. Plushkin respects detach ban, canPost=false, closed topic & topic-scoped context", async (t) => {
    const app = await buildApp(t);
    await ensureBuiltInChatBots();
    const plushkin = await findBot("plushkin");
    assert.ok(plushkin);
    const owner = await makeUser("Владелец");
    const forum = await createGroup(app, owner, { topicsEnabled: true });
    assert.equal(await canPlushkinReplyInConversation(forum.id), true);

    await attachBotReq(app, owner, forum.id, plushkin.id, { canPost: false });
    assert.equal(await canPlushkinReplyInConversation(forum.id), false);

    const connToken = await signConnectorToken({
      sessionId: `chat-mention:test-${uniq()}`,
      agentId: plushkin.id,
      agentName: "Плюшкин",
      conversationId: forum.id,
      capabilities: ["chat_write"],
      scope: "chat_mention",
    });
    const sendReply = (topicId?: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/connector/chat-mention/reply",
        headers: { authorization: `Bearer ${connToken}` },
        payload: {
          conversationId: forum.id,
          requestId: `req-${uniq()}`,
          content: "ответ",
          ...(topicId ? { topicId } : {}),
        },
      });
    assert.equal((await sendReply()).json().skipped, true);

    await req(app, owner, "DELETE", C(forum.id, `/bots/${plushkin.id}`));
    assert.equal(await canPlushkinReplyInConversation(forum.id), false);
    const [banRow] = await db
      .select({ bannedAt: conversationRestrictions.bannedAt })
      .from(conversationRestrictions)
      .where(
        and(
          eq(conversationRestrictions.conversationId, forum.id),
          eq(conversationRestrictions.userId, plushkin.userId),
        ),
      );
    assert.ok(banRow?.bannedAt);
    assert.deepEqual((await req(app, owner, "GET", C(forum.id, "/bans"))).json().bans, []);

    await attachBotReq(app, owner, forum.id, plushkin.id, { canPost: true });
    assert.equal(await canPlushkinReplyInConversation(forum.id), true);

    const tA = (await req(app, owner, "POST", C(forum.id, "/topics"), { title: "Тема A" })).json()
      .topic.id as string;
    const tB = (await req(app, owner, "POST", C(forum.id, "/topics"), { title: "Тема B" })).json()
      .topic.id as string;
    await req(app, owner, "PATCH", C(forum.id, `/topics/${tB}`), { isClosed: true });
    assert.equal((await sendReply(tB)).json().skipped, true);

    await postMsg(app, owner, forum.id, "контекст A", tA);
    await postMsg(app, owner, forum.id, "контекст B", tB);
    await postMsg(app, owner, forum.id, "контекст Общий");
    assert.deepEqual(
      (await loadRecentMessagesForPlushkin(forum, tA)).map((m) => m.content),
      ["контекст A"],
    );
  });

  test("6. webhookSecret encrypted as enc:v1: at rest & webhookUrl change revokes read-all", async (t) => {
    const app = await buildApp(t);
    const receiver = await startGatedWebhook("", t);
    const owner = await makeUser("Владелец");
    const created = await req(app, owner, "POST", "/api/v1/bots", {
      username: `pgx_enc_${uniq()}`,
      displayName: "Шифратор",
      webhookUrl: "https://93.184.216.34/hook1",
    });
    assert.equal(created.statusCode, 201, created.body);
    const { bot, webhookSecret } = created.json() as {
      bot: { id: string; userId: string };
      webhookSecret: string;
    };
    createdUserIds.add(bot.userId);

    const [stored] = await db.select().from(chatBots).where(eq(chatBots.id, bot.id));
    assert.ok(stored?.webhookSecret);
    assert.ok(stored.webhookSecret.startsWith("enc:v1:"));
    assert.ok(!stored.webhookSecret.includes(webhookSecret));
    assert.equal(resolveBotWebhookSigningKey(stored), webhookSecret);

    await db.update(chatBots).set({ webhookUrl: receiver.url }).where(eq(chatBots.id, bot.id));
    const group = await createGroup(app, owner, {});
    const attached = await attachBotReq(app, owner, group.id, bot.id, {
      receiveAllMessages: true,
      canPost: true,
    });
    assert.equal(attached.json().bot.hasWebhook, true);

    await dispatchConnectedChatBots({
      auth: owner.auth,
      conversation: group,
      message: await insertText(group, owner, "проверь подпись"),
      allowPrivateWebhookNetwork: true,
    });
    assert.equal(receiver.verifyHmac(0, webhookSecret), true);

    const patched = await req(app, owner, "PATCH", `/api/v1/bots/${bot.id}`, {
      webhookUrl: "https://93.184.216.34/hook2",
    });
    assert.equal(patched.statusCode, 200, patched.body);
    const [linkAfter] = await db
      .select({ receiveAllMessages: conversationBots.receiveAllMessages })
      .from(conversationBots)
      .where(
        and(eq(conversationBots.conversationId, group.id), eq(conversationBots.botId, bot.id)),
      );
    assert.equal(linkAfter?.receiveAllMessages, false);
    const notices = await db
      .select({ content: messages.content })
      .from(messages)
      .where(and(eq(messages.conversationId, group.id), eq(messages.type, "system")));
    assert.ok(notices.some((n) => n.content.includes("режим чтения всех сообщений отключён")));
  });

  test("7. GET/DELETE /bans unbans without re-adding & revoked invite blocks approval", async (t) => {
    const app = await buildApp(t);
    const [owner, member, applicant] = await Promise.all([
      makeUser("Владелец"),
      makeUser("Участник"),
      makeUser("Кандидат"),
    ]);
    const group = await createGroup(app, owner, { memberIds: [member.id] });
    const openCode = (await req(app, owner, "POST", C(group.id, "/invite-links"), {})).json().link
      .code as string;

    assert.equal((await req(app, member, "GET", C(group.id, "/bans"))).statusCode, 403);
    assert.equal(
      (await req(app, owner, "DELETE", C(group.id, `/members/${member.id}`))).statusCode,
      200,
    );
    assert.equal(
      (await req(app, member, "POST", `/api/v1/invite-links/${openCode}/join`)).statusCode,
      403,
    );
    const bans = (await req(app, owner, "GET", C(group.id, "/bans"))).json().bans as Array<{
      userId: string;
      bannedById: string | null;
    }>;
    assert.deepEqual(
      bans.map((b) => [b.userId, b.bannedById]),
      [[member.id, owner.id]],
    );

    assert.equal(
      (await req(app, owner, "DELETE", C(group.id, `/bans/${member.id}`))).statusCode,
      200,
    );
    assert.deepEqual((await req(app, owner, "GET", C(group.id, "/bans"))).json().bans, []);
    const [stillOut] = await db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, group.id),
          eq(conversationMembers.userId, member.id),
        ),
      );
    assert.equal(stillOut, undefined, "unban must not re-add the user");

    const rejoined = await req(app, member, "POST", `/api/v1/invite-links/${openCode}/join`);
    assert.deepEqual([rejoined.statusCode, rejoined.json().status], [200, "joined"]);

    const approvalLink = (
      await req(app, owner, "POST", C(group.id, "/invite-links"), { requiresApproval: true })
    ).json().link as { id: string; code: string };
    const requestId = (
      await req(app, applicant, "POST", `/api/v1/invite-links/${approvalLink.code}/join`)
    ).json().request.id as string;
    await req(app, owner, "DELETE", C(group.id, `/invite-links/${approvalLink.id}`));
    const dead = await req(app, owner, "POST", C(group.id, `/join-requests/${requestId}/resolve`), {
      decision: "approve",
    });
    assert.equal(dead.statusCode, 410);
  });
}

if (pgUnavailable) {
  console.warn(
    `[chat-telegram-pg-extra] PostgreSQL unreachable (${pgUnavailable}); suite not registered.`,
  );
} else {
  registerPgExtraSuite();
}
