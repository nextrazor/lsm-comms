import type {
  AiAgentRuntimeConfigDTO,
  LlmProviderType,
  OAuthApiProtocol,
  OAuthProviderPreset,
} from "@lsm/shared";
import { OAUTH_PROVIDER_PRESETS } from "./ai-config.js";
import { validateOutboundUrl } from "./url-guard.js";

export function isMaskedSecret(val: string | null | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  return !trimmed || /^[•*]+$/.test(trimmed);
}

export function pickSecretOverride(
  incoming: string | null | undefined,
  saved: string | null,
): string | null {
  if (incoming === undefined || incoming === null || isMaskedSecret(incoming)) {
    return saved;
  }
  return incoming.trim();
}

export function pickStringOverride(incoming: string | null | undefined, saved: string): string {
  if (incoming === undefined || incoming === null) return saved;
  const trimmed = incoming.trim();
  return trimmed.length > 0 ? trimmed : saved;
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

/**
 * Resolves effective provider/endpoint/credentials and executes one LLM completion request
 * across Anthropic, Gemini, OpenAI-compatible, OpenRouter, ModelProxy, or OAuth providers.
 */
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
  const preferredModel = overrides?.llmModel !== undefined
    ? pickStringOverride(overrides.llmModel, cfg.llmModel)
    : params.preferFastModel && cfg.llmFastModel.trim()
      ? cfg.llmFastModel.trim()
      : cfg.llmModel.trim();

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

  const checkUrl = async (rawUrl: string): Promise<string | null> => {
    const check = await validateOutboundUrl(rawUrl, {
      requireHttps: false,
      allowPrivateNetwork: true,
    });
    return check.ok ? null : `Недопустимый URL: ${check.error}`;
  };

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

  if (provider === "anthropic") {
    protocol = "anthropic";
    baseUrl = (effectiveLlmBase || "https://api.anthropic.com/v1").replace(/\/+$/, "");
    const savedBase =
      cfg.llmProvider === "anthropic" ? cfg.llmBaseUrl || "https://api.anthropic.com/v1" : cfg.llmBaseUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(overrides.llmBaseUrl, savedBase) && isSameOriginAsSaved(baseUrl, savedBase));
    token = pickSecretOverride(incomingKey, allowSaved ? cfg.llmApiKey : null);
    if (!token) {
      return { ok: false, provider, model, content: "", inputTokens: 0, outputTokens: 0, statusCode: 400, error: "Не задан API-ключ Anthropic" };
    }
    model = model || "claude-sonnet-4-20250514";
  } else if (provider === "gemini") {
    protocol = "gemini";
    baseUrl = (effectiveLlmBase || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    const savedBase =
      cfg.llmProvider === "gemini"
        ? cfg.llmBaseUrl || "https://generativelanguage.googleapis.com/v1beta"
        : cfg.llmBaseUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(overrides.llmBaseUrl, savedBase) && isSameOriginAsSaved(baseUrl, savedBase));
    token = pickSecretOverride(incomingKey, allowSaved ? cfg.llmApiKey : null);
    if (!token) {
      return { ok: false, provider, model, content: "", inputTokens: 0, outputTokens: 0, statusCode: 400, error: "Не задан API-ключ Google Gemini" };
    }
    model = model || "gemini-2.5-flash";
  } else if (provider === "openrouter") {
    baseUrl = (effectiveLlmBase || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
    const savedBase =
      cfg.llmProvider === "openrouter" ? cfg.llmBaseUrl || "https://openrouter.ai/api/v1" : cfg.llmBaseUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(overrides.llmBaseUrl, savedBase) && isSameOriginAsSaved(baseUrl, savedBase));
    token = pickSecretOverride(incomingKey, allowSaved ? cfg.llmApiKey : null);
    const siteUrl = pickStringOverride(overrides?.openRouterSiteUrl, cfg.openRouterSiteUrl);
    const appName = pickStringOverride(overrides?.openRouterAppName, cfg.openRouterAppName);
    if (siteUrl) headers["HTTP-Referer"] = siteUrl;
    if (appName) headers["X-Title"] = appName;
    model = model || "gpt-4o-mini";
  } else if (provider === "modelproxy") {
    const rawMp = pickStringOverride(overrides?.modelProxyUrl, cfg.modelProxyUrl).trim();
    baseUrl = (!rawMp || rawMp === "http://localhost:8090/v1" ? "https://api.modelproxy.org/v1" : rawMp).replace(/\/+$/, "");
    const savedRaw = cfg.modelProxyUrl.trim();
    const savedBase =
      !savedRaw || savedRaw === "http://localhost:8090/v1" ? "https://api.modelproxy.org/v1" : savedRaw;
    const candUrl =
      overrides?.modelProxyUrl?.trim() === "http://localhost:8090/v1"
        ? "https://api.modelproxy.org/v1"
        : overrides?.modelProxyUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(candUrl, savedBase) && isSameOriginAsSaved(baseUrl, savedBase));
    const mpKeyIn = overrides?.modelProxyApiKey !== undefined ? overrides.modelProxyApiKey : incomingKey;
    token =
      pickSecretOverride(mpKeyIn, allowSaved ? cfg.modelProxyApiKey : null) ??
      (allowSaved ? cfg.llmApiKey : null);
    if (!token) {
      return { ok: false, provider, model, content: "", inputTokens: 0, outputTokens: 0, statusCode: 400, error: "Укажите API-ключ ModelProxy (mp-...)" };
    }
    model = model || "gpt-5.6-luna";
  } else if (provider === "oauth_subscription") {
    const oauthPreset = overrides?.oauthPreset ?? cfg.oauthPreset;
    const preset = OAUTH_PROVIDER_PRESETS.find((p) => p.id === oauthPreset);
    const effOauthBase = pickStringOverride(overrides?.oauthApiBaseUrl, cfg.oauthApiBaseUrl);
    baseUrl = (effOauthBase || preset?.apiBaseUrl || effectiveLlmBase).replace(/\/+$/, "");
    const savedPreset = OAUTH_PROVIDER_PRESETS.find((p) => p.id === cfg.oauthPreset);
    const savedBase = cfg.oauthApiBaseUrl || savedPreset?.apiBaseUrl || cfg.llmBaseUrl;
    const allowSaved =
      !overrides ||
      (isSameOriginAsSaved(overrides.oauthApiBaseUrl, savedBase) &&
        isSameOriginAsSaved(overrides.llmBaseUrl, savedBase) &&
        isSameOriginAsSaved(baseUrl, savedBase));
    token = allowSaved ? cfg.oauthAccessToken : null;
    if (!token) {
      return {
        ok: false,
        provider,
        model,
        content: "",
        inputTokens: 0,
        outputTokens: 0,
        statusCode: 400,
        error: "OAuth-подписка не подключена (выполните авторизацию OAuth или вставьте токен)",
      };
    }
    protocol = overrides?.oauthApiProtocol ?? cfg.oauthApiProtocol;
    model = model || preset?.defaultModel || "gpt-4o-mini";
  } else {
    baseUrl = effectiveLlmBase.replace(/\/+$/, "");
    const allowSaved = !overrides || isSameOriginAsSaved(overrides.llmBaseUrl, cfg.llmBaseUrl);
    token = pickSecretOverride(incomingKey, allowSaved ? cfg.llmApiKey : null);
    model = model || "gpt-4o-mini";
  }

  const urlErr = await checkUrl(baseUrl);
  if (urlErr) {
    return { ok: false, provider, model, content: "", inputTokens: 0, outputTokens: 0, statusCode: 400, error: urlErr };
  }

  if (token && protocol !== "gemini" && provider !== "anthropic") {
    headers.authorization = `Bearer ${token}`;
  } else if (token && provider === "oauth_subscription" && protocol !== "gemini") {
    headers.authorization = `Bearer ${token}`;
  }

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
      const qs = provider === "gemini" && token ? `?key=${encodeURIComponent(token)}` : "";
      url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent${qs}`;
      bodyObj = {
        ...(params.systemPrompt ? { systemInstruction: { parts: [{ text: params.systemPrompt }] } } : {}),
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

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        provider,
        model,
        content: "",
        inputTokens: 0,
        outputTokens: 0,
        statusCode: 502,
        error: `${provider} HTTP ${res.status}: ${text.slice(0, 240)}`,
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      content?: Array<{ text?: string }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    const content =
      protocol === "anthropic"
        ? (json.content?.map((c) => c.text ?? "").join("\n") ?? "")
        : protocol === "gemini"
          ? (json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n") ?? "")
          : (json.choices?.[0]?.message?.content ?? "");

    const inputTokens =
      json.usage?.input_tokens ?? json.usage?.prompt_tokens ?? json.usageMetadata?.promptTokenCount ?? 0;
    const outputTokens =
      json.usage?.output_tokens ??
      json.usage?.completion_tokens ??
      json.usageMetadata?.candidatesTokenCount ??
      0;

    return { ok: true, provider, model, content, inputTokens, outputTokens };
  } catch (err) {
    return {
      ok: false,
      provider,
      model,
      content: "",
      inputTokens: 0,
      outputTokens: 0,
      statusCode: 502,
      error: err instanceof Error ? err.message : "Ошибка соединения с LLM",
    };
  }
}
