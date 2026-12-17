/**
 * Real PostgreSQL + Fastify + Socket.IO integration tests for per-topic muting:
 * `conversation_topic_preferences` persistence, per-user isolation in `GET /topics`,
 * `topic:preferences_updated` sync, notification suppression in `markSenderReadAndNotifyNewMessage`,
 * General fallback for `topicId: null` messages, unmute restoration, and cascade delete.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import test, { after, beforeEach, mock } from "node:test";
import {
  type ChatMessageDTO,
  type ConversationTopicDTO,
  TOPIC_FOREVER_MUTE_ISO,
} from "@lsm/shared";
import { eq, inArray } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { ensureMessageFormattingAndQuoteColumns } from "../src/db/ensure-message-columns.js";
import { db, pool } from "../src/db/index.js";
import { conversations, conversationTopicPreferences, users } from "../src/db/schema.js";
import { registerApiErrorHandler } from "../src/index.js";
import { attachSocketServer, stopSocketTimers } from "../src/realtime/socket.js";
import { registerChatTopicsRoutes } from "../src/routes/chat-topics.js";
import { registerMessengerRoutes } from "../src/routes/messenger.js";
import {
  signUserToken,
  stopAuthCacheCleanup,
  type UserTokenPayload,
} from "../src/services/auth.js";
import { markSenderReadAndNotifyNewMessage } from "../src/services/message-events.js";
import { chatRateLimits } from "../src/services/rate-limit.js";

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
});

async function makeUser(name: string): Promise<TestUser> {
  const [row] = await db
    .insert(users)
    .values({
      email: `pg-topic-mute-${uniq()}@test.lsm.local`,
      displayName: name,
      role: "employee",
    })
    .returning({ id: users.id });
  createdUserIds.add(row!.id);
  const token = await signUserToken({ id: row!.id, role: "employee", displayName: name });
  return {
    id: row!.id,
    name,
    auth: { kind: "user", sub: row!.id, role: "employee", displayName: name },
    headers: { authorization: `Bearer ${token}` },
  };
}

function makeMessageDto(
  conversationId: string,
  sender: TestUser,
  topicId: string | null,
  content: string,
): ChatMessageDTO {
  return {
    id: randomUUID(),
    conversationId,
    topicId,
    senderId: sender.id,
    senderName: sender.name,
    senderRole: "employee",
    type: "text",
    content,
    replyToId: null,
    pinnedAt: null,
    createdAt: new Date().toISOString(),
  };
}

if (pgUnavailable) {
  console.warn(`[chat-topic-mute-pg] Skipping PG tests: ${pgUnavailable}`);
} else {
  test("per-topic mute persists per user, suppresses message_notify only for muted topic, and cascades on topic delete", async (t) => {
    await ensureMessageFormattingAndQuoteColumns();

    const app: FastifyInstance = Fastify({ logger: false });
    registerApiErrorHandler(app);
    await registerMessengerRoutes(app);
    await registerChatTopicsRoutes(app);
    await app.ready();
    t.after(() => app.close());

    const io = attachSocketServer(http.createServer());
    t.after(() => io.close());

    const emitted: Array<{ room: string; event: string; payload: Record<string, unknown> }> = [];
    const toMock = mock.method(io, "to", (room: string | string[]) => ({
      emit: (event: string, payload: Record<string, unknown>) => {
        emitted.push({ room: String(room), event, payload });
        return true;
      },
    }));
    t.after(() => toMock.mock.restore());

    const [owner, alice, bob] = await Promise.all([
      makeUser("Олег"),
      makeUser("Алиса"),
      makeUser("Борис"),
    ]);

    const createGroupRes = await app.inject({
      method: "POST",
      url: "/api/v1/conversations/groups",
      headers: owner.headers,
      payload: {
        title: `Форум ${uniq()}`,
        memberIds: [alice.id, bob.id],
        topicsEnabled: true,
      },
    });
    assert.equal(createGroupRes.statusCode, 201);
    const convId = createGroupRes.json<{ conversation: { id: string } }>().conversation.id;
    createdConversationIds.add(convId);

    const createTopicRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${convId}/topics`,
      headers: owner.headers,
      payload: { title: "Релизы", iconEmoji: "🚀", iconColor: "#10b981" },
    });
    assert.equal(createTopicRes.statusCode, 201);
    const releases = createTopicRes.json<{ topic: ConversationTopicDTO }>().topic;

    // 1. Alice mutes "Релизы" (leaving General unmuted); Bob leaves all topics unmuted.
    emitted.length = 0;
    const muteRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/conversations/${convId}/topics/${releases.id}/preferences`,
      headers: alice.headers,
      payload: { mutedUntil: TOPIC_FOREVER_MUTE_ISO },
    });
    assert.equal(muteRes.statusCode, 200);
    assert.deepEqual(muteRes.json(), {
      ok: true,
      preferences: { mutedUntil: TOPIC_FOREVER_MUTE_ISO },
    });
    const prefEvents = emitted.filter((e) => e.event === "topic:preferences_updated");
    assert.equal(prefEvents.length, 1);
    assert.equal(prefEvents[0]?.room, `user:${alice.id}`);
    assert.deepEqual(prefEvents[0]?.payload, {
      conversationId: convId,
      topicId: releases.id,
      mutedUntil: TOPIC_FOREVER_MUTE_ISO,
    });

    // 2. Per-user isolation in GET /topics.
    const aliceTopics = (
      await app.inject({
        method: "GET",
        url: `/api/v1/conversations/${convId}/topics`,
        headers: alice.headers,
      })
    ).json<{ topics: ConversationTopicDTO[] }>().topics;
    const bobTopics = (
      await app.inject({
        method: "GET",
        url: `/api/v1/conversations/${convId}/topics`,
        headers: bob.headers,
      })
    ).json<{ topics: ConversationTopicDTO[] }>().topics;
    const general = aliceTopics.find((item) => item.isGeneral)!;
    assert.equal(
      aliceTopics.find((item) => item.id === releases.id)?.mutedUntil,
      TOPIC_FOREVER_MUTE_ISO,
    );
    assert.equal(general.mutedUntil, null);
    assert.equal(bobTopics.find((item) => item.id === releases.id)?.mutedUntil, null);

    // 3. Message in muted "Релизы": Bob gets message_notify, Alice gets conversation:updated only.
    emitted.length = 0;
    await markSenderReadAndNotifyNewMessage(
      convId,
      makeMessageDto(convId, owner, releases.id, "Выкатили 2.0"),
    );
    const releasesNotifies = emitted.filter((e) => e.event === "conversation:message_notify");
    assert.deepEqual(
      releasesNotifies.map((e) => e.room),
      [`user:${bob.id}`],
    );
    assert.equal(releasesNotifies[0]?.payload.topicId, releases.id);
    assert.ok(
      emitted.some((e) => e.event === "conversation:updated" && e.room === `user:${alice.id}`),
      "muted topic still refreshes conversation summary",
    );

    // 4. Message in unmuted General (and null topicId fallback): both Alice and Bob are notified.
    emitted.length = 0;
    await markSenderReadAndNotifyNewMessage(
      convId,
      makeMessageDto(convId, owner, null, "Объявление в общем чате"),
    );
    const generalNotifies = emitted
      .filter((e) => e.event === "conversation:message_notify")
      .map((e) => e.room)
      .sort();
    assert.deepEqual(generalNotifies, [`user:${alice.id}`, `user:${bob.id}`].sort());

    // 5. Alice mutes General too -> null topicId fallback is suppressed for Alice.
    await app.inject({
      method: "PATCH",
      url: `/api/v1/conversations/${convId}/topics/${general.id}/preferences`,
      headers: alice.headers,
      payload: { mutedUntil: TOPIC_FOREVER_MUTE_ISO },
    });
    emitted.length = 0;
    await markSenderReadAndNotifyNewMessage(
      convId,
      makeMessageDto(convId, owner, null, "Ещё одно в общем"),
    );
    assert.deepEqual(
      emitted.filter((e) => e.event === "conversation:message_notify").map((e) => e.room),
      [`user:${bob.id}`],
    );

    // 6. Alice unmutes "Релизы" -> notifications resume for Alice.
    const unmuteRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/conversations/${convId}/topics/${releases.id}/preferences`,
      headers: alice.headers,
      payload: { mutedUntil: null },
    });
    assert.equal(unmuteRes.statusCode, 200);
    assert.deepEqual(unmuteRes.json(), { ok: true, preferences: { mutedUntil: null } });

    emitted.length = 0;
    await markSenderReadAndNotifyNewMessage(
      convId,
      makeMessageDto(convId, owner, releases.id, "Хотфикс 2.0.1"),
    );
    assert.deepEqual(
      emitted
        .filter((e) => e.event === "conversation:message_notify")
        .map((e) => e.room)
        .sort(),
      [`user:${alice.id}`, `user:${bob.id}`].sort(),
    );

    // 7. Deleting "Релизы" cascades preferences rows.
    await app.inject({
      method: "PATCH",
      url: `/api/v1/conversations/${convId}/topics/${releases.id}/preferences`,
      headers: alice.headers,
      payload: { mutedUntil: TOPIC_FOREVER_MUTE_ISO },
    });
    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/conversations/${convId}/topics/${releases.id}`,
      headers: owner.headers,
    });
    assert.equal(delRes.statusCode, 200);
    const remainingPrefs = await db
      .select()
      .from(conversationTopicPreferences)
      .where(eq(conversationTopicPreferences.topicId, releases.id));
    assert.equal(remainingPrefs.length, 0);
  });
}
