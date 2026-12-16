import { createHash, randomBytes } from "node:crypto";
import type { ChatBotDTO, ConversationBotDTO } from "@lsm/shared";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import {
  conversationMembers,
  conversationRestrictions,
  conversations,
  users,
} from "../db/schema.js";
import { chatBots, conversationBots } from "../db/schema-chat-telegram.js";
import { assertUuid, HttpError } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "./audit.js";
import type { UserTokenPayload } from "./auth.js";
import { requireWebhookHttps } from "./chat-bot-webhook.js";
import { assertConversationAccess, type ConversationAccessMode } from "./conversation-access.js";
import { notifyConversationMembers } from "./message-events.js";
import { postSystemMessage } from "./system-message.js";
import { validateOutboundUrl } from "./url-guard.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";

export type ChatBotRow = typeof chatBots.$inferSelect;

export const PLUSHKIN_BOT_USERNAME = "plushkin";
export const HELPER_BOT_USERNAME = "helper_bot";
const LSM_AI_FEEDBACK_BOT_USERNAME = "lsm_ai_feedback";
const COMMS_FEEDBACK_BOT_USERNAME = "comms_feedback";
const BUILT_IN_BOT_USERNAMES: readonly string[] = [
  PLUSHKIN_BOT_USERNAME,
  HELPER_BOT_USERNAME,
  LSM_AI_FEEDBACK_BOT_USERNAME,
  COMMS_FEEDBACK_BOT_USERNAME,
];
const BOT_TOKEN_PREFIX_LENGTH = 14;

// --- Token & bot-free cache helpers -----------------------------------------
export function hashBotToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function generateBotApiToken(): {
  rawToken: string;
  tokenHash: string;
  tokenPrefix: string;
} {
  const rawToken = `lsmbot_${randomBytes(24).toString("hex")}`;
  return {
    rawToken,
    tokenHash: hashBotToken(rawToken),
    tokenPrefix: rawToken.slice(0, BOT_TOKEN_PREFIX_LENGTH),
  };
}

const BOT_FREE_CACHE_TTL_MS = 30_000;
const BOT_FREE_CACHE_MAX = 5_000;
const botFreeConvCache = new Map<string, number>();

/** Call whenever bots are attached/detached or members leave, so dispatch re-checks the DB. */
export function invalidateBotFreeConversationCache(conversationId?: string): void {
  if (conversationId) botFreeConvCache.delete(conversationId);
  else botFreeConvCache.clear();
}

export function isKnownBotFree(conversationId: string, nowMs = Date.now()): boolean {
  const expiresAt = botFreeConvCache.get(conversationId);
  if (expiresAt === undefined) return false;
  if (expiresAt > nowMs) return true;
  botFreeConvCache.delete(conversationId);
  return false;
}

export function rememberBotFree(conversationId: string, nowMs = Date.now()): void {
  if (botFreeConvCache.size >= BOT_FREE_CACHE_MAX) {
    const oldest = botFreeConvCache.keys().next().value;
    if (oldest !== undefined) botFreeConvCache.delete(oldest);
  }
  botFreeConvCache.set(conversationId, nowMs + BOT_FREE_CACHE_TTL_MS);
}

// --- Reserved names & confusable skeleton -----------------------------------
const LOOKALIKE_MAP: Record<string, string> = {
  // Cyrillic → Latin
  а: "a",
  е: "e",
  ё: "e",
  о: "o",
  р: "p",
  с: "c",
  х: "x",
  у: "y",
  к: "k",
  м: "m",
  т: "t",
  н: "h",
  і: "i",
  // Greek → Latin
  α: "a",
  β: "b",
  ε: "e",
  η: "n",
  ι: "i",
  κ: "k",
  μ: "m",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  // Leet → Latin
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "@": "a",
};

/**
 * Normalises a display name to an anti-impersonation skeleton: NFKC, lowercase, format chars
 * stripped, Cyrillic/Greek/leet lookalikes folded, and punctuation/whitespace removed.
 */
