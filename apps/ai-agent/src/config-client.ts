import { existsSync } from "node:fs";
import path from "node:path";
import {
  type AiAgentRuntimeConfigDTO,
  buildDefaultAiRuntimeConfig,
  type GlossaryEntryDTO,
} from "@lsm/shared/agent";
import { config as loadDotenv } from "dotenv";
import { connectorFetch, getAgentSecret, getApiBaseUrl } from "./lib/http-client.js";

export { getAgentSecret, getApiBaseUrl };

export function loadAiAgentEnv(baseDir: string): void {
  for (const p of [
    path.resolve(baseDir, "../../../.env"),
    path.resolve(baseDir, "../../.env"),
    path.resolve(process.cwd(), ".env"),
  ]) {
    if (existsSync(p)) {
      loadDotenv({ path: p });
      return;
    }
  }
}

export function formatGlossaryForPrompt(glossary?: GlossaryEntryDTO[]): string {
  if (!glossary?.length) return "";
  return (
    "Корпоративный глоссарий и термины компании:\n" +
    glossary
      .slice(0, 80)
      .map((g) => {
        const aliases = g.aliases?.length ? ` (синонимы: ${g.aliases.join(", ")})` : "";
        const desc = g.description?.trim() ? ` — ${g.description.trim()}` : "";
        return `- ${g.term}${aliases}${desc}`;
      })
      .join("\n")
  );
}

const CACHE_TTL_MS = 60_000;
let cachedConfig: AiAgentRuntimeConfigDTO | null = null;
let cacheExpiresAt = 0;
let inFlightConfigFetch: Promise<AiAgentRuntimeConfigDTO> | null = null;
let lastSyncedAt = 0;
export function invalidatePlushkinConfigCache(): void {
  cachedConfig = null;
  cacheExpiresAt = 0;
}
export const getCachedPlushkinConfig = (): AiAgentRuntimeConfigDTO | null => cachedConfig;
export const getLastConfigSyncTimestamp = (): number => lastSyncedAt;
export function setPlushkinConfigSnapshot(cfg: AiAgentRuntimeConfigDTO): void {
  cachedConfig = cfg;
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  lastSyncedAt = Date.now();
}

