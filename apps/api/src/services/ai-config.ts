import { createHash, randomBytes } from "node:crypto";
import {
  type AgentHeartbeatEventDTO,
  type AiAgentPublicConfigDTO,
  type AiAgentRuntimeConfigDTO,
  DEFAULT_WAKE_WORDS,
  type GlossaryEntryDTO,
  type OAuthApiProtocol,
  type OAuthProviderPreset,
  type UpdateAiAgentConfigInput,
} from "@lsm/shared";
import { decryptSecret, encryptSecret } from "@lsm/shared/crypto";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { aiAgentConfigs } from "../db/schema.js";
import { env } from "../env.js";
import { toIsoOrNull } from "../lib/serializers.js";

const CONFIG_ROW_ID = "default";
const OAUTH_SESSION_TTL_MS = 15 * 60 * 1000;
const OAUTH_SESSION_MAX = 100;
const AI_CONFIG_CACHE_TTL_MS = 30_000;
const SECRET_KEYS = [
  "llmApiKey",
  "modelProxyApiKey",
  "oauthClientSecret",
  "oauthAccessToken",
  "oauthRefreshToken",
  "serverSttApiKey",
  "ttsApiKey",
  "jiraToken",
  "confluenceToken",
  "webSearchApiKey",
] as const;
type AiAgentSecrets = Record<(typeof SECRET_KEYS)[number], string | null>;
const EMPTY_SECRETS = Object.fromEntries(SECRET_KEYS.map((k) => [k, null])) as AiAgentSecrets;

export interface OAuthPresetDefinition {
  id: OAuthProviderPreset;
  label: string;
  description: string;
  apiProtocol: OAuthApiProtocol;
  authorizeUrl: string;
  tokenUrl: string;
  apiBaseUrl: string;
  defaultScopes: string;
  defaultModel: string;
}

export const OAUTH_PROVIDER_PRESETS: OAuthPresetDefinition[] = [
  {
    id: "openai_codex",
    label: "OpenAI / ChatGPT OAuth",
    description: "Подписка OpenAI (OAuth 2.0 + PKCE, OpenAI-совместимый API)",
    apiProtocol: "openai",
    authorizeUrl: "https://auth.openai.com/oauth/authorize",
    tokenUrl: "https://auth.openai.com/oauth/token",
    apiBaseUrl: "https://api.openai.com/v1",
    defaultScopes: "openid profile email offline_access",
    defaultModel: "gpt-4o-mini",
  },
  {
    id: "anthropic_claude",
    label: "Anthropic Claude OAuth",
    description: "Подписка Claude (OAuth 2.0 + PKCE, Anthropic Messages API)",
    apiProtocol: "anthropic",
    authorizeUrl: "https://claude.ai/oauth/authorize",
    tokenUrl: "https://console.anthropic.com/v1/oauth/token",
    apiBaseUrl: "https://api.anthropic.com/v1",
    defaultScopes: "user:inference org:create_api_key",
    defaultModel: "claude-sonnet-4-20250514",
  },
  {
    id: "google_gemini",
    label: "Google Gemini OAuth",
    description: "Подписка Google / Gemini CLI OAuth 2.0 (Generative Language API)",
    apiProtocol: "gemini",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    apiBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultScopes: "https://www.googleapis.com/auth/cloud-platform openid email",
    defaultModel: "gemini-2.5-flash",
  },
  {
    id: "openrouter_oauth",
    label: "OpenRouter OAuth PKCE",
    description: "Авторизация OpenRouter через OAuth PKCE (OpenAI-compatible)",
    apiProtocol: "openai",
    authorizeUrl: "https://openrouter.ai/auth",
    tokenUrl: "https://openrouter.ai/api/v1/auth/keys",
    apiBaseUrl: "https://openrouter.ai/api/v1",
    defaultScopes: "",
    defaultModel: "openai/gpt-4o-mini",
  },
  {
    id: "custom",
    label: "Произвольный OAuth 2.0 провайдер",
    description: "Корпоративный IdP / Keycloak / внутренний AI Gateway с OAuth 2.0 + PKCE",
    apiProtocol: "openai",
    authorizeUrl: "",
    tokenUrl: "",
    apiBaseUrl: "",
    defaultScopes: "openid profile offline_access",
    defaultModel: "gpt-4o-mini",
  },
];