export function normalizeIdentitySkeleton(raw: string): string {
  const folded = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\p{Cf}+/gu, "")
    .replace(/./gu, (ch) => LOOKALIKE_MAP[ch] ?? ch);
  return folded.replace(/[\p{P}\p{S}\s]+/gu, "");
}

const RESERVED_BOT_USERNAMES: readonly string[] = [...BUILT_IN_BOT_USERNAMES, "lsm", "admin"];
/** Blocks built-in/system tokens while allowing legitimate names like `lsmith_bot`/`systemd_bot`. */
const RESERVED_BOT_USERNAME_RE =
  /^(?:p[l1]ushkin|helper_?bot(?:$|_)|lsm_?comms(?:$|_)|(?:lsm|admin|system)(?:$|_))/i;
const RESERVED_BOT_DISPLAY_SKELETONS = new Set(
  [
    "плюшкин",
    "plushkin",
    "помощник",
    "helper",
    "lsm.comms",
    "lsmcomms",
    "system",
    "admin",
    "администратор",
  ].map(normalizeIdentitySkeleton),
);

export const isReservedBotUsername = (username: string): boolean =>
  RESERVED_BOT_USERNAMES.includes(username.toLowerCase()) ||
  RESERVED_BOT_USERNAME_RE.test(username);

export function isReservedBotDisplayName(displayName: string): boolean {
  if (RESERVED_BOT_DISPLAY_SKELETONS.has(normalizeIdentitySkeleton(displayName))) return true;
  const cleaned = displayName.normalize("NFKC").replace(/\p{Cf}+/gu, "");
  const tokens = new Set([...cleaned.split(/\s+/u), ...cleaned.split(/[\s\p{P}]+/u)]);
  for (const token of tokens) {
    if (token && RESERVED_BOT_DISPLAY_SKELETONS.has(normalizeIdentitySkeleton(token))) return true;
  }
  return false;
}

/** True if any non-bot user already uses this display name (confusable-skeleton match). */
export async function isHumanDisplayNameTaken(displayName: string): Promise<boolean> {
  const target = normalizeIdentitySkeleton(displayName);
  if (!target) return false;
  const rows = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(ne(users.role, "ai_agent"));
  return rows.some((r) => normalizeIdentitySkeleton(r.displayName) === target);
}

/**
 * Checks whether built-in `@plushkin` may reply in `conversationId`:
 * blocked if globally disabled, detached (`bannedAt` set), or attached with `canPost = false`.
 */
export async function canPlushkinReplyInConversation(conversationId: string): Promise<boolean> {
  const [plushkin] = await db
    .select({ id: chatBots.id, userId: chatBots.userId, isEnabled: chatBots.isEnabled })
    .from(chatBots)
    .where(eq(chatBots.username, PLUSHKIN_BOT_USERNAME))
    .limit(1);
  if (!plushkin) return true;
  if (!plushkin.isEnabled) return false;
  const [[restriction], [link]] = await Promise.all([
    db
      .select({ bannedAt: conversationRestrictions.bannedAt })
      .from(conversationRestrictions)
      .where(
        and(
          eq(conversationRestrictions.conversationId, conversationId),
          eq(conversationRestrictions.userId, plushkin.userId),
        ),
      )
      .limit(1),
    db
      .select({ canPost: conversationBots.canPost })
      .from(conversationBots)
      .where(
        and(
          eq(conversationBots.conversationId, conversationId),
          eq(conversationBots.botId, plushkin.id),
        ),
      )
      .limit(1),
  ]);
  if (restriction?.bannedAt) return false;
  if (link && !link.canPost) return false;
  return true;
}
const BOT_AUTH_HEADER_RE = /^(?:Bot|Bearer)\s+(\S+)$/i;

export const isBuiltInBot = (bot: Pick<ChatBotRow, "username">): boolean =>
  BUILT_IN_BOT_USERNAMES.includes(bot.username);

const canManageBot = (bot: Pick<ChatBotRow, "createdById">, auth: UserTokenPayload): boolean =>
  auth.role === "admin" || bot.createdById === auth.sub;