function buildFallbackConfig(): AiAgentRuntimeConfigDTO {
  const e = process.env;
  const num = (k: string, d: number) => Number(e[k] || d);
  const str = (k: string, d = "") => e[k] || d;
  return buildDefaultAiRuntimeConfig({
    agentName: str("PLUSHKIN_NAME", "Плюшкин"),
    heartbeatIntervalSec: num("PLUSHKIN_HEARTBEAT_SEC", 25),
    proactiveConfidenceThreshold: num("PLUSHKIN_PROACTIVE_THRESHOLD", 0.78),
    silenceWaitMs: num("PLUSHKIN_SILENCE_WAIT_MS", 1400),
    maxSilenceWaitMs: num("PLUSHKIN_MAX_SILENCE_WAIT_MS", 9000),
    postProcessOnlyIfRecorded: e.PLUSHKIN_POSTPROCESS_ONLY_IF_RECORDED !== "false",
    llmProvider: str(
      "PLUSHKIN_LLM_PROVIDER",
      "local_heuristic",
    ) as AiAgentRuntimeConfigDTO["llmProvider"],
    llmBaseUrl: str("PLUSHKIN_LLM_BASE_URL", "http://localhost:11434/v1"),
    llmModel: str("PLUSHKIN_LLM_MODEL", "qwen2.5:7b"),
    llmFastModel: str("PLUSHKIN_LLM_FAST_MODEL"),
    llmApiKey: e.PLUSHKIN_LLM_API_KEY || null,
    openRouterSiteUrl: str("WEB_URL", "http://localhost:5173"),
    modelProxyUrl: str("PLUSHKIN_MODELPROXY_URL", "https://api.modelproxy.org/v1"),
    modelProxyApiKey: e.PLUSHKIN_MODELPROXY_API_KEY || null,
    serverSttEngine: str(
      "PLUSHKIN_SERVER_STT_ENGINE",
      "auto",
    ) as AiAgentRuntimeConfigDTO["serverSttEngine"],
    serverSttUrl: str("PLUSHKIN_SERVER_STT_URL"),
    serverSttApiKey: e.PLUSHKIN_SERVER_STT_API_KEY || null,
    serverSttModel: str("PLUSHKIN_SERVER_STT_MODEL", "gigaam-v3-e2e-ctc"),
    whisperCppBinPath: str("PLUSHKIN_WHISPER_CPP_BIN", "whisper-cli"),
    whisperCppModelPath: str("PLUSHKIN_WHISPER_CPP_MODEL"),
    ttsEngine: str("PLUSHKIN_TTS_ENGINE", "auto") as AiAgentRuntimeConfigDTO["ttsEngine"],
    piperBinPath: str("PLUSHKIN_PIPER_BIN", "piper"),
    piperModelPath: str("PLUSHKIN_PIPER_MODEL"),
    ttsApiUrl: str("PLUSHKIN_TTS_API_URL"),
    ttsApiKey: e.PLUSHKIN_TTS_API_KEY || null,
    ttsModel: str("PLUSHKIN_TTS_MODEL", "gpt-4o-mini-tts"),
    ttsVoice: str("PLUSHKIN_TTS_VOICE", "ru_m5"),
    jiraEnabled: Boolean(e.PLUSHKIN_JIRA_URL),
    jiraBaseUrl: str("PLUSHKIN_JIRA_URL"),
    jiraEmailOrUsername: str("PLUSHKIN_JIRA_USER"),
    jiraToken: e.PLUSHKIN_JIRA_TOKEN || null,
    jiraDefaultProjectKey: str("PLUSHKIN_JIRA_PROJECT"),
    jiraDefaultIssueType: str("PLUSHKIN_JIRA_ISSUE_TYPE", "Task"),
    jiraAllowSelfSignedTls: e.PLUSHKIN_JIRA_SELF_SIGNED === "true",
    confluenceEnabled: Boolean(e.PLUSHKIN_CONFLUENCE_URL),
    confluenceBaseUrl: str("PLUSHKIN_CONFLUENCE_URL"),
    confluenceEmailOrUsername: str("PLUSHKIN_CONFLUENCE_USER"),
    confluenceToken: e.PLUSHKIN_CONFLUENCE_TOKEN || null,
    confluenceDefaultSpaceKey: str("PLUSHKIN_CONFLUENCE_SPACE"),
    confluenceAllowSelfSignedTls: e.PLUSHKIN_CONFLUENCE_SELF_SIGNED === "true",
    webSearchEnabled: e.PLUSHKIN_WEB_SEARCH_ENABLED !== "false",
    webFetchEnabled: e.PLUSHKIN_WEB_FETCH_ENABLED !== "false",
    webSearchProvider: str(
      "PLUSHKIN_WEB_SEARCH_PROVIDER",
      "auto",
    ) as AiAgentRuntimeConfigDTO["webSearchProvider"],
    webSearchBaseUrl: str("PLUSHKIN_WEB_SEARCH_URL"),
    webSearchApiKey: e.PLUSHKIN_WEB_SEARCH_API_KEY || null,
    webSearchMaxResults: num("PLUSHKIN_WEB_SEARCH_MAX_RESULTS", 5),
    poolMode: str("PLUSHKIN_POOL_MODE", "auto") as "auto" | "manual",
    poolMinWorkers: num("PLUSHKIN_MIN_WORKERS", 1),
    poolMaxWorkers: num("PLUSHKIN_MAX_WORKERS", 6),
    poolDesiredWorkers: num("PLUSHKIN_DESIRED_WORKERS", 1),
    poolMaxSessionsPerWorker: num("PLUSHKIN_MAX_SESSIONS_PER_WORKER", 3),
    poolScaleUpUtilizationPct: num("PLUSHKIN_SCALE_UP_PCT", 70),
    poolScaleDownIdleSec: num("PLUSHKIN_SCALE_DOWN_IDLE_SEC", 120),
    poolMaxConcurrentPostProcess: num("PLUSHKIN_MAX_POSTPROCESS", 2),
  });
}

export async function getPlushkinConfig(forceRefresh = false): Promise<AiAgentRuntimeConfigDTO> {
  if (!forceRefresh && cachedConfig && Date.now() < cacheExpiresAt) return cachedConfig;
  if (!forceRefresh && inFlightConfigFetch) return inFlightConfigFetch;
  const promise = (async () => {
    try {
      const res = await connectorFetch("/config", { timeoutMs: 5_000 });
      if (res.ok) {
        const cfg = ((await res.json()) as { config: AiAgentRuntimeConfigDTO }).config;
        setPlushkinConfigSnapshot(cfg);
        return cfg;
      }
    } catch {}
    cachedConfig = cachedConfig ?? buildFallbackConfig();
    cacheExpiresAt = Date.now() + 5_000;
    return cachedConfig;
  })();
  inFlightConfigFetch = promise;
  try {
    return await promise;
  } finally {
    if (inFlightConfigFetch === promise) inFlightConfigFetch = null;
  }
}

export async function persistRefreshedOAuthTokens(input: {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
}): Promise<void> {
  try {
    await connectorFetch("/oauth/tokens", { method: "POST", body: input, timeoutMs: 5_000 });
    cachedConfig = null;
  } catch {}
}