interface PendingOAuthSession {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  openerOrigin: string;
  createdAt: number;
}
const pendingOAuthSessions = new Map<string, PendingOAuthSession>();
const latestMeetingHeartbeats = new Map<string, AgentHeartbeatEventDTO>();
let cachedRuntimeAiConfig: {
  runtime: AiAgentRuntimeConfigDTO;
  publicCfg: AiAgentPublicConfigDTO;
  expiresAt: number;
} | null = null;
const invalidateAiConfigCache = (): void => {
  cachedRuntimeAiConfig = null;
};
export const getLatestMeetingHeartbeat = (meetingId: string): AgentHeartbeatEventDTO | null =>
  latestMeetingHeartbeats.get(meetingId) ?? null;

export function setLatestMeetingHeartbeat(hb: AgentHeartbeatEventDTO): void {
  latestMeetingHeartbeats.set(hb.meetingId, hb);
  if (latestMeetingHeartbeats.size > 500) {
    const fk = latestMeetingHeartbeats.keys().next().value;
    if (fk) latestMeetingHeartbeats.delete(fk);
  }
}

const getEncryptionKey = () =>
  env.AI_CONFIG_ENCRYPTION_KEY ?? env.EXCHANGE_ENCRYPTION_KEY ?? env.JWT_SECRET;

function defaultNonSecretConfig(): Omit<
  AiAgentPublicConfigDTO,
  | "hasLlmApiKey"
  | "hasModelProxyApiKey"
  | "hasOauthClientSecret"
  | "oauthConnected"
  | "oauthExpiresAt"
  | "hasServerSttApiKey"
  | "hasTtsApiKey"
  | "hasJiraToken"
  | "hasConfluenceToken"
  | "hasWebSearchApiKey"
  | "updatedAt"
