import { randomBytes } from "node:crypto";
import {
  attachBotToConversationSchema,
  botApiSendMessageSchema,
  createChatBotSchema,
  updateChatBotSchema,
  updateConversationBotSchema,
} from "@lsm/shared";
import { and, asc, count, eq, inArray, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  conversationMembers,
  conversationRestrictions,
  conversations,
  messages,
  users,
} from "../db/schema.js";
import { chatBots, conversationBots } from "../db/schema-chat-telegram.js";
import { fireAndForget } from "../lib/async-helpers.js";
import { assertUuid, HttpError, parseBody, pgErrorCode, requireEmployee } from "../lib/http.js";
import { hashPassword } from "../services/auth.js";
import { postBotMessage } from "../services/chat-bot-dispatch.js";
import {
  assertSafeWebhookUrl,
  auditBotAction,
  authenticateBot,
  canBotPostToConversation,
  canUseBot,
  emitBotsUpdated,
  emitBotsUpdatedEverywhere,
  findOrCreateBotDm,
  generateBotApiToken,
  invalidateBotFreeConversationCache,
  isBuiltInBot,
  isHumanDisplayNameTaken,
  isReservedBotDisplayName,
  isReservedBotUsername,
  listConversationBots,
  loadBotOrThrow,
  loadConversationBot,
  loadManageableBot,
  notifyWebhookReadAllRevoked,
  PLUSHKIN_BOT_USERNAME,
  requireConversationAccess,
  toChatBotDTO,
} from "../services/chat-bot-registry.js";
import {
  encryptBotWebhookSecret,
  generateBotWebhookSecret,
  resetBotWebhookFailures,
} from "../services/chat-bot-webhook.js";
import { assertTopicWritable } from "../services/chat-topics.js";
import { getSummary } from "../services/conversation-summary.js";
import { notifyConversationMembers } from "../services/message-events.js";
import { chatRateLimits } from "../services/rate-limit.js";
import { postSystemMessage } from "../services/system-message.js";

const MAX_BOTS_LISTED = 100;
const MAX_BOTS_PER_USER = 20;

