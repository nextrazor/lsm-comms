/**
 * Real PostgreSQL + Fastify + S3 integration tests for the Feedback Bots (LSM.AI & Comms),
 * channel comments & reaction status lifecycle, L1 provider status monitor, and external API.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after } from "node:test";
import multipart from "@fastify/multipart";
import { FEEDBACK_TOKEN_HEADER } from "@lsm/shared";
import { eq, inArray } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { ensureFeedbackTables } from "../src/db/ensure-feedback.js";
import { db, pool } from "../src/db/index.js";
import {
  attachments,
  conversations,
  feedbackTickets,
  messages,
  providerHealthChecks,
  providerIncidents,
  users,
} from "../src/db/schema.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerAttachmentRoutes, stopAttachmentRouteTimers } from "../src/routes/attachments.js";
import { registerChatBotRoutes } from "../src/routes/chat-bots.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";
import { registerFeedbackRoutes } from "../src/routes/feedback.js";
import {
  signUserToken,
  stopAuthCacheCleanup,
  type UserTokenPayload,
} from "../src/services/auth.js";
import { ensureBuiltInChatBots } from "../src/services/chat-bot-dispatch.js";
import {
  ensureFeedbackSystem,
  loadFeedbackBotBundleByProduct,
} from "../src/services/feedback-bots.js";
import {
  handleFeedbackChannelComment,
  handleFeedbackChannelReaction,
} from "../src/services/feedback-channel.js";
import { handleFeedbackBotDmMessage } from "../src/services/feedback-dm.js";
import {
  parseStatuspageSummary,
  pollAllProviderStatuses,
} from "../src/services/provider-status.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
  console.warn("[feedback-pg.test] PostgreSQL unavailable — skipping real-PG feedback suite");
} else {
  const createdUserIds: string[] = [];
  const createdConvIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdIncidentIds: string[] = [];
  const createdHealthProviders: string[] = [];

  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 10 } });
  registerApiErrorHandler(app);
  await registerChatBotRoutes(app);
  await registerConversationRoutes(app);
  await registerAttachmentRoutes(app);
  await registerFeedbackRoutes(app);
  await app.ready();

  await ensureFeedbackTables();
  await ensureBuiltInChatBots();
  await ensureFeedbackSystem();

  async function createTestUser(role: "admin" | "employee", label: string) {
    const id = randomUUID();
    const email = `fb-test-${label}-${id.slice(0, 8)}@test.lsm.local`;
    const [row] = await db
      .insert(users)
      .values({
        id,
        email,
        passwordHash: "hash-not-used",
        displayName: `Test ${label}`,
        fullName: `Test ${label}`,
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
    const token = await signUserToken({
      id: row!.id,
      role: row!.role,
      displayName: row!.displayName,
    });
    return { user: row!, payload, token };
  }

  after(async () => {
    try {
      if (createdTicketIds.length > 0) {
        const tRows = await db
          .select({ postId: feedbackTickets.channelPostMessageId })
          .from(feedbackTickets)
          .where(inArray(feedbackTickets.id, createdTicketIds));
        const postIds = tRows.map((r) => r.postId);
        await db.delete(feedbackTickets).where(inArray(feedbackTickets.id, createdTicketIds));
        if (postIds.length > 0) {
          await db.delete(messages).where(inArray(messages.threadRootId, postIds));
          await db.delete(messages).where(inArray(messages.id, postIds));
        }
      }
      if (createdConvIds.length > 0) {
        await db.delete(conversations).where(inArray(conversations.id, createdConvIds));
      }
      if (createdIncidentIds.length > 0) {
        await db.delete(providerIncidents).where(inArray(providerIncidents.id, createdIncidentIds));
      }
      if (createdHealthProviders.length > 0) {
        await db
          .delete(providerHealthChecks)
          .where(inArray(providerHealthChecks.provider, createdHealthProviders));
      }
      if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    } finally {
      stopSocketTimers();
      stopAuthCacheCleanup();
      stopAttachmentRouteTimers();
      await app.close();
      await pool.end();
    }
  });

  test("DM feedback bot accepts text + screenshot, mirrors channel comments, ignores /internal, and tracks reactions", async () => {
    const admin = await createTestUser("admin", "AdminSupport");
    const employee = await createTestUser("employee", "Reporter");
    await ensureFeedbackSystem();

    const dmRes = await app.inject({
      method: "POST",
      url: "/api/v1/feedback/lsm_ai/dm",
      headers: { authorization: `Bearer ${employee.token}` },
      payload: {},
    });
    assert.equal(dmRes.statusCode, 200);
    const dmBody = dmRes.json() as { conversation: { id: string } };
    const dmId = dmBody.conversation.id;
    createdConvIds.push(dmId);

    const [dmConv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, dmId))
      .limit(1);

    const [userMsg] = await db
      .insert(messages)
      .values({
        conversationId: dmId,
        senderId: employee.user.id,
        senderName: employee.user.displayName,
        senderRole: "employee",
        type: "text",
        content: "Редактор таблиц в LSM.AI сбрасывает фокус при нажатии Tab",
      })
      .returning();

    const handled = await handleFeedbackBotDmMessage({
      auth: employee.payload,
      conversation: dmConv!,
      message: userMsg!,
    });
    assert.equal(handled, true);

    const [ticket] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.dmConversationId, dmId))
      .limit(1);
    assert.ok(ticket, "ticket must be created");
    createdTicketIds.push(ticket.id);
    assert.equal(ticket.product, "lsm_ai");
    assert.equal(ticket.status, "new");
    assert.match(ticket.ticketCode, /^AI-\d{4}$/);

    // Follow-up attachment message in DM attaches to the same ticket as a channel comment
    const [attMsg] = await db
      .insert(messages)
      .values({
        conversationId: dmId,
        senderId: employee.user.id,
        senderName: employee.user.displayName,
        senderRole: "employee",
        type: "media",
        content: "Вот скриншот проблемы",
      })
      .returning();
    await db.insert(attachments).values({
      messageId: attMsg!.id,
      conversationId: dmId,
      s3Key: `feedback/test-${randomUUID()}.png`,
      fileName: "table-bug.png",
      mimeType: "image/png",
      sizeBytes: TINY_PNG.length,
      kind: "image",
    });

    await handleFeedbackBotDmMessage({
      auth: employee.payload,
      conversation: dmConv!,
      message: attMsg!,
    });

    const [afterAtt] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id))
      .limit(1);
    assert.equal(afterAtt?.attachmentsCount, 1);

    // Internal comment by support must NOT mirror to user DM
    const [internalComment] = await db
      .insert(messages)
      .values({
        conversationId: ticket.channelConversationId,
        senderId: admin.user.id,
        senderName: admin.user.displayName,
        senderRole: "admin",
        type: "text",
        content: "/internal проверим воспроизведение на macOS",
        threadRootId: ticket.channelPostMessageId,
      })
      .returning();
    const internalMirrored = await handleFeedbackChannelComment({
      conversationId: ticket.channelConversationId,
      threadRootId: ticket.channelPostMessageId,
      message: internalComment!,
      actorName: admin.user.displayName,
      actorUserId: admin.user.id,
    });
    assert.equal(internalMirrored, false);

    // Public support comment mirrors to user DM and sets waiting_user
    const [publicComment] = await db
      .insert(messages)
      .values({
        conversationId: ticket.channelConversationId,
        senderId: admin.user.id,
        senderName: admin.user.displayName,
        senderRole: "admin",
        type: "text",
        content: "Подскажите, какая версия LSM.AI у вас установлена?",
        threadRootId: ticket.channelPostMessageId,
      })
      .returning();
    const publicMirrored = await handleFeedbackChannelComment({
      conversationId: ticket.channelConversationId,
      threadRootId: ticket.channelPostMessageId,
      message: publicComment!,
      actorName: admin.user.displayName,
      actorUserId: admin.user.id,
    });
    assert.equal(publicMirrored, true);

    const dmMessages = await db.select().from(messages).where(eq(messages.conversationId, dmId));
    assert.ok(
      dmMessages.some((m) => m.content.includes("Подскажите, какая версия LSM.AI")),
      "public support comment must arrive in user DM",
    );
    assert.equal(
      dmMessages.some((m) => m.content.includes("/internal")),
      false,
      "internal comment must never leak to user DM",
    );

    // Reaction 👀 -> in_progress, then ✅ -> resolved, then removing ✅ reverts to in_progress
    const react1 = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${ticket.channelConversationId}/messages/${ticket.channelPostMessageId}/reactions`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { emoji: "👀" },
    });
    assert.equal(react1.statusCode, 200);
    await handleFeedbackChannelReaction({
      conversationId: ticket.channelConversationId,
      messageId: ticket.channelPostMessageId,
      emoji: "👀",
      added: true,
      actorUserId: admin.user.id,
      actorName: admin.user.displayName,
    });
    let [refreshed] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id))
      .limit(1);
    assert.equal(refreshed?.status, "in_progress");

    const react2 = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${ticket.channelConversationId}/messages/${ticket.channelPostMessageId}/reactions`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { emoji: "✅" },
    });
    assert.equal(react2.statusCode, 200);
    await handleFeedbackChannelReaction({
      conversationId: ticket.channelConversationId,
      messageId: ticket.channelPostMessageId,
      emoji: "✅",
      added: true,
      actorUserId: admin.user.id,
      actorName: admin.user.displayName,
    });
    [refreshed] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id))
      .limit(1);
    assert.equal(refreshed?.status, "resolved");
    assert.ok(refreshed?.resolvedAt, "resolvedAt must be populated");

    const [postMsg] = await db
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.id, ticket.channelPostMessageId))
      .limit(1);
    assert.ok(postMsg?.content.includes("Выполнено"), "channel post status badge must update");

    // Removing ✅ reverts back to 👀 -> in_progress
    const react2Off = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${ticket.channelConversationId}/messages/${ticket.channelPostMessageId}/reactions`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { emoji: "✅" },
    });
    assert.equal(react2Off.statusCode, 200);
    await handleFeedbackChannelReaction({
      conversationId: ticket.channelConversationId,
      messageId: ticket.channelPostMessageId,
      emoji: "✅",
      added: false,
      actorUserId: admin.user.id,
      actorName: admin.user.displayName,
    });
    [refreshed] = await db
      .select()
      .from(feedbackTickets)
      .where(eq(feedbackTickets.id, ticket.id))
      .limit(1);
    assert.equal(refreshed?.status, "in_progress");
  });

  test("L1 provider monitor polls statuspage v2, serves incidents API, and flags API tickets", async () => {
    const admin = await createTestUser("admin", "AdminL1");
    const employee = await createTestUser("employee", "ApiAuthor");

    // Rotate feedback API token for lsm_ai
    const rotRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/feedback/bots/lsm_ai/rotate-token",
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {},
    });
    assert.equal(rotRes.statusCode, 200);
    const { apiToken } = rotRes.json() as { apiToken: string };
    assert.ok(apiToken.startsWith("lsmfb_"));

    // Product scoping: lsm_ai token cannot post to comms or access admin
    const wrongProduct = await app.inject({
      method: "POST",
      url: "/api/v1/feedback/comms/tickets",
      headers: { [FEEDBACK_TOKEN_HEADER]: apiToken },
      payload: { message: "Should be forbidden for wrong product" },
    });
    assert.equal(wrongProduct.statusCode, 403);

    const adminForbidden = await app.inject({
      method: "GET",
      url: "/api/v1/admin/feedback/overview",
      headers: { authorization: `Bearer ${apiToken}` },
    });
    assert.equal(adminForbidden.statusCode, 401);

    // Local mock Statuspage v2 server that flips between outage and operational
    let activeOutage = true;
    const providerKey = `test_provider_${randomUUID().slice(0, 6)}`;
    createdHealthProviders.push(providerKey);

    const server: Server = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      const payload = activeOutage
        ? {
            page: { url: "https://status.example.test" },
            status: { indicator: "major", description: "Partial System Outage" },
            components: [{ name: "Claude API", status: "major_outage" }],
            incidents: [
              {
                id: "inc-mock-99",
                name: "Elevated 529 errors on Claude API",
                status: "investigating",
                impact: "major",
                shortlink: "https://status.example.test/incidents/99",
                components: [{ name: "Claude API" }],
                incident_updates: [{ body: "We are mitigating upstream capacity limits." }],
              },
            ],
          }
        : {
            page: { url: "https://status.example.test" },
            status: { indicator: "none", description: "All Systems Operational" },
            components: [{ name: "Claude API", status: "operational" }],
            incidents: [],
          };
      res.end(JSON.stringify(payload));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;

    try {
      const poll1 = await pollAllProviderStatuses({
        allowPrivateNetwork: true,
        targets: [
          {
            provider: providerKey,
            providerName: "Mock Anthropic",
            products: ["lsm_ai"],
            checkKind: "statuspage_v2",
            url: `http://127.0.0.1:${port}/summary.json`,
            statusPageUrl: "https://status.example.test",
            keywords: ["claude", "mock-outage-kw"],
          },
        ],
      });
      const autoInc = poll1.incidents.find((i) => i.provider === providerKey);
      assert.ok(autoInc, "statuspage poll must create active auto-incident");
      createdIncidentIds.push(autoInc.id);

      // Incidents API returns active problem list using X-Feedback-Token
      const incRes = await app.inject({
        method: "GET",
        url: "/api/v1/feedback/lsm_ai/incidents",
        headers: { [FEEDBACK_TOKEN_HEADER]: apiToken },
      });
      assert.equal(incRes.statusCode, 200);
      const incBody = incRes.json() as {
        hasActiveIssues: boolean;
        incidents: Array<{ id: string; provider: string }>;
      };
      assert.equal(incBody.hasActiveIssues, true);
      assert.ok(incBody.incidents.some((i) => i.id === autoInc.id));

      // Submit external API feedback (JSON + base64 screenshot) linked by author.email
      const submitRes = await app.inject({
        method: "POST",
        url: "/api/v1/feedback/lsm_ai/tickets",
        headers: { [FEEDBACK_TOKEN_HEADER]: apiToken },
        payload: {
          title: "Ошибка при работе с Claude",
          category: "bug",
          message: "Запрос падает с mock-outage-kw и 529",
          author: {
            name: employee.user.displayName,
            email: employee.user.email,
            login: "api_author",
          },
          metadata: { appVersion: "0.8.6", os: "macOS", provider: "modelproxy-claude" },
          attachments: [
            {
              fileName: "error-screen.png",
              mimeType: "image/png",
              base64: TINY_PNG.toString("base64"),
            },
          ],
        },
      });
      assert.equal(submitRes.statusCode, 201);
      const submitBody = submitRes.json() as {
        ok: boolean;
        ticket: {
          id: string;
          ticketCode: string;
          status: string;
          attachmentsCount: number;
          linkedCommsUser: boolean;
        };
        triage: { isProviderIssue: boolean; matchedIncident: { id: string } | null };
      };
      createdTicketIds.push(submitBody.ticket.id);
      assert.equal(submitBody.ticket.status, "provider_issue");
      assert.equal(submitBody.ticket.attachmentsCount, 1);
      assert.equal(submitBody.ticket.linkedCommsUser, true);
      assert.equal(submitBody.triage.isProviderIssue, true);
      assert.equal(submitBody.triage.matchedIncident?.id, autoInc.id);

      // Clean up auto-opened DM for this employee
      const [createdTicketRow] = await db
        .select({ dmId: feedbackTickets.dmConversationId })
        .from(feedbackTickets)
        .where(eq(feedbackTickets.id, submitBody.ticket.id))
        .limit(1);
      if (createdTicketRow?.dmId) createdConvIds.push(createdTicketRow.dmId);

      // Add follow-up comment via API and fetch detail
      const commentRes = await app.inject({
        method: "POST",
        url: `/api/v1/feedback/lsm_ai/tickets/${submitBody.ticket.ticketCode}/comments`,
        headers: { [FEEDBACK_TOKEN_HEADER]: apiToken },
        payload: { message: "Приложил дополнительные логи", authorName: "ApiAuthor" },
      });
      assert.equal(commentRes.statusCode, 201);

      const detailRes = await app.inject({
        method: "GET",
        url: `/api/v1/feedback/lsm_ai/tickets/${submitBody.ticket.ticketCode}`,
        headers: { [FEEDBACK_TOKEN_HEADER]: apiToken },
      });
      assert.equal(detailRes.statusCode, 200);
      const detailBody = detailRes.json() as { comments: Array<{ content: string }> };
      assert.ok(detailBody.comments.some((c) => c.content.includes("дополнительные логи")));

      // Submit via multipart/form-data with PNG + log file
      const boundary = "----LsmFeedbackBoundary77";
      const mpBody = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nMultipart test\r\n` +
            `--${boundary}\r\nContent-Disposition: form-data; name="message"\r\n\r\nОтправка через multipart с двумя файлами\r\n` +
            `--${boundary}\r\nContent-Disposition: form-data; name="authorName"\r\n\r\nВнешний пользователь\r\n` +
            `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="shot.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        TINY_PNG,
        Buffer.from(
          `\r\n--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="app.log"\r\nContent-Type: text/plain\r\n\r\nERROR 500 sample log\r\n` +
            `--${boundary}--\r\n`,
        ),
      ]);
      const mpRes = await app.inject({
        method: "POST",
        url: "/api/v1/feedback/lsm_ai/tickets",
        headers: {
          [FEEDBACK_TOKEN_HEADER]: apiToken,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: mpBody,
      });
      assert.equal(mpRes.statusCode, 201);
      const mpJson = mpRes.json() as { ticket: { id: string; attachmentsCount: number } };
      createdTicketIds.push(mpJson.ticket.id);
      assert.equal(mpJson.ticket.attachmentsCount, 2);

      // Flip statuspage mock back to operational -> incident auto-resolves
      activeOutage = false;
      await pollAllProviderStatuses({
        allowPrivateNetwork: true,
        targets: [
          {
            provider: providerKey,
            providerName: "Mock Anthropic",
            products: ["lsm_ai"],
            checkKind: "statuspage_v2",
            url: `http://127.0.0.1:${port}/summary.json`,
            statusPageUrl: "https://status.example.test",
            keywords: ["claude", "mock-outage-kw"],
          },
        ],
      });
      const [resolvedRow] = await db
        .select({ status: providerIncidents.status, resolvedAt: providerIncidents.resolvedAt })
        .from(providerIncidents)
        .where(eq(providerIncidents.id, autoInc.id))
        .limit(1);
      assert.equal(resolvedRow?.status, "resolved");
      assert.ok(resolvedRow?.resolvedAt);

      // Verify both products exist in admin overview
      const overviewRes = await app.inject({
        method: "GET",
        url: "/api/v1/admin/feedback/overview",
        headers: { authorization: `Bearer ${admin.token}` },
      });
      assert.equal(overviewRes.statusCode, 200);
      const overview = overviewRes.json() as { bots: Array<{ product: string }> };
      const products = overview.bots.map((b) => b.product).sort();
      assert.deepEqual(products, ["comms", "lsm_ai"]);
      const commsBundle = await loadFeedbackBotBundleByProduct("comms");
      assert.equal(commsBundle.bot.username, "comms_feedback");

      const parsedDegraded = parseStatuspageSummary(
        {
          status: { indicator: "minor", description: "Degraded Performance" },
          components: [{ name: "Claude Code", status: "degraded_performance" }],
          incidents: [],
        },
        {
          provider: "anthropic",
          providerName: "Anthropic",
          statusPageUrl: "https://status.claude.com",
        },
      );
      assert.equal(parsedDegraded.status, "degraded");
      assert.equal(parsedDegraded.incidents.length, 1);
      assert.deepEqual(parsedDegraded.incidents[0]?.affectedComponents, ["Claude Code"]);
    } finally {
      server.close();
    }
  });
}
