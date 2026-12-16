import { randomBytes, randomInt } from "node:crypto";
import {
  type BotCommandDTO,
  type ChatMessageDTO,
  type PlushkinResponseMode,
  parseBotSlashCommand,
} from "@lsm/shared";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { conversationMembers, type conversations, messages, users } from "../db/schema.js";
import { chatBots, conversationBots } from "../db/schema-chat-telegram.js";
import { HttpError } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import { hashPassword, type UserTokenPayload } from "./auth.js";
import {
  type ChatBotRow,
  canBotPostToConversation,
  emitBotsUpdated,
  HELPER_BOT_USERNAME,
  isKnownBotFree,
  PLUSHKIN_BOT_USERNAME,
  rememberBotFree,
} from "./chat-bot-registry.js";
import {
  BackpressureError,
  callBotWebhook,
  disableFailingBot,
  type LookupImpl,
  recordBotWebhookFailure,
  resetBotWebhookFailures,
  WEBHOOK_FAILURES_BEFORE_DISABLE,
  withBotWebhookSlot,
} from "./chat-bot-webhook.js";
import { assertTopicWritable, touchTopicLastMessage } from "./chat-topics.js";
import { markSenderReadAndNotifyNewMessage } from "./message-events.js";
import { hydrateMessages } from "./message-hydration.js";
import { ensurePlushkinBotUser } from "./plushkin-bot.js";
import { postSystemMessage } from "./system-message.js";

const HELPER_BOT_EMAIL = "helper-bot@lsm.local";
const BOT_REPLY_MAX_LENGTH = 8000;
const ROLL_DEFAULT_SIDES = 6;
const ROLL_MAX_SIDES = 1_000_000;

const PLUSHKIN_COMMANDS: BotCommandDTO[] = [
  { command: "/help", description: "Что умеет Плюшкин" },
  { command: "/summary", description: "Краткая сводка чата" },
  { command: "/tasks", description: "Выделить задачи из обсуждения" },
  { command: "/search", description: "Поиск по источникам" },
  { command: "/decide", description: "Помочь принять решение" },
  { command: "/fast", description: "Быстрый ответ" },
  { command: "/deep", description: "Глубокий анализ" },
];

const HELPER_COMMANDS: BotCommandDTO[] = [
  { command: "/help", description: "Список команд" },
  { command: "/ping", description: "Проверка связи" },
  { command: "/time", description: "Текущее время" },
  { command: "/roll", description: "Бросить кубик: /roll [N]" },
  { command: "/decide", description: "Выбрать вариант: /decide a | b | c" },
];

// --- Pure helpers ---
export function shouldBotReceiveMessage(opts: {
  botUsername: string;
  receiveAllMessages: boolean;
  isDmWithBot: boolean;
  content: string;
  isReplyToBot: boolean;
  botCommands?: readonly BotCommandDTO[];
}): boolean {
  if (opts.isDmWithBot || opts.receiveAllMessages || opts.isReplyToBot) return true;
  const username = opts.botUsername.trim().toLowerCase();
  if (!username) return false;
  const mentionRe = new RegExp(`(^|[^a-z0-9_])@${username}(?![a-z0-9_])`, "i");
  if (mentionRe.test(opts.content)) return true;
  const parsed = parseBotSlashCommand(opts.content);
  if (!parsed) return false;
  if (parsed.targetUsername !== null) return parsed.targetUsername === username;
  if (opts.botCommands === undefined) return true;
  const targetCmd = parsed.command.toLowerCase();
  return opts.botCommands.some((c) => c.command.trim().toLowerCase() === targetCmd);
}

const HELPER_HELP_TEXT = [
  "🤖 Я — Помощник. Команды:",
  ...HELPER_COMMANDS.map((c) => `${c.command} — ${c.description}`),
].join("\n");