> {
  const e = process.env;
  return {
    agentName: e.PLUSHKIN_NAME || "Плюшкин",
    wakeWords: [...DEFAULT_WAKE_WORDS],
    heartbeatIntervalSec: Number(e.PLUSHKIN_HEARTBEAT_SEC || 25),
    proactiveConfidenceThreshold: Number(e.PLUSHKIN_PROACTIVE_THRESHOLD || 0.78),
    silenceWaitMs: Number(e.PLUSHKIN_SILENCE_WAIT_MS || 1400),
    maxSilenceWaitMs: Number(e.PLUSHKIN_MAX_SILENCE_WAIT_MS || 9000),
    postProcessOnlyIfRecorded: e.PLUSHKIN_POSTPROCESS_ONLY_IF_RECORDED !== "false",
    systemPromptExtra: "",
    glossary: [],
    llmProvider:
      (e.PLUSHKIN_LLM_PROVIDER as AiAgentPublicConfigDTO["llmProvider"]) || "local_heuristic",
    llmBaseUrl: e.PLUSHKIN_LLM_BASE_URL || "http://localhost:11434/v1",
    llmModel: e.PLUSHKIN_LLM_MODEL || "qwen2.5:7b",
    llmFastModel: e.PLUSHKIN_LLM_FAST_MODEL || "",
    llmFallbackModels: [],
    llmTemperature: 0.3,
    llmCustomHeaders: {},
    openRouterSiteUrl: env.WEB_URL,
    openRouterAppName: "LSM.Comms Плюшкин",
    modelProxyUrl: e.PLUSHKIN_MODELPROXY_URL || "https://api.modelproxy.org/v1",
    modelProxyProfile: "",
    modelProxyProviderHeader: "",
    oauthPreset: "custom",
    oauthApiProtocol: "openai",
    oauthAuthorizeUrl: "",
    oauthTokenUrl: "",
    oauthApiBaseUrl: "",
    oauthClientId: "",
    oauthScopes: "openid profile offline_access",
    oauthAccountLabel: "",
    clientSttDefault: "auto",
    clientWhisperModel: "gigaam-v3-e2e-ctc",
    serverSttEngine:
      (e.PLUSHKIN_SERVER_STT_ENGINE as AiAgentPublicConfigDTO["serverSttEngine"]) || "auto",
    serverSttUrl: e.PLUSHKIN_SERVER_STT_URL || "",
    serverSttModel: e.PLUSHKIN_SERVER_STT_MODEL || "gigaam-v3-e2e-ctc",
    whisperCppBinPath: e.PLUSHKIN_WHISPER_CPP_BIN || "whisper-cli",
    whisperCppModelPath: e.PLUSHKIN_WHISPER_CPP_MODEL || "",
    ttsEngine: (e.PLUSHKIN_TTS_ENGINE as AiAgentPublicConfigDTO["ttsEngine"]) || "auto",
    piperBinPath: e.PLUSHKIN_PIPER_BIN || "piper",
    piperModelPath: e.PLUSHKIN_PIPER_MODEL || "",
    ttsApiUrl: e.PLUSHKIN_TTS_API_URL || "",
    ttsModel: e.PLUSHKIN_TTS_MODEL || "gpt-4o-mini-tts",
    ttsVoice: e.PLUSHKIN_TTS_VOICE || "ru_m5",
    ttsSpeed: 1.0,
    jiraEnabled: Boolean(e.PLUSHKIN_JIRA_URL),
    jiraDeployment:
      (e.PLUSHKIN_JIRA_DEPLOYMENT as AiAgentPublicConfigDTO["jiraDeployment"]) || "server_dc",
    jiraBaseUrl: e.PLUSHKIN_JIRA_URL || "",
    jiraAuthType: (e.PLUSHKIN_JIRA_AUTH_TYPE as AiAgentPublicConfigDTO["jiraAuthType"]) || "pat",
    jiraEmailOrUsername: e.PLUSHKIN_JIRA_USER || "",
    jiraDefaultProjectKey: e.PLUSHKIN_JIRA_PROJECT || "",
    jiraDefaultIssueType: e.PLUSHKIN_JIRA_ISSUE_TYPE || "Task",
    jiraAllowSelfSignedTls: e.PLUSHKIN_JIRA_SELF_SIGNED === "true",
    confluenceEnabled: Boolean(e.PLUSHKIN_CONFLUENCE_URL),
    confluenceDeployment:
      (e.PLUSHKIN_CONFLUENCE_DEPLOYMENT as AiAgentPublicConfigDTO["confluenceDeployment"]) ||
      "server_dc",
    confluenceBaseUrl: e.PLUSHKIN_CONFLUENCE_URL || "",
    confluenceAuthType:
      (e.PLUSHKIN_CONFLUENCE_AUTH_TYPE as AiAgentPublicConfigDTO["confluenceAuthType"]) || "pat",
    confluenceEmailOrUsername: e.PLUSHKIN_CONFLUENCE_USER || "",
    confluenceDefaultSpaceKey: e.PLUSHKIN_CONFLUENCE_SPACE || "",
    confluenceAllowSelfSignedTls: e.PLUSHKIN_CONFLUENCE_SELF_SIGNED === "true",
    webSearchEnabled: e.PLUSHKIN_WEB_SEARCH_ENABLED !== "false",
    webFetchEnabled: e.PLUSHKIN_WEB_FETCH_ENABLED !== "false",
    webSearchProvider:
      (e.PLUSHKIN_WEB_SEARCH_PROVIDER as AiAgentPublicConfigDTO["webSearchProvider"]) || "auto",
    webSearchBaseUrl: e.PLUSHKIN_WEB_SEARCH_URL || "",
    webSearchMaxResults: Number(e.PLUSHKIN_WEB_SEARCH_MAX_RESULTS || 5),
    poolMode: (e.PLUSHKIN_POOL_MODE as "auto" | "manual") || "auto",
    poolMinWorkers: Number(e.PLUSHKIN_MIN_WORKERS || 1),
    poolMaxWorkers: Number(e.PLUSHKIN_MAX_WORKERS || 6),
    poolDesiredWorkers: Number(e.PLUSHKIN_DESIRED_WORKERS || 1),
    poolMaxSessionsPerWorker: Number(e.PLUSHKIN_MAX_SESSIONS_PER_WORKER || 3),
    poolScaleUpUtilizationPct: Number(e.PLUSHKIN_SCALE_UP_PCT || 70),
    poolScaleDownIdleSec: Number(e.PLUSHKIN_SCALE_DOWN_IDLE_SEC || 120),
    poolMaxConcurrentPostProcess: Number(e.PLUSHKIN_MAX_POSTPROCESS || 2),
  };
}