/** Maps a bot row to its public DTO. Never exposes `tokenHash` or `webhookSecret`. */
export function toChatBotDTO(row: ChatBotRow, auth: UserTokenPayload): ChatBotDTO {
  const canManage = canManageBot(row, auth);
  return {
    id: row.id,
    userId: row.userId,
    username: row.username,
    displayName: row.displayName,
    description: row.description,
    avatarUrl: row.avatarUrl,
    kind: row.kind,
    hasWebhook: Boolean(row.webhookUrl),
    webhookUrl: canManage ? row.webhookUrl : null,
    tokenPrefix: canManage ? row.tokenPrefix : null,
    commands: row.commands,
    isPublic: row.isPublic,
    isEnabled: row.isEnabled,
    createdById: row.createdById,
    canManage,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function assertSafeWebhookUrl(webhookUrl: string): Promise<void> {
  const check = await validateOutboundUrl(webhookUrl, {
    requireHttps: requireWebhookHttps(),
    allowPrivateNetwork: false,
  });
  if (!check.ok) throw new HttpError(400, `Недопустимый webhookUrl: ${check.error}`);
}

export async function loadBotOrThrow(rawBotId: string): Promise<ChatBotRow> {
  const botId = assertUuid(rawBotId, 404, "Бот не найден");
  const [bot] = await db.select().from(chatBots).where(eq(chatBots.id, botId)).limit(1);
  if (!bot) throw new HttpError(404, "Бот не найден");
  return bot;
}

export async function loadManageableBot(
  rawBotId: string,
  auth: UserTokenPayload,
): Promise<ChatBotRow> {
  const bot = await loadBotOrThrow(rawBotId);
  if (!canManageBot(bot, auth)) throw new HttpError(403, "Недостаточно прав для управления ботом");
  return bot;
}

export const canUseBot = (bot: ChatBotRow, auth: UserTokenPayload): boolean =>
  bot.isEnabled && (bot.isPublic || canManageBot(bot, auth));

export async function requireConversationAccess(
  auth: UserTokenPayload,
  rawConversationId: string,
  mode: ConversationAccessMode,
) {
  const conversationId = assertUuid(rawConversationId, 404, "Чат не найден");
  const access = await assertConversationAccess(auth, conversationId, mode);
  if (!access.ok) throw new HttpError(access.status, access.error);
  return access;
}

export async function listConversationBots(conversationId: string): Promise<ConversationBotDTO[]> {
  const rows = await db
    .select({ link: conversationBots, bot: chatBots, avatarUrl: users.avatarUrl })
    .from(conversationBots)
    .innerJoin(chatBots, eq(conversationBots.botId, chatBots.id))
    .innerJoin(users, eq(chatBots.userId, users.id))
    .where(eq(conversationBots.conversationId, conversationId))
    .orderBy(asc(conversationBots.createdAt));
  return rows.map(({ link, bot, avatarUrl }) => ({
    id: link.id,
    conversationId: link.conversationId,
    botId: bot.id,
    botUserId: bot.userId,
    username: bot.username,
    displayName: bot.displayName,
    description: bot.description,
    avatarUrl: ensureSignedAvatarUrl("user", bot.userId, avatarUrl) ?? bot.avatarUrl,
    kind: bot.kind,
    hasWebhook: Boolean(bot.webhookUrl),
    commands: bot.commands,
    receiveAllMessages: link.receiveAllMessages,
    canPost: link.canPost,
    isEnabled: bot.isEnabled,
    addedById: link.addedById,
    createdAt: toIso(link.createdAt),
  }));
}

export async function loadConversationBot(
  conversationId: string,
  botId: string,
): Promise<ConversationBotDTO> {
  const bot = (await listConversationBots(conversationId)).find((b) => b.botId === botId);
  if (!bot) throw new HttpError(404, "Бот не подключён к этому чату");
  return bot;
}

export async function emitBotsUpdated(
  conversationId: string,
  action: "added" | "removed" | "role_changed",
  botUserId: string,
): Promise<void> {
  invalidateBotFreeConversationCache(conversationId);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(conversationBots)
    .where(eq(conversationBots.conversationId, conversationId));
  getSocketServer()
    ?.to(`conversation:${conversationId}`)
    .emit("conversation:bots_updated", { conversationId, botCount: row?.n ?? 0 });
  await notifyConversationMembers(conversationId, {
    membersUpdated: true,
    action,
    userIds: [botUserId],
  });
}

export async function findOrCreateBotDm(
  auth: UserTokenPayload,
  bot: ChatBotRow,
): Promise<{ conversationId: string; created: boolean }> {
  const dmKey = [auth.sub, bot.userId].sort().join(":");
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(conversations)
      .values({ type: "dm", dmKey, isExternalAllowed: false, createdById: auth.sub })
      .onConflictDoNothing({ target: conversations.dmKey })
      .returning();
    if (created) {
      await tx.insert(conversationMembers).values([
        { conversationId: created.id, userId: auth.sub, role: "member" },
        { conversationId: created.id, userId: bot.userId, role: "member" },
      ]);
      return { conversationId: created.id, created: true };
    }
    const [existing] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.dmKey, dmKey))
      .limit(1);
    return { conversationId: existing!.id, created: false };
  });
}

