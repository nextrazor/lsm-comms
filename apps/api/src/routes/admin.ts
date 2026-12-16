import {
  type AdminAgentDTO,
  type AdminOverviewDTO,
  type AdminUserDTO,
  type AuditLogDTO,
  adminUpdateAgentSchema,
  adminUpdateUserSchema,
  type UserRole,
  updateSystemSettingsSchema,
  WEBHOOK_DELIVERY_STATUSES,
  type WebhookDeliveryDTO,
} from "@lsm/shared";
import { and, count, desc, eq, ilike, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import {
  aiAgents,
  auditLogs,
  callSessions,
  recordings,
  users,
  webhookDeliveries,
} from "../db/schema.js";
import {
  assertUuid,
  escapeLikePattern,
  HttpError,
  parseBody,
  requireAdmin,
  sendJsonWithEtag,
} from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { retryWebhookDeliveryById } from "../services/ai-connector.js";
import { recordAuditLog } from "../services/audit.js";
import { invalidateEmployeeDirectoryCache, invalidateUserAuthCache } from "../services/auth.js";
import { evaluateDeployReadiness } from "../services/deploy-readiness.js";
import { syncKeycloakDirectory } from "../services/oidc-sync.js";
import {
  getAllUsersStorageUsage,
  getGlobalStorageUsage,
  getSystemSettings,
  getUserStorageUsage,
  updateSystemSettings,
} from "../services/quotas.js";
import { primeUpdateThrottleSettings } from "../services/update-download-limiter.js";
import { validateOutboundUrl } from "../services/url-guard.js";

const GB = 1024 * 1024 * 1024;
const webhookStatusQuerySchema = z.enum(["all", ...WEBHOOK_DELIVERY_STATUSES]);

type AdminUserRowProjection = Pick<
  typeof users.$inferSelect,
  | "id"
  | "email"
  | "displayName"
  | "fullName"
  | "avatarUrl"
  | "role"
  | "authProvider"
  | "tags"
  | "jobTitle"
  | "phone"
  | "address"
  | "bio"
  | "statusText"
  | "statusEmoji"
  | "isBlocked"
  | "blockedAt"
  | "blockedReason"
  | "storageQuotaMb"
  | "createdAt"
>;

const adminUserSelectColumns = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
  role: users.role,
  authProvider: users.authProvider,
  tags: users.tags,
  jobTitle: users.jobTitle,
  phone: users.phone,
  address: users.address,
  bio: users.bio,
  statusText: users.statusText,
  statusEmoji: users.statusEmoji,
  isBlocked: users.isBlocked,
  blockedAt: users.blockedAt,
  blockedReason: users.blockedReason,
  storageQuotaMb: users.storageQuotaMb,
  createdAt: users.createdAt,
};

const toAdminUserDto = (
  u: AdminUserRowProjection,
  usage: { attachmentsBytes: number; recordingsBytes: number; totalBytes: number },
  defaultQuotaMb: number,
): AdminUserDTO => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  fullName: u.fullName ?? null,
  avatarUrl: u.avatarUrl,
  role: u.role,
  authProvider: u.authProvider,
  tags: Array.isArray(u.tags) ? u.tags : [],
  jobTitle: u.jobTitle ?? null,
  phone: u.phone ?? null,
  address: u.address ?? null,
  bio: u.bio ?? null,
  statusText: u.statusText ?? null,
  statusEmoji: u.statusEmoji ?? null,
  isBlocked: u.isBlocked,
  blockedAt: toIsoOrNull(u.blockedAt),
  blockedReason: u.blockedReason ?? null,
  storageQuotaMb: u.storageQuotaMb ?? null,
  effectiveQuotaMb: u.storageQuotaMb ?? defaultQuotaMb,
  attachmentsBytes: usage.attachmentsBytes,
  recordingsBytes: usage.recordingsBytes,
  totalStorageBytes: usage.totalBytes,
  createdAt: toIso(u.createdAt),
});

