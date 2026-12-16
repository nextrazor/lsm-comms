import {
  type CreateProviderIncidentInput,
  evaluateProviderFirstLineTriage,
  type FeedbackProduct,
  type FeedbackTriageResultDTO,
  type ProviderHealthCheckDTO,
  type ProviderHealthStatus,
  type ProviderIncidentDTO,
  type ProviderIncidentsResponseDTO,
  type UpdateProviderIncidentInput,
} from "@lsm/shared";
import { asc, desc, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { providerHealthChecks, providerIncidents } from "../db/schema.js";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import {
  getDefaultProviderMonitorTargets,
  type ProviderMonitorTarget,
  pollSingleProviderTarget,
} from "./provider-status-probe.js";

export { parseStatuspageSummary } from "./provider-status-probe.js";

export function toProviderIncidentDTO(
  row: typeof providerIncidents.$inferSelect,
): ProviderIncidentDTO {
  return {
    id: row.id,
    provider: row.provider,
    providerName: row.providerName,
    products: row.products,
    source: row.source,
    severity: row.severity,
    status: row.status,
    title: row.title,
    description: row.description,
    userMessage: row.userMessage,
    externalUrl: row.externalUrl,
    affectedComponents: row.affectedComponents ?? [],
    keywords: row.keywords ?? [],
    startedAt: toIso(row.startedAt),
    resolvedAt: toIsoOrNull(row.resolvedAt),
    lastCheckedAt: toIsoOrNull(row.lastCheckedAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

function toProviderHealthDTO(
  row: typeof providerHealthChecks.$inferSelect,
): ProviderHealthCheckDTO {
  return {
    provider: row.provider,
    providerName: row.providerName,
    products: row.products,
    checkKind: row.checkKind,
    endpointUrl: row.endpointUrl,
    status: row.status,
    indicator: row.indicator,
    summary: row.summary,
    latencyMs: row.latencyMs,
    activeIncidentCount: row.activeIncidentCount,
    lastCheckedAt: toIso(row.lastCheckedAt),
    lastError: row.lastError,
  };
}

export async function pollAllProviderStatuses(opts?: {
  targets?: readonly ProviderMonitorTarget[];
  allowPrivateNetwork?: boolean;
}): Promise<{ providers: ProviderHealthCheckDTO[]; incidents: ProviderIncidentDTO[] }> {
  const targets = opts?.targets ?? getDefaultProviderMonitorTargets();
  await Promise.allSettled(
    targets.map((t) =>
      pollSingleProviderTarget(t, { allowPrivateNetwork: opts?.allowPrivateNetwork }),
    ),
  );
  const [providers, incidents] = await Promise.all([
    listProviderHealthChecks(),
    listProviderIncidents({ includeResolved: false }),
  ]);
  return { providers, incidents };
}

export async function listProviderIncidents(opts?: {
  product?: FeedbackProduct;
  includeResolved?: boolean;
  limit?: number;
}): Promise<ProviderIncidentDTO[]> {
  const limit = Math.min(200, Math.max(1, opts?.limit ?? 50));
  const rows = await db
    .select()
    .from(providerIncidents)
    .where(opts?.includeResolved ? undefined : ne(providerIncidents.status, "resolved"))
    .orderBy(desc(providerIncidents.startedAt))
    .limit(limit * 2);
  const filtered = opts?.product
    ? rows.filter((r) => Array.isArray(r.products) && r.products.includes(opts.product!))
    : rows;
  return filtered.slice(0, limit).map(toProviderIncidentDTO);
}

export async function listProviderHealthChecks(
  product?: FeedbackProduct,
): Promise<ProviderHealthCheckDTO[]> {
  const rows = await db
    .select()
    .from(providerHealthChecks)
    .orderBy(asc(providerHealthChecks.provider));
  const filtered = product
    ? rows.filter((r) => Array.isArray(r.products) && r.products.includes(product))
    : rows;
  return filtered.map(toProviderHealthDTO);
}

function computeOverallProviderStatus(
  incidents: readonly ProviderIncidentDTO[],
  providers: readonly ProviderHealthCheckDTO[],
): ProviderHealthStatus {
  const active = incidents.filter((i) => i.status !== "resolved");
  if (
    active.some((i) => i.severity === "major_outage" || i.severity === "partial_outage") ||
    providers.some((p) => p.status === "outage")
  ) {
    return "outage";
  }
  if (
    active.some((i) => i.severity === "degraded") ||
    providers.some((p) => p.status === "degraded")
  ) {
    return "degraded";
  }
  if (
    active.some((i) => i.severity === "maintenance") ||
    providers.some((p) => p.status === "maintenance")
  ) {
    return "maintenance";
  }
  return providers.length === 0 ? "unknown" : "operational";
}

export async function getProviderIncidentsReport(opts?: {
  product?: FeedbackProduct;
  includeResolved?: boolean;
  limit?: number;
}): Promise<ProviderIncidentsResponseDTO> {
  const [incidents, providers] = await Promise.all([
    listProviderIncidents(opts),
    listProviderHealthChecks(opts?.product),
  ]);
  const activeCount = incidents.filter((i) => i.status !== "resolved").length;
  return {
    ok: true,
    product: opts?.product ?? "all",
    checkedAt: new Date().toISOString(),
    hasActiveIssues: activeCount > 0,
    overallStatus: computeOverallProviderStatus(incidents, providers),
    incidents,
    providers,
  };
}

export async function runFirstLineTriage(input: {
  product: FeedbackProduct;
  text: string;
  providerHint?: string | null;
  errorCode?: string | null;
  errorText?: string | null;
}): Promise<FeedbackTriageResultDTO> {
  const activeIncidents = await listProviderIncidents({
    product: input.product,
    includeResolved: false,
    limit: 50,
  });
  return evaluateProviderFirstLineTriage({
    product: input.product,
    text: input.text,
    providerHint: input.providerHint,
    errorCode: input.errorCode,
    errorText: input.errorText,
    activeIncidents,
  });
}

export async function createManualProviderIncident(
  input: CreateProviderIncidentInput,
  actorId: string | null,
): Promise<ProviderIncidentDTO> {
  const now = new Date();
  const [created] = await db
    .insert(providerIncidents)
    .values({
      provider: input.provider,
      providerName: input.providerName,
      products: input.products,
      source: "manual",
      externalKey: null,
      severity: input.severity,
      status: input.status,
      title: input.title,
      description: input.description,
      userMessage: input.userMessage,
      externalUrl: input.externalUrl ?? null,
      affectedComponents: input.affectedComponents,
      keywords: input.keywords,
      startedAt: now,
      resolvedAt: input.status === "resolved" ? now : null,
      createdById: actorId,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return toProviderIncidentDTO(created!);
}

export async function updateManualProviderIncident(
  id: string,
  input: UpdateProviderIncidentInput,
): Promise<ProviderIncidentDTO> {
  const now = new Date();
  const [existing] = await db
    .select()
    .from(providerIncidents)
    .where(eq(providerIncidents.id, id))
    .limit(1);
  if (!existing) throw new HttpError(404, "Инцидент провайдера не найден");
  const nextStatus = input.status ?? existing.status;
  const resolvedAt = nextStatus === "resolved" ? (existing.resolvedAt ?? now) : null;
  const [updated] = await db
    .update(providerIncidents)
    .set({
      ...(input.severity !== undefined ? { severity: input.severity } : {}),
      ...(input.status !== undefined ? { status: input.status, resolvedAt } : {}),
      ...(input.products !== undefined ? { products: input.products } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.userMessage !== undefined ? { userMessage: input.userMessage } : {}),
      ...(input.externalUrl !== undefined ? { externalUrl: input.externalUrl } : {}),
      ...(input.affectedComponents !== undefined
        ? { affectedComponents: input.affectedComponents }
        : {}),
      ...(input.keywords !== undefined ? { keywords: input.keywords } : {}),
      updatedAt: now,
    })
    .where(eq(providerIncidents.id, id))
    .returning();
  return toProviderIncidentDTO(updated!);
}

export async function deleteProviderIncident(id: string): Promise<void> {
  const deleted = await db
    .delete(providerIncidents)
    .where(eq(providerIncidents.id, id))
    .returning({ id: providerIncidents.id });
  if (deleted.length === 0) throw new HttpError(404, "Инцидент провайдера не найден");
}

let pollTimer: ReturnType<typeof setInterval> | null = null;
let initialPollTimer: ReturnType<typeof setTimeout> | null = null;

export function startProviderStatusPoller(): void {
  if (process.env.NODE_ENV === "test" || !env.FEEDBACK_PROVIDER_POLL_ENABLED) return;
  stopProviderStatusPoller();
  const intervalMs = env.FEEDBACK_PROVIDER_POLL_INTERVAL_SEC * 1000;
  initialPollTimer = setTimeout(() => {
    void pollAllProviderStatuses().catch((err) => {
      console.warn("[provider-status] initial poll failed:", err);
    });
  }, 5_000);
  initialPollTimer.unref?.();
  pollTimer = setInterval(() => {
    void pollAllProviderStatuses().catch((err) => {
      console.warn("[provider-status] periodic poll failed:", err);
    });
  }, intervalMs);
  pollTimer.unref?.();
}

export function stopProviderStatusPoller(): void {
  if (initialPollTimer) {
    clearTimeout(initialPollTimer);
    initialPollTimer = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
