import type { FeedbackProduct, ProviderHealthStatus, ProviderIncidentSeverity } from "@lsm/shared";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { providerHealthChecks, providerIncidents } from "../db/schema.js";
import { env } from "../env.js";
import { pinnedOutboundRequest } from "./url-guard.js";

const PROBE_TIMEOUT_MS = 8_000;
const STATUSPAGE_MAX_BYTES = 256 * 1024;
const HTTP_PROBE_FAILURES_THRESHOLD = 2;

export interface ProviderMonitorTarget {
  readonly provider: string;
  readonly providerName: string;
  readonly products: readonly FeedbackProduct[];
  readonly checkKind: "statuspage_v2" | "http_probe" | "internal_health";
  readonly url: string;
  readonly statusPageUrl?: string;
  readonly keywords: readonly string[];
}

export function getDefaultProviderMonitorTargets(): ProviderMonitorTarget[] {
  const targets: ProviderMonitorTarget[] = [
    {
      provider: "anthropic",
      providerName: "Anthropic (Claude)",
      products: ["lsm_ai", "comms"],
      checkKind: "statuspage_v2",
      url: "https://status.claude.com/api/v2/summary.json",
      statusPageUrl: "https://status.claude.com",
      keywords: ["claude", "anthropic", "sonnet", "opus", "haiku", "claude code"],
    },
    {
      provider: "openai",
      providerName: "OpenAI (ChatGPT / Codex)",
      products: ["lsm_ai", "comms"],
      checkKind: "statuspage_v2",
      url: "https://status.openai.com/api/v2/summary.json",
      statusPageUrl: "https://status.openai.com",
      keywords: ["openai", "chatgpt", "codex", "gpt"],
    },
    {
      provider: "modelproxy_global",
      providerName: "ModelProxy (Global)",
      products: ["lsm_ai", "comms"],
      checkKind: "http_probe",
      url: "https://api.modelproxy.org/v1/models",
      statusPageUrl: "https://modelproxy.org",
      keywords: ["modelproxy", "api.modelproxy.org", "прокси моделей"],
    },
    {
      provider: "modelproxy_ru",
      providerName: "ModelProxy (RU)",
      products: ["lsm_ai", "comms"],
      checkKind: "http_probe",
      url: "https://ru.api.modelproxy.org/v1/models",
      statusPageUrl: "https://modelproxy.org",
      keywords: ["modelproxy", "ru.api.modelproxy.org", "прокси моделей"],
    },
    {
      provider: "comms_livekit",
      providerName: "LiveKit (ВКС / WebRTC)",
      products: ["comms"],
      checkKind: "internal_health",
      url: env.LIVEKIT_HOST.replace(/\/+$/, ""),
      keywords: ["livekit", "webrtc", "звонок", "вкс", "turn"],
    },
    {
      provider: "comms_s3",
      providerName: "S3 Хранилище",
      products: ["comms"],
      checkKind: "internal_health",
      url: env.S3_ENDPOINT.replace(/\/+$/, ""),
      keywords: ["s3", "файлы", "вложения", "seaweed"],
    },
  ];
  if (env.PLUSHKIN_WEBHOOK_URL) {
    try {
      const origin = new URL(env.PLUSHKIN_WEBHOOK_URL).origin;
      targets.push({
        provider: "comms_ai_agent",
        providerName: "ИИ-агент Плюшкин",
        products: ["comms"],
        checkKind: "internal_health",
        url: `${origin}/health`,
        keywords: ["плюшкин", "plushkin", "stt", "tts", "транскрибация"],
      });
    } catch {
      // Env schema validates URL; skip if malformed.
    }
  }
  return targets;
}

interface ParsedExternalIncident {
  externalKey: string;
  severity: ProviderIncidentSeverity;
  status: "active" | "monitoring";
  title: string;
  description: string;
  userMessage: string;
  externalUrl: string | null;
  affectedComponents: string[];
  startedAt: Date;
}

interface ParsedStatuspageResult {
  status: ProviderHealthStatus;
  indicator: string;
  summary: string;
  incidents: ParsedExternalIncident[];
}

function mapImpactToSeverity(impact: string | undefined): ProviderIncidentSeverity {
  switch ((impact ?? "").toLowerCase()) {
    case "critical":
      return "major_outage";
    case "major":
      return "partial_outage";
    case "maintenance":
      return "maintenance";
    default:
      return "degraded";
  }
}

