import { createHmac, randomBytes } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { BOT_SIGNATURE_HEADER, BOT_TIMESTAMP_HEADER } from "@lsm/shared";
import { decryptSecret, encryptSecret } from "@lsm/shared/crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { chatBots, conversationBots } from "../db/schema-chat-telegram.js";
import { env } from "../env.js";
import { pinnedOutboundRequest } from "./url-guard.js";

const BOT_WEBHOOK_TIMEOUT_MS = 8000;
const BOT_WEBHOOK_MAX_BYTES = 64 * 1024;
export const MAX_CONCURRENT_WEBHOOKS_PER_BOT = 4;
export const MAX_QUEUED_WEBHOOKS_PER_BOT = 32;
export const WEBHOOK_FAILURES_BEFORE_DISABLE = 5;

type WebhookBot = { id: string } & Pick<
  typeof chatBots.$inferSelect,
  "webhookUrl" | "webhookSecret"
>;
export type LookupImpl = (hostname: string) => Promise<LookupAddress[]>;
/** Test-only transport hooks (never derived from user input): pinned DNS, loopback receivers. */
interface WebhookTestHooks {
  lookupImpl?: LookupImpl | undefined;
  allowPrivateNetwork?: boolean | undefined;
}

const LOCALHOST_URL_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i;
const WEBHOOK_SECRET_ENC_PREFIX = "enc:v1:";

/**
 * Webhooks fail closed to HTTPS on non-localhost deploys; HTTP is allowed only when opted out
 * (`BOT_WEBHOOK_ALLOW_HTTP=true`), in test/development, or when `NODE_ENV` is unset on localhost.
 */
export function requireWebhookHttps(): boolean {
  if (process.env.BOT_WEBHOOK_ALLOW_HTTP === "true") return false;
  const nodeEnv = process.env.NODE_ENV;
  if (nodeEnv === "test" || nodeEnv === "development") return false;
  if (!nodeEnv && LOCALHOST_URL_RE.test(process.env.API_PUBLIC_URL ?? env.API_PUBLIC_URL)) {
    return false;
  }
  return true;
}

const getBotWebhookEncryptionKey = (): string =>
  createHmac("sha256", env.JWT_SECRET).update("bot-webhook-secret-at-rest:v1").digest("hex");

/** Encrypts a bot webhook secret for at-rest storage (`enc:v1:` AES-256-GCM envelope). */
export function encryptBotWebhookSecret(plaintext: string): string {
  return `${WEBHOOK_SECRET_ENC_PREFIX}${encryptSecret(plaintext, getBotWebhookEncryptionKey())}`;
}

/** Decrypts an `enc:v1:` secret, passing legacy plaintext rows through unchanged. */
function decryptBotWebhookSecret(stored: string): string {
  if (!stored.startsWith(WEBHOOK_SECRET_ENC_PREFIX)) return stored;
  return decryptSecret(
    stored.slice(WEBHOOK_SECRET_ENC_PREFIX.length),
    getBotWebhookEncryptionKey(),
  );
}

/** Thrown when a bot's delivery queue is full: load shedding, never a bot failure. */
export class BackpressureError extends Error {
  constructor(botId: string) {
    super(`Webhook queue is full for bot ${botId}`);
    this.name = "BackpressureError";
  }
}

/** 32 random bytes (hex) shown to the owner once; receivers verify HMACs with it. */
export const generateBotWebhookSecret = (): string => randomBytes(32).toString("hex");

/**
 * Signature over `${timestamp}.${body}` so receivers can reject replays outside their window:
 * `X-LSM-Bot-Signature: sha256=<hex>` + `X-LSM-Bot-Timestamp: <ms since epoch>`.
 */