export function executeBuiltInHelperCommand(
  command: string,
  args: string,
  senderName: string,
  now: Date = new Date(),
): string | null {
  switch (command.trim().toLowerCase()) {
    case "/help":
    case "/start":
      return HELPER_HELP_TEXT;
    case "/ping":
      return `🏓 pong, ${senderName}!`;
    case "/time": {
      const msk = now.toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
      return `🕒 Сейчас ${msk} (МСК) · ${now.toISOString()} (UTC)`;
    }
    case "/roll": {
      const parsed = Number.parseInt(args.trim(), 10);
      const sides =
        Number.isFinite(parsed) && parsed >= 2
          ? Math.min(parsed, ROLL_MAX_SIDES)
          : ROLL_DEFAULT_SIDES;
      return `🎲 ${senderName} выбрасывает ${randomInt(1, sides + 1)} (1–${sides})`;
    }
    case "/decide": {
      const options = args
        .split(/[|\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (options.length < 2) return "Использование: /decide вариант 1 | вариант 2 | вариант 3";
      return `🤔 Выбираю: ${options[randomInt(0, options.length)]}`;
    }
    default:
      return null;
  }
}

// --- Built-in bots ---
async function ensureHelperBotUser(): Promise<typeof users.$inferSelect> {
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, HELPER_BOT_EMAIL))
    .limit(1);
  if (existing) return existing;
  const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
  const [inserted] = await db
    .insert(users)
    .values({
      email: HELPER_BOT_EMAIL,
      passwordHash,
      displayName: "Помощник",
      fullName: "Помощник — встроенный бот",
      statusEmoji: "🤖",
      statusText: "Команды · /help",
      role: "ai_agent",
      authProvider: "local",
    })
    .onConflictDoNothing({ target: users.email })
    .returning();
  if (inserted) return inserted;
  const [winner] = await db.select().from(users).where(eq(users.email, HELPER_BOT_EMAIL)).limit(1);
  return winner!;
}

export async function ensureBuiltInChatBots(): Promise<void> {
  const [plushkinUser, helperUser] = await Promise.all([
    ensurePlushkinBotUser(),
    ensureHelperBotUser(),
  ]);
  await db
    .insert(chatBots)
    .values([
      {
        userId: plushkinUser.id,
        username: PLUSHKIN_BOT_USERNAME,
        displayName: "Плюшкин",
        description: "ИИ-ассистент LSM.Comms: ответы, сводки, задачи, поиск.",
        kind: "builtin_ai",
        commands: PLUSHKIN_COMMANDS,
        isPublic: true,
      },
      {
        userId: helperUser.id,
        username: HELPER_BOT_USERNAME,
        displayName: "Помощник",
        description: "Встроенный бот с простыми командами: /ping, /time, /roll, /decide.",
        kind: "api",
        commands: HELPER_COMMANDS,
        isPublic: true,
      },
    ])
    .onConflictDoNothing();
}

// --- Posting as a bot ---
export async function postBotMessage(p: {
  bot: Pick<ChatBotRow, "userId" | "displayName">;
  conversationId: string;
  content: string;
  replyToId?: string | null;
  topicId?: string | null;
  threadRootId?: string | null;
}): Promise<ChatMessageDTO> {
  const inserted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId: p.conversationId,
        senderId: p.bot.userId,
        senderName: p.bot.displayName,
        senderRole: "ai_agent",
        type: "text",
        content: p.content.slice(0, BOT_REPLY_MAX_LENGTH),
        replyToId: p.replyToId ?? null,
        threadRootId: p.threadRootId ?? null,
        topicId: p.topicId ?? null,
      })
      .returning();
    if (p.topicId && !p.threadRootId)
      await touchTopicLastMessage(p.topicId, row!.createdAt, row!.id, tx);
    return row!;
  });
  const [dto] = await hydrateMessages([inserted], null, { includeThreadSummaries: false });
  getSocketServer()?.to(`conversation:${p.conversationId}`).emit("message:new", dto!);
  await markSenderReadAndNotifyNewMessage(p.conversationId, dto!);
  return dto!;
}

// --- Dispatch ---
interface BotCandidate {
  bot: ChatBotRow;
  receiveAllMessages: boolean;
  /** `conversation_bots.can_post` (always true for a bot DM). */
  canPost: boolean;
  isDmWithBot: boolean;
}

async function loadBotCandidates(
  conversation: typeof conversations.$inferSelect,
  senderId: string,
): Promise<BotCandidate[]> {
  const [connected, dmPeers] = await Promise.all([
    db
      .select({
        bot: chatBots,
        receiveAllMessages: conversationBots.receiveAllMessages,
        canPost: conversationBots.canPost,
      })
      .from(conversationBots)
      .innerJoin(chatBots, eq(conversationBots.botId, chatBots.id))
      // A link without live membership (bot removed from members) must never receive events.
      .innerJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversationBots.conversationId),
          eq(conversationMembers.userId, chatBots.userId),
        ),
      )
      .where(
        and(eq(conversationBots.conversationId, conversation.id), eq(chatBots.isEnabled, true)),
      ),
    conversation.type === "dm"
      ? db
          .select({ bot: chatBots })
          .from(conversationMembers)
          .innerJoin(chatBots, eq(chatBots.userId, conversationMembers.userId))
          .where(
            and(
              eq(conversationMembers.conversationId, conversation.id),
              ne(conversationMembers.userId, senderId),
              eq(chatBots.isEnabled, true),
            ),
          )
      : Promise.resolve([]),
  ]);
  const byId = new Map<string, BotCandidate>();
  for (const row of connected) {
    byId.set(row.bot.id, {
      bot: row.bot,
      receiveAllMessages: row.receiveAllMessages,
      canPost: row.canPost,
      isDmWithBot: false,
    });
  }
  for (const row of dmPeers) {
    byId.set(row.bot.id, {
      bot: row.bot,
      receiveAllMessages: true,
      canPost: true,
      isDmWithBot: true,
    });
  }
  return Array.from(byId.values()).filter((c) => c.bot.userId !== senderId);
}

