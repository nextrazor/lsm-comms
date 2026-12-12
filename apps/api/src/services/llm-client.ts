import type {
  AiAgentRuntimeConfigDTO,
  LlmProviderType,
  OAuthApiProtocol,
  OAuthProviderPreset,
} from "@lsm/shared";
import { OAUTH_PROVIDER_PRESETS } from "./ai-config.js";
import { validateOutboundUrl } from "./url-guard.js";

function isMaskedSecret(val: string | null | undefined): boolean {
  const trimmed = val?.trim();
  return !trimmed || /^[•*]+$/.test(trimmed);
}

export function pickSecretOverride(
  incoming: string | null | undefined,
  saved: string | null,
): string | null {
  return incoming === undefined || incoming === null || isMaskedSecret(incoming)
    ? saved
    : incoming.trim();
}

export function pickStringOverride(incoming: string | null | undefined, saved: string): string {
  const trimmed = incoming?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : saved;
}

export function isSameOriginAsSaved(
  candidateUrl: string | undefined | null,
  savedUrl: string | undefined | null,
): boolean {
  const candidate = candidateUrl?.trim();
  if (!candidate) return true;
  const saved = savedUrl?.trim();
  if (!saved) return false;
  try {
    return new URL(candidate).origin.toLowerCase() === new URL(saved).origin.toLowerCase();
  } catch {
    return false;
  }
}

export interface LlmOverrideOptions {
  llmProvider?: LlmProviderType;
  llmBaseUrl?: string;
  llmModel?: string;
  apiKey?: string | null;
  llmCustomHeaders?: Record<string, string>;
  openRouterSiteUrl?: string;
  openRouterAppName?: string;
  modelProxyUrl?: string;
  modelProxyApiKey?: string | null;
  oauthPreset?: OAuthProviderPreset;
  oauthApiProtocol?: OAuthApiProtocol;
  oauthApiBaseUrl?: string;
}

export interface LlmCallResult {
  ok: boolean;
  provider: LlmProviderType;
  model: string;
  content: string;
  inputTokens: number;
  outputTokens: number;
  statusCode?: number;
  error?: string;
}

const DEFAULT_PROVIDER_BASES: Partial<
  Record<
    LlmProviderType,
    { baseUrl: string; model: string; protocol: "anthropic" | "gemini" | "openai" }
  >
> = {
  anthropic: {
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-20250514",
    protocol: "anthropic",
  },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    protocol: "gemini",
  },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "gpt-4o-mini", protocol: "openai" },
};

