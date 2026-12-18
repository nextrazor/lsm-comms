import { createHash } from "node:crypto";
import dns from "node:dns";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import compress from "@fastify/compress";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import type { DeploySettingsDTO } from "@lsm/shared";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { ensureFeedbackTables } from "./db/ensure-feedback.js";
import { ensureMeetingReminderTables } from "./db/ensure-meeting-reminders.js";
import { ensureMessageFormattingAndQuoteColumns } from "./db/ensure-message-columns.js";
import { ensureSystemMetricsTables } from "./db/ensure-system-metrics.js";
import { ensureWhiteboardTables } from "./db/ensure-whiteboards.js";
import { db, isTransientDbConnectionError, pool } from "./db/index.js";
import { aiAgents } from "./db/schema.js";
import { env } from "./env.js";
import { HttpError, isFileTooLargeError } from "./lib/http.js";
import { attachSocketServer, stopSocketTimers } from "./realtime/socket.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerAiConfigRoutes } from "./routes/ai-config.js";
import { registerAttachmentRoutes, stopAttachmentRouteTimers } from "./routes/attachments.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerBreakoutRoutes } from "./routes/breakouts.js";
import { registerCallRoutes, stopCallTimers } from "./routes/calls.js";
import { registerChatBanRoutes } from "./routes/chat-bans.js";
import { registerChatBotRoutes } from "./routes/chat-bots.js";
import { registerChatInviteRoutes } from "./routes/chat-invites.js";
import { registerChatTopicsRoutes } from "./routes/chat-topics.js";
import { registerConnectorRoutes } from "./routes/connector.js";
import { registerConversationCallsRoutes } from "./routes/conversation-calls.js";
import { registerConversationRoutes } from "./routes/conversations.js";
import { registerDeviceRoutes } from "./routes/devices.js";
import { registerEmojiPackRoutes } from "./routes/emoji-packs.js";
import { registerExchangeRoutes, stopExchangeRouteTimers } from "./routes/exchange.js";
import { dispatchDueScheduledMail } from "./routes/exchange-mail-scheduled.js";
import { registerFeedbackRoutes } from "./routes/feedback.js";
import { registerFolderRoutes } from "./routes/folders.js";
import { registerGroupVideoChatRoutes } from "./routes/group-video-chat.js";
import { registerMediaLibraryRoutes } from "./routes/media-library.js";
import { registerMeetingLinkArtifactRoutes } from "./routes/meeting-link-artifacts.js";
import { registerMeetingRoutes } from "./routes/meetings.js";
import { registerMessengerRoutes } from "./routes/messenger.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import { registerPlushkinChatRoutes } from "./routes/plushkin-chat.js";
import { registerProfileRoutes } from "./routes/profile.js";
import { registerPushRoutes } from "./routes/push.js";
import { registerReleaseChannelRoutes } from "./routes/release-channels.js";
import { registerSystemMetricsRoutes } from "./routes/system-metrics.js";
import { registerUpdateRoutes } from "./routes/updates.js";
import {
  ensureAttachmentTranscriptColumns,
  registerVoiceTranscriptionRoutes,
} from "./routes/voice-transcription.js";
import { registerWhiteboardFileRoutes } from "./routes/whiteboard-files.js";
import { registerWhiteboardFolderRoutes } from "./routes/whiteboard-folders.js";
import { registerWhiteboardMeetingRoutes } from "./routes/whiteboard-meetings.js";
import { registerWhiteboardTrashRoutes } from "./routes/whiteboard-trash.js";
import { registerWhiteboardRoutes } from "./routes/whiteboards.js";
import {
  startWebhookRetryDispatcher,
  stopWebhookRetryDispatcher,
} from "./services/ai-connector.js";
import { AuthServiceUnavailableError, stopAuthCacheCleanup } from "./services/auth.js";
import { startBreakoutTimerReaper, stopBreakoutTimerReaper } from "./services/breakout-rooms.js";
import { ensureBuiltInChatBots } from "./services/chat-bot-dispatch.js";
import { evaluateDeployReadiness, isLoopbackAddress } from "./services/deploy-readiness.js";
import {
  startExchangeBackgroundSync,
  stopExchangeBackgroundSync,
} from "./services/exchange-sync.js";
import { ensureFeedbackSystem } from "./services/feedback-bots.js";
import {
  startEmptyMeetingReaper,
  stopEmptyMeetingLifecycleTimers,
} from "./services/meeting-empty-lifecycle.js";
import { recoverPrematurelyEndedScheduledMeetings } from "./services/meeting-join.js";
import {
  startMeetingReminderScheduler,
  stopMeetingReminderScheduler,
} from "./services/meeting-reminders.js";
import { stopOidcTimers } from "./services/oidc.js";
import { startOidcDirectorySync, stopOidcDirectorySync } from "./services/oidc-sync.js";
import { ensurePlushkinBotUser } from "./services/plushkin-bot.js";
import { startProviderStatusPoller, stopProviderStatusPoller } from "./services/provider-status.js";
import { getSystemSettings } from "./services/quotas.js";
import { stopDeviceStreamTimers } from "./services/realtime-stream.js";
import { stopRecordingFallbackTimers } from "./services/recording-control.js";
import {
  startScheduledMessagesDispatcher,
  stopScheduledMessagesDispatcher,
} from "./services/scheduler.js";
import {
  startSystemMetricsCollector,
  stopSystemMetricsCollector,
} from "./services/system-metrics.js";
import { backfillLegacyAvatarUrls } from "./services/user-profile.js";
import { stopCallPushPulseTimers } from "./services/web-push.js";
import { flushAllDirtyWhiteboards, stopWhiteboardTimers } from "./services/whiteboard-state.js";
import {
  startWhiteboardTrashReaper,
  stopWhiteboardTrashReaper,
} from "./services/whiteboard-trash.js";