/** Helper bot replies in groups only to a recognised command addressed to it (no noise). */
export function resolveHelperBotReply(p: {
  content: string;
  senderName: string;
  isDmWithBot: boolean;
  now?: Date;
}): string | null {
  const parsed = parseBotSlashCommand(p.content);
  if (!p.isDmWithBot) {
    if (!parsed) return null;
    if (parsed.targetUsername !== null && parsed.targetUsername !== HELPER_BOT_USERNAME)
      return null;
    return executeBuiltInHelperCommand(parsed.command, parsed.args, p.senderName, p.now);
  }
  return (
    executeBuiltInHelperCommand(
      parsed?.command ?? "/help",
      parsed?.args ?? "",
      p.senderName,
      p.now,
    ) ?? "Неизвестная команда. Отправьте /help — покажу список."
  );
}

async function loadActiveWebhookBotForSlot(
  botId: string,
  conversationId: string,
  isDmWithBot: boolean,
): Promise<ChatBotRow | null> {
  if (isDmWithBot) {
    const [row] = await db
      .select({ bot: chatBots })
      .from(conversationMembers)
      .innerJoin(chatBots, eq(chatBots.userId, conversationMembers.userId))
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(chatBots.id, botId),
          eq(chatBots.isEnabled, true),
        ),
      )
      .limit(1);
    return row?.bot.webhookUrl && row.bot.kind === "webhook" ? row.bot : null;
  }
  const [row] = await db
    .select({ bot: chatBots })
    .from(conversationBots)
    .innerJoin(chatBots, eq(conversationBots.botId, chatBots.id))
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversationBots.conversationId),
        eq(conversationMembers.userId, chatBots.userId),
      ),
    )
    .where(
      and(
        eq(conversationBots.conversationId, conversationId),
        eq(conversationBots.botId, botId),
        eq(chatBots.isEnabled, true),
      ),
    )
    .limit(1);
  return row?.bot.webhookUrl && row.bot.kind === "webhook" ? row.bot : null;
}

async function handleWebhookFailure(bot: ChatBotRow): Promise<void> {
  if (!recordBotWebhookFailure(bot.id)) return;
  const conversationIds = await disableFailingBot(bot.id);
  for (const conversationId of conversationIds) {
    await postSystemMessage(
      conversationId,
      `Бот @${bot.username} отключён: ${WEBHOOK_FAILURES_BEFORE_DISABLE} доставок webhook подряд завершились ошибкой. Владелец может включить его снова.`,
    );
    await emitBotsUpdated(conversationId, "role_changed", bot.userId);
  }
}

async function loadReplyTargetSenderId(replyToId: string | null): Promise<string | null> {
  if (!replyToId) return null;
  const [row] = await db
    .select({ senderId: messages.senderId })
    .from(messages)
    .where(eq(messages.id, replyToId))
    .limit(1);
  return row?.senderId ?? null;
}

export interface ChatBotDispatchResult {
  dispatched: string[];
  failed: Array<{ botUsername: string; error: string }>;
}

