import type { AiUsageCostSource } from "./types.js";

export type { AiUsageCostSource };

interface LlmModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  cachedInputPerMillionUsd?: number;
}

const FREE_LLM_PROVIDERS = new Set(["local_heuristic", "heuristic"]);
const FREE_STT_ENGINES = new Set([
  "gigaam_onnx",
  "whisper_cpp",
  "client_webspeech",
  "disabled",
  "none",
  "none_configured",
]);
const FREE_TTS_ENGINES = new Set([
  "teratts_v2",
  "silero_v5",
  "piper",
  "edge_neural",
  "system_os",
  "client_browser",
]);

export function isLocalOrPrivateEndpoint(rawUrl?: string | null): boolean {
  if (!rawUrl?.trim()) return false;
  try {
    const h = new URL(rawUrl.trim()).hostname.toLowerCase();
    return (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h === "[::1]" ||
      h === "0.0.0.0" ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      h.endsWith(".lan") ||
      !h.includes(".") ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)
    );
  } catch {
    return false;
  }
}

const p = (match: RegExp, inputPerMillionUsd: number, outputPerMillionUsd: number) => ({
  match,
  pricing: { inputPerMillionUsd, outputPerMillionUsd },
});

const LLM_PRICING_PATTERNS: Array<{ match: RegExp; pricing: LlmModelPricing }> = [
  p(/\bgpt-6(\.\d+)?-astra\b/i, 5.0, 15.0),
  p(/\bgpt-6(\.\d+)?-terra\b/i, 2.5, 10.0),
  p(/\bgpt-6(\.\d+)?-sol\b/i, 1.5, 6.0),
  p(/\bgpt-6(\.\d+)?-luna\b/i, 0.4, 1.6),
  p(/\bgpt-5(\.\d+)?-terra\b/i, 2.0, 8.0),
  p(/\bgpt-5(\.\d+)?-sol\b/i, 1.25, 5.0),
  p(/\bgpt-5(\.\d+)?-luna\b/i, 0.25, 1.0),
  p(/\bgpt-5(\.\d+)?-mini\b/i, 0.25, 2.0),
  p(/\bgpt-5(\.\d+)?-nano\b/i, 0.05, 0.4),
  p(/\bgpt-5\b/i, 1.25, 10.0),
  p(/\bgpt-4\.1-nano\b/i, 0.1, 0.4),
  p(/\bgpt-4\.1-mini\b/i, 0.4, 1.6),
  p(/\bgpt-4\.1\b/i, 2.0, 8.0),
  p(/\bgpt-4o-mini\b/i, 0.15, 0.6),
  p(/\bgpt-4o\b/i, 2.5, 10.0),
  p(/\bo4-mini\b/i, 1.1, 4.4),
  p(/\bo3-mini\b/i, 1.1, 4.4),
  p(/\bo3\b/i, 2.0, 8.0),
  p(/\bo1-mini\b/i, 1.1, 4.4),
  p(/\bo1\b/i, 15.0, 60.0),
  p(/\bclaude[-_/]?opus\b/i, 15.0, 75.0),
  p(/\bclaude[-_/]?fable\b/i, 6.0, 30.0),
  p(/\bclaude[-_/]?sonnet\b/i, 3.0, 15.0),
  p(/\bclaude[-_/]?haiku\b/i, 0.8, 4.0),
  p(/\bclaude\b/i, 3.0, 15.0),
  p(/\bgemini[-_/]?2\.5[-_/]?pro\b/i, 1.25, 10.0),
  p(/\bgemini[-_/]?2\.5[-_/]?flash[-_/]?lite\b/i, 0.1, 0.4),
  p(/\bgemini[-_/]?2\.5[-_/]?flash\b/i, 0.3, 2.5),
  p(/\bgemini[-_/]?2\.0[-_/]?flash\b/i, 0.1, 0.4),
  p(/\bgemini[-_/]?1\.5[-_/]?pro\b/i, 1.25, 5.0),
  p(/\bgemini\b/i, 0.3, 1.5),
  p(/\bglm[-_/]?5(\.\d+)?[-_/]?flash\b/i, 0.1, 0.4),
  p(/\bglm[-_/]?5(\.\d+)?[-_/]?turbo\b/i, 0.4, 1.6),
  p(/\bglm[-_/]?5\b/i, 0.8, 2.5),
  p(/\bdeepseek[-_/]?r1\b/i, 0.55, 2.19),
  p(/\bdeepseek\b/i, 0.27, 1.1),
  p(/\bqwen\b/i, 0.3, 1.2),
  p(/\bllama\b/i, 0.2, 0.8),
  p(/\bmistral\b/i, 0.3, 0.9),
];
const DEFAULT_CLOUD_LLM_PRICING: LlmModelPricing = {
  inputPerMillionUsd: 0.5,
  outputPerMillionUsd: 1.5,
};

