import {
  type AiAgentUsageByDayDTO,
  type AiAgentUsageByMeetingDTO,
  type AiAgentUsageByModelDTO,
  type AiAgentUsageByOperationDTO,
  type AiAgentUsageRecentItemDTO,
  type AiAgentUsageStatsDTO,
  type AiUsageCostSource,
  type AiUsageOperation,
  type AiUsageRange,
  type AiUsageServiceType,
  type ConnectorReportAiUsageInput,
  microUsdToUsd,
} from "@lsm/shared";
import { desc, gte, inArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { aiAgentUsageLogs, callSessions } from "../db/schema.js";
import { pgErrorCode } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";

const RANGE_HOURS: Record<Exclude<AiUsageRange, "all">, number> = {
  "24h": 24,
  "7d": 7 * 24,
  "30d": 30 * 24,
};
const resolveRangeStart = (range: AiUsageRange) =>
  range === "all" ? null : new Date(Date.now() - RANGE_HOURS[range] * 3_600_000);
const sumZero = (expr: unknown) => sql<number>`coalesce(sum(${expr}), 0)::double precision`;
const sumInt = (cond: unknown) =>
  sql<number>`coalesce(sum(case when ${cond} then 1 else 0 end), 0)::int`;

export async function recordAiUsage(
  input: ConnectorReportAiUsageInput & { agentId?: string | null },
): Promise<string> {
  const inputTokens = Math.max(0, Math.round(input.inputTokens ?? 0));
  const outputTokens = Math.max(0, Math.round(input.outputTokens ?? 0));
  const baseValues = {
    agentId: input.agentId ?? null,
    callSessionId: input.callSessionId ?? null,
    conversationId: input.conversationId ?? null,
    serviceType: input.serviceType,
    operation: input.operation ?? "other",
    provider: input.provider,
    model: input.model ?? "",
    status: input.status ?? "ok",
    inputTokens,
    outputTokens,
    cachedTokens: Math.max(0, Math.round(input.cachedTokens ?? 0)),
    totalTokens: Math.max(inputTokens + outputTokens, Math.round(input.totalTokens ?? 0)),
    audioDurationMs: Math.max(0, Math.round(input.audioDurationMs ?? 0)),
    charactersCount: Math.max(0, Math.round(input.charactersCount ?? 0)),
    latencyMs: Math.max(0, Math.round(input.latencyMs ?? 0)),
    costMicroUsd: Math.max(0, Math.round(input.costMicroUsd ?? 0)),
    costSource: input.costSource ?? "estimated",
    errorMessage: input.errorMessage ? input.errorMessage.slice(0, 400) : null,
  };
  try {
    const [inserted] = await db
      .insert(aiAgentUsageLogs)
      .values(baseValues)
      .returning({ id: aiAgentUsageLogs.id });
    return inserted!.id;
  } catch (err) {
    if (pgErrorCode(err) === "23503" && (baseValues.callSessionId || baseValues.conversationId)) {
      const [inserted] = await db
        .insert(aiAgentUsageLogs)
        .values({ ...baseValues, callSessionId: null, conversationId: null })
        .returning({ id: aiAgentUsageLogs.id });
      return inserted!.id;
    }
    throw err;
  }
}

export async function clearAiUsageStats(): Promise<number> {
  const res = await db.delete(aiAgentUsageLogs);
  return res.rowCount ?? 0;
}

export async function getAiUsageStats(range: AiUsageRange = "7d"): Promise<AiAgentUsageStatsDTO> {
  const now = new Date();
  const fromDate = resolveRangeStart(range);
  const whereClause = fromDate ? gte(aiAgentUsageLogs.createdAt, fromDate) : undefined;
  const u = aiAgentUsageLogs;

  const [totalsRows, byDayRows, byModelRows, byOpRows, topMeetingRows, recentRows] =
    await Promise.all([
      db
        .select({
          totalCostMicro: sumZero(u.costMicroUsd),
          llmCostMicro: sql<number>`coalesce(sum(case when ${u.serviceType} = 'llm' then ${u.costMicroUsd} else 0 end), 0)::double precision`,
          sttCostMicro: sql<number>`coalesce(sum(case when ${u.serviceType} = 'stt' then ${u.costMicroUsd} else 0 end), 0)::double precision`,
          ttsCostMicro: sql<number>`coalesce(sum(case when ${u.serviceType} = 'tts' then ${u.costMicroUsd} else 0 end), 0)::double precision`,
          totalRequests: sql<number>`count(*)::int`,
          errorRequests: sumInt(sql`${u.status} = 'error'`),
          freeRequests: sumInt(sql`${u.costSource} = 'free'`),
          paidRequests: sumInt(sql`${u.costSource} <> 'free'`),
          totalTokens: sumZero(u.totalTokens),
          inputTokens: sumZero(u.inputTokens),
          outputTokens: sumZero(u.outputTokens),
          cachedTokens: sumZero(u.cachedTokens),
          totalAudioMs: sumZero(u.audioDurationMs),
          totalTtsChars: sumZero(u.charactersCount),
          avgLatencyMs: sql<number>`coalesce(avg(${u.latencyMs}), 0)::double precision`,
        })
        .from(u)
        .where(whereClause),

      db
        .select({
          bucket:
            range === "24h"
              ? sql<string>`to_char(date_trunc('hour', ${u.createdAt} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:00:00"Z"')`
              : sql<string>`to_char(date_trunc('day', ${u.createdAt} AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`,
          costMicro: sumZero(u.costMicroUsd),
          requests: sql<number>`count(*)::int`,
          totalTokens: sumZero(u.totalTokens),
        })
        .from(u)
        .where(whereClause)
        .groupBy(sql`1`)
        .orderBy(sql`1 asc`),

      db
        .select({
          serviceType: u.serviceType,
          provider: u.provider,
          model: u.model,
          requests: sql<number>`count(*)::int`,
          errorRequests: sumInt(sql`${u.status} = 'error'`),
          inputTokens: sumZero(u.inputTokens),
          outputTokens: sumZero(u.outputTokens),
          cachedTokens: sumZero(u.cachedTokens),
          totalTokens: sumZero(u.totalTokens),
          audioMs: sumZero(u.audioDurationMs),
          ttsChars: sumZero(u.charactersCount),
          costMicro: sumZero(u.costMicroUsd),
          avgLatencyMs: sql<number>`coalesce(avg(${u.latencyMs}), 0)::double precision`,
          providerCostHits: sumInt(sql`${u.costSource} = 'provider'`),
          freeHits: sumInt(sql`${u.costSource} = 'free'`),
        })
        .from(u)
        .where(whereClause)
        .groupBy(u.serviceType, u.provider, u.model)
        .orderBy(desc(sql`coalesce(sum(${u.costMicroUsd}), 0)`), desc(sql`count(*)`))
        .limit(40),

      db
        .select({
          operation: u.operation,
          requests: sql<number>`count(*)::int`,
          totalTokens: sumZero(u.totalTokens),
          costMicro: sumZero(u.costMicroUsd),
        })
        .from(u)
        .where(whereClause)
        .groupBy(u.operation)
        .orderBy(desc(sql`coalesce(sum(${u.costMicroUsd}), 0)`), desc(sql`count(*)`)),

      db
        .select({
          callSessionId: u.callSessionId,
          requests: sql<number>`count(*)::int`,
          totalTokens: sumZero(u.totalTokens),
          costMicro: sumZero(u.costMicroUsd),
          lastAt: sql<string>`max(${u.createdAt})::text`,
        })
        .from(u)
        .where(
          whereClause
            ? sql`${whereClause} AND ${u.callSessionId} IS NOT NULL`
            : sql`${u.callSessionId} IS NOT NULL`,
        )
        .groupBy(u.callSessionId)
        .orderBy(desc(sql`coalesce(sum(${u.costMicroUsd}), 0)`), desc(sql`count(*)`))
        .limit(10),

      db.select().from(u).where(whereClause).orderBy(desc(u.createdAt)).limit(25),
    ]);

  const meetingIds = Array.from(
    new Set(
      [...topMeetingRows, ...recentRows]
        .map((r) => r.callSessionId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const meetingTitleMap = new Map(
    (meetingIds.length > 0
      ? await db
          .select({ id: callSessions.id, title: callSessions.title })
          .from(callSessions)
          .where(inArray(callSessions.id, meetingIds))
      : []
    ).map((m) => [m.id, m.title]),
  );

  const t = totalsRows[0];
  const n = (v: unknown) => Number(v ?? 0);
  const r = (v: unknown) => Math.round(n(v));

  return {
    range,
    from: fromDate ? fromDate.toISOString() : null,
    to: now.toISOString(),
    totals: {
      totalCostUsd: microUsdToUsd(n(t?.totalCostMicro)),
      llmCostUsd: microUsdToUsd(n(t?.llmCostMicro)),
      sttCostUsd: microUsdToUsd(n(t?.sttCostMicro)),
      ttsCostUsd: microUsdToUsd(n(t?.ttsCostMicro)),
      totalRequests: n(t?.totalRequests),
      errorRequests: n(t?.errorRequests),
      freeRequests: n(t?.freeRequests),
      paidRequests: n(t?.paidRequests),
      totalTokens: r(t?.totalTokens),
      inputTokens: r(t?.inputTokens),
      outputTokens: r(t?.outputTokens),
      cachedTokens: r(t?.cachedTokens),
      totalAudioSec: Math.round(n(t?.totalAudioMs) / 1000),
      totalTtsChars: r(t?.totalTtsChars),
      avgLatencyMs: r(t?.avgLatencyMs),
    },
    byDay: byDayRows.map(
      (d): AiAgentUsageByDayDTO => ({
        date: d.bucket,
        costUsd: microUsdToUsd(n(d.costMicro)),
        requests: n(d.requests),
        totalTokens: r(d.totalTokens),
      }),
    ),
    byModel: byModelRows.map((m): AiAgentUsageByModelDTO => {
      const reqs = n(m.requests);
      const costSource: AiUsageCostSource =
        reqs > 0 && n(m.freeHits) === reqs
          ? "free"
          : n(m.providerCostHits) > 0
            ? "provider"
            : "estimated";
      return {
        serviceType: m.serviceType as AiUsageServiceType,
        provider: m.provider,
        model: m.model || "(default)",
        requests: reqs,
        errorRequests: n(m.errorRequests),
        inputTokens: r(m.inputTokens),
        outputTokens: r(m.outputTokens),
        cachedTokens: r(m.cachedTokens),
        totalTokens: r(m.totalTokens),
        audioSec: Math.round(n(m.audioMs) / 1000),
        ttsChars: r(m.ttsChars),
        costUsd: microUsdToUsd(n(m.costMicro)),
        avgLatencyMs: r(m.avgLatencyMs),
        costSource,
      };
    }),
    byOperation: byOpRows.map(
      (o): AiAgentUsageByOperationDTO => ({
        operation: o.operation as AiUsageOperation,
        requests: n(o.requests),
        totalTokens: r(o.totalTokens),
        costUsd: microUsdToUsd(n(o.costMicro)),
      }),
    ),
    topMeetings: topMeetingRows
      .filter((m): m is typeof m & { callSessionId: string } => Boolean(m.callSessionId))
      .map(
        (m): AiAgentUsageByMeetingDTO => ({
          callSessionId: m.callSessionId,
          title: meetingTitleMap.get(m.callSessionId) || "Встреча",
          requests: n(m.requests),
          totalTokens: r(m.totalTokens),
          costUsd: microUsdToUsd(n(m.costMicro)),
          lastAt: m.lastAt ? toIso(m.lastAt) : now.toISOString(),
        }),
      ),
    recent: recentRows.map(
      (row): AiAgentUsageRecentItemDTO => ({
        id: row.id,
        serviceType: row.serviceType as AiUsageServiceType,
        operation: row.operation as AiUsageOperation,
        provider: row.provider,
        model: row.model || "(default)",
        status: row.status as "ok" | "error",
        callSessionId: row.callSessionId,
        meetingTitle: row.callSessionId ? (meetingTitleMap.get(row.callSessionId) ?? null) : null,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        totalTokens: row.totalTokens,
        audioDurationMs: row.audioDurationMs,
        charactersCount: row.charactersCount,
        latencyMs: row.latencyMs,
        costUsd: microUsdToUsd(row.costMicroUsd),
        costSource: row.costSource as AiUsageCostSource,
        createdAt: toIso(row.createdAt),
      }),
    ),
  };
}
