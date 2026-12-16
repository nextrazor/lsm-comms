import { createHash, randomBytes } from "node:crypto";
import {
  type AdminFeedbackOverviewDTO,
  type BotCommandDTO,
  FEEDBACK_BOT_PRESETS,
  FEEDBACK_PRODUCTS,
  type FeedbackBotConfigDTO,
  type FeedbackProduct,
  type FeedbackTicketDTO,
  type UpdateFeedbackBotInput,
} from "@lsm/shared";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import {
  chatBots,
  conversationBots,
  conversationMembers,
  conversations,
  feedbackBots,
  feedbackTickets,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { hashPassword, type UserTokenPayload } from "./auth.js";
import { postBotMessage } from "./chat-bot-dispatch.js";
import { type ChatBotRow, findOrCreateBotDm } from "./chat-bot-registry.js";
import { getSummary } from "./conversation-summary.js";
import { notifyConversationMembers } from "./message-events.js";
import { listProviderHealthChecks, listProviderIncidents } from "./provider-status.js";

const FEEDBACK_TOKEN_PREFIX_LEN = 14;
const AUTH_HEADER_RE = /^(?:Bearer|Token|Bot)\s+(\S+)$/i;

const FEEDBACK_BOT_COMMANDS: readonly BotCommandDTO[] = [
  { command: "/help", description: "Как отправить обратную связь и скриншоты" },
  { command: "/new", description: "Начать новое обращение" },
  { command: "/status", description: "Мои обращения и статус провайдеров" },
  { command: "/incidents", description: "Текущие проблемы на стороне провайдеров" },
  { command: "/close", description: "Закрыть текущее открытое обращение" },
];

type FeedbackBotRow = typeof feedbackBots.$inferSelect;
export interface FeedbackBotBundle {
  config: FeedbackBotRow;
  bot: ChatBotRow;
}

function hashFeedbackToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function generateFeedbackIngestToken(): {
  rawToken: string;
  tokenHash: string;
  tokenPrefix: string;
} {
  const rawToken = `lsmfb_${randomBytes(24).toString("hex")}`;
  return {
    rawToken,
    tokenHash: hashFeedbackToken(rawToken),
    tokenPrefix: rawToken.slice(0, FEEDBACK_TOKEN_PREFIX_LEN),
  };
}

function extractFeedbackApiToken(
  authorization: string | undefined,
  headerToken: string | string[] | undefined,
): string | null {
  const direct = Array.isArray(headerToken) ? headerToken[0] : headerToken;
  if (direct?.trim().startsWith("lsmfb_")) return direct.trim();
  const bearer = AUTH_HEADER_RE.exec(authorization?.trim() ?? "")?.[1];
  if (bearer?.startsWith("lsmfb_")) return bearer;
  if (direct?.trim()) return direct.trim();
  return null;
}

export async function authenticateFeedbackToken(
  authorization: string | undefined,
  headerToken: string | string[] | undefined,
): Promise<FeedbackBotBundle | null> {
  const raw = extractFeedbackApiToken(authorization, headerToken);
  if (!raw) return null;
  const hash = hashFeedbackToken(raw);
  const [row] = await db
    .select({ config: feedbackBots, bot: chatBots })
    .from(feedbackBots)
    .innerJoin(chatBots, eq(feedbackBots.botId, chatBots.id))
    .where(eq(feedbackBots.ingestTokenHash, hash))
    .limit(1);
  return row ?? null;
}

async function ensureFeedbackBotUser(product: FeedbackProduct): Promise<typeof users.$inferSelect> {
  const preset = FEEDBACK_BOT_PRESETS[product];
  const [existing] = await db.select().from(users).where(eq(users.email, preset.botEmail)).limit(1);
  if (existing) return existing;
  const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
  const [inserted] = await db
    .insert(users)
    .values({
      email: preset.botEmail,
      passwordHash,
      displayName: preset.botDisplayName,
      fullName: preset.botDisplayName,
      bio: preset.botDescription,
      statusEmoji: product === "lsm_ai" ? "🧠" : "💬",
      statusText: "Обратная связь · /help",
      role: "ai_agent",
      authProvider: "local",
    })
    .onConflictDoNothing({ target: users.email })
    .returning();
  if (inserted) return inserted;
  const [winner] = await db.select().from(users).where(eq(users.email, preset.botEmail)).limit(1);
  return winner!;
}

async function ensureFeedbackChannelAdmins(channelId: string, botUserId: string): Promise<void> {
  await pool.query(
    `INSERT INTO conversation_members (conversation_id, user_id, role)
     SELECT $1::uuid, u.id, 'admin'
     FROM users u
     WHERE (u.role = 'admin' AND u.is_blocked = false) OR u.id = $2::uuid
     ON CONFLICT (conversation_id, user_id) DO NOTHING`,
    [channelId, botUserId],
  );
}

async function ensureFeedbackChannel(
  product: FeedbackProduct,
  botUserId: string,
  botId: string,
): Promise<string> {
  const preset = FEEDBACK_BOT_PRESETS[product];
  const [existing] = await db
    .select({ id: conversations.id, commentsEnabled: conversations.commentsEnabled })
    .from(conversations)
    .where(and(eq(conversations.type, "channel"), eq(conversations.title, preset.channelTitle)))
    .limit(1);

  let channelId = existing?.id;
  if (!channelId) {
    const [created] = await db
      .insert(conversations)
      .values({
        type: "channel",
        title: preset.channelTitle,
        description: preset.channelDescription,
        tags: ["обратная связь", product === "lsm_ai" ? "lsm.ai" : "lsm.comms"],
        isBroadcast: true,
        isPublic: false,
        commentsEnabled: true,
        isExternalAllowed: false,
        createdById: botUserId,
      })
      .returning({ id: conversations.id });
    channelId = created!.id;
  } else if (!existing!.commentsEnabled) {
    await db
      .update(conversations)
      .set({ commentsEnabled: true })
      .where(eq(conversations.id, channelId));
  }

  await ensureFeedbackChannelAdmins(channelId, botUserId);
  await db
    .insert(conversationBots)
    .values({
      conversationId: channelId,
      botId,
      receiveAllMessages: false,
      canPost: true,
    })
    .onConflictDoNothing();

  return channelId;
}

/** Ensures both feedback bots (`@lsm_ai_feedback`, `@comms_feedback`) and their channels exist. */
export async function ensureFeedbackSystem(): Promise<void> {
  for (const product of FEEDBACK_PRODUCTS) {
    const preset = FEEDBACK_BOT_PRESETS[product];
    const botUser = await ensureFeedbackBotUser(product);

    const [existingChatBot] = await db
      .select()
      .from(chatBots)
      .where(eq(chatBots.username, preset.botUsername))
      .limit(1);

    let botRow = existingChatBot;
    if (!botRow) {
      const [inserted] = await db
        .insert(chatBots)
        .values({
          userId: botUser.id,
          username: preset.botUsername,
          displayName: preset.botDisplayName,
          description: preset.botDescription,
          kind: "api",
          commands: [...FEEDBACK_BOT_COMMANDS],
          isPublic: true,
          isEnabled: true,
        })
        .onConflictDoNothing()
        .returning();
      botRow =
        inserted ??
        (
          await db.select().from(chatBots).where(eq(chatBots.username, preset.botUsername)).limit(1)
        )[0]!;
    }

    const [existingCfg] = await db
      .select()
      .from(feedbackBots)
      .where(eq(feedbackBots.product, product))
      .limit(1);

    const envToken =
      product === "lsm_ai" ? env.FEEDBACK_LSM_AI_API_TOKEN : env.FEEDBACK_COMMS_API_TOKEN;

    if (!existingCfg) {
      const channelId = await ensureFeedbackChannel(product, botUser.id, botRow.id);
      await db
        .insert(feedbackBots)
        .values({
          product,
          botId: botRow.id,
          channelConversationId: channelId,
          ticketPrefix: preset.ticketPrefix,
          nextTicketSeq: 1,
          isEnabled: true,
          autoTriageEnabled: true,
          ingestTokenHash: envToken ? hashFeedbackToken(envToken) : null,
          ingestTokenPrefix: envToken ? envToken.slice(0, FEEDBACK_TOKEN_PREFIX_LEN) : null,
          welcomeMessage: preset.welcomeMessage,
        })
        .onConflictDoNothing();
    } else {
      const updates: Partial<typeof feedbackBots.$inferInsert> = {};
      if (!existingCfg.channelConversationId) {
        updates.channelConversationId = await ensureFeedbackChannel(product, botUser.id, botRow.id);
      } else {
        await ensureFeedbackChannelAdmins(existingCfg.channelConversationId, botUser.id);
      }
      if (!existingCfg.ingestTokenHash && envToken) {
        updates.ingestTokenHash = hashFeedbackToken(envToken);
        updates.ingestTokenPrefix = envToken.slice(0, FEEDBACK_TOKEN_PREFIX_LEN);
      }
      if (Object.keys(updates).length > 0) {
        await db
          .update(feedbackBots)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(feedbackBots.id, existingCfg.id));
      }
    }
  }
}