export async function authenticateBot(authorization: string | undefined): Promise<ChatBotRow> {
  const token = BOT_AUTH_HEADER_RE.exec(authorization?.trim() ?? "")?.[1];
  if (!token) throw new HttpError(401, "Unauthorized");
  const [bot] = await db
    .select()
    .from(chatBots)
    .where(and(eq(chatBots.tokenHash, hashBotToken(token)), eq(chatBots.isEnabled, true)))
    .limit(1);
  if (!bot) throw new HttpError(401, "Unauthorized");
  return bot;
}

export async function canBotPostToConversation(
  bot: ChatBotRow,
  conversation: typeof conversations.$inferSelect,
): Promise<boolean> {
  // Membership is required: a stale link without a member row can never post.
  const [link] = await db
    .select({ canPost: conversationBots.canPost })
    .from(conversationBots)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversationBots.conversationId),
        eq(conversationMembers.userId, bot.userId),
      ),
    )
    .where(
      and(eq(conversationBots.conversationId, conversation.id), eq(conversationBots.botId, bot.id)),
    )
    .limit(1);
  if (link) return link.canPost;
  if (conversation.type !== "dm") return false;
  const members = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversation.id));
  return (
    members.some((m) => m.userId === bot.userId) && members.some((m) => m.userId !== bot.userId)
  );
}

/** Writes an audit trail entry for a bot management action (fire-and-forget safe). */
export async function auditBotAction(
  request: Pick<FastifyRequest, "ip">,
  auth: UserTokenPayload,
  action:
    | "create"
    | "update"
    | "delete"
    | "rotate_token"
    | "rotate_webhook_secret"
    | "attach"
    | "detach",
  bot: Pick<ChatBotRow, "id" | "username">,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await recordAuditLog({
    actorId: auth.sub,
    actorName: auth.displayName,
    actorRole: auth.role,
    action: `chat_bot.${action}`,
    targetType: "chat_bot",
    targetId: bot.id,
    summary: `Бот @${bot.username}: ${action}`,
    metadata,
    ipAddress: request.ip,
  });
}

/** Re-broadcasts bot lists of every chat the bot is attached to (e.g. after enable/disable). */
export async function emitBotsUpdatedEverywhere(
  bot: Pick<ChatBotRow, "id" | "userId">,
): Promise<number> {
  const rows = await db
    .select({ conversationId: conversationBots.conversationId })
    .from(conversationBots)
    .where(eq(conversationBots.botId, bot.id));
  for (const { conversationId } of rows) {
    await emitBotsUpdated(conversationId, "role_changed", bot.userId);
  }
  return rows.length;
}

/**
 * Posts privacy-mode notices to every chat whose `receive_all_messages` was atomically revoked
 * inside the webhook-update transaction.
 */
export async function notifyWebhookReadAllRevoked(
  bot: Pick<ChatBotRow, "username">,
  conversationIds: readonly string[],
): Promise<void> {
  for (const conversationId of conversationIds) {
    await postSystemMessage(
      conversationId,
      `Настройки webhook бота @${bot.username} были обновлены владельцем; режим чтения всех сообщений отключён в целях безопасности.`,
    );
  }
}