dns.setDefaultResultOrder("ipv4first");

export function registerApiErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({
        ...(err.extra ?? {}),
        error: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }
    if (err instanceof AuthServiceUnavailableError) {
      app.log.warn(
        {
          err,
          pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
        },
        "Transient auth backend unavailability",
      );
      return reply.code(err.statusCode).header("Retry-After", "2").send({ error: err.message });
    }
    if (isTransientDbConnectionError(err)) {
      app.log.warn(
        {
          err,
          pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
        },
        "Transient database connection error",
      );
      return reply
        .code(503)
        .header("Retry-After", "2")
        .send({ error: "Сервер временно перегружен, повторите попытку через пару секунд" });
    }
    if (isFileTooLargeError(err))
      return reply.code(413).send({ error: "Размер файла превышает допустимый лимит" });
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err instanceof Error ? err.message : String(err) });
    }
    app.log.error({ err }, "Unhandled route error");
    return reply.code(500).send({ error: "Internal server error" });
  });
}

async function seedDefaultAgents(): Promise<void> {
  const plushkinUrl =
    env.PLUSHKIN_WEBHOOK_URL ??
    (process.env.NODE_ENV !== "production" ? "http://localhost:4150/v1/lsm-hook" : undefined);
  const plushkinSecret =
    env.PLUSHKIN_WEBHOOK_SECRET ??
    (process.env.NODE_ENV === "production"
      ? createHash("sha256").update(`lsm-plushkin-secret:${env.JWT_SECRET}`, "utf8").digest("hex")
      : "dev_plushkin_webhook_secret_change_me");

  if (plushkinUrl && plushkinSecret) {
    const reqCaps: Array<
      | "voice_listen"
      | "voice_speak"
      | "chat_read"
      | "chat_write"
      | "recording_read"
      | "room_control"
    > = [
      "voice_listen",
      "voice_speak",
      "chat_read",
      "chat_write",
      "recording_read",
      "room_control",
    ];
    const [current] = await db
      .select()
      .from(aiAgents)
      .where(eq(aiAgents.slug, "plushkin"))
      .limit(1);
    if (!current) {
      await db.insert(aiAgents).values({
        slug: "plushkin",
        displayName: "Плюшкин (ИИ-ассистент)",
        webhookUrl: plushkinUrl,
        webhookSecret: plushkinSecret,
        capabilities: reqCaps,
        defaultMode: "active_voice",
        enabled: true,
      });
    } else if (
      current.webhookUrl !== plushkinUrl ||
      current.webhookSecret !== plushkinSecret ||
      reqCaps.some((c) => !current.capabilities.includes(c))
    ) {
      await db
        .update(aiAgents)
        .set({
          webhookUrl: plushkinUrl,
          webhookSecret: plushkinSecret,
          capabilities: Array.from(new Set([...current.capabilities, ...reqCaps])),
        })
        .where(eq(aiAgents.id, current.id));
    }
  }

  if (!env.MOCK_AI_AGENT_WEBHOOK_URL || !env.MOCK_AI_AGENT_WEBHOOK_SECRET) return;
  const [existing] = await db
    .select()
    .from(aiAgents)
    .where(eq(aiAgents.slug, "mock-assistant"))
    .limit(1);
  if (!existing) {
    await db.insert(aiAgents).values({
      slug: "mock-assistant",
      displayName: "ИИ-Секретарь (Mock PoC)",
      webhookUrl: env.MOCK_AI_AGENT_WEBHOOK_URL,
      webhookSecret: env.MOCK_AI_AGENT_WEBHOOK_SECRET,
      capabilities: ["voice_listen", "voice_speak", "chat_read", "chat_write", "recording_read"],
      defaultMode: "passive_notetaker",
      enabled: true,
    });
  }
}