/** Resolves effective provider/endpoint/credentials and executes one LLM completion request. */
export async function invokeLlmCompletion(params: {
  cfg: AiAgentRuntimeConfigDTO;
  systemPrompt?: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  preferFastModel?: boolean;
  overrides?: LlmOverrideOptions;
}): Promise<LlmCallResult> {
  const { cfg, overrides } = params;
  const provider = overrides?.llmProvider ?? cfg.llmProvider;
  const preferredModel =
    overrides?.llmModel !== undefined
      ? pickStringOverride(overrides.llmModel, cfg.llmModel)
      : params.preferFastModel && cfg.llmFastModel.trim()
        ? cfg.llmFastModel.trim()
        : cfg.llmModel.trim();
  const fail = (model: string, statusCode: number, error: string): LlmCallResult => ({
    ok: false,
    provider,
    model,
    content: "",
    inputTokens: 0,
    outputTokens: 0,
    statusCode,
    error,
  });

  if (provider === "local_heuristic") {
    return {
      ok: true,
      provider: "local_heuristic",
      model: "builtin-russian-heuristic-v1",
      content: "",
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  const effectiveLlmBase = pickStringOverride(overrides?.llmBaseUrl, cfg.llmBaseUrl);
  const incomingKey = overrides?.apiKey;
  const timeoutMs = params.timeoutMs ?? 18_000;
  const maxTokens = params.maxTokens ?? 900;
  const temperature = params.temperature ?? 0.1;
  let protocol: "anthropic" | "gemini" | "openai" = "openai";
  let baseUrl = effectiveLlmBase;
  let token: string | null = null;
  let model = preferredModel;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(overrides?.llmCustomHeaders
      ? { ...cfg.llmCustomHeaders, ...overrides.llmCustomHeaders }
      : cfg.llmCustomHeaders),
  };

  const presetProv = DEFAULT_PROVIDER_BASES[provider];
  if (presetProv) {
    protocol = presetProv.protocol;
    baseUrl = (effectiveLlmBase || presetProv.baseUrl).replace(/\/+$/, "");
    const savedBase =
      cfg.llmProvider === provider ? cfg.llmBaseUrl || presetProv.baseUrl : cfg.llmBaseUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(overrides.llmBaseUrl, savedBase) &&
        isSameOriginAsSaved(baseUrl, savedBase));
    token = pickSecretOverride(incomingKey, allowSaved ? cfg.llmApiKey : null);
    if ((provider === "anthropic" || provider === "gemini") && !token) {
      return fail(
        model,
        400,
        provider === "anthropic"
          ? "Не задан API-ключ Anthropic"
          : "Не задан API-ключ Google Gemini",
      );
    }
    if (provider === "openrouter") {
      const siteUrl = pickStringOverride(overrides?.openRouterSiteUrl, cfg.openRouterSiteUrl);
      const appName = pickStringOverride(overrides?.openRouterAppName, cfg.openRouterAppName);
      if (siteUrl) headers["HTTP-Referer"] = siteUrl;
      if (appName) headers["X-Title"] = appName;
    }
    model = model || presetProv.model;
  } else if (provider === "modelproxy") {
    const rawMp = pickStringOverride(overrides?.modelProxyUrl, cfg.modelProxyUrl).trim();
    const savedRaw = cfg.modelProxyUrl.trim();
    baseUrl = (
      !rawMp || rawMp === "http://localhost:8090/v1" ? "https://api.modelproxy.org/v1" : rawMp
    ).replace(/\/+$/, "");
    const savedBase =
      !savedRaw || savedRaw === "http://localhost:8090/v1"
        ? "https://api.modelproxy.org/v1"
        : savedRaw;
    const candUrl =
      overrides?.modelProxyUrl?.trim() === "http://localhost:8090/v1"
        ? "https://api.modelproxy.org/v1"
        : overrides?.modelProxyUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(candUrl, savedBase) && isSameOriginAsSaved(baseUrl, savedBase));
    token =
      pickSecretOverride(
        overrides?.modelProxyApiKey !== undefined ? overrides.modelProxyApiKey : incomingKey,
        allowSaved ? cfg.modelProxyApiKey : null,
      ) ?? (allowSaved ? cfg.llmApiKey : null);
    if (!token) return fail(model, 400, "Укажите API-ключ ModelProxy (mp-...)");
    model = model || "gpt-5.6-luna";
  } else if (provider === "oauth_subscription") {
    const preset = OAUTH_PROVIDER_PRESETS.find(
      (p) => p.id === (overrides?.oauthPreset ?? cfg.oauthPreset),
    );
    baseUrl = (
      pickStringOverride(overrides?.oauthApiBaseUrl, cfg.oauthApiBaseUrl) ||
      preset?.apiBaseUrl ||
      effectiveLlmBase
    ).replace(/\/+$/, "");
    const savedPreset = OAUTH_PROVIDER_PRESETS.find((p) => p.id === cfg.oauthPreset);
    const savedBase = cfg.oauthApiBaseUrl || savedPreset?.apiBaseUrl || cfg.llmBaseUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(overrides.oauthApiBaseUrl, savedBase) &&
        isSameOriginAsSaved(overrides.llmBaseUrl, savedBase) &&
        isSameOriginAsSaved(baseUrl, savedBase));
    token = allowSaved ? cfg.oauthAccessToken : null;
    if (!token)
      return fail(
        model,
        400,
        "OAuth-подписка не подключена (выполните авторизацию OAuth или вставьте токен)",
      );
    protocol = overrides?.oauthApiProtocol ?? cfg.oauthApiProtocol;
    model = model || preset?.defaultModel || "gpt-4o-mini";
  } else {
    baseUrl = effectiveLlmBase.replace(/\/+$/, "");
    token = pickSecretOverride(
      incomingKey,
      !overrides || isSameOriginAsSaved(overrides.llmBaseUrl, cfg.llmBaseUrl)
        ? cfg.llmApiKey
        : null,
    );
    model = model || "gpt-4o-mini";
  }

  const urlCheck = await validateOutboundUrl(baseUrl, {
    requireHttps: false,
    allowPrivateNetwork: true,
  });
  if (!urlCheck.ok) return fail(model, 400, `Недопустимый URL: ${urlCheck.error}`);
  if (token && provider !== "gemini" && provider !== "anthropic")
    headers.authorization = `Bearer ${token}`;

  try {
    let url: string;
    let bodyObj: Record<string, unknown>;
    const reqHeaders: Record<string, string> = { ...headers };
    if (protocol === "anthropic") {
      reqHeaders["anthropic-version"] = "2023-06-01";
      if (token && !reqHeaders["x-api-key"]) reqHeaders["x-api-key"] = token;
      url = `${baseUrl}/messages`;
      bodyObj = {
        model,
        max_tokens: maxTokens,
        ...(params.temperature !== undefined ? { temperature } : {}),
        ...(params.systemPrompt ? { system: params.systemPrompt } : {}),
        messages: [{ role: "user", content: params.userPrompt }],
      };
    } else if (protocol === "gemini") {
      url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent${provider === "gemini" && token ? `?key=${encodeURIComponent(token)}` : ""}`;
      bodyObj = {
        ...(params.systemPrompt
          ? { systemInstruction: { parts: [{ text: params.systemPrompt }] } }
          : {}),
        contents: [{ role: "user", parts: [{ text: params.userPrompt }] }],
        generationConfig: {
          maxOutputTokens: maxTokens,
          temperature,
          ...(params.jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      };
    } else {
      url = `${baseUrl}/chat/completions`;
      bodyObj = {
        model,
        max_tokens: maxTokens,
        temperature,
        messages: [
          ...(params.systemPrompt ? [{ role: "system", content: params.systemPrompt }] : []),
          { role: "user", content: params.userPrompt },
        ],
      };
    }

    const res = await fetch(url, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok)
      return fail(
        model,
        502,
        `${provider} HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 240)}`,
      );

    const json = (await res.json().catch(() => ({}))) as {
      content?: Array<{ text?: string }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        prompt_tokens?: number;
        completion_tokens?: number;
      };
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const content =
      protocol === "anthropic"
        ? (json.content?.map((c) => c.text ?? "").join("\n") ?? "")
        : protocol === "gemini"
          ? (json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n") ?? "")
          : (json.choices?.[0]?.message?.content ?? "");
    return {
      ok: true,
      provider,
      model,
      content,
      inputTokens:
        json.usage?.input_tokens ??
        json.usage?.prompt_tokens ??
        json.usageMetadata?.promptTokenCount ??
        0,
      outputTokens:
        json.usage?.output_tokens ??
        json.usage?.completion_tokens ??
        json.usageMetadata?.candidatesTokenCount ??
        0,
    };
  } catch (err) {
    return fail(model, 502, err instanceof Error ? err.message : "Ошибка соединения с LLM");
  }
}
