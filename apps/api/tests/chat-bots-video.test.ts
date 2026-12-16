import assert from "node:assert/strict";
import test, { after } from "node:test";
import { parseBotSlashCommand } from "@lsm/shared";
import { pool } from "../src/db/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { stopAuthCacheCleanup } from "../src/services/auth.js";
import {
  executeBuiltInHelperCommand,
  resolveHelperBotReply,
  shouldBotReceiveMessage,
} from "../src/services/chat-bot-dispatch.js";
import { generateBotApiToken, hashBotToken } from "../src/services/chat-bot-registry.js";
import {
  BackpressureError,
  generateBotWebhookSecret,
  MAX_CONCURRENT_WEBHOOKS_PER_BOT,
  MAX_QUEUED_WEBHOOKS_PER_BOT,
  recordBotWebhookFailure,
  resetBotWebhookFailures,
  resolveBotWebhookSigningKey,
  signBotWebhookBody,
  WEBHOOK_FAILURES_BEFORE_DISABLE,
  withBotWebhookSlot,
} from "../src/services/chat-bot-webhook.js";
import {
  clearRecentVideoChatParticipant,
  formatVideoChatDuration,
  getLiveVideoChatParticipantIds,
  markRecentVideoChatParticipant,
  RECENT_PARTICIPANT_GRACE_MS,
  toActiveVideoChatDTO,
  videoChatEndedMessage,
} from "../src/services/group-video-chat.js";
import { SlidingWindowRateLimiter } from "../src/services/rate-limit.js";

after(async () => {
  stopSocketTimers();
  stopAuthCacheCleanup();
  await pool.end().catch(() => {});
});

const UUID = "7b0f5a52-3c6e-4f6a-9d2b-0d8f1c3a9e41";