function defaultEnvSecrets(): AiAgentSecrets {
  const e = process.env;
  return {
    llmApiKey: e.PLUSHKIN_LLM_API_KEY || null,
    modelProxyApiKey: e.PLUSHKIN_MODELPROXY_API_KEY || null,
    oauthClientSecret: null,
    oauthAccessToken: null,
    oauthRefreshToken: null,
    serverSttApiKey: e.PLUSHKIN_SERVER_STT_API_KEY || null,
    ttsApiKey: e.PLUSHKIN_TTS_API_KEY || null,
    jiraToken: e.PLUSHKIN_JIRA_TOKEN || null,
    confluenceToken: e.PLUSHKIN_CONFLUENCE_TOKEN || null,
    webSearchApiKey: e.PLUSHKIN_WEB_SEARCH_API_KEY || null,
  };
}

function decryptSecretsOrEmpty(encrypted: string | null | undefined): AiAgentSecrets {
  if (!encrypted) return { ...EMPTY_SECRETS };
  try {
    return {
      ...EMPTY_SECRETS,
      ...(JSON.parse(decryptSecret(encrypted, getEncryptionKey())) as Partial<AiAgentSecrets>),
    };
  } catch {
    return { ...EMPTY_SECRETS };
  }
}

export async function getRuntimeAiConfig(): Promise<AiAgentRuntimeConfigDTO> {
  const now = Date.now();
  if (cachedRuntimeAiConfig && cachedRuntimeAiConfig.expiresAt > now)
    return { ...cachedRuntimeAiConfig.runtime };
  const [row] = await db
    .select()
    .from(aiAgentConfigs)
    .where(eq(aiAgentConfigs.id, CONFIG_ROW_ID))
    .limit(1);
  const defaults = defaultNonSecretConfig();
  const envSec = defaultEnvSecrets();
  const storedCfg = (row?.configJson ?? {}) as Partial<typeof defaults>;
  const storedSec = decryptSecretsOrEmpty(row?.encryptedSecrets);
  const glossary: GlossaryEntryDTO[] = Array.isArray(row?.glossary)
    ? row.glossary
    : Array.isArray(storedCfg.glossary)
      ? (storedCfg.glossary as GlossaryEntryDTO[])
      : defaults.glossary;
  const secrets = Object.fromEntries(
    SECRET_KEYS.map((k) => [k, storedSec[k] ?? envSec[k]]),
  ) as AiAgentSecrets;
  const runtime: AiAgentRuntimeConfigDTO = {
    ...defaults,
    ...storedCfg,
    glossary,
    hasLlmApiKey: Boolean(secrets.llmApiKey),
    hasModelProxyApiKey: Boolean(secrets.modelProxyApiKey),
    hasOauthClientSecret: Boolean(secrets.oauthClientSecret),
    oauthConnected: Boolean(secrets.oauthAccessToken || secrets.oauthRefreshToken),
    oauthExpiresAt: toIsoOrNull(row?.oauthExpiresAt),
    hasServerSttApiKey: Boolean(secrets.serverSttApiKey),
    hasTtsApiKey: Boolean(secrets.ttsApiKey),
    hasJiraToken: Boolean(secrets.jiraToken),
    hasConfluenceToken: Boolean(secrets.confluenceToken),
    hasWebSearchApiKey: Boolean(secrets.webSearchApiKey),
    updatedAt: toIsoOrNull(row?.updatedAt) ?? new Date().toISOString(),
    ...secrets,
  };
  const pub = { ...runtime } as Record<string, unknown>;
  for (const k of SECRET_KEYS) delete pub[k];
  cachedRuntimeAiConfig = {
    runtime,
    publicCfg: pub as unknown as AiAgentPublicConfigDTO,
    expiresAt: now + AI_CONFIG_CACHE_TTL_MS,
  };
  return { ...runtime };
}

