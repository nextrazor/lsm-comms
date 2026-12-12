import {
  type AiUsageCostSource,
  type AiUsageOperation,
  type ConnectorReportAiUsageInput,
  estimateLlmCostMicroUsd,
  estimateSttCostMicroUsd,
  estimateTtsCostMicroUsd,
} from "@lsm/shared/agent";
import { connectorFetch } from "./lib/http-client.js";

export interface AiUsageContext {
  operation?: AiUsageOperation;
  callSessionId?: string | null;
  conversationId?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const normUuid = (v?: string | null) => (v && UUID_RE.test(v.trim()) ? v.trim() : null);

function reportAiUsage(payload: ConnectorReportAiUsageInput): void {
  if (process.env.PLUSHKIN_DISABLE_USAGE_REPORTING === "true" || process.env.NODE_ENV === "test")
    return;
  void connectorFetch("/usage", {
    method: "POST",
    timeoutMs: 4_000,
    body: {
      ...payload,
      callSessionId: normUuid(payload.callSessionId),
      conversationId: normUuid(payload.conversationId),
    },
  }).catch(() => {});
}

function sendUsage(
  serviceType: ConnectorReportAiUsageInput["serviceType"],
  defaultOp: AiUsageOperation,
  p: {
    provider: string;
    model: string;
    status: "ok" | "error";
    latencyMs: number;
    operation?: AiUsageOperation;
    errorMessage?: string | null;
    context?: AiUsageContext;
    cost: { costMicroUsd: number; costSource: AiUsageCostSource };
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    totalTokens?: number;
    audioDurationMs?: number;
    charactersCount?: number;
  },
) {
  reportAiUsage({
    serviceType,
    operation: p.operation ?? p.context?.operation ?? defaultOp,
    provider: p.provider,
    model: p.model,
    status: p.status,
    callSessionId: p.context?.callSessionId ?? null,
    conversationId: p.context?.conversationId ?? null,
    inputTokens: p.inputTokens ?? 0,
    outputTokens: p.outputTokens ?? 0,
    cachedTokens: p.cachedTokens ?? 0,
    totalTokens: p.totalTokens ?? 0,
    audioDurationMs: p.audioDurationMs ?? 0,
    charactersCount: p.charactersCount ?? 0,
    latencyMs: Math.max(0, Math.round(p.latencyMs)),
    costMicroUsd: p.cost.costMicroUsd,
    costSource: p.cost.costSource,
    errorMessage: p.errorMessage ?? null,
  });
}

export function reportLlmUsage(i: {
  provider: string;
  model: string;
  baseUrl?: string | null;
  status: "ok" | "error";
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  totalTokens?: number;
  providerCostUsd?: number | null;
  latencyMs: number;
  errorMessage?: string | null;
  context?: AiUsageContext;
}): void {
  const inputTokens = Math.max(0, Math.round(i.inputTokens));
  const outputTokens = Math.max(0, Math.round(i.outputTokens));
  const cachedTokens = Math.max(0, Math.round(i.cachedTokens ?? 0));
  const totalTokens = Math.max(inputTokens + outputTokens, Math.round(i.totalTokens ?? 0));
  const cost =
    i.status === "error" && !totalTokens
      ? { costMicroUsd: 0, costSource: "estimated" as AiUsageCostSource }
      : estimateLlmCostMicroUsd({
          provider: i.provider,
          model: i.model,
          baseUrl: i.baseUrl,
          inputTokens,
          outputTokens,
          cachedTokens,
          providerCostUsd: i.providerCostUsd,
        });
  sendUsage("llm", "other", { ...i, cost, inputTokens, outputTokens, cachedTokens, totalTokens });
}

export function reportSttUsage(i: {
  engine: string;
  model: string;
  baseUrl?: string | null;
  status: "ok" | "error";
  audioDurationMs: number;
  latencyMs: number;
  operation?: "stt_realtime" | "stt_postprocess";
  errorMessage?: string | null;
  context?: AiUsageContext;
}): void {
  const audioDurationMs = Math.max(0, Math.round(i.audioDurationMs));
  const cost =
    i.status === "error"
      ? { costMicroUsd: 0, costSource: "estimated" as AiUsageCostSource }
      : estimateSttCostMicroUsd({
          engine: i.engine,
          model: i.model,
          baseUrl: i.baseUrl,
          audioDurationMs,
        });
  sendUsage("stt", "stt_realtime", {
    ...i,
    operation: i.operation ?? i.context?.operation ?? "stt_realtime",
    provider: i.engine,
    cost,
    audioDurationMs,
  });
}

export function reportTtsUsage(i: {
  engine: string;
  model: string;
  baseUrl?: string | null;
  status: "ok" | "error";
  charactersCount: number;
  latencyMs: number;
  errorMessage?: string | null;
  context?: AiUsageContext;
}): void {
  const charactersCount = Math.max(0, Math.round(i.charactersCount));
  const cost =
    i.status === "error"
      ? { costMicroUsd: 0, costSource: "estimated" as AiUsageCostSource }
      : estimateTtsCostMicroUsd({
          engine: i.engine,
          model: i.model,
          baseUrl: i.baseUrl,
          charactersCount,
        });
  sendUsage("tts", "tts_reply", { ...i, provider: i.engine, cost, charactersCount });
}