export async function loadFeedbackBotBundleByProduct(
  product: FeedbackProduct,
): Promise<FeedbackBotBundle> {
  let [row] = await db
    .select({ config: feedbackBots, bot: chatBots })
    .from(feedbackBots)
    .innerJoin(chatBots, eq(feedbackBots.botId, chatBots.id))
    .where(eq(feedbackBots.product, product))
    .limit(1);
  if (!row) {
    await ensureFeedbackSystem();
    [row] = await db
      .select({ config: feedbackBots, bot: chatBots })
      .from(feedbackBots)
      .innerJoin(chatBots, eq(feedbackBots.botId, chatBots.id))
      .where(eq(feedbackBots.product, product))
      .limit(1);
  }
  if (!row) throw new HttpError(404, "Бот обратной связи не найден");
  return row;
}

export async function loadFeedbackBotBundleByUserId(
  botUserId: string,
): Promise<FeedbackBotBundle | null> {
  const [row] = await db
    .select({ config: feedbackBots, bot: chatBots })
    .from(feedbackBots)
    .innerJoin(chatBots, eq(feedbackBots.botId, chatBots.id))
    .where(eq(chatBots.userId, botUserId))
    .limit(1);
  return row ?? null;
}

export async function loadFeedbackBotBundleByChannelId(
  channelConversationId: string,
): Promise<FeedbackBotBundle | null> {
  const [row] = await db
    .select({ config: feedbackBots, bot: chatBots })
    .from(feedbackBots)
    .innerJoin(chatBots, eq(feedbackBots.botId, chatBots.id))
    .where(eq(feedbackBots.channelConversationId, channelConversationId))
    .limit(1);
  return row ?? null;
}