test("hashBotToken returns the SHA-256 hex digest", () => {
  assert.equal(
    hashBotToken("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assert.notEqual(hashBotToken("abc"), hashBotToken("abd"));
});

test("generateBotApiToken yields a prefixed token whose hash matches and never leaks the hash", () => {
  const a = generateBotApiToken();
  const b = generateBotApiToken();
  assert.match(a.rawToken, /^lsmbot_[0-9a-f]{48}$/);
  assert.equal(a.tokenPrefix, a.rawToken.slice(0, 14));
  assert.equal(a.tokenPrefix.length, 14);
  assert.equal(a.tokenHash, hashBotToken(a.rawToken));
  assert.notEqual(a.rawToken, b.rawToken);
  assert.ok(!a.rawToken.includes(a.tokenHash));
});

test('signBotWebhookBody signs "<timestamp>.<body>" so a replayed timestamp breaks the HMAC', () => {
  const body = JSON.stringify({ a: 1 });
  const ts = "1700000000000";
  assert.equal(
    signBotWebhookBody(ts, body, "secret-key-1234567"),
    "sha256=06175e7b5c2bab8ca1346bc8ef512bea951fdb9c53ca8c59c17fd0d04da9791d",
  );
  assert.notEqual(
    signBotWebhookBody(ts, body, "secret-key-1234567"),
    signBotWebhookBody("1700000000001", body, "secret-key-1234567"),
  );
  assert.notEqual(
    signBotWebhookBody(ts, body, "secret-key-1234567"),
    signBotWebhookBody(ts, body, "another-secret-123"),
  );
});

test("generateBotWebhookSecret yields 32 random bytes as hex", () => {
  const a = generateBotWebhookSecret();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, generateBotWebhookSecret());
});

test("shouldBotReceiveMessage applies Telegram-style privacy mode", () => {
  const base = {
    botUsername: "weather_bot",
    receiveAllMessages: false,
    isDmWithBot: false,
    content: "hello everyone",
    isReplyToBot: false,
  };
  const cases: Array<{ name: string; patch: Partial<typeof base>; expected: boolean }> = [
    { name: "plain group chatter is ignored", patch: {}, expected: false },
    { name: "DM with bot always delivers", patch: { isDmWithBot: true }, expected: true },
    {
      name: "receiveAllMessages delivers everything",
      patch: { receiveAllMessages: true },
      expected: true,
    },
    { name: "reply to bot delivers", patch: { isReplyToBot: true }, expected: true },
    {
      name: "@mention delivers",
      patch: { content: "hey @weather_bot what's up" },
      expected: true,
    },
    {
      name: "@mention is case-insensitive",
      patch: { content: "@Weather_Bot ping" },
      expected: true,
    },
    {
      name: "mention of a longer username does not match",
      patch: { content: "@weather_bot_pro hi" },
      expected: false,
    },
    {
      name: "email-like text is not a mention",
      patch: { content: "mail me at x@weather_bot" },
      expected: false,
    },
    { name: "bare /command delivers", patch: { content: "/forecast Moscow" }, expected: true },
    {
      name: "/command@thisbot delivers",
      patch: { content: "/forecast@weather_bot Moscow" },
      expected: true,
    },
    {
      name: "/command@otherbot is ignored",
      patch: { content: "/forecast@other_bot Moscow" },
      expected: false,
    },
    {
      name: "slash in the middle is not a command",
      patch: { content: "a /forecast" },
      expected: false,
    },
  ];
  for (const c of cases) {
    assert.equal(shouldBotReceiveMessage({ ...base, ...c.patch }), c.expected, c.name);
  }
});

test("executeBuiltInHelperCommand answers /help, /ping and /time deterministically", () => {
  const help = executeBuiltInHelperCommand("/help", "", "Анна");
  assert.ok(help?.includes("/ping") && help.includes("/roll") && help.includes("/decide"));
  assert.equal(executeBuiltInHelperCommand("/PING", "", "Анна"), "🏓 pong, Анна!");
  const time = executeBuiltInHelperCommand("/time", "", "Анна", new Date("2026-01-02T03:04:05Z"));
  assert.ok(time?.includes("2026-01-02T03:04:05.000Z"));
  assert.ok(time?.includes("МСК"));
});

test("executeBuiltInHelperCommand /roll honours bounds and falls back to a d6", () => {
  const sidesOf = (args: string) => {
    const m = /выбрасывает (\d+) \(1–(\d+)\)/.exec(
      executeBuiltInHelperCommand("/roll", args, "Иван") ?? "",
    );
    assert.ok(m, `unexpected /roll output for "${args}"`);
    return { value: Number(m[1]), sides: Number(m[2]) };
  };
  for (let i = 0; i < 40; i += 1) {
    const { value, sides } = sidesOf("20");
    assert.equal(sides, 20);
    assert.ok(value >= 1 && value <= 20);
  }
  assert.equal(sidesOf("").sides, 6);
  assert.equal(sidesOf("abc").sides, 6);
  assert.equal(sidesOf("1").sides, 6);
  assert.equal(sidesOf("99999999999").sides, 1_000_000);
});

test("executeBuiltInHelperCommand /decide picks one option or explains usage", () => {
  const options = ["чай", "кофе", "вода"];
  for (let i = 0; i < 30; i += 1) {
    const out = executeBuiltInHelperCommand("/decide", options.join(" | "), "Иван");
    assert.ok(
      options.some((o) => out === `🤔 Выбираю: ${o}`),
      out ?? "null",
    );
  }
  assert.match(
    executeBuiltInHelperCommand("/decide", "только один", "Иван") ?? "",
    /Использование/,
  );
  assert.match(executeBuiltInHelperCommand("/decide", " | ", "Иван") ?? "", /Использование/);
});

test("executeBuiltInHelperCommand returns null for unknown commands", () => {
  assert.equal(executeBuiltInHelperCommand("/summary", "", "Иван"), null);
  assert.equal(executeBuiltInHelperCommand("", "", "Иван"), null);
});

test("parseBotSlashCommand extracts command, target bot and args", () => {
  assert.deepEqual(parseBotSlashCommand("/Roll@Helper_Bot 20"), {
    command: "/roll",
    targetUsername: "helper_bot",
    args: "20",
  });
  assert.deepEqual(parseBotSlashCommand("  /help"), {
    command: "/help",
    targetUsername: null,
    args: "",
  });
  assert.equal(parseBotSlashCommand("hello /help"), null);
});

test("formatVideoChatDuration renders MM:SS and clamps negative spans", () => {
  const start = new Date("2026-01-01T10:00:00Z");
  const at = (offsetMs: number) => new Date(start.getTime() + offsetMs);
  const table: Array<[number, string]> = [
    [0, "00:00"],
    [5_000, "00:05"],
    [65_000, "01:05"],
    [3_605_000, "60:05"],
    [-10_000, "00:00"],
  ];
  for (const [offset, expected] of table) {
    assert.equal(formatVideoChatDuration(start, at(offset)), expected, `offset ${offset}`);
  }
});

test("toActiveVideoChatDTO counts all live participants but lists at most eight", () => {
  const row = {
    id: UUID,
    conversationId: "11111111-1111-4111-8111-111111111111",
    callSessionId: "22222222-2222-4222-8222-222222222222",
    title: "Планерка",
    startedById: "33333333-3333-4333-8333-333333333333",
    startedByName: "Анна",
    withVideo: true,
    status: "active" as const,
    startedAt: new Date("2026-01-01T10:00:00Z"),
    endedAt: null,
  };
  const people = Array.from({ length: 11 }, (_, i) => ({
    userId: `user-${i}`,
    displayName: `User ${i}`,
    avatarUrl: null,
  }));
  const dto = toActiveVideoChatDTO(row, people);
  assert.equal(dto.participantCount, 11);
  assert.equal(dto.participants.length, 8);
  assert.equal(dto.participants[0]?.userId, "user-0");
  assert.equal(dto.startedAt, "2026-01-01T10:00:00.000Z");
  assert.equal(dto.status, "active");
  assert.equal(toActiveVideoChatDTO(row, []).participantCount, 0);
});

test("resolveBotWebhookSigningKey prefers the owner secret and never falls back to the token hash", () => {
  const botId = "44444444-4444-4444-8444-444444444444";
  const { tokenHash } = generateBotApiToken();
  assert.equal(
    resolveBotWebhookSigningKey({ id: botId, webhookSecret: "owner-secret-123456" }),
    "owner-secret-123456",
  );
  const derived = resolveBotWebhookSigningKey({ id: botId, webhookSecret: null });
  assert.match(derived, /^[0-9a-f]{64}$/);
  assert.notEqual(derived, tokenHash);
  assert.equal(resolveBotWebhookSigningKey({ id: botId, webhookSecret: "" }), derived);
  assert.notEqual(
    resolveBotWebhookSigningKey({
      id: "55555555-5555-4555-8555-555555555555",
      webhookSecret: null,
    }),
    derived,
    "derived keys are per bot",
  );
});

test("resolveHelperBotReply stays silent in groups unless a known command addresses it", () => {
  const now = new Date("2026-03-01T09:00:00Z");
  const group = (content: string) =>
    resolveHelperBotReply({ content, senderName: "Анна", isDmWithBot: false, now });
  assert.equal(group("всем привет"), null, "plain chatter is ignored in receive-all mode");
  assert.equal(group("@helper_bot как дела?"), null, "a bare mention is not a command");
  assert.equal(group("/unknown"), null, "unknown commands do not trigger /help spam");
  assert.equal(group("/ping@other_bot"), null, "commands for another bot are ignored");
  assert.equal(group("/ping@helper_bot"), "🏓 pong, Анна!");
  assert.equal(group("/ping"), "🏓 pong, Анна!");

  const dm = (content: string) =>
    resolveHelperBotReply({ content, senderName: "Анна", isDmWithBot: true, now });
  assert.match(dm("привет") ?? "", /Команды/, "DM plain text answers with help");
  assert.equal(dm("/nope"), "Неизвестная команда. Отправьте /help — покажу список.");
});

test("withBotWebhookSlot caps concurrency per bot and rejects once the queue is full", async () => {
  const botId = "bot-concurrency";
  let inFlight = 0;
  let peak = 0;
  const gates: Array<() => void> = [];
  const task = () =>
    new Promise<string>((resolve) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      gates.push(() => {
        inFlight -= 1;
        resolve("ok");
      });
    });
  const total = MAX_CONCURRENT_WEBHOOKS_PER_BOT + MAX_QUEUED_WEBHOOKS_PER_BOT;
  const runs = Array.from({ length: total }, () => withBotWebhookSlot(botId, task));
  await new Promise((r) => setImmediate(r));
  assert.equal(inFlight, MAX_CONCURRENT_WEBHOOKS_PER_BOT);
  await assert.rejects(withBotWebhookSlot(botId, task), BackpressureError);
  const otherBot = withBotWebhookSlot("another-bot", async () => "independent");
  assert.equal(await otherBot, "independent", "lanes are isolated per bot");

  while (gates.length > 0) {
    gates.shift()?.();
    await new Promise((r) => setImmediate(r));
  }
  assert.deepEqual(new Set(await Promise.all(runs)), new Set(["ok"]));
  assert.equal(peak, MAX_CONCURRENT_WEBHOOKS_PER_BOT);
});