function lookupLlmModelPricing(model: string): LlmModelPricing {
  const norm = (model || "").trim();
  return LLM_PRICING_PATTERNS.find((e) => e.match.test(norm))?.pricing ?? DEFAULT_CLOUD_LLM_PRICING;
}
function usdToMicroUsd(usd: number): number {
  return Number.isFinite(usd) && usd > 0 ? Math.round(usd * 1_000_000) : 0;
}
export function microUsdToUsd(microUsd: number): number {
  return Number.isFinite(microUsd) && microUsd > 0 ? Number((microUsd / 1_000_000).toFixed(6)) : 0;
}

export function estimateLlmCostMicroUsd(input: {
  provider: string;
  model: string;
  baseUrl?: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  providerCostUsd?: number | null;
}): { costMicroUsd: number; costSource: AiUsageCostSource } {
  if (
    typeof input.providerCostUsd === "number" &&
    Number.isFinite(input.providerCostUsd) &&
    input.providerCostUsd >= 0
  ) {
    return { costMicroUsd: usdToMicroUsd(input.providerCostUsd), costSource: "provider" };
  }
  const prov = (input.provider || "").toLowerCase();
  if (
    FREE_LLM_PROVIDERS.has(prov) ||
    (prov === "openai_compatible" && isLocalOrPrivateEndpoint(input.baseUrl))
  ) {
    return { costMicroUsd: 0, costSource: "free" };
  }
  const inTok = Math.max(0, Number(input.inputTokens) || 0);
  const outTok = Math.max(0, Number(input.outputTokens) || 0);
  const cachedTok = Math.min(inTok, Math.max(0, Number(input.cachedTokens) || 0));
  if (inTok === 0 && outTok === 0) return { costMicroUsd: 0, costSource: "estimated" };
  const pricing = lookupLlmModelPricing(input.model);
  const cachedRate = pricing.cachedInputPerMillionUsd ?? pricing.inputPerMillionUsd * 0.25;
  const usd =
    ((inTok - cachedTok) * pricing.inputPerMillionUsd +
      cachedTok * cachedRate +
      outTok * pricing.outputPerMillionUsd) /
    1_000_000;
  return { costMicroUsd: usdToMicroUsd(usd), costSource: "estimated" };
}

export function estimateSttCostMicroUsd(input: {
  engine: string;
  model: string;
  baseUrl?: string | null;
  audioDurationMs: number;
}): { costMicroUsd: number; costSource: AiUsageCostSource } {
  if (
    FREE_STT_ENGINES.has((input.engine || "").toLowerCase()) ||
    isLocalOrPrivateEndpoint(input.baseUrl)
  ) {
    return { costMicroUsd: 0, costSource: "free" };
  }
  const minutes = Math.max(0, Number(input.audioDurationMs) || 0) / 60_000;
  if (minutes <= 0) return { costMicroUsd: 0, costSource: "estimated" };
  const model = (input.model || "").toLowerCase();
  const usdPerMin = model.includes("gpt-4o-mini-transcribe")
    ? 0.003
    : model.includes("turbo") && (input.baseUrl || "").toLowerCase().includes("groq")
      ? 0.00067
      : 0.006;
  return { costMicroUsd: usdToMicroUsd(minutes * usdPerMin), costSource: "estimated" };
}

export function estimateTtsCostMicroUsd(input: {
  engine: string;
  model: string;
  baseUrl?: string | null;
  charactersCount: number;
}): { costMicroUsd: number; costSource: AiUsageCostSource } {
  if (
    FREE_TTS_ENGINES.has((input.engine || "").toLowerCase()) ||
    isLocalOrPrivateEndpoint(input.baseUrl)
  ) {
    return { costMicroUsd: 0, costSource: "free" };
  }
  const chars = Math.max(0, Number(input.charactersCount) || 0);
  if (chars <= 0) return { costMicroUsd: 0, costSource: "estimated" };
  const model = (input.model || "").toLowerCase();
  const usdPerMillion = model.includes("tts-1-hd")
    ? 30.0
    : model.includes("gpt-4o-mini-tts")
      ? 12.0
      : 15.0;
  return {
    costMicroUsd: usdToMicroUsd((chars * usdPerMillion) / 1_000_000),
    costSource: "estimated",
  };
}