export async function dispatchConnectedChatBots(p: {
  auth: UserTokenPayload;
  conversation: typeof conversations.$inferSelect;
  message: typeof messages.$inferSelect;
  aiMode?: PlushkinResponseMode;
  /** Set when the caller already runs the legacy Плюшкин DM/mention trigger itself. */
  skipPlushkin?: boolean;
  /** Injected by the route layer (Плюшкин turn dispatcher) to keep services route-free. */
  dispatchBuiltinAi?: (args: {
    auth: UserTokenPayload;
    conversation: typeof conversations.$inferSelect;
    message: typeof messages.$inferSelect;
    aiMode?: PlushkinResponseMode;
    isDirectBotChat: boolean;
  }) => Promise<unknown>;
  /** Test hook: deterministic DNS for webhook SSRF checks. */
  lookupImpl?: LookupImpl;
  /** Test hook: lets integration tests reach a loopback webhook receiver. */
  allowPrivateWebhookNetwork?: boolean;
}): Promise<ChatBotDispatchResult> {
  const { auth, conversation, message } = p;
  const result: ChatBotDispatchResult = { dispatched: [], failed: [] };
  if (
    message.type !== "text" ||
    message.senderRole === "ai_agent" ||
    auth.role === "ai_agent" ||
    auth.role === "guest"
  ) {
    return result;
  }
  if (isKnownBotFree(conversation.id)) return result;
  const candidates = await loadBotCandidates(conversation, auth.sub);
  if (candidates.length === 0) {
    rememberBotFree(conversation.id);
    return result;
  }

  const replyTargetSenderId = await loadReplyTargetSenderId(message.replyToId);
  const parsed = parseBotSlashCommand(message.content);
  const inGroupLike = conversation.type !== "dm";

  /** Bots never moderate: re-check live enablement, link/membership and topic right before posting. */
  const reply = async (candidate: BotCandidate, content: string): Promise<void> => {
    const { bot } = candidate;
    if (!candidate.canPost) {
      console.warn(`[chat-bots] @${bot.username} reply skipped: can_post=false`, conversation.id);
      return;
    }
    const [freshBot] = await db.select().from(chatBots).where(eq(chatBots.id, bot.id)).limit(1);
    if (!freshBot?.isEnabled) {
      console.warn(`[chat-bots] @${bot.username} reply skipped: bot disabled`, conversation.id);
      return;
    }
    if (!(await canBotPostToConversation(freshBot, conversation))) {
      console.warn(
        `[chat-bots] @${bot.username} reply skipped: permission revoked mid-flight`,
        conversation.id,
      );
      return;
    }
    try {
      await assertTopicWritable(conversation.id, message.topicId, { canModerate: false });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      console.warn(`[chat-bots] @${bot.username} reply skipped: ${err.message}`, conversation.id);
      return;
    }
    await postBotMessage({
      bot: freshBot,
      conversationId: conversation.id,
      content,
      replyToId: inGroupLike ? message.id : null,
      topicId: message.topicId,
      threadRootId: message.threadRootId,
    });
  };

  await Promise.all(
    candidates.map(async (candidate) => {
      const { bot, receiveAllMessages, isDmWithBot } = candidate;
      const shouldReceive = shouldBotReceiveMessage({
        botUsername: bot.username,
        receiveAllMessages,
        isDmWithBot,
        content: message.content,
        isReplyToBot: replyTargetSenderId === bot.userId,
        botCommands: bot.commands,
      });
      if (!shouldReceive) return;
      try {
        if (bot.kind === "builtin_ai") {
          if (bot.username !== PLUSHKIN_BOT_USERNAME || p.skipPlushkin || !p.dispatchBuiltinAi)
            return;
          await p.dispatchBuiltinAi({
            auth,
            conversation,
            message,
            ...(p.aiMode ? { aiMode: p.aiMode } : {}),
            isDirectBotChat: isDmWithBot,
          });
        } else if (bot.username === HELPER_BOT_USERNAME) {
          const text = resolveHelperBotReply({
            content: message.content,
            senderName: auth.displayName,
            isDmWithBot,
          });
          if (!text) return;
          await reply(candidate, text);
        } else if (bot.kind === "webhook" && bot.webhookUrl) {
          const payload = {
            event: "message",
            bot: { id: bot.id, username: bot.username },
            conversation: {
              id: conversation.id,
              type: conversation.type,
              title: conversation.title,
            },
            message: {
              id: message.id,
              content: message.content,
              replyToId: message.replyToId,
              topicId: message.topicId,
              createdAt: message.createdAt.toISOString(),
            },
            sender: { id: auth.sub, displayName: auth.displayName },
            command: parsed?.command ?? null,
            args: parsed?.args ?? null,
          };
          let delivery: { delivered: boolean; reply: string | null };
          try {
            delivery = await withBotWebhookSlot(bot.id, async () => {
              const freshBot = await loadActiveWebhookBotForSlot(
                bot.id,
                conversation.id,
                isDmWithBot,
              );
              if (!freshBot) return { delivered: false, reply: null };
              const replyText = await callBotWebhook(freshBot, payload, {
                lookupImpl: p.lookupImpl,
                allowPrivateNetwork: p.allowPrivateWebhookNetwork,
              });
              return { delivered: true, reply: replyText };
            });
          } catch (err) {
            // Load shedding (queue full) is not the bot's fault: never trips the circuit breaker.
            if (err instanceof BackpressureError) {
              console.warn(`[chat-bots] @${bot.username} delivery dropped: ${err.message}`);
              return;
            }
            await handleWebhookFailure(bot);
            throw err;
          }
          if (!delivery.delivered) return;
          resetBotWebhookFailures(bot.id);
          if (delivery.reply) await reply(candidate, delivery.reply);
        } else {
          return;
        }
        result.dispatched.push(bot.username);
      } catch (err) {
        result.failed.push({
          botUsername: bot.username,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }),
  );
  return result;
}
