import { type SystemMetricsRange, systemMetricsRangeSchema } from "@lsm/shared";
import type { FastifyInstance } from "fastify";
import { parseBody, requireAdmin } from "../lib/http.js";
import { recordAuditLog } from "../services/audit.js";
import {
  clearSystemMetricsHistory,
  collectSystemMetricsNow,
  getSystemAnalytics,
} from "../services/system-metrics.js";

export async function registerSystemMetricsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { range?: string } }>("/api/v1/admin/system-metrics", async (request) => {
    await requireAdmin(request);
    const rawRange = request.query.range?.trim() || "24h";
    const range: SystemMetricsRange = parseBody(
      systemMetricsRangeSchema,
      rawRange,
      "Некорректный период аналитики (допустимо: 1h, 24h, 7d, 30d, 90d, all)",
    );
    const analytics = await getSystemAnalytics(range);
    return { analytics };
  });

  app.post("/api/v1/admin/system-metrics/sample", async (request) => {
    await requireAdmin(request);
    const snapshot = await collectSystemMetricsNow();
    return { ok: true, snapshot };
  });

  app.delete("/api/v1/admin/system-metrics", async (request) => {
    const auth = await requireAdmin(request);
    const result = await clearSystemMetricsHistory();
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.system_metrics_cleared",
      targetType: "system_metrics",
      targetId: "all",
      summary: `Очищена история загрузки стенда (замеров: ${result.deletedSamples}, часов: ${result.deletedHourly}, пиков: ${result.deletedPeaks})`,
      metadata: result,
      ipAddress: request.ip,
    });
    return { ok: true, ...result };
  });
}