async function main(): Promise<void> {
  let fatalLog: ((reason: unknown) => void) | null = null;
  process.on("unhandledRejection", (reason) => {
    if (fatalLog) fatalLog(reason);
    else console.error("[FATAL unhandledRejection]", reason);
  });
  const app = Fastify({
    disableRequestLogging: true,
    logger: {
      level: process.env.LOG_LEVEL ?? "warn",
      serializers: {
        req(request) {
          return {
            method: request.method,
            url: (request.url ?? "").replace(/([?&]token=)[^&]*/gi, "$1[REDACTED]"),
            host: request.headers.host,
            remoteAddress: request.ip,
          };
        },
      },
    },
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || origin === env.WEB_URL) return cb(null, true);
      if (
        process.env.NODE_ENV !== "production" &&
        /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i.test(origin)
      ) {
        return cb(null, true);
      }
      cb(null, false);
    },
    credentials: true,
  });
  await app.register(compress, { global: true, threshold: 1024 });
  await app.register(multipart, { limits: { fileSize: 500 * 1024 * 1024, files: 10 } });

  registerApiErrorHandler(app);

  app.get("/health", async () => ({
    status: "ok",
    service: "lsm-comms-api",
    revision: process.env.APP_REVISION || null,
    timestamp: new Date().toISOString(),
  }));

  app.get("/internal/deploy-readiness", async (request, reply) => {
    if (request.headers["x-forwarded-for"] || !isLoopbackAddress(request.ip)) {
      return reply.code(403).send({ error: "Loopback access only" });
    }
    return evaluateDeployReadiness();
  });

  app.get("/internal/deploy-settings", async (request, reply) => {
    if (request.headers["x-forwarded-for"] || !isLoopbackAddress(request.ip)) {
      return reply.code(403).send({ error: "Loopback access only" });
    }
    const settings = await getSystemSettings();
    const payload: DeploySettingsDTO = {
      autoDeployBuildMaxCpus: settings.autoDeployBuildMaxCpus,
      dockerBuildCacheKeepGb: settings.dockerBuildCacheKeepGb,
    };
    return payload;
  });

  for (const register of [
    registerAuthRoutes,
    registerProfileRoutes,
    registerAdminRoutes,
    registerAiConfigRoutes,
    registerMeetingRoutes,
    registerMeetingLinkArtifactRoutes,
    registerBreakoutRoutes,
    registerMessengerRoutes,
    registerFolderRoutes,
    registerCallRoutes,
    registerConversationCallsRoutes,
    registerGroupVideoChatRoutes,
    registerMediaLibraryRoutes,
    registerEmojiPackRoutes,
    registerConversationRoutes,
    registerChatTopicsRoutes,
    registerChatInviteRoutes,
    registerChatBanRoutes,
    registerChatBotRoutes,
    registerFeedbackRoutes,
    registerPlushkinChatRoutes,
    registerReleaseChannelRoutes,
    registerSystemMetricsRoutes,
    registerDeviceRoutes,
    registerAttachmentRoutes,
    registerVoiceTranscriptionRoutes,
    registerConnectorRoutes,
    registerExchangeRoutes,
    registerPushRoutes,
    registerNotificationRoutes,
    registerUpdateRoutes,
    registerWhiteboardTrashRoutes,
    registerWhiteboardRoutes,
    registerWhiteboardFolderRoutes,
    registerWhiteboardMeetingRoutes,
    registerWhiteboardFileRoutes,
  ]) {
    await register(app);
  }

  fatalLog = (reason) => app.log.error({ err: reason }, "[FATAL unhandledRejection]");
  const io = attachSocketServer(app.server);
  startScheduledMessagesDispatcher({ dispatchDueScheduledMail });
  startWebhookRetryDispatcher();
  startExchangeBackgroundSync();
  startBreakoutTimerReaper();
  startEmptyMeetingReaper();
  startOidcDirectorySync();

  try {
    await ensureAttachmentTranscriptColumns();
    await ensureMessageFormattingAndQuoteColumns();
    await ensureSystemMetricsTables();
    await ensureFeedbackTables();
    await ensureWhiteboardTables();
    await ensureMeetingReminderTables();
  } catch (err) {
    app.log.warn({ err }, "Skipping additive message/attachment/metrics migration");
  }

  startMeetingReminderScheduler();
  startSystemMetricsCollector();
  startWhiteboardTrashReaper();

  try {
    await seedDefaultAgents();
    await ensurePlushkinBotUser();
    await ensureBuiltInChatBots();
    await ensureFeedbackSystem();
  } catch (err) {
    app.log.warn(
      { err },
      "Skipping default AI agents seed (run `pnpm db:push` after PostgreSQL starts)",
    );
  }

  startProviderStatusPoller();

  try {
    await backfillLegacyAvatarUrls();
  } catch (err) {
    app.log.warn({ err }, "Skipping avatar URL backfill");
  }

  try {
    const recovered = await recoverPrematurelyEndedScheduledMeetings();
    if (recovered > 0) {
      app.log.info({ recovered }, "Recovered prematurely ended scheduled meetings");
    }
  } catch (err) {
    app.log.warn({ err }, "Skipping scheduled meetings recovery");
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down LSM.Comms API...");
    try {
      await flushAllDirtyWhiteboards();
    } catch (err) {
      app.log.warn({ err }, "Error flushing dirty whiteboards");
    }
    for (const stopTimer of [
      stopBreakoutTimerReaper,
      stopEmptyMeetingLifecycleTimers,
      stopMeetingReminderScheduler,
      stopScheduledMessagesDispatcher,
      stopWebhookRetryDispatcher,
      stopExchangeBackgroundSync,
      stopOidcDirectorySync,
      stopOidcTimers,
      stopCallTimers,
      stopExchangeRouteTimers,
      stopAttachmentRouteTimers,
      stopSocketTimers,
      stopAuthCacheCleanup,
      stopCallPushPulseTimers,
      stopDeviceStreamTimers,
      stopRecordingFallbackTimers,
      stopSystemMetricsCollector,
      stopProviderStatusPoller,
      stopWhiteboardTimers,
      stopWhiteboardTrashReaper,
    ]) {
      try {
        stopTimer();
      } catch (err) {
        app.log.warn({ err }, "Error stopping background timer");
      }
    }

    const forceTimer = setTimeout(() => {
      app.log.error("Graceful shutdown timed out, forcing exit");
      process.exit(1);
    }, 10_000);
    forceTimer.unref?.();

    try {
      await io.close();
    } catch (err) {
      app.log.warn({ err }, "Error closing Socket.IO server");
    }
    try {
      await app.close();
    } catch (err) {
      app.log.warn({ err }, "Error closing Fastify app");
    }
    try {
      await pool.end();
    } catch (err) {
      app.log.warn({ err }, "Error closing PostgreSQL pool");
    }

    clearTimeout(forceTimer);
    process.exit(0);
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  app.log.info(`LSM.Comms API listening on http://localhost:${env.PORT}`);
}

function isDirectEntry(): boolean {
  if (!process.argv[1]) return false;
  const entryPath = path.resolve(process.argv[1]);
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entryPath) === realpathSync(selfPath);
  } catch {
    return entryPath === selfPath;
  }
}

if (isDirectEntry()) {
  main().catch((err) => {
    console.error("Failed to start LSM.Comms API:", err);
    process.exit(1);
  });
}