test("recordBotWebhookFailure trips from threshold onwards until reset", () => {
  const botId = "bot-breaker";
  resetBotWebhookFailures(botId);
  const trips = Array.from({ length: WEBHOOK_FAILURES_BEFORE_DISABLE + 2 }, () =>
    recordBotWebhookFailure(botId),
  );
  assert.equal(trips.indexOf(true), WEBHOOK_FAILURES_BEFORE_DISABLE - 1);
  assert.deepEqual(trips.slice(WEBHOOK_FAILURES_BEFORE_DISABLE - 1), [true, true, true]);
  resetBotWebhookFailures(botId);
  for (let i = 1; i < WEBHOOK_FAILURES_BEFORE_DISABLE; i += 1)
    assert.equal(recordBotWebhookFailure(botId), false, `failure ${i} after reset`);
  resetBotWebhookFailures(botId);
});

test("recent video chat participants count as live during the join grace window only", () => {
  const callId = "call-grace";
  const t0 = 1_000_000;
  markRecentVideoChatParticipant(callId, "starter", t0);
  assert.deepEqual([...getLiveVideoChatParticipantIds(callId, t0 + 1_000)], ["starter"]);
  assert.equal(
    getLiveVideoChatParticipantIds(callId, t0 + RECENT_PARTICIPANT_GRACE_MS + 1).size,
    0,
    "grace entry expires",
  );
  markRecentVideoChatParticipant(callId, "a", t0);
  markRecentVideoChatParticipant(callId, "b", t0);
  clearRecentVideoChatParticipant(callId, "a");
  assert.deepEqual([...getLiveVideoChatParticipantIds(callId, t0 + 1)], ["b"]);
  clearRecentVideoChatParticipant(callId);
  assert.equal(getLiveVideoChatParticipantIds(callId, t0 + 1).size, 0);
});

test("videoChatEndedMessage formats the group video chat summary with its duration", () => {
  const startedAt = new Date("2026-01-01T10:00:00Z");
  assert.equal(
    videoChatEndedMessage(startedAt, new Date("2026-01-01T10:12:07Z")),
    "Видеочат завершён (12:07)",
  );
});

test("SlidingWindowRateLimiter enforces per-key budgets inside a sliding window", () => {
  const limiter = new SlidingWindowRateLimiter(2, 60_000);
  assert.equal(limiter.tryConsume("u1", 0), true);
  assert.equal(limiter.tryConsume("u1", 10_000), true);
  assert.equal(limiter.tryConsume("u1", 20_000), false, "third hit inside the window");
  assert.equal(limiter.tryConsume("u2", 20_000), true, "keys are independent");
  assert.equal(limiter.tryConsume("u1", 60_001), true, "oldest hit slid out of the window");
  assert.equal(limiter.tryConsume("u1", 60_002), false);
  limiter.reset();
  assert.equal(limiter.tryConsume("u1", 60_003), true);
});