function mapIndicatorToHealth(indicator: string): ProviderHealthStatus {
  switch (indicator.toLowerCase()) {
    case "none":
      return "operational";
    case "maintenance":
      return "maintenance";
    case "minor":
      return "degraded";
    case "major":
    case "critical":
      return "outage";
    default:
      return "unknown";
  }
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val !== null && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asStr(val: unknown): string | undefined {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

/** Parses an Atlassian Statuspage v2 / incident.io `summary.json` payload into normalized state. */
export function parseStatuspageSummary(
  raw: unknown,
  target: Pick<ProviderMonitorTarget, "provider" | "providerName" | "statusPageUrl">,
): ParsedStatuspageResult {
  const root = asObj(raw);
  if (!root) {
    return {
      status: "unknown",
      indicator: "unknown",
      summary: "Некорректный формат ответа статус-страницы",
      incidents: [],
    };
  }
  const statusObj = asObj(root.status);
  const indicator = asStr(statusObj?.indicator) ?? "none";
  const description = asStr(statusObj?.description) ?? "All Systems Operational";
  const pageUrl = asStr(asObj(root.page)?.url) ?? target.statusPageUrl ?? null;

  const degradedComponents: string[] = [];
  if (Array.isArray(root.components)) {
    for (const item of root.components) {
      const comp = asObj(item);
      const name = asStr(comp?.name);
      const compStatus = asStr(comp?.status)?.toLowerCase();
      if (name && compStatus && compStatus !== "operational") degradedComponents.push(name);
    }
  }

  const parsedIncidents: ParsedExternalIncident[] = [];
  if (Array.isArray(root.incidents)) {
    for (const item of root.incidents) {
      const inc = asObj(item);
      if (!inc) continue;
      const incStatus = (asStr(inc.status) ?? "investigating").toLowerCase();
      if (incStatus === "resolved" || incStatus === "postmortem" || incStatus === "completed")
        continue;
      const incId = asStr(inc.id) ?? asStr(inc.name) ?? "active";
      const title = asStr(inc.name) ?? `Сбой на стороне ${target.providerName}`;
      const severity = mapImpactToSeverity(asStr(inc.impact) ?? indicator);
      const updates = Array.isArray(inc.incident_updates) ? inc.incident_updates : [];
      const updateBody = asStr(asObj(updates[0])?.body) ?? title;
      const compNames = Array.isArray(inc.components)
        ? inc.components.map((c) => asStr(asObj(c)?.name)).filter((v): v is string => Boolean(v))
        : [];
      const startedRaw = asStr(inc.started_at) ?? asStr(inc.created_at);
      const startedMs = startedRaw ? Date.parse(startedRaw) : Number.NaN;
      parsedIncidents.push({
        externalKey: `statuspage:${target.provider}:${incId}`,
        severity,
        status: incStatus === "monitoring" ? "monitoring" : "active",
        title,
        description: updateBody,
        userMessage: `На стороне провайдера ${target.providerName} зафиксирован инцидент: «${title}».${compNames.length > 0 ? ` Затронуты компоненты: ${compNames.join(", ")}.` : ""} Попробуйте повторить позже или выбрать другую модель.`,
        externalUrl: asStr(inc.shortlink) ?? pageUrl,
        affectedComponents: compNames,
        startedAt: Number.isFinite(startedMs) ? new Date(startedMs) : new Date(),
      });
    }
  }

  if (parsedIncidents.length === 0 && (indicator !== "none" || degradedComponents.length > 0)) {
    const compsLabel =
      degradedComponents.length > 0 ? degradedComponents.slice(0, 5).join(", ") : description;
    parsedIncidents.push({
      externalKey: `statuspage:${target.provider}:degraded`,
      severity: mapImpactToSeverity(indicator),
      status: "active",
      title: `${target.providerName}: ${description}`,
      description: `Компоненты с деградацией: ${compsLabel}`,
      userMessage: `На стороне провайдера ${target.providerName} наблюдается деградация (${compsLabel}). Попробуйте повторить позже или сменить модель.`,
      externalUrl: pageUrl,
      affectedComponents: degradedComponents.slice(0, 10),
      startedAt: new Date(),
    });
  }

  const healthStatus =
    parsedIncidents.length > 0
      ? parsedIncidents.some(
          (i) => i.severity === "major_outage" || i.severity === "partial_outage",
        )
        ? "outage"
        : parsedIncidents.some((i) => i.severity === "maintenance")
          ? "maintenance"
          : "degraded"
      : mapIndicatorToHealth(indicator);

  return {
    status: healthStatus,
    indicator,
    summary:
      parsedIncidents.length > 0
        ? `${parsedIncidents[0]!.title}${parsedIncidents.length > 1 ? ` (+${parsedIncidents.length - 1})` : ""}`
        : description,
    incidents: parsedIncidents,
  };
}

const probeFailureStreaks = new Map<string, number>();

async function upsertAutoIncidents(
  target: ProviderMonitorTarget,
  active: readonly ParsedExternalIncident[],
  now: Date,
): Promise<void> {
  const activeKeys = new Set(active.map((i) => i.externalKey));
  const source = target.checkKind === "statuspage_v2" ? "auto_statuspage" : "auto_probe";

  for (const inc of active) {
    const [existing] = await db
      .select({ id: providerIncidents.id })
      .from(providerIncidents)
      .where(eq(providerIncidents.externalKey, inc.externalKey))
      .limit(1);
    if (existing) {
      await db
        .update(providerIncidents)
        .set({
          severity: inc.severity,
          status: inc.status,
          title: inc.title,
          description: inc.description,
          userMessage: inc.userMessage,
          externalUrl: inc.externalUrl,
          affectedComponents: inc.affectedComponents,
          resolvedAt: null,
          lastCheckedAt: now,
          updatedAt: now,
        })
        .where(eq(providerIncidents.id, existing.id));
    } else {
      await db.insert(providerIncidents).values({
        provider: target.provider,
        providerName: target.providerName,
        products: [...target.products],
        source,
        externalKey: inc.externalKey,
        severity: inc.severity,
        status: inc.status,
        title: inc.title,
        description: inc.description,
        userMessage: inc.userMessage,
        externalUrl: inc.externalUrl,
        affectedComponents: inc.affectedComponents,
        keywords: [...target.keywords],
        startedAt: inc.startedAt,
        resolvedAt: null,
        lastCheckedAt: now,
        updatedAt: now,
      });
    }
  }

  const openExisting = await db
    .select({ id: providerIncidents.id, externalKey: providerIncidents.externalKey })
    .from(providerIncidents)
    .where(
      and(
        eq(providerIncidents.provider, target.provider),
        eq(providerIncidents.source, source),
        ne(providerIncidents.status, "resolved"),
      ),
    );
  const toResolve = openExisting
    .filter((row) => row.externalKey && !activeKeys.has(row.externalKey))
    .map((row) => row.id);
  if (toResolve.length > 0) {
    await db
      .update(providerIncidents)
      .set({ status: "resolved", resolvedAt: now, lastCheckedAt: now, updatedAt: now })
      .where(inArray(providerIncidents.id, toResolve));
  }
}

export async function pollSingleProviderTarget(
  target: ProviderMonitorTarget,
  opts?: { allowPrivateNetwork?: boolean },
): Promise<void> {
  const startedAt = Date.now();
  const now = new Date();
  let status: ProviderHealthStatus = "unknown";
  let indicator: string | null = null;
  let summary = "";
  let lastError: string | null = null;
  let activeCount = 0;

  try {
    if (target.checkKind === "statuspage_v2") {
      const res = await pinnedOutboundRequest(target.url, {
        method: "GET",
        headers: { accept: "application/json", "user-agent": "LSM-Comms-HealthMonitor/1.0" },
        maxRedirects: 2,
        maxBytes: STATUSPAGE_MAX_BYTES,
        allowedContentTypes: ["application/json"],
        timeoutMs: PROBE_TIMEOUT_MS,
        requireHttps: !opts?.allowPrivateNetwork,
        allowPrivateNetwork: opts?.allowPrivateNetwork === true,
      });
      if (!res.ok) {
        lastError = res.error;
        summary = `Не удалось опросить статус-страницу (${res.error})`;
      } else {
        const parsed = parseStatuspageSummary(JSON.parse(res.bodyText) as unknown, target);
        status = parsed.status;
        indicator = parsed.indicator;
        summary = parsed.summary;
        activeCount = parsed.incidents.length;
        await upsertAutoIncidents(target, parsed.incidents, now);
      }
    } else if (target.checkKind === "http_probe") {
      const res = await pinnedOutboundRequest(target.url, {
        method: "GET",
        headers: { accept: "application/json", "user-agent": "LSM-Comms-HealthMonitor/1.0" },
        maxRedirects: 1,
        maxBytes: 16 * 1024,
        timeoutMs: PROBE_TIMEOUT_MS,
        requireHttps: !opts?.allowPrivateNetwork,
        allowPrivateNetwork: opts?.allowPrivateNetwork === true,
      });
      const reachable = res.ok || res.status === 401 || res.status === 403;
      if (reachable) {
        probeFailureStreaks.delete(target.provider);
        status = "operational";
        indicator = "none";
        summary = `Доступен (HTTP ${res.status ?? 200})`;
        await upsertAutoIncidents(target, [], now);
      } else {
        const streak = (probeFailureStreaks.get(target.provider) ?? 0) + 1;
        probeFailureStreaks.set(target.provider, streak);
        const isServerError = typeof res.status === "number" && res.status >= 500;
        status = isServerError || streak >= HTTP_PROBE_FAILURES_THRESHOLD ? "outage" : "degraded";
        indicator = isServerError ? `http_${res.status}` : "unreachable";
        lastError = res.error;
        summary = `Недоступен: ${res.error}`;
        if (streak >= HTTP_PROBE_FAILURES_THRESHOLD || isServerError) {
          activeCount = 1;
          await upsertAutoIncidents(
            target,
            [
              {
                externalKey: `probe:${target.provider}:unreachable`,
                severity: isServerError ? "partial_outage" : "degraded",
                status: "active",
                title: `${target.providerName}: проблемы с доступностью`,
                description: `Автоматическая проверка ${target.url} завершилась ошибкой: ${res.error}`,
                userMessage: `Шлюз ${target.providerName} сейчас отвечает с ошибкой (${res.error}). Проблема на стороне внешнего провайдера — попробуйте позже или смените регион/модель.`,
                externalUrl: target.statusPageUrl ?? null,
                affectedComponents: [target.providerName],
                startedAt: now,
              },
            ],
            now,
          );
        }
      }
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      timer.unref?.();
      try {
        const resp = await fetch(target.url, { method: "GET", signal: controller.signal });
        if (resp.status < 500) {
          probeFailureStreaks.delete(target.provider);
          status = "operational";
          indicator = "none";
          summary = `Сервис отвечает (HTTP ${resp.status})`;
          await upsertAutoIncidents(target, [], now);
        } else {
          const streak = (probeFailureStreaks.get(target.provider) ?? 0) + 1;
          probeFailureStreaks.set(target.provider, streak);
          status = "outage";
          indicator = `http_${resp.status}`;
          lastError = `HTTP ${resp.status}`;
          summary = `Ошибка внутреннего сервиса (HTTP ${resp.status})`;
          if (streak >= HTTP_PROBE_FAILURES_THRESHOLD) {
            activeCount = 1;
            await upsertAutoIncidents(
              target,
              [
                {
                  externalKey: `probe:${target.provider}:down`,
                  severity: "partial_outage",
                  status: "active",
                  title: `${target.providerName}: ошибка HTTP ${resp.status}`,
                  description: `Внутренняя проверка ${target.providerName} вернула HTTP ${resp.status}.`,
                  userMessage: `Сервис ${target.providerName} временно недоступен. Команда уже уведомлена и восстанавливает работу.`,
                  externalUrl: null,
                  affectedComponents: [target.providerName],
                  startedAt: now,
                },
              ],
              now,
            );
          }
        }
      } finally {
        clearTimeout(timer);
      }
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    summary = `Ошибка проверки: ${lastError}`;
  }

  const endpointUrl =
    target.statusPageUrl ?? (target.checkKind === "internal_health" ? null : target.url);
  await db
    .insert(providerHealthChecks)
    .values({
      provider: target.provider,
      providerName: target.providerName,
      products: [...target.products],
      checkKind: target.checkKind,
      endpointUrl,
      status,
      indicator,
      summary,
      latencyMs: Math.max(0, Date.now() - startedAt),
      activeIncidentCount: activeCount,
      lastCheckedAt: now,
      lastError,
    })
    .onConflictDoUpdate({
      target: providerHealthChecks.provider,
      set: {
        providerName: target.providerName,
        products: [...target.products],
        checkKind: target.checkKind,
        endpointUrl,
        status,
        indicator,
        summary,
        latencyMs: Math.max(0, Date.now() - startedAt),
        activeIncidentCount: activeCount,
        lastCheckedAt: now,
        lastError,
      },
    });
}
