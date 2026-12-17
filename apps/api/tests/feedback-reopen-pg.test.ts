/**
 * Real PostgreSQL integration tests for reopening closed feedback tickets when the author
 * replies to a status-updated DM notice or adds an external API comment.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { and, desc, eq, inArray } from "drizzle-orm";
import { ensureFeedbackTables } from "../src/db/ensure-feedback.js";
import { db, pool } from "../src/db/index.js";
import { conversations, feedbackTickets, messages, reactions, users } from "../src/db/schema.js";
import { stopAuthCacheCleanup, type UserTokenPayload } from "../src/services/auth.js";
import { ensureBuiltInChatBots } from "../src/services/chat-bot-dispatch.js";
import { findOrCreateBotDm } from "../src/services/chat-bot-registry.js";
import { addExternalFeedbackComment } from "../src/services/feedback-api-ingest.js";
import {
  ensureFeedbackSystem,
  loadFeedbackBotBundleByProduct,
} from "../src/services/feedback-bots.js";
import { handleFeedbackChannelReaction } from "../src/services/feedback-channel.js";
import { handleFeedbackBotDmMessage } from "../src/services/feedback-dm.js";

async function isPostgresReady(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

const pgAvailable = await isPostgresReady();

if (!pgAvailable) {
  console.warn("[feedback-reopen-pg.test] PostgreSQL unavailable — skipping suite");
} else {
  const createdUserIds: string[] = [];
  const createdConvIds: string[] = [];
  const createdTicketIds: string[] = [];

  await ensureFeedbackTables();
  await ensureBuiltInChatBots();
  await ensureFeedbackSystem();

  async function createTestUser(role: "admin" | "employee", label: string) {
    const id = randomUUID();
    const email = `fb-reopen-${label}-${id.slice(0, 8)}@test.lsm.local`;
    const [row] = await db
      .insert(users)
      .values({
        id,
        email,
        passwordHash: "hash-not-used",
        displayName: `Reopen ${label}`,
        fullName: `Reopen ${label}`,
        role,
        authProvider: "local",
      })
      .returning();
    createdUserIds.push(row!.id);
    const payload: UserTokenPayload = {
      kind: "user",
      sub: row!.id,
      role: row!.role,
      displayName: row!.displayName,
    };
    return { user: row!, payload };
  }

  after(async () => {
    try {
      if (createdTicketIds.length > 0) {
        const rows = await db
          .select({ postId: feedbackTickets.channelPostMessageId })
          .from(feedbackTickets)
          .where(inArray(feedbackTickets.id, createdTicketIds));
        const postIds = rows.map((r) => r.postId);
        await db.delete(feedbackTickets).where(inArray(feedbackTickets.id, createdTicketIds));
        if (postIds.length > 0) {
          await db.delete(messages).where(inArray(messages.threadRootId, postIds));
          await db.delete(messages).where(inArray(messages.id, postIds));
        }
      }
      if (createdConvIds.length > 0) {
        await db.delete(conversations).where(inArray(conversations.id, createdConvIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    } finally {
      stopAuthCacheCleanup();
      await pool.end();
    }
  });

  test("replying to a resolved DM status notice reopens the ticket, clears terminal reactions, and restores post badge", async () => {
    const admin = await createTestUser("admin", "admin");
    const emp = await createTestUser("employee", "emp");
    const bundle = await loadFeedbackBotBundleByProduct("lsm_ai");
    const channelId = bundle.config.channelConversationId!;

    const { conversationId: dmId } = await findOrCreateBotDm(emp.payload, bundle.bot);
    createdConvIds.push(dmId);
    const [dmConv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, dmId))
      .limit(1);

    // 1. User opens a ticket via DM
    const [initialMsg] = await db
      .insert(messages)
      .values({
        conversationId: dmId,
        senderId: emp.user.id,
        senderName: emp.user.displayName,
        senderRole: "employee",
        type: "text",
        content: "Экспорт в PDF обрезает правый край таблицы",
      })
      .returning();
    assert.equal(
      await handleFeedbackBotDmMessage({
        auth: emp.payload,
        conversation: dmConv!,
        message: initialMsg!,
      }),
      true,
    );

    const [ticket] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.dmConversationId, dmId))
      .orderBy(desc(feedbackTickets.createdAt))
      .limit(1);
    assert.ok(ticket);
    createdTicketIds.push(ticket.id);

    // 2. Support marks ticket as resolved via ✅ reaction
    await db.insert(reactions).values({
      messageId: ticket.channelPostMessageId,
      userId: admin.user.id,
      emoji: "✅",
    });
    assert.equal(
      await handleFeedbackChannelReaction({
        conversationId: channelId,
        messageId: ticket.channelPostMessageId,
        emoji: "✅",
        added: true,
        actorUserId: admin.user.id,
        actorName: admin.user.displayName,
      }),
      true,
    );

    const [resolvedTicket] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id));
    assert.equal(resolvedTicket?.status, "resolved");
    assert.ok(resolvedTicket?.resolvedAt);

    // Find the bot's status-update notice in DM ("Статус обращения ... обновлён: Выполнено")
    const dmMsgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, dmId))
      .orderBy(desc(messages.createdAt));
    const statusNotice = dmMsgs.find((m) => m.content.includes("Выполнено"));
    assert.ok(statusNotice, "Expected bot status notice in DM");

    // 3. User replies directly to that status notice complaining the issue still persists
    const [reopenMsg] = await db
      .insert(messages)
      .values({
        conversationId: dmId,
        senderId: emp.user.id,
        senderName: emp.user.displayName,
        senderRole: "employee",
        type: "text",
        content: "Нет, всё равно обрезает на второй странице!",
        replyToId: statusNotice.id,
      })
      .returning();
    assert.equal(
      await handleFeedbackBotDmMessage({
        auth: emp.payload,
        conversation: dmConv!,
        message: reopenMsg!,
      }),
      true,
    );

    // Verify ticket is reopened, resolvedAt cleared, terminal ✅ reaction removed, and post badge restored
    const [reopenedTicket] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id));
    assert.equal(reopenedTicket?.status, "new");
    assert.equal(reopenedTicket?.resolvedAt, null);
    assert.equal(reopenedTicket?.resolvedById, null);

    const remainingReactions = await db
      .select()
      .from(reactions)
      .where(eq(reactions.messageId, ticket.channelPostMessageId));
    assert.equal(
      remainingReactions.some((r) => r.emoji === "✅"),
      false,
      "Terminal ✅ reaction should be cleared on reopen",
    );

    const [postAfter] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, ticket.channelPostMessageId));
    assert.ok(postAfter?.content.includes("Статус: 🆕 **Новое**"));

    const threadComments = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, channelId),
          eq(messages.threadRootId, ticket.channelPostMessageId),
        ),
      );
    assert.ok(
      threadComments.some((c) => c.content.includes("Обращение переоткрыто автором")),
      "Expected reopen marker in channel thread",
    );

    // 4. Reject ticket with ❌ and verify external API comment also reopens it
    await db.insert(reactions).values({
      messageId: ticket.channelPostMessageId,
      userId: admin.user.id,
      emoji: "❌",
    });
    await handleFeedbackChannelReaction({
      conversationId: channelId,
      messageId: ticket.channelPostMessageId,
      emoji: "❌",
      added: true,
      actorUserId: admin.user.id,
      actorName: admin.user.displayName,
    });
    const [rejectedTicket] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id));
    assert.equal(rejectedTicket?.status, "rejected");

    await addExternalFeedbackComment({
      product: "lsm_ai",
      ticketCode: ticket.ticketCode,
      message: "Воспроизвели снова на свежей сборке",
      authorName: emp.user.displayName,
      files: [],
    });

    const [reopenedViaApi] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id));
    assert.equal(reopenedViaApi?.status, "new");
    assert.equal(reopenedViaApi?.resolvedAt, null);

    const reactionsAfterApi = await db
      .select()
      .from(reactions)
      .where(eq(reactions.messageId, ticket.channelPostMessageId));
    assert.equal(
      reactionsAfterApi.some((r) => r.emoji === "❌"),
      false,
      "Terminal ❌ reaction should be cleared on API reopen",
    );
  });
}
