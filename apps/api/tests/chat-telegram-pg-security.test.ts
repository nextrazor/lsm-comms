/**
 * Real PostgreSQL integration tests for Iteration 5 backend security & correctness:
 * group video chat authz + guest summary omission, closed-topic edit/pin enforcement,
 * homoglyph & compound reserved bot display names, Plushkin ownership guards,
 * scheduled-message topic scoping, queued webhook detach skip + command-change broadcast,
 * and ban-management RBAC ("manage" only).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, beforeEach } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { db, pool } from "../src/db/index.js";
import {
  callSessions,
  conversationMembers,
  conversations,
  conversationTopics,
  messages,
  scheduledMessages,
  users,
} from "../src/db/schema.js";
import { chatBots } from "../src/db/schema-chat-telegram.js";
import { registerApiErrorHandler } from "../src/index.js";
import { attachSocketServer, stopSocketTimers } from "../src/realtime/socket.js";
import { registerCallRoutes, stopCallTimers } from "../src/routes/calls.js";
import { registerChatBanRoutes } from "../src/routes/chat-bans.js";
import { registerChatBotRoutes } from "../src/routes/chat-bots.js";
import { registerChatTopicsRoutes } from "../src/routes/chat-topics.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";
import { registerGroupVideoChatRoutes } from "../src/routes/group-video-chat.js";
import { registerMessengerRoutes } from "../src/routes/messenger.js";
import { registerPlushkinChatRoutes } from "../src/routes/plushkin-chat.js";
import {
  signUserToken,
  stopAuthCacheCleanup,
  type UserTokenPayload,
} from "../src/services/auth.js";
import { dispatchConnectedChatBots } from "../src/services/chat-bot-dispatch.js";
import {
  invalidateBotFreeConversationCache,
  isHumanDisplayNameTaken,
} from "../src/services/chat-bot-registry.js";
import {
  MAX_CONCURRENT_WEBHOOKS_PER_BOT,
  withBotWebhookSlot,
} from "../src/services/chat-bot-webhook.js";
import { buildConversationSummariesBatch } from "../src/services/conversation-summary.js";
import { clearRecentVideoChatParticipant } from "../src/services/group-video-chat.js";
import { applyVersionedReplyUpdate } from "../src/services/plushkin-bot.js";
import { chatRateLimits } from "../src/services/rate-limit.js";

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
const createdCallIds = new Set<string>();
const HOUR_MS = 3_600_000;
const uniq = () => randomUUID().slice(0, 8);
const C = (id: string, rest = "") => `/api/v1/conversations/${id}${rest}`;

after(async () => {
  try {
    if (createdCallIds.size > 0) {
      for (const cid of createdCallIds) clearRecentVideoChatParticipant(cid);
      await db.delete(callSessions).where(inArray(callSessions.id, [...createdCallIds]));
    }
    if (createdConversationIds.size > 0)
      await db.delete(conversations).where(inArray(conversations.id, [...createdConversationIds]));
    if (createdUserIds.size > 0)
      await db.delete(users).where(inArray(users.id, [...createdUserIds]));
  } finally {
    stopCallTimers();
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

beforeEach(() => {
  for (const limiter of Object.values(chatRateLimits)) limiter.reset();
  invalidateBotFreeConversationCache();
});

async function makeUser(
  name: string,
  role: "employee" | "admin" | "guest" = "employee",
): Promise<TestUser> {
  const [row] = await db
    .insert(users)
    .values({ email: `pgsec-${uniq()}@test.lsm.local`, displayName: name, role })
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

const statusOf = async (
  app: FastifyInstance,
  user: TestUser,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: Record<string, unknown>,
) => (await req(app, user, method, url, payload)).statusCode;

const patchMember = (
  conversationId: string,
  userId: string,
  patch: Partial<typeof conversationMembers.$inferInsert>,
) =>
  db
    .update(conversationMembers)
    .set(patch)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    );

async function buildApp(t: { after: (fn: () => Promise<void>) => void }): Promise<FastifyInstance> {
  const app = Fastify();
  registerApiErrorHandler(app);
  for (const reg of [
    registerMessengerRoutes,
    registerConversationRoutes,
    registerChatTopicsRoutes,
    registerChatBanRoutes,
    registerChatBotRoutes,
    registerCallRoutes,
    registerGroupVideoChatRoutes,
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
    title: `PGSEC ${uniq()}`,
    memberIds: [],
    ...body,
  });
  assert.equal(res.statusCode, 201, res.body);
  const id = res.json().conversation.id as string;
  createdConversationIds.add(id);
  return (await db.select().from(conversations).where(eq(conversations.id, id)))[0]!;
}

async function startCounterWebhook(t: { after: (fn: () => Promise<void>) => void }) {
  let hits = 0;
  const server = createServer((httpReq, res) => {
    httpReq.resume();
    httpReq.on("end", () => {
      hits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ reply: "ok" }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/hook`, hits: () => hits };
}

function registerSecuritySuite(): void {
  test("1. group video chat: /rejoin, /accept, /invite enforce authz; guest summary omits activeVideoChat", async (t) => {
    const app = await buildApp(t);
    const [owner, muted, guest, outsider] = await Promise.all([
      makeUser("Владелец"),
      makeUser("Заглушенный"),
      makeUser("Гость", "guest"),
      makeUser("Коллега"),
    ]);
    const group = await createGroup(app, owner, { memberIds: [muted.id] });
    await db
      .update(conversations)
      .set({ isExternalAllowed: true })
      .where(eq(conversations.id, group.id));
    await db
      .insert(conversationMembers)
      .values({ conversationId: group.id, userId: guest.id, role: "member" });
    await patchMember(group.id, muted.id, { chatMutedUntil: new Date(Date.now() + HOUR_MS) });

    assert.equal(await statusOf(app, muted, "POST", C(group.id, "/call"), {}), 403);

    const started = await req(app, owner, "POST", C(group.id, "/video-chat/start"), {
      withVideo: false,
      notifyMembers: false,
    });
    assert.equal(started.statusCode, 201, started.body);
    const callId = started.json().videoChat.callSessionId as string;
    createdCallIds.add(callId);

    for (const user of [guest, muted]) {
      assert.equal(await statusOf(app, user, "POST", `/api/v1/calls/${callId}/rejoin`, {}), 403);
      assert.equal(await statusOf(app, user, "POST", `/api/v1/calls/${callId}/accept`, {}), 403);
    }
    const invite = await req(app, owner, "POST", `/api/v1/calls/${callId}/invite`, {
      userIds: [outsider.id],
      withVideo: false,
    });
    assert.equal(invite.statusCode, 400);

    const [[ownerSummary], [guestSummary]] = await Promise.all([
      buildConversationSummariesBatch([group.id], owner.id),
      buildConversationSummariesBatch([group.id], guest.id),
    ]);
    assert.equal(ownerSummary?.activeVideoChat?.callSessionId, callId);
    assert.equal(guestSummary?.activeVideoChat, null);
  });

  test("2. closed topic rejects member PATCH /messages/:id and POST /pin (forAll) but allows moderator", async (t) => {
    const app = await buildApp(t);
    const [owner, mod, member] = await Promise.all([
      makeUser("Владелец"),
      makeUser("Модератор"),
      makeUser("Участник"),
    ]);
    const forum = await createGroup(app, owner, {
      memberIds: [mod.id, member.id],
      topicsEnabled: true,
    });
    await patchMember(forum.id, mod.id, { role: "moderator" });
    const topicId = (
      await req(app, owner, "POST", C(forum.id, "/topics"), { title: "Закрываемая" })
    ).json().topic.id as string;
    const mMember = (
      await req(app, member, "POST", C(forum.id, "/messages"), { content: "до закрытия", topicId })
    ).json().message.id as string;
    const mMod = (
      await req(app, mod, "POST", C(forum.id, "/messages"), { content: "мод пост", topicId })
    ).json().message.id as string;

    assert.equal(
      await statusOf(app, owner, "PATCH", C(forum.id, `/topics/${topicId}`), { isClosed: true }),
      200,
    );
    assert.equal(
      await statusOf(app, member, "PATCH", C(forum.id, `/messages/${mMember}`), {
        content: "правка в закрытой",
      }),
      403,
    );
    assert.equal(
      await statusOf(app, member, "POST", C(forum.id, `/messages/${mMember}/pin`), {
        scope: "all",
        pinned: true,
      }),
      403,
    );
    assert.equal(
      await statusOf(app, member, "POST", C(forum.id, `/messages/${mMember}/pin`), {
        scope: "self",
        pinned: true,
      }),
      200,
    );
    assert.equal(
      await statusOf(app, mod, "PATCH", C(forum.id, `/messages/${mMod}`), {
        content: "правка модератора",
      }),
      200,
    );
    assert.equal(
      await statusOf(app, mod, "POST", C(forum.id, `/messages/${mMember}/pin`), {
        scope: "all",
        pinned: true,
      }),
      200,
    );
  });

  test("3. homoglyph employee impersonation and compound reserved bot names rejected; Deploy Bot allowed", async (t) => {
    const app = await buildApp(t);
    const owner = await makeUser("Иван Петров");

    for (const impersonation of ["Ивaн Петров", "Иван   Петров"]) {
      const r = await req(app, owner, "POST", "/api/v1/bots", {
        username: `hom_${uniq()}`,
        displayName: impersonation,
      });
      assert.equal(r.statusCode, 409, `expected 409 for "${impersonation}"`);
    }
    const zwRes = await req(app, owner, "POST", "/api/v1/bots", {
      username: `zw_${uniq()}`,
      displayName: "Иван П\u200Bетров",
    });
    assert.equal(zwRes.statusCode, 400);
    assert.equal(await isHumanDisplayNameTaken("Иван П\u200Bетров"), true);
    const reserved = await req(app, owner, "POST", "/api/v1/bots", {
      username: `res_${uniq()}`,
      displayName: "Официальный Плюшкин",
    });
    assert.equal(reserved.statusCode, 400);

    const ok = await req(app, owner, "POST", "/api/v1/bots", {
      username: `dep_${uniq()}`,
      displayName: "Deploy Bot",
    });
    assert.equal(ok.statusCode, 201, ok.body);
    createdUserIds.add(ok.json().bot.userId as string);
  });

  test("4. ai-regenerate, ai-feedback, ai-version, ai-edit-resend reject Bot API messages", async (t) => {
    const app = await buildApp(t);
    const [owner, guest] = await Promise.all([makeUser("Владелец"), makeUser("Гость", "guest")]);
    const group = await createGroup(app, owner, {});
    const createdBot = await req(app, owner, "POST", "/api/v1/bots", {
      username: `api_${uniq()}`,
      displayName: "Deploy Bot",
    });
    assert.equal(createdBot.statusCode, 201, createdBot.body);
    const { bot, apiToken } = createdBot.json() as {
      bot: { id: string; userId: string };
      apiToken: string;
    };
    createdUserIds.add(bot.userId);
    assert.equal(
      (await req(app, owner, "POST", C(group.id, "/bots"), { botId: bot.id, canPost: true }))
        .statusCode,
      201,
    );
    const posted = await app.inject({
      method: "POST",
      url: "/api/v1/bot-api/messages",
      headers: { authorization: `Bot ${apiToken}` },
      payload: { conversationId: group.id, content: "Ответ внешнего API бота" },
    });
    assert.equal(posted.statusCode, 201, posted.body);
    const botMsgId = posted.json().message.id as string;

    assert.equal(
      await statusOf(app, owner, "POST", C(group.id, `/messages/${botMsgId}/ai-feedback`), {
        feedback: "up",
      }),
      400,
    );
    assert.equal(
      await statusOf(app, guest, "POST", C(group.id, `/messages/${botMsgId}/ai-feedback`), {
        feedback: "up",
      }),
      403,
    );
    assert.equal(
      await statusOf(app, owner, "POST", C(group.id, `/messages/${botMsgId}/ai-regenerate`), {}),
      400,
    );
    assert.equal(
      await statusOf(app, owner, "PATCH", C(group.id, `/messages/${botMsgId}/ai-version`), {
        versionIndex: 0,
      }),
      400,
    );
    assert.equal(
      await statusOf(app, owner, "POST", C(group.id, `/messages/${botMsgId}/ai-edit-resend`), {
        content: "попытка переписать бота",
      }),
      404,
    );
    const replaced = await applyVersionedReplyUpdate({
      conversationId: group.id,
      replaceMessageId: botMsgId,
      content: "подмена",
      aiMeta: null,
    });
    assert.equal(replaced, null);
    const [stored] = await db
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.id, botMsgId));
    assert.equal(stored?.content, "Ответ внешнего API бота");
  });

  test("5. GET /scheduled-messages?topicId isolates General (+legacy null) vs custom topics", async (t) => {
    const app = await buildApp(t);
    const owner = await makeUser("Владелец");
    const forum = await createGroup(app, owner, { topicsEnabled: true });
    const topicA = (
      await req(app, owner, "POST", C(forum.id, "/topics"), { title: "Тема A" })
    ).json().topic.id as string;
    const topicB = (
      await req(app, owner, "POST", C(forum.id, "/topics"), { title: "Тема B" })
    ).json().topic.id as string;
    const [general] = await db
      .select({ id: conversationTopics.id })
      .from(conversationTopics)
      .where(
        and(
          eq(conversationTopics.conversationId, forum.id),
          eq(conversationTopics.isGeneral, true),
        ),
      );
    const future = (offsetMin: number) => new Date(Date.now() + offsetMin * 60_000);
    await db.insert(scheduledMessages).values([
      {
        conversationId: forum.id,
        senderId: owner.id,
        senderName: owner.name,
        content: "legacy-general",
        topicId: null,
        scheduledFor: future(10),
      },
      {
        conversationId: forum.id,
        senderId: owner.id,
        senderName: owner.name,
        content: "explicit-general",
        topicId: general!.id,
        scheduledFor: future(11),
      },
      {
        conversationId: forum.id,
        senderId: owner.id,
        senderName: owner.name,
        content: "only-A",
        topicId: topicA,
        scheduledFor: future(12),
      },
      {
        conversationId: forum.id,
        senderId: owner.id,
        senderName: owner.name,
        content: "only-B",
        topicId: topicB,
        scheduledFor: future(13),
      },
    ]);

    assert.equal(
      (await req(app, owner, "GET", C(forum.id, "/scheduled-messages?topicId=not-a-uuid")))
        .statusCode,
      400,
    );
    const genRes = await req(
      app,
      owner,
      "GET",
      C(forum.id, `/scheduled-messages?topicId=${general!.id}`),
    );
    assert.equal(genRes.statusCode, 200);
    assert.deepEqual(
      (genRes.json().scheduledMessages as Array<{ content: string }>).map((m) => m.content),
      ["legacy-general", "explicit-general"],
    );
    const aRes = await req(app, owner, "GET", C(forum.id, `/scheduled-messages?topicId=${topicA}`));
    assert.deepEqual(
      (aRes.json().scheduledMessages as Array<{ content: string }>).map((m) => m.content),
      ["only-A"],
    );
    const allRes = await req(app, owner, "GET", C(forum.id, "/scheduled-messages"));
    assert.equal((allRes.json().scheduledMessages as unknown[]).length, 4);
  });

  test("6. queued webhook skips delivery when detached in slot; PATCH /bots commands emits bots_updated", async (t) => {
    const app = await buildApp(t);
    const receiver = await startCounterWebhook(t);
    const owner = await makeUser("Владелец");
    const group = await createGroup(app, owner, {});
    const created = await req(app, owner, "POST", "/api/v1/bots", {
      username: `q_${uniq()}`,
      displayName: "Deploy Bot",
      webhookUrl: "https://93.184.216.34/hook",
    });
    assert.equal(created.statusCode, 201, created.body);
    const bot = created.json().bot as { id: string; userId: string };
    createdUserIds.add(bot.userId);
    await db.update(chatBots).set({ webhookUrl: receiver.url }).where(eq(chatBots.id, bot.id));
    assert.equal(
      (
        await req(app, owner, "POST", C(group.id, "/bots"), {
          botId: bot.id,
          receiveAllMessages: true,
          canPost: true,
        })
      ).statusCode,
      201,
    );

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holders = Array.from({ length: MAX_CONCURRENT_WEBHOOKS_PER_BOT }, () =>
      withBotWebhookSlot(bot.id, () => gate),
    );
    const [msg] = await db
      .insert(messages)
      .values({
        conversationId: group.id,
        senderId: owner.id,
        senderName: owner.name,
        senderRole: "employee",
        type: "text",
        content: "queued message",
      })
      .returning();
    const pendingDispatch = dispatchConnectedChatBots({
      auth: owner.auth,
      conversation: group,
      message: msg!,
      allowPrivateWebhookNetwork: true,
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal((await req(app, owner, "DELETE", C(group.id, `/bots/${bot.id}`))).statusCode, 200);
    release();
    await Promise.all(holders);
    const dispatchRes = await pendingDispatch;
    assert.equal(receiver.hits(), 0, "detached bot must skip queued webhook delivery");
    assert.deepEqual(dispatchRes.dispatched, []);

    assert.equal(
      (await req(app, owner, "POST", C(group.id, "/bots"), { botId: bot.id })).statusCode,
      201,
    );
    const httpServer = createServer();
    const io = attachSocketServer(httpServer);
    t.after(async () => {
      await io.close();
      httpServer.close();
    });
    const emitted: Array<{ room: string; event: string; payload: unknown }> = [];
    const origTo = io.to.bind(io);
    io.to = ((room: string | string[]) => {
      const op = origTo(room);
      const origEmit = op.emit.bind(op);
      const wrappedEmit = (event: string, ...rest: unknown[]) => {
        if (typeof room === "string") emitted.push({ room, event, payload: rest[0] });
        return Reflect.apply(origEmit, op, [event, ...rest]) as boolean;
      };
      op.emit = wrappedEmit as typeof op.emit;
      return op;
    }) as typeof io.to;

    const patched = await req(app, owner, "PATCH", `/api/v1/bots/${bot.id}`, {
      commands: [{ command: "/deploy", description: "Запустить деплой" }],
    });
    assert.equal(patched.statusCode, 200, patched.body);
    assert.ok(
      emitted.some(
        (e) => e.room === `conversation:${group.id}` && e.event === "conversation:bots_updated",
      ),
      "command change must emit conversation:bots_updated to attached chats",
    );
  });

  test("7. DELETE /bans/:userId and GET /bans reject moderator (403) and succeed for admin/owner", async (t) => {
    const app = await buildApp(t);
    const [owner, adminMem, modMem, target] = await Promise.all([
      makeUser("Владелец"),
      makeUser("АдминЧата"),
      makeUser("Модератор"),
      makeUser("Нарушитель"),
    ]);
    const group = await createGroup(app, owner, {
      memberIds: [adminMem.id, modMem.id, target.id],
    });
    await Promise.all([
      patchMember(group.id, adminMem.id, { role: "admin" }),
      patchMember(group.id, modMem.id, { role: "moderator" }),
    ]);
    assert.equal(await statusOf(app, owner, "DELETE", C(group.id, `/members/${target.id}`)), 200);
    assert.equal(await statusOf(app, modMem, "GET", C(group.id, "/bans")), 403);
    assert.equal(await statusOf(app, modMem, "DELETE", C(group.id, `/bans/${target.id}`)), 403);
    const adminList = await req(app, adminMem, "GET", C(group.id, "/bans"));
    assert.equal(adminList.statusCode, 200);
    assert.equal((adminList.json().bans as Array<{ userId: string }>)[0]?.userId, target.id);
    assert.equal(await statusOf(app, adminMem, "DELETE", C(group.id, `/bans/${target.id}`)), 200);
    assert.deepEqual((await req(app, owner, "GET", C(group.id, "/bans"))).json().bans, []);
  });
}

if (pgUnavailable) {
  console.warn(
    `[chat-telegram-pg-security] PostgreSQL unreachable (${pgUnavailable}); suite not registered.`,
  );
} else {
  registerSecuritySuite();
}