export async function registerChatBotRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/bots", async (request) => {
    const auth = await requireEmployee(request);
    const rows = await db
      .select()
      .from(chatBots)
      .where(
        auth.role === "admin"
          ? undefined
          : or(
              and(eq(chatBots.isPublic, true), eq(chatBots.isEnabled, true)),
              eq(chatBots.createdById, auth.sub),
            ),
      )
      .orderBy(asc(chatBots.createdAt))
      .limit(MAX_BOTS_LISTED);
    return { bots: rows.map((row) => toChatBotDTO(row, auth)) };
  });

  app.post("/api/v1/bots", async (request, reply) => {
    const auth = await requireEmployee(request);
    const data = parseBody(createChatBotSchema, request.body);
    chatRateLimits.botCreate.consumeOrThrow(auth.sub, "Слишком часто создаются боты");
    if (isReservedBotUsername(data.username))
      throw new HttpError(409, "Это имя бота зарезервировано");
    if (isReservedBotDisplayName(data.displayName))
      throw new HttpError(400, "Это отображаемое имя зарезервировано");
    if (await isHumanDisplayNameTaken(data.displayName))
      throw new HttpError(409, "Это отображаемое имя уже используется сотрудником");
    if (data.webhookUrl) await assertSafeWebhookUrl(data.webhookUrl);
    if (auth.role !== "admin") {
      const [owned] = await db
        .select({ total: count() })
        .from(chatBots)
        .where(eq(chatBots.createdById, auth.sub));
      if ((owned?.total ?? 0) >= MAX_BOTS_PER_USER)
        throw new HttpError(400, `Достигнут лимит ботов (${MAX_BOTS_PER_USER})`);
    }
    // Every webhook bot gets a verifiable secret; it is returned exactly once.
    const webhookSecret =
      data.webhookSecret ?? (data.webhookUrl ? generateBotWebhookSecret() : null);
    const [taken] = await db
      .select({ id: chatBots.id })
      .from(chatBots)
      .where(eq(chatBots.username, data.username))
      .limit(1);
    if (taken) throw new HttpError(409, "Имя бота уже занято");

    const { rawToken, tokenHash, tokenPrefix } = generateBotApiToken();
    const passwordHash = await hashPassword(randomBytes(24).toString("hex"));
    const created = await db
      .transaction(async (tx) => {
        const [botUser] = await tx
          .insert(users)
          .values({
            email: `bot.${data.username}@bots.lsm.local`,
            passwordHash,
            displayName: data.displayName,
            fullName: data.displayName,
            bio: data.description ?? null,
            statusEmoji: "🤖",
            role: "ai_agent",
            authProvider: "local",
          })
          .returning();
        const [bot] = await tx
          .insert(chatBots)
          .values({
            userId: botUser!.id,
            username: data.username,
            displayName: data.displayName,
            description: data.description ?? null,
            kind: data.webhookUrl ? "webhook" : "api",
            webhookUrl: data.webhookUrl ?? null,
            webhookSecret: webhookSecret ? encryptBotWebhookSecret(webhookSecret) : null,
            tokenHash,
            tokenPrefix,
            commands: data.commands,
            isPublic: data.isPublic,
            createdById: auth.sub,
          })
          .returning();
        return bot!;
      })
      .catch((err: unknown) => {
        if (pgErrorCode(err) === "23505") throw new HttpError(409, "Имя бота уже занято");
        throw err;
      });
    fireAndForget(auditBotAction(request, auth, "create", created), app.log, "auditBot");
    return reply.code(201).send({
      bot: toChatBotDTO(created, auth),
      apiToken: rawToken,
      ...(webhookSecret ? { webhookSecret } : {}),
    });
  });

  app.patch<{ Params: { botId: string } }>("/api/v1/bots/:botId", async (request) => {
    const auth = await requireEmployee(request);
    const bot = await loadManageableBot(request.params.botId, auth);
    const data = parseBody(updateChatBotSchema, request.body);
    if (isBuiltInBot(bot) && (data.webhookUrl !== undefined || data.webhookSecret !== undefined))
      throw new HttpError(400, "Webhook встроенных ботов изменить нельзя");
    if (data.webhookUrl && data.webhookUrl !== bot.webhookUrl)
      await assertSafeWebhookUrl(data.webhookUrl);
    if (!isBuiltInBot(bot) && data.displayName !== undefined) {
      if (isReservedBotDisplayName(data.displayName))
        throw new HttpError(400, "Это отображаемое имя зарезервировано");
      if (await isHumanDisplayNameTaken(data.displayName))
        throw new HttpError(409, "Это отображаемое имя уже используется сотрудником");
    }
    const nextWebhookUrl = data.webhookUrl !== undefined ? data.webhookUrl : bot.webhookUrl;
    const keptSecret = data.webhookSecret !== undefined ? data.webhookSecret : bot.webhookSecret;
    // Explicit or auto-generated secrets are encrypted at rest and returned once.
    const newSecret =
      data.webhookSecret ?? (nextWebhookUrl && !keptSecret ? generateBotWebhookSecret() : null);
    const encryptedNextSecret = newSecret ? encryptBotWebhookSecret(newSecret) : null;
    const webhookChanged = data.webhookUrl !== undefined && data.webhookUrl !== bot.webhookUrl;
    const visibilityChanged = data.isPublic !== undefined && data.isPublic !== bot.isPublic;
    const enabledChanged = data.isEnabled !== undefined && data.isEnabled !== bot.isEnabled;
    const commandsChanged =
      data.commands !== undefined && JSON.stringify(data.commands) !== JSON.stringify(bot.commands);
    const displayNameChanged =
      data.displayName !== undefined && data.displayName !== bot.displayName;
    const descriptionChanged =
      data.description !== undefined && data.description !== bot.description;

    const { updated, revokedConversationIds } = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(chatBots)
        .set({
          ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.webhookUrl !== undefined
            ? { webhookUrl: data.webhookUrl, kind: data.webhookUrl ? "webhook" : "api" }
            : {}),
          ...(encryptedNextSecret
            ? { webhookSecret: encryptedNextSecret }
            : data.webhookSecret !== undefined
              ? { webhookSecret: data.webhookSecret }
              : {}),
          ...(data.commands !== undefined ? { commands: data.commands } : {}),
          ...(data.isPublic !== undefined ? { isPublic: data.isPublic } : {}),
          ...(data.isEnabled !== undefined ? { isEnabled: data.isEnabled } : {}),
          updatedAt: new Date(),
        })
        .where(eq(chatBots.id, bot.id))
        .returning();
      if (data.displayName !== undefined || data.description !== undefined) {
        await tx
          .update(users)
          .set({
            ...(data.displayName !== undefined
              ? { displayName: data.displayName, fullName: data.displayName }
              : {}),
            ...(data.description !== undefined ? { bio: data.description } : {}),
          })
          .where(eq(users.id, bot.userId));
      }
      let revokedIds: string[] = [];
      if (webhookChanged) {
        const revokedRows = await tx
          .update(conversationBots)
          .set({ receiveAllMessages: false })
          .where(
            and(eq(conversationBots.botId, bot.id), eq(conversationBots.receiveAllMessages, true)),
          )
          .returning({ conversationId: conversationBots.conversationId });
        revokedIds = Array.from(new Set(revokedRows.map((r) => r.conversationId)));
      }
      return { updated: row!, revokedConversationIds: revokedIds };
    });
    resetBotWebhookFailures(bot.id);
    invalidateBotFreeConversationCache();
    if (revokedConversationIds.length > 0)
      await notifyWebhookReadAllRevoked(bot, revokedConversationIds);
    if (
      webhookChanged ||
      enabledChanged ||
      commandsChanged ||
      displayNameChanged ||
      descriptionChanged
    ) {
      await emitBotsUpdatedEverywhere(updated);
    }
    fireAndForget(
      auditBotAction(request, auth, "update", bot, {
        fields: Object.keys(data).filter((k) => k !== "webhookSecret"),
        webhookChanged,
        visibilityChanged,
      }),
      app.log,
      "auditBot",
    );
    return {
      bot: toChatBotDTO(updated, auth),
      ...(newSecret ? { webhookSecret: newSecret } : {}),
    };
  });

  app.post<{ Params: { botId: string } }>(
    "/api/v1/bots/:botId/rotate-webhook-secret",
    async (request) => {
      const auth = await requireEmployee(request);
      const bot = await loadManageableBot(request.params.botId, auth);
      if (isBuiltInBot(bot)) throw new HttpError(400, "Webhook встроенных ботов изменить нельзя");
      const webhookSecret = generateBotWebhookSecret();
      const [updated] = await db
        .update(chatBots)
        .set({ webhookSecret: encryptBotWebhookSecret(webhookSecret), updatedAt: new Date() })
        .where(eq(chatBots.id, bot.id))
        .returning();
      fireAndForget(
        auditBotAction(request, auth, "rotate_webhook_secret", bot),
        app.log,
        "auditBot",
      );
      return { bot: toChatBotDTO(updated!, auth), webhookSecret };
    },
  );

  app.post<{ Params: { botId: string } }>("/api/v1/bots/:botId/rotate-token", async (request) => {
    const auth = await requireEmployee(request);
    const bot = await loadManageableBot(request.params.botId, auth);
    if (isBuiltInBot(bot)) throw new HttpError(400, "У встроенных ботов нет API-токена");
    const { rawToken, tokenHash, tokenPrefix } = generateBotApiToken();
    const [updated] = await db
      .update(chatBots)
      .set({ tokenHash, tokenPrefix, updatedAt: new Date() })
      .where(eq(chatBots.id, bot.id))
      .returning();
    fireAndForget(auditBotAction(request, auth, "rotate_token", bot), app.log, "auditBot");
    return { bot: toChatBotDTO(updated!, auth), apiToken: rawToken };
  });

  app.delete<{ Params: { botId: string } }>("/api/v1/bots/:botId", async (request) => {
    const auth = await requireEmployee(request);
    const bot = await loadManageableBot(request.params.botId, auth);
    if (isBuiltInBot(bot)) throw new HttpError(400, "Встроенных ботов удалить нельзя");
    const attached = await db
      .select({ conversationId: conversationBots.conversationId })
      .from(conversationBots)
      .where(eq(conversationBots.botId, bot.id));
    await db.transaction(async (tx) => {
      await tx.delete(chatBots).where(eq(chatBots.id, bot.id));
      await tx.delete(users).where(eq(users.id, bot.userId));
    });
    for (const { conversationId } of attached.slice(0, 100)) {
      await emitBotsUpdated(conversationId, "removed", bot.userId);
    }
    resetBotWebhookFailures(bot.id);
    fireAndForget(
      auditBotAction(request, auth, "delete", bot, { attachedCount: attached.length }),
      app.log,
      "auditBot",
    );
    return { ok: true };
  });

  app.post<{ Params: { botId: string } }>("/api/v1/bots/:botId/dm", async (request, reply) => {
    const auth = await requireEmployee(request);
    const bot = await loadBotOrThrow(request.params.botId);
    if (!canUseBot(bot, auth)) throw new HttpError(403, "Бот недоступен");
    const { conversationId, created } = await findOrCreateBotDm(auth, bot);
    if (created) await notifyConversationMembers(conversationId);
    return reply
      .code(created ? 201 : 200)
      .send({ conversation: await getSummary(conversationId, auth.sub) });
  });

  app.get<{ Params: { id: string } }>("/api/v1/conversations/:id/bots", async (request) => {
    const auth = await requireEmployee(request);
    const access = await requireConversationAccess(auth, request.params.id, "read");
    return { bots: await listConversationBots(access.conversation.id) };
  });

  app.post<{ Params: { id: string } }>("/api/v1/conversations/:id/bots", async (request, reply) => {
    const auth = await requireEmployee(request);
    const { conversation } = await requireConversationAccess(auth, request.params.id, "manage");
    if (conversation.type !== "group" && conversation.type !== "channel")
      throw new HttpError(400, "Ботов можно подключать только к группам и каналам");
    const data = parseBody(attachBotToConversationSchema, request.body);
    const bot = await loadBotOrThrow(data.botId);
    if (!canUseBot(bot, auth)) throw new HttpError(403, "Бот недоступен");
    const inserted = await db.transaction(async (tx) => {
      const [link] = await tx
        .insert(conversationBots)
        .values({
          conversationId: conversation.id,
          botId: bot.id,
          addedById: auth.sub,
          receiveAllMessages: data.receiveAllMessages,
          canPost: data.canPost,
        })
        .onConflictDoNothing()
        .returning({ id: conversationBots.id });
      if (!link) return false;
      await tx
        .insert(conversationMembers)
        .values({
          conversationId: conversation.id,
          userId: bot.userId,
          role: data.canPost ? "member" : "readonly",
        })
        .onConflictDoNothing();
      if (bot.username === PLUSHKIN_BOT_USERNAME) {
        await tx
          .delete(conversationRestrictions)
          .where(
            and(
              eq(conversationRestrictions.conversationId, conversation.id),
              eq(conversationRestrictions.userId, bot.userId),
            ),
          );
      }
      return true;
    });
    if (!inserted) throw new HttpError(409, "Бот уже подключён к этому чату");
    await postSystemMessage(conversation.id, `Бот @${bot.username} подключён к чату`);
    await emitBotsUpdated(conversation.id, "added", bot.userId);
    fireAndForget(
      auditBotAction(request, auth, "attach", bot, { conversationId: conversation.id }),
      app.log,
      "auditBot",
    );
    const bots = await listConversationBots(conversation.id);
    return reply.code(201).send({ bot: bots.find((b) => b.botId === bot.id), bots });
  });

  app.patch<{ Params: { id: string; botId: string } }>(
    "/api/v1/conversations/:id/bots/:botId",
    async (request) => {
      const auth = await requireEmployee(request);
      const { conversation } = await requireConversationAccess(auth, request.params.id, "manage");
      const botId = assertUuid(request.params.botId, 404, "Бот не найден");
      const data = parseBody(updateConversationBotSchema, request.body);
      const [link] = await db
        .update(conversationBots)
        .set({
          ...(data.receiveAllMessages !== undefined
            ? { receiveAllMessages: data.receiveAllMessages }
            : {}),
          ...(data.canPost !== undefined ? { canPost: data.canPost } : {}),
        })
        .where(
          and(
            eq(conversationBots.conversationId, conversation.id),
            eq(conversationBots.botId, botId),
          ),
        )
        .returning();
      if (!link) throw new HttpError(404, "Бот не подключён к этому чату");
      const bot = await loadConversationBot(conversation.id, botId);
      if (data.canPost !== undefined) {
        await db
          .update(conversationMembers)
          .set({ role: data.canPost ? "member" : "readonly" })
          .where(
            and(
              eq(conversationMembers.conversationId, conversation.id),
              eq(conversationMembers.userId, bot.botUserId),
              inArray(conversationMembers.role, ["member", "readonly"]),
            ),
          );
      }
      await emitBotsUpdated(conversation.id, "role_changed", bot.botUserId);
      return { bot };
    },
  );

  app.delete<{ Params: { id: string; botId: string } }>(
    "/api/v1/conversations/:id/bots/:botId",
    async (request) => {
      const auth = await requireEmployee(request);
      const { conversation } = await requireConversationAccess(auth, request.params.id, "manage");
      const botId = assertUuid(request.params.botId, 404, "Бот не найден");
      const bot = await loadConversationBot(conversation.id, botId);
      await db.transaction(async (tx) => {
        await tx
          .delete(conversationBots)
          .where(
            and(
              eq(conversationBots.conversationId, conversation.id),
              eq(conversationBots.botId, botId),
            ),
          );
        await tx
          .delete(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, conversation.id),
              eq(conversationMembers.userId, bot.botUserId),
            ),
          );
        if (bot.username === PLUSHKIN_BOT_USERNAME) {
          const vals = { bannedAt: new Date(), updatedById: auth.sub, updatedAt: new Date() };
          await tx
            .insert(conversationRestrictions)
            .values({ conversationId: conversation.id, userId: bot.botUserId, ...vals })
            .onConflictDoUpdate({
              target: [conversationRestrictions.conversationId, conversationRestrictions.userId],
              set: vals,
            });
        }
      });
      await postSystemMessage(conversation.id, `Бот @${bot.username} отключён от чата`);
      await emitBotsUpdated(conversation.id, "removed", bot.botUserId);
      fireAndForget(
        auditBotAction(
          request,
          auth,
          "detach",
          { id: botId, username: bot.username },
          {
            conversationId: conversation.id,
          },
        ),
        app.log,
        "auditBot",
      );
      return { ok: true };
    },
  );

  app.post("/api/v1/bot-api/messages", async (request, reply) => {
    const bot = await authenticateBot(request.headers.authorization);
    chatRateLimits.botApiMessages.consumeOrThrow(bot.id, "Превышен лимит сообщений бота");
    const data = parseBody(botApiSendMessageSchema, request.body);
    const [conversation] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, data.conversationId))
      .limit(1);
    if (!conversation) throw new HttpError(404, "Чат не найден");
    if (!(await canBotPostToConversation(bot, conversation)))
      throw new HttpError(403, "Бот не может писать в этот чат");
    if (data.replyToId) {
      const [target] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.id, data.replyToId), eq(messages.conversationId, conversation.id)))
        .limit(1);
      if (!target) throw new HttpError(400, "Сообщение для ответа не найдено в этом чате");
    }
    // Bots never moderate: closed topics reject them (403), foreign/deleted topics 404.
    const resolvedTopicId = await assertTopicWritable(conversation.id, data.topicId, {
      canModerate: false,
    });
    const message = await postBotMessage({
      bot,
      conversationId: conversation.id,
      content: data.content,
      replyToId: data.replyToId ?? null,
      topicId: resolvedTopicId,
    });
    return reply.code(201).send({ message });
  });
}