export function signBotWebhookBody(timestamp: string, body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/**
 * Signing key for webhook deliveries: the stored (auto-generated or owner-provided) secret.
 * Legacy rows without one fall back to a per-bot key derived from the server secret; the API
 * token hash is never used (it would leak a token verifier).
 */
export function resolveBotWebhookSigningKey(bot: Pick<WebhookBot, "id" | "webhookSecret">): string {
  if (bot.webhookSecret) return decryptBotWebhookSecret(bot.webhookSecret);
  return createHmac("sha256", env.JWT_SECRET).update(`bot-webhook:${bot.id}`).digest("hex");
}

// --- Per-bot backpressure ---------------------------------------------------
interface BotLane {
  active: number;
  waiters: Array<() => void>;
}
const lanes = new Map<string, BotLane>();

/**
 * Runs `task` with at most `MAX_CONCURRENT_WEBHOOKS_PER_BOT` in flight per bot; excess calls
 * wait in a bounded FIFO and are rejected once the queue is full (slow bots cannot pile up).
 */
export async function withBotWebhookSlot<T>(botId: string, task: () => Promise<T>): Promise<T> {
  const lane = lanes.get(botId) ?? { active: 0, waiters: [] };
  lanes.set(botId, lane);
  if (lane.active >= MAX_CONCURRENT_WEBHOOKS_PER_BOT) {
    if (lane.waiters.length >= MAX_QUEUED_WEBHOOKS_PER_BOT) throw new BackpressureError(botId);
    await new Promise<void>((resolve) => lane.waiters.push(resolve));
  }
  lane.active += 1;
  try {
    return await task();
  } finally {
    lane.active -= 1;
    const next = lane.waiters.shift();
    if (next) next();
    else if (lane.active === 0) lanes.delete(botId);
  }
}

// --- Circuit breaker --------------------------------------------------------
const consecutiveFailures = new Map<string, number>();

export function resetBotWebhookFailures(botId: string): void {
  consecutiveFailures.delete(botId);
}

/** Increments the failure streak and returns `true` once it reaches or exceeds the disable threshold. */
export function recordBotWebhookFailure(botId: string): boolean {
  const next = (consecutiveFailures.get(botId) ?? 0) + 1;
  consecutiveFailures.set(botId, next);
  return next >= WEBHOOK_FAILURES_BEFORE_DISABLE;
}

/** Disables a bot after repeated failures; returns the conversations it is attached to. */
export async function disableFailingBot(botId: string): Promise<string[]> {
  const [disabled] = await db
    .update(chatBots)
    .set({ isEnabled: false, updatedAt: new Date() })
    .where(and(eq(chatBots.id, botId), eq(chatBots.isEnabled, true)))
    .returning({ id: chatBots.id });
  resetBotWebhookFailures(botId);
  if (!disabled) return [];
  const rows = await db
    .select({ conversationId: conversationBots.conversationId })
    .from(conversationBots)
    .where(eq(conversationBots.botId, botId));
  return rows.map((r) => r.conversationId);
}

// --- Delivery ---------------------------------------------------------------
const webhookReplySchema = z.object({ reply: z.string().optional() });

/**
 * POSTs a signed event to the bot webhook through the DNS-pinned SSRF guard
 * (no redirects, 64 KiB JSON cap). Returns the trimmed `reply`, or `null`.
 */
export async function callBotWebhook(
  bot: WebhookBot,
  payload: Record<string, unknown>,
  options?: WebhookTestHooks,
): Promise<string | null> {
  if (!bot.webhookUrl) return null;
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const res = await pinnedOutboundRequest(bot.webhookUrl, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "user-agent": "LSM-Comms-Bot/1.0",
      [BOT_TIMESTAMP_HEADER]: timestamp,
      [BOT_SIGNATURE_HEADER]: signBotWebhookBody(timestamp, body, resolveBotWebhookSigningKey(bot)),
    },
    maxRedirects: 0,
    maxBytes: BOT_WEBHOOK_MAX_BYTES,
    allowedContentTypes: ["application/json"],
    timeoutMs: BOT_WEBHOOK_TIMEOUT_MS,
    requireHttps: requireWebhookHttps(),
    allowPrivateNetwork: options?.allowPrivateNetwork === true,
    ...(options?.lookupImpl ? { lookupImpl: options.lookupImpl } : {}),
  });
  if (!res.ok) {
    // Delivered (2xx) but answered with a non-JSON body: a valid "no reply", not a failure.
    if (res.error.startsWith("Unsupported content-type")) return null;
    throw new Error(`Webhook delivery failed: ${res.error}`);
  }
  let json: unknown = null;
  try {
    json = res.bodyText ? JSON.parse(res.bodyText) : null;
  } catch {
    json = null;
  }
  const parsed = webhookReplySchema.safeParse(json);
  const reply = parsed.success ? parsed.data.reply?.trim() : undefined;
  return reply ? reply : null;
}
