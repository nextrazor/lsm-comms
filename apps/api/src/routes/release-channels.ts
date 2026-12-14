import {
  bootstrapReleaseFeedsSchema,
  connectorPublishReleasePostSchema,
  connectorReportReleaseRunSchema,
  createReleaseFeedSchema,
  type ReleaseFeedRunResultDTO,
  runReleaseFeedSchema,
  updateReleaseFeedSchema,
} from "@lsm/shared";
import type { FastifyInstance } from "fastify";
import {
  assertUuid,
  HttpError,
  parseBody,
  requireAdmin,
  resolveAgentSecretAuth,
} from "../lib/http.js";
import { recordAuditLog } from "../services/audit.js";
import {
  bootstrapDefaultReleaseFeeds,
  createReleaseFeed,
  deleteReleaseFeed,
  issueScreenshotPreviewToken,
  listReleaseFeedsPublic,
  listReleaseFeedsRuntime,
  publishReleasePostFromConnector,
  recordReleaseRunFromConnector,
  syncEmployeesToReleaseChannel,
  updateReleaseFeed,
} from "../services/release-channels.js";
import { callPlushkinControl } from "./ai-config.js";

const requireAiAdmin = (req: Parameters<typeof requireAdmin>[0]) =>
  requireAdmin(req, "Доступ только для администраторов");

export async function registerReleaseChannelRoutes(app: FastifyInstance): Promise<void> {
  // --- Admin endpoints ---
  app.get("/api/v1/admin/ai/release-channels", async (request) => {
    await requireAiAdmin(request);
    return listReleaseFeedsPublic();
  });

  app.post("/api/v1/admin/ai/release-channels/bootstrap", async (request) => {
    const auth = await requireAiAdmin(request);
    const data = parseBody(bootstrapReleaseFeedsSchema, request.body ?? {});
    const res = await bootstrapDefaultReleaseFeeds(data, auth.sub);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "ai.release_channels.bootstrap",
      targetType: "ai_release_feeds",
      summary: `Инициализация автоканалов Плюшкина: создано каналов ${res.createdChannels}, лент ${res.createdFeeds}, подписок ${res.subscribedMembers}`,
      ipAddress: request.ip,
    });
    return { ok: true, ...res };
  });

  app.post("/api/v1/admin/ai/release-channels", async (request, reply) => {
    const auth = await requireAiAdmin(request);
    const data = parseBody(createReleaseFeedSchema, request.body ?? {});
    const feed = await createReleaseFeed(data, auth.sub);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "ai.release_channels.create",
      targetType: "ai_release_feed",
      targetId: feed.id,
      summary: `Создан автоканал «${feed.name}» (${feed.repoOwner}/${feed.repoName})`,
      ipAddress: request.ip,
    });
    return reply.code(201).send({ ok: true, feed });
  });

  app.patch<{ Params: { id: string } }>(
    "/api/v1/admin/ai/release-channels/:id",
    async (request) => {
      const auth = await requireAiAdmin(request);
      const id = assertUuid(request.params.id, 404, "Автоканал не найден");
      const data = parseBody(updateReleaseFeedSchema, request.body ?? {});
      const feed = await updateReleaseFeed(id, data);
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "ai.release_channels.update",
        targetType: "ai_release_feed",
        targetId: feed.id,
        summary: `Обновлены настройки автоканала «${feed.name}»`,
        ipAddress: request.ip,
      });
      return { ok: true, feed };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/admin/ai/release-channels/:id",
    async (request) => {
      const auth = await requireAiAdmin(request);
      const id = assertUuid(request.params.id, 404, "Автоканал не найден");
      await deleteReleaseFeed(id);
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "ai.release_channels.delete",
        targetType: "ai_release_feed",
        targetId: id,
        summary: `Удалён автоканал ${id}`,
        ipAddress: request.ip,
      });
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/admin/ai/release-channels/:id/sync-members",
    async (request) => {
      await requireAiAdmin(request);
      const id = assertUuid(request.params.id, 404, "Автоканал не найден");
      const [feed] = await listReleaseFeedsRuntime(id);
      if (!feed) throw new HttpError(404, "Автоканал не найден");
      if (!feed.conversationId) throw new HttpError(400, "К автоканалу не привязан канал");
      const subscribedCount = await syncEmployeesToReleaseChannel(feed.conversationId);
      return { ok: true, subscribedCount };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/admin/ai/release-channels/:id/run",
    async (request, reply) => {
      await requireAiAdmin(request);
      const id = assertUuid(request.params.id, 404, "Автоканал не найден");
      const data = parseBody(runReleaseFeedSchema, request.body ?? {});
      const { status, data: agentResult } = await callPlushkinControl<ReleaseFeedRunResultDTO>(
        "/release-channels/run",
        {
          method: "POST",
          body: { feedId: id, ...data },
          timeoutMs: 180_000,
          missingMsg: "Сервис агента «Плюшкин» недоступен",
        },
      );
      return reply.code(status).send(agentResult);
    },
  );

  // --- Connector endpoints (Plushkin ai-agent only) ---
  const requireAgent = async (request: Parameters<typeof resolveAgentSecretAuth>[0]) => {
    const agent = await resolveAgentSecretAuth(request);
    if (!agent?.capabilities.includes("chat_write")) {
      throw new HttpError(401, "Unauthorized connector");
    }
    return agent;
  };

  app.get("/api/v1/connector/release-channels/feeds", async (request) => {
    await requireAgent(request);
    const query = request.query as { feedId?: string } | undefined;
    const feedId = query?.feedId ? assertUuid(query.feedId, 400, "Invalid feedId") : undefined;
    const feeds = await listReleaseFeedsRuntime(feedId);
    return { feeds };
  });

  app.post("/api/v1/connector/release-channels/preview-token", async (request) => {
    await requireAgent(request);
    return issueScreenshotPreviewToken();
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/connector/release-channels/:id/publish",
    async (request, reply) => {
      await requireAgent(request);
      const id = assertUuid(request.params.id, 404, "Автоканал не найден");
      const data = parseBody(connectorPublishReleasePostSchema, request.body ?? {});
      const res = await publishReleasePostFromConnector(id, data);
      return reply.code(201).send({ ok: true, ...res });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/connector/release-channels/:id/report-run",
    async (request) => {
      await requireAgent(request);
      const id = assertUuid(request.params.id, 404, "Автоканал не найден");
      const data = parseBody(connectorReportReleaseRunSchema, request.body ?? {});
      const run = await recordReleaseRunFromConnector(id, data);
      return { ok: true, run };
    },
  );
}