export function toFeedbackTicketDTO(row: typeof feedbackTickets.$inferSelect): FeedbackTicketDTO {
  return {
    id: row.id,
    product: row.product,
    ticketCode: row.ticketCode,
    source: row.source,
    status: row.status,
    category: row.category,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    authorEmail: row.authorEmail,
    authorLogin: row.authorLogin,
    channelConversationId: row.channelConversationId,
    channelPostMessageId: row.channelPostMessageId,
    title: row.title,
    summary: row.summary,
    metadata: row.metadata ?? null,
    matchedIncidentId: row.matchedIncidentId,
    matchedProvider: row.matchedProvider,
    linkedCommsUser: Boolean(row.authorUserId),
    attachmentsCount: row.attachmentsCount,
    resolvedAt: toIsoOrNull(row.resolvedAt),
    lastActivityAt: toIso(row.lastActivityAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

async function toFeedbackBotConfigDTO(
  bundle: FeedbackBotBundle,
  counts?: { open: number; total: number },
): Promise<FeedbackBotConfigDTO> {
  let channelTitle: string | null = null;
  if (bundle.config.channelConversationId) {
    const [ch] = await db
      .select({ title: conversations.title })
      .from(conversations)
      .where(eq(conversations.id, bundle.config.channelConversationId))
      .limit(1);
    channelTitle = ch?.title ?? null;
  }
  return {
    id: bundle.config.id,
    product: bundle.config.product,
    botId: bundle.bot.id,
    botUserId: bundle.bot.userId,
    botUsername: bundle.bot.username,
    botDisplayName: bundle.bot.displayName,
    channelConversationId: bundle.config.channelConversationId,
    channelTitle,
    ticketPrefix: bundle.config.ticketPrefix,
    isEnabled: bundle.config.isEnabled && bundle.bot.isEnabled,
    autoTriageEnabled: bundle.config.autoTriageEnabled,
    hasIngestToken: Boolean(bundle.config.ingestTokenHash),
    ingestTokenPrefix: bundle.config.ingestTokenPrefix,
    welcomeMessage: bundle.config.welcomeMessage,
    openTicketsCount: counts?.open ?? 0,
    totalTicketsCount: counts?.total ?? 0,
    createdAt: toIso(bundle.config.createdAt),
    updatedAt: toIso(bundle.config.updatedAt),
  };
}

export async function openFeedbackBotDmForUser(auth: UserTokenPayload, product: FeedbackProduct) {
  const bundle = await loadFeedbackBotBundleByProduct(product);
  if (!bundle.config.isEnabled || !bundle.bot.isEnabled) {
    throw new HttpError(403, "Бот обратной связи временно отключён");
  }
  const { conversationId, created } = await findOrCreateBotDm(auth, bundle.bot);
  if (created) {
    await notifyConversationMembers(conversationId);
    const welcome =
      bundle.config.welcomeMessage?.trim() || FEEDBACK_BOT_PRESETS[product].welcomeMessage;
    await postBotMessage({ bot: bundle.bot, conversationId, content: welcome });
  }
  const [conversation, botDto] = await Promise.all([
    getSummary(conversationId, auth.sub),
    toFeedbackBotConfigDTO(bundle),
  ]);
  return { conversation, bot: botDto };
}

export async function rotateFeedbackBotToken(product: FeedbackProduct): Promise<{
  bot: FeedbackBotConfigDTO;
  apiToken: string;
}> {
  const bundle = await loadFeedbackBotBundleByProduct(product);
  const { rawToken, tokenHash, tokenPrefix } = generateFeedbackIngestToken();
  const [updated] = await db
    .update(feedbackBots)
    .set({ ingestTokenHash: tokenHash, ingestTokenPrefix: tokenPrefix, updatedAt: new Date() })
    .where(eq(feedbackBots.id, bundle.config.id))
    .returning();
  return {
    bot: await toFeedbackBotConfigDTO({ config: updated!, bot: bundle.bot }),
    apiToken: rawToken,
  };
}

export async function updateFeedbackBotConfig(
  product: FeedbackProduct,
  input: UpdateFeedbackBotInput,
): Promise<FeedbackBotConfigDTO> {
  const bundle = await loadFeedbackBotBundleByProduct(product);
  if (input.channelConversationId) {
    const [ch] = await db
      .select({ id: conversations.id, type: conversations.type })
      .from(conversations)
      .where(eq(conversations.id, input.channelConversationId))
      .limit(1);
    if (ch?.type !== "channel") {
      throw new HttpError(400, "Для приёма обратной связи можно привязать только канал");
    }
    await db
      .update(conversations)
      .set({ commentsEnabled: true })
      .where(eq(conversations.id, ch.id));
    await db
      .insert(conversationMembers)
      .values({ conversationId: ch.id, userId: bundle.bot.userId, role: "admin" })
      .onConflictDoNothing();
    await db
      .insert(conversationBots)
      .values({
        conversationId: ch.id,
        botId: bundle.bot.id,
        receiveAllMessages: false,
        canPost: true,
      })
      .onConflictDoNothing();
  }
  const [updated] = await db
    .update(feedbackBots)
    .set({
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.autoTriageEnabled !== undefined
        ? { autoTriageEnabled: input.autoTriageEnabled }
        : {}),
      ...(input.channelConversationId !== undefined
        ? { channelConversationId: input.channelConversationId }
        : {}),
      ...(input.welcomeMessage !== undefined ? { welcomeMessage: input.welcomeMessage } : {}),
      updatedAt: new Date(),
    })
    .where(eq(feedbackBots.id, bundle.config.id))
    .returning();
  if (input.isEnabled !== undefined) {
    await db
      .update(chatBots)
      .set({ isEnabled: input.isEnabled, updatedAt: new Date() })
      .where(eq(chatBots.id, bundle.bot.id));
  }
  return toFeedbackBotConfigDTO({
    config: updated!,
    bot: { ...bundle.bot, isEnabled: input.isEnabled ?? bundle.bot.isEnabled },
  });
}

export async function getAdminFeedbackOverview(): Promise<AdminFeedbackOverviewDTO> {
  await ensureFeedbackSystem();
  const [botRows, ticketStats, incidents, providers, recentTickets, channelRows] =
    await Promise.all([
      db
        .select({ config: feedbackBots, bot: chatBots })
        .from(feedbackBots)
        .innerJoin(chatBots, eq(feedbackBots.botId, chatBots.id))
        .orderBy(asc(feedbackBots.product)),
      db
        .select({
          product: feedbackTickets.product,
          total: sql<number>`count(*)::int`,
          open: sql<number>`count(*) filter (where ${feedbackTickets.status} not in ('resolved','rejected'))::int`,
        })
        .from(feedbackTickets)
        .groupBy(feedbackTickets.product),
      listProviderIncidents({ includeResolved: true, limit: 40 }),
      listProviderHealthChecks(),
      db.select().from(feedbackTickets).orderBy(desc(feedbackTickets.lastActivityAt)).limit(40),
      db
        .select({
          id: conversations.id,
          title: conversations.title,
          commentsEnabled: conversations.commentsEnabled,
        })
        .from(conversations)
        .where(and(eq(conversations.type, "channel"), ne(conversations.title, "")))
        .orderBy(asc(conversations.title))
        .limit(100),
    ]);

  const statsMap = new Map(ticketStats.map((s) => [s.product, { open: s.open, total: s.total }]));
  const bots = await Promise.all(
    botRows.map((b) => toFeedbackBotConfigDTO(b, statsMap.get(b.config.product))),
  );
  return {
    bots,
    incidents,
    providers,
    recentTickets: recentTickets.map(toFeedbackTicketDTO),
    channels: channelRows.map((c) => ({
      id: c.id,
      title: c.title ?? "Канал без названия",
      commentsEnabled: c.commentsEnabled,
    })),
  };
}

export async function findCommsUserByEmail(
  email: string | undefined,
): Promise<typeof users.$inferSelect | null> {
  const clean = email?.trim().toLowerCase();
  if (!clean) return null;
  const [user] = await db
    .select()
    .from(users)
    .where(
      and(
        sql`lower(${users.email}) = ${clean}`,
        inArray(users.role, ["admin", "employee"]),
        eq(users.isBlocked, false),
      ),
    )
    .limit(1);
  return user ?? null;
}