export async function getPublicAiConfig(): Promise<AiAgentPublicConfigDTO> {
  if (cachedRuntimeAiConfig && cachedRuntimeAiConfig.expiresAt > Date.now())
    return { ...cachedRuntimeAiConfig.publicCfg };
  await getRuntimeAiConfig();
  return { ...cachedRuntimeAiConfig!.publicCfg };
}

async function mutateAiConfig(
  updatedById: string | null | undefined,
  transform: (ctx: {
    existingRow: typeof aiAgentConfigs.$inferSelect | undefined;
    existingConfig: Record<string, unknown>;
    existingSecrets: AiAgentSecrets;
  }) => {
    configJson?: Record<string, unknown>;
    glossary?: GlossaryEntryDTO[];
    secrets: AiAgentSecrets;
    oauthExpiresAt?: Date | null;
    skipIfMissing?: boolean;
  },
): Promise<AiAgentPublicConfigDTO> {
  const [existingRow] = await db
    .select()
    .from(aiAgentConfigs)
    .where(eq(aiAgentConfigs.id, CONFIG_ROW_ID))
    .limit(1);
  const res = transform({
    existingRow,
    existingConfig: (existingRow?.configJson ?? {}) as Record<string, unknown>,
    existingSecrets: decryptSecretsOrEmpty(existingRow?.encryptedSecrets),
  });
  if (res.skipIfMissing && !existingRow) return getPublicAiConfig();
  const encryptedSecrets = encryptSecret(JSON.stringify(res.secrets), getEncryptionKey());
  const now = new Date();
  const patch = {
    ...(res.configJson !== undefined ? { configJson: res.configJson } : {}),
    ...(res.glossary !== undefined ? { glossary: res.glossary } : {}),
    ...(res.oauthExpiresAt !== undefined ? { oauthExpiresAt: res.oauthExpiresAt } : {}),
    encryptedSecrets,
    updatedAt: now,
  };
  if (existingRow)
    await db
      .update(aiAgentConfigs)
      .set({ ...patch, updatedById: updatedById ?? existingRow.updatedById })
      .where(eq(aiAgentConfigs.id, CONFIG_ROW_ID));
  else
    await db.insert(aiAgentConfigs).values({
      id: CONFIG_ROW_ID,
      configJson: res.configJson ?? {},
      ...patch,
      updatedById: updatedById ?? null,
    });
  invalidateAiConfigCache();
  return getPublicAiConfig();
}

export async function updateAiConfig(
  patch: UpdateAiAgentConfigInput,
  updatedById?: string | null,
): Promise<AiAgentPublicConfigDTO> {
  const {
    glossary,
    llmApiKey,
    modelProxyApiKey,
    oauthClientSecret,
    serverSttApiKey,
    ttsApiKey,
    jiraToken,
    confluenceToken,
    webSearchApiKey,
    ...nonSecretPatch
  } = patch;
  const incomingSecrets: Partial<AiAgentSecrets> = {
    llmApiKey,
    modelProxyApiKey,
    oauthClientSecret,
    serverSttApiKey,
    ttsApiKey,
    jiraToken,
    confluenceToken,
    webSearchApiKey,
  };
  return mutateAiConfig(updatedById, ({ existingRow, existingConfig, existingSecrets }) => {
    const nextConfig: Record<string, unknown> = {
      ...existingConfig,
      ...Object.fromEntries(Object.entries(nonSecretPatch).filter(([, v]) => v !== undefined)),
    };
    delete nextConfig.glossary;
    const nextGlossary: GlossaryEntryDTO[] =
      glossary !== undefined
        ? glossary
        : Array.isArray(existingRow?.glossary)
          ? existingRow.glossary
          : Array.isArray(existingConfig.glossary)
            ? (existingConfig.glossary as GlossaryEntryDTO[])
            : [];
    const secrets = { ...existingSecrets };
    for (const [k, inc] of Object.entries(incomingSecrets) as Array<
      [keyof AiAgentSecrets, string | null | undefined]
    >) {
      if (inc !== undefined) secrets[k] = inc === null || inc === "" ? null : inc;
    }
    return { configJson: nextConfig, glossary: nextGlossary, secrets };
  });
}