const toAdminAgentDto = (a: typeof aiAgents.$inferSelect): AdminAgentDTO => ({
  id: a.id,
  slug: a.slug,
  displayName: a.displayName,
  avatarUrl: a.avatarUrl,
  webhookUrl: a.webhookUrl,
  capabilities: a.capabilities,
  defaultMode: a.defaultMode,
  enabled: a.enabled,
  createdAt: toIso(a.createdAt),
});

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/admin/overview", async (request) => {
    await requireAdmin(request);
    const [[uc], [mc], [rc], [wc], storage, settings] = await Promise.all([
      db
        .select({
          total: sql<number>`count(*)::int`,
          admins: sql<number>`count(*) filter (where ${users.role} = 'admin')::int`,
          employees: sql<number>`count(*) filter (where ${users.role} = 'employee')::int`,
          guests: sql<number>`count(*) filter (where ${users.role} = 'guest')::int`,
          blocked: sql<number>`count(*) filter (where ${users.isBlocked} = true)::int`,
        })
        .from(users),
      db
        .select({
          total: sql<number>`count(*)::int`,
          active: sql<number>`count(*) filter (where ${callSessions.status} = 'active')::int`,
        })
        .from(callSessions)
        .where(eq(callSessions.kind, "meeting")),
      db
        .select({
          total: sql<number>`count(*)::int`,
          completed: sql<number>`count(*) filter (where ${recordings.status} = 'completed')::int`,
        })
        .from(recordings),
      db
        .select({
          total: sql<number>`count(*)::int`,
          delivered: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'delivered')::int`,
          pending: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'pending')::int`,
          failed: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'failed')::int`,
        })
        .from(webhookDeliveries),
      getGlobalStorageUsage(),
      getSystemSettings(),
    ]);
    const overview: AdminOverviewDTO = {
      users: {
        total: Number(uc?.total ?? 0),
        admins: Number(uc?.admins ?? 0),
        employees: Number(uc?.employees ?? 0),
        guests: Number(uc?.guests ?? 0),
        blocked: Number(uc?.blocked ?? 0),
      },
      meetings: {
        total: Number(mc?.total ?? 0),
        active: Number(mc?.active ?? 0),
        recordingsTotal: Number(rc?.total ?? 0),
        recordingsCompleted: Number(rc?.completed ?? 0),
      },
      storage: {
        attachmentsBytes: storage.attachmentsBytes,
        recordingsBytes: storage.recordingsBytes,
        totalBytes: storage.totalBytes,
        globalQuotaBytes: settings.globalStorageQuotaGb * GB,
      },
      webhooks: {
        total: Number(wc?.total ?? 0),
        delivered: Number(wc?.delivered ?? 0),
        pending: Number(wc?.pending ?? 0),
        failed: Number(wc?.failed ?? 0),
      },
      settings,
    };
    return { overview };
  });

  app.get<{
    Querystring: { q?: string; role?: string; blocked?: string; limit?: string; offset?: string };
  }>("/api/v1/admin/users", async (request) => {
    await requireAdmin(request);
    const q = request.query.q?.trim() ?? "";
    const role = request.query.role?.trim() ?? "";
    const blocked = request.query.blocked?.trim() ?? "";
    const limit = Math.max(1, Math.min(500, Number(request.query.limit ?? 200) || 200));
    const offset = Math.max(0, Number(request.query.offset ?? 0) || 0);
    const conds = [];
    if (role && role !== "all") {
      if (!["admin", "employee", "guest", "ai_agent"].includes(role)) return { users: [] };
      conds.push(eq(users.role, role as UserRole));
    }
    if (blocked === "true") conds.push(eq(users.isBlocked, true));
    else if (blocked === "false") conds.push(eq(users.isBlocked, false));
    if (q) {
      const pattern = `%${escapeLikePattern(q)}%`;
      conds.push(
        or(
          ilike(users.displayName, pattern),
          ilike(users.email, pattern),
          sql`exists (select 1 from jsonb_array_elements_text(${users.tags}) t where t ilike ${pattern} escape '\\')`,
        )!,
      );
    }
    const baseQuery = db.select(adminUserSelectColumns).from(users);
    const [pageUsers, settings] = await Promise.all([
      (conds.length > 0 ? baseQuery.where(and(...conds)) : baseQuery)
        .orderBy(desc(users.createdAt))
        .limit(limit)
        .offset(offset),
      getSystemSettings(),
    ]);
    const usageMap =
      pageUsers.length > 0 ? await getAllUsersStorageUsage(pageUsers.map((u) => u.id)) : new Map();
    const zero = { attachmentsBytes: 0, recordingsBytes: 0, totalBytes: 0 };
    return {
      users: pageUsers.map((u) =>
        toAdminUserDto(u, usageMap.get(u.id) ?? zero, settings.defaultUserStorageQuotaMb),
      ),
    };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/admin/users/:id", async (request) => {
    const auth = await requireAdmin(request);
    const id = assertUuid(request.params.id, 404, "Пользователь не найден");
    const data = parseBody(adminUpdateUserSchema, request.body);
    const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!target) throw new HttpError(404, "Пользователь не найден");
    if (target.id === auth.sub && data.isBlocked === true)
      throw new HttpError(400, "Нельзя заблокировать собственную учетную запись");

    if (
      target.role === "admin" &&
      ((data.role !== undefined && data.role !== "admin") || data.isBlocked === true)
    ) {
      const [others] = await db
        .select({ total: count() })
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.isBlocked, false), ne(users.id, target.id)));
      if (Number(others?.total ?? 0) === 0)
        throw new HttpError(400, "В системе должен оставаться хотя бы один активный администратор");
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    const changes: string[] = [];
    if (data.role !== undefined && data.role !== target.role) {
      updates.role = data.role;
      changes.push(`роль: ${target.role} → ${data.role}`);
    }
    if (data.isBlocked !== undefined && data.isBlocked !== target.isBlocked) {
      updates.isBlocked = data.isBlocked;
      updates.blockedAt = data.isBlocked ? new Date() : null;
      updates.blockedReason = data.isBlocked ? data.blockedReason?.trim() || null : null;
      changes.push(
        data.isBlocked
          ? `заблокирован${updates.blockedReason ? ` (${updates.blockedReason})` : ""}`
          : "разблокирован",
      );
    } else if (data.blockedReason !== undefined && target.isBlocked) {
      updates.blockedReason = data.blockedReason?.trim() || null;
      changes.push("обновлена причина блокировки");
    }
    if (data.storageQuotaMb !== undefined && data.storageQuotaMb !== target.storageQuotaMb) {
      updates.storageQuotaMb = data.storageQuotaMb;
      changes.push(
        data.storageQuotaMb === null
          ? "квота сброшена на системную"
          : `квота: ${data.storageQuotaMb} МБ`,
      );
    }
    if (data.tags !== undefined) {
      const tags = Array.from(new Set(data.tags.map((t) => t.trim()).filter(Boolean)));
      updates.tags = tags;
      changes.push(`теги: [${tags.join(", ")}]`);
    }

    const updated =
      (Object.keys(updates).length > 0
        ? (await db.update(users).set(updates).where(eq(users.id, target.id)).returning())[0]
        : target) ?? target;
    invalidateUserAuthCache(target.id);
    invalidateEmployeeDirectoryCache();
    if (data.isBlocked === true) getSocketServer()?.in(`user:${target.id}`).disconnectSockets(true);

    if (changes.length > 0) {
      const action =
        data.isBlocked === true
          ? "admin.user_blocked"
          : data.isBlocked === false
            ? "admin.user_unblocked"
            : data.role !== undefined && data.role !== target.role
              ? "admin.user_role_changed"
              : "admin.user_updated";
      await recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action,
        targetType: "user",
        targetId: target.id,
        summary: `Пользователь ${target.displayName}: ${changes.join("; ")}`,
        metadata: { changes, updates },
        ipAddress: request.ip,
      });
    }
    const [usage, settings] = await Promise.all([
      getUserStorageUsage(updated.id),
      getSystemSettings(),
    ]);
    return { user: toAdminUserDto(updated, usage, settings.defaultUserStorageQuotaMb) };
  });

  app.get("/api/v1/admin/settings", async (request, reply) => {
    await requireAdmin(request);
    return sendJsonWithEtag(request, reply, { settings: await getSystemSettings(true) });
  });

  app.patch("/api/v1/admin/settings", async (request) => {
    const auth = await requireAdmin(request);
    const data = parseBody(updateSystemSettingsSchema, request.body);
    const settings = await updateSystemSettings(data, auth.sub);
    primeUpdateThrottleSettings(settings);
    const dlLimitLabel =
      settings.updateDownloadMaxMbps > 0
        ? `${settings.updateDownloadMaxMbps} Мбит/с`
        : "без лимита";
    const callDlLabel =
      settings.updateDownloadDuringCallsMaxMbps > 0
        ? `${settings.updateDownloadDuringCallsMaxMbps} Мбит/с`
        : "основной";
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.settings_updated",
      targetType: "system_settings",
      targetId: "default",
      summary: `Обновлены системные политики (макс. файл ${settings.maxAttachmentMb} МБ, квота юзера ${settings.defaultUserStorageQuotaMb} МБ, общая ${settings.globalStorageQuotaGb} ГБ, запись: ${settings.allowAudioVideoRecording ? "вкл" : "выкл"}, обновления: ${dlLimitLabel} / при встречах ${callDlLabel}, слотов: ${settings.updateDownloadMaxConcurrent || "∞"}, сборка: ${settings.autoDeployBuildMaxCpus} vCPU, Docker кэш: ${settings.dockerBuildCacheKeepGb} ГБ)`,
      metadata: data as Record<string, unknown>,
      ipAddress: request.ip,
    });
    return { settings };
  });

  app.get<{ Querystring: { action?: string; q?: string; limit?: string; offset?: string } }>(
    "/api/v1/admin/audit-logs",
    async (request) => {
      await requireAdmin(request);
      const limit = Math.max(1, Math.min(200, Number(request.query.limit ?? 50) || 50));
      const offset = Math.max(0, Number(request.query.offset ?? 0) || 0);
      const action = request.query.action?.trim();
      const q = request.query.q?.trim();
      const conds = [];
      if (action && action !== "all") conds.push(eq(auditLogs.action, action));
      if (q) {
        const p = `%${escapeLikePattern(q)}%`;
        conds.push(
          or(
            ilike(auditLogs.summary, p),
            ilike(auditLogs.actorName, p),
            ilike(auditLogs.action, p),
          ),
        );
      }
      const whereClause = conds.length > 0 ? and(...conds) : undefined;
      const [rows, [totalRow]] = await Promise.all([
        db
          .select()
          .from(auditLogs)
          .where(whereClause)
          .orderBy(desc(auditLogs.createdAt))
          .limit(limit)
          .offset(offset),
        db.select({ total: count() }).from(auditLogs).where(whereClause),
      ]);
      const logs: AuditLogDTO[] = rows.map((r) => ({
        id: r.id,
        actorId: r.actorId,
        actorName: r.actorName,
        actorRole: r.actorRole,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        summary: r.summary,
        metadata: r.metadata ?? {},
        ipAddress: r.ipAddress,
        createdAt: toIso(r.createdAt),
      }));
      return { logs, total: Number(totalRow?.total ?? 0), limit, offset };
    },
  );

  app.get("/api/v1/admin/agents", async (request) => {
    await requireAdmin(request);
    return {
      agents: (await db.select().from(aiAgents).orderBy(desc(aiAgents.createdAt))).map(
        toAdminAgentDto,
      ),
    };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/admin/agents/:id", async (request) => {
    const auth = await requireAdmin(request);
    const id = assertUuid(request.params.id, 404, "Агент не найден");
    const data = parseBody(adminUpdateAgentSchema, request.body);
    if (data.webhookUrl) {
      const check = await validateOutboundUrl(data.webhookUrl, {
        requireHttps: false,
        allowPrivateNetwork: true,
      });
      if (!check.ok) throw new HttpError(400, `Недопустимый webhookUrl: ${check.error}`);
    }
    const [updated] = await db.update(aiAgents).set(data).where(eq(aiAgents.id, id)).returning();
    if (!updated) throw new HttpError(404, "Агент не найден");
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.agent_updated",
      targetType: "ai_agent",
      targetId: updated.id,
      summary: `Обновлен ИИ-агент «${updated.displayName}» (enabled: ${updated.enabled})`,
      metadata: { slug: updated.slug, enabled: updated.enabled, webhookUrl: updated.webhookUrl },
      ipAddress: request.ip,
    });
    return { agent: toAdminAgentDto(updated) };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/admin/agents/:id", async (request) => {
    const auth = await requireAdmin(request);
    const id = assertUuid(request.params.id, 404, "Агент не найден");
    const [deleted] = await db.delete(aiAgents).where(eq(aiAgents.id, id)).returning();
    if (!deleted) throw new HttpError(404, "Агент не найден");
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.agent_deleted",
      targetType: "ai_agent",
      targetId: deleted.id,
      summary: `Удален ИИ-агент «${deleted.displayName}» (${deleted.slug})`,
      ipAddress: request.ip,
    });
    return { ok: true };
  });

  app.get<{ Querystring: { status?: string; event?: string; limit?: string } }>(
    "/api/v1/admin/webhooks",
    async (request) => {
      await requireAdmin(request);
      const limit = Math.max(1, Math.min(200, Number(request.query.limit ?? 60) || 60));
      const conds = [];
      if (request.query.status !== undefined) {
        const parsedStatus = parseBody(
          webhookStatusQuerySchema,
          request.query.status,
          "Некорректный статус доставки вебхука",
        );
        if (parsedStatus !== "all") conds.push(eq(webhookDeliveries.status, parsedStatus));
      }
      if (request.query.event && request.query.event !== "all")
        conds.push(eq(webhookDeliveries.event, request.query.event));
      const rows = await db
        .select({ delivery: webhookDeliveries, agentName: aiAgents.displayName })
        .from(webhookDeliveries)
        .innerJoin(aiAgents, eq(webhookDeliveries.agentId, aiAgents.id))
        .where(conds.length > 0 ? and(...conds) : undefined)
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(limit);
      const deliveries: WebhookDeliveryDTO[] = rows.map(({ delivery: d, agentName }) => ({
        id: d.id,
        agentId: d.agentId,
        agentName,
        callSessionId: d.callSessionId,
        event: d.event,
        pathSuffix: d.pathSuffix,
        status: d.status,
        attempts: d.attempts,
        maxAttempts: d.maxAttempts,
        lastStatusCode: d.lastStatusCode,
        lastError: d.lastError,
        nextRetryAt: toIsoOrNull(d.nextRetryAt),
        deliveredAt: toIsoOrNull(d.deliveredAt),
        createdAt: toIso(d.createdAt),
      }));
      return { deliveries };
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/admin/webhooks/:id/retry", async (request) => {
    const auth = await requireAdmin(request);
    const id = assertUuid(request.params.id, 404, "Доставка вебхука не найдена");
    const result = await retryWebhookDeliveryById(id);
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.webhook_retried",
      targetType: "webhook_delivery",
      targetId: id,
      summary: `Повторная отправка вебхука ${id}: ${result.ok ? "успешно" : `ошибка (${result.error ?? result.status})`}`,
      metadata: result,
      ipAddress: request.ip,
    });
    return { ok: result.ok, status: result.status, error: result.error };
  });

  app.get("/api/v1/admin/deploy-readiness", async (request) => {
    await requireAdmin(request);
    return evaluateDeployReadiness();
  });

  app.post("/api/v1/admin/oidc/sync", async (request) => {
    const auth = await requireAdmin(request);
    const result = await syncKeycloakDirectory();
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.oidc_directory_synced",
      targetType: "oidc_directory",
      summary: `Синхронизация адресной книги SSO: обработано ${result.synced} (новых: ${result.created}, обновлено: ${result.updated}, отключено: ${result.deactivated})`,
      metadata: { ...result },
      ipAddress: request.ip,
    });
    return result;
  });
}