export const saveOAuthTokens = (input: {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  accountLabel?: string;
  updatedById?: string | null;
}) =>
  mutateAiConfig(input.updatedById, ({ existingConfig, existingSecrets }) => ({
    configJson: {
      ...existingConfig,
      ...(input.accountLabel ? { oauthAccountLabel: input.accountLabel } : {}),
    },
    secrets: {
      ...existingSecrets,
      oauthAccessToken: input.accessToken,
      oauthRefreshToken:
        input.refreshToken !== undefined ? input.refreshToken : existingSecrets.oauthRefreshToken,
    },
    oauthExpiresAt: input.expiresAt ?? null,
  }));

export const clearOAuthTokens = (updatedById?: string | null) =>
  mutateAiConfig(updatedById, ({ existingSecrets }) => ({
    skipIfMissing: true,
    secrets: { ...existingSecrets, oauthAccessToken: null, oauthRefreshToken: null },
    oauthExpiresAt: null,
  }));

const base64Url = (buf: Buffer) =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function createOAuthPkceStart(input: {
  authorizeUrl: string;
  clientId: string;
  scopes: string;
  redirectUri: string;
  preset: OAuthProviderPreset;
  openerOrigin?: string;
}): { authorizeUrl: string; state: string; redirectUri: string } {
  const now = Date.now();
  const cutoff = now - OAUTH_SESSION_TTL_MS;
  for (const [k, s] of pendingOAuthSessions.entries())
    if (s.createdAt < cutoff) pendingOAuthSessions.delete(k);
  while (pendingOAuthSessions.size >= OAUTH_SESSION_MAX) {
    const oldest = pendingOAuthSessions.keys().next().value;
    if (!oldest) break;
    pendingOAuthSessions.delete(oldest);
  }
  const state = base64Url(randomBytes(24));
  const codeVerifier = base64Url(randomBytes(48));
  const codeChallenge = base64Url(createHash("sha256").update(codeVerifier).digest());
  pendingOAuthSessions.set(state, {
    state,
    codeVerifier,
    redirectUri: input.redirectUri,
    openerOrigin: input.openerOrigin || new URL(env.WEB_URL).origin,
    createdAt: now,
  });
  const url = new URL(input.authorizeUrl);
  if (input.preset === "openrouter_oauth") {
    const cb = new URL(input.redirectUri);
    cb.searchParams.set("state", state);
    url.searchParams.set("callback_url", cb.toString());
  } else {
    url.searchParams.set("response_type", "code");
    if (input.clientId) url.searchParams.set("client_id", input.clientId);
    url.searchParams.set("redirect_uri", input.redirectUri);
    if (input.scopes) url.searchParams.set("scope", input.scopes);
    url.searchParams.set("state", state);
  }
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return { authorizeUrl: url.toString(), state, redirectUri: input.redirectUri };
}

export function consumeOAuthPkceSession(state: string): PendingOAuthSession | null {
  const session = pendingOAuthSessions.get(state) ?? null;
  if (!session) return null;
  pendingOAuthSessions.delete(state);
  return Date.now() - session.createdAt > OAUTH_SESSION_TTL_MS ? null : session;
}
