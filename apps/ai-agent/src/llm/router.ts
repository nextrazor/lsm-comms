import type { AiAgentRuntimeConfigDTO, SpeakerPrivilegeTier } from "@lsm/shared/agent";
import { persistRefreshedOAuthTokens } from "../config-client.js";
import { stripJsonFence } from "../lib/http-client.js";
import { type AiUsageContext, reportLlmUsage } from "../usage-tracker.js";
import { runLocalHeuristic } from "./heuristic.js";
import {
  buildUsageMeta,
  splitSpeechSentences,
  toAnthropicUserContent,
  toGeminiUserParts,
  toOpenAiUserContent,
} from "./multimodal.js";
import {
  extractOpenAiNonStreamContent,
  type OpenAiRawToolAcc as RawToolAcc,
  readAnthropicSse,
  readGeminiSse,
  readOpenAiSse,
  type OpenAiUsageShape as UsageShape,
} from "./streaming.js";

export { splitSpeechSentences };

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}
export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  imageUrls?: string[];
  toolCallId?: string;
  toolCalls?: LlmToolCall[];
}
interface LlmUsageMeta {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  totalTokens?: number;
  providerCostUsd?: number | null;
}
export interface LlmCompletionResult {
  content: string;
  toolCalls: LlmToolCall[];
  providerUsed: string;
  modelUsed: string;
  usage?: LlmUsageMeta;
  finishReason?: string;
  truncated?: boolean;
}

const DEFAULT_TIMEOUT_MS = 16_000;
const RETRYABLE_RE =
  /HTTP (429|500|502|503|504)\b|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|Empty completion|SSE error/i;
const makeAbortErr = () => Object.assign(new Error("LLM request aborted"), { name: "AbortError" });
const buildSignal = (timeoutMs: number, external?: AbortSignal) =>
  external
    ? typeof AbortSignal.any === "function"
      ? AbortSignal.any([AbortSignal.timeout(timeoutMs), external])
      : external
    : AbortSignal.timeout(timeoutMs);

async function ensureFreshOAuthToken(cfg: AiAgentRuntimeConfigDTO): Promise<string | null> {
  const exp = cfg.oauthExpiresAt ? Date.parse(cfg.oauthExpiresAt) : null;
  if (cfg.oauthAccessToken && (exp === null || Date.now() < exp - 60_000))
    return cfg.oauthAccessToken;
  if (!cfg.oauthRefreshToken || !cfg.oauthTokenUrl) return cfg.oauthAccessToken;
  try {
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: cfg.oauthRefreshToken,
    });
    if (cfg.oauthClientId) body.set("client_id", cfg.oauthClientId);
    if (cfg.oauthClientSecret) body.set("client_secret", cfg.oauthClientSecret);
    const res = await fetch(cfg.oauthTokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const d = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!res.ok || !d.access_token) return cfg.oauthAccessToken;
    await persistRefreshedOAuthTokens({
      accessToken: d.access_token,
      refreshToken: d.refresh_token ?? cfg.oauthRefreshToken,
      expiresAt:
        typeof d.expires_in === "number"
          ? new Date(Date.now() + d.expires_in * 1000).toISOString()
          : null,
    });
    return d.access_token;
  } catch {
    return cfg.oauthAccessToken;
  }
}

interface ProviderCallInput {
  baseUrl: string;
  model: string;
  token: string | null;
  isOAuthBearer: boolean;
  headers: Record<string, string>;
  providerLabel: string;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  temperature: number;
  jsonMode?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  onSentenceDelta?: (sentence: string) => void;
  onRawDelta?: (delta: string) => void;
  onToolCallsDetected?: () => void;
}

async function callOpenAiStyle(inp: ProviderCallInput): Promise<LlmCompletionResult> {
  const messages = inp.messages.map((m) =>
    m.role === "tool"
      ? { role: "tool", tool_call_id: m.toolCallId || "call_0", content: m.content }
      : m.role === "assistant" && m.toolCalls?.length
        ? {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
            })),
          }
        : {
            role: m.role,
            content:
              m.role === "user" && m.imageUrls?.length
                ? toOpenAiUserContent(m.content, m.imageUrls)
                : m.content,
          },
  );
  const wantStream = Boolean((inp.onSentenceDelta || inp.onRawDelta) && !inp.jsonMode);
  const buildPayload = (includeUsage: boolean): Record<string, unknown> => ({
    model: inp.model,
    messages,
    temperature: inp.temperature,
    ...(inp.maxTokens && inp.maxTokens > 0 ? { max_tokens: inp.maxTokens } : {}),
    ...(inp.tools?.length
      ? { tools: inp.tools.map((t) => ({ type: "function", function: t })), tool_choice: "auto" }
      : {}),
    ...(inp.jsonMode && !inp.tools?.length ? { response_format: { type: "json_object" } } : {}),
    ...(wantStream
      ? includeUsage
        ? { stream: true, stream_options: { include_usage: true } }
        : { stream: true }
      : {}),
  });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...inp.headers,
    ...(inp.token ? { authorization: `Bearer ${inp.token}` } : {}),
  };
  const endpoint = `${inp.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const postOnce = (includeUsage: boolean) =>
    fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(buildPayload(includeUsage)),
      signal: buildSignal(inp.timeoutMs ?? DEFAULT_TIMEOUT_MS, inp.abortSignal),
    });
  let res = await postOnce(wantStream);
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    if (wantStream && res.status === 400 && /stream_options|include_usage/i.test(errText)) {
      res = await postOnce(false);
      if (!res.ok) {
        throw new Error(
          `${inp.providerLabel} HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 260)}`,
        );
      }
    } else {
      throw new Error(`${inp.providerLabel} HTTP ${res.status}: ${errText.slice(0, 260)}`);
    }
  }

  const isSse =
    wantStream &&
    (res.headers.get("content-type") || "").toLowerCase().includes("text/event-stream") &&
    Boolean(res.body);
  let content = "";
  let rawTools: RawToolAcc[] = [];
  let usage: UsageShape | undefined;
  let finishReason: string | undefined;
  let truncated = false;
  if (isSse)
    ({
      content,
      rawTools,
      usage,
      finishReason,
      truncated = false,
    } = await readOpenAiSse(res, inp.onSentenceDelta, inp.onRawDelta, inp.onToolCallsDetected));
  else {
    const data = (await res.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: {
          content?: unknown;
          refusal?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          tool_calls?: RawToolAcc[];
        };
      }>;
      usage?: UsageShape;
    };
    const ch = data.choices?.[0];
    content = extractOpenAiNonStreamContent(ch?.message);
    rawTools = ch?.message?.tool_calls ?? [];
    finishReason = ch?.finish_reason ?? undefined;
    truncated = finishReason === "length";
    usage = data.usage;
  }
  const toolCalls: LlmToolCall[] = rawTools
    .filter((tc) => tc.function?.name)
    .map((tc, i) => {
      let args: Record<string, unknown> = {};
      try {
        args = tc.function?.arguments
          ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
          : {};
      } catch {}
      return { id: tc.id || `call_${i}`, name: tc.function!.name!, arguments: args };
    });
  const cost =
    typeof usage?.cost === "number"
      ? usage.cost
      : typeof usage?.total_cost === "number"
        ? usage.total_cost
        : null;
  return {
    content,
    toolCalls,
    providerUsed: inp.providerLabel,
    modelUsed: inp.model,
    finishReason,
    truncated,
    usage: buildUsageMeta(inp, content, toolCalls, {
      inTok: usage?.prompt_tokens,
      outTok: usage?.completion_tokens,
      cached: usage?.prompt_tokens_details?.cached_tokens,
      total: usage?.total_tokens,
      cost,
    }),
  };
}

async function callAnthropicStyle(inp: ProviderCallInput): Promise<LlmCompletionResult> {
  const sys = inp.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const nonSys: Array<{ role: "user" | "assistant"; content: unknown }> = [];
  for (const m of inp.messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      const blk = {
        type: "tool_result",
        tool_use_id: m.toolCallId || "tool_0",
        content: m.content,
      };
      const prev = nonSys[nonSys.length - 1];
      if (prev?.role === "user" && Array.isArray(prev.content)) prev.content.push(blk);
      else nonSys.push({ role: "user", content: [blk] });
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      nonSys.push({
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text", text: m.content }] : []),
          ...m.toolCalls.map((tc) => ({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: tc.arguments,
          })),
        ],
      });
    } else
      nonSys.push({
        role: m.role === "assistant" ? "assistant" : "user",
        content:
          m.role === "user" && m.imageUrls?.length
            ? toAnthropicUserContent(m.content, m.imageUrls)
            : m.content,
      });
  }
  const wantJson = Boolean(inp.jsonMode && !inp.tools?.length);
  const system = wantJson
    ? [
        sys,
        "STRICT OUTPUT FORMAT: Respond ONLY with a single valid raw JSON object. Never include markdown code fences (```) or explanatory text.",
      ]
        .filter(Boolean)
        .join("\n\n")
    : sys;
  const canPrefill = wantJson && nonSys[nonSys.length - 1]?.role === "user";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
    ...inp.headers,
    ...(inp.isOAuthBearer
      ? { authorization: `Bearer ${inp.token}` }
      : { "x-api-key": inp.token || "" }),
  };

  const wantStream = Boolean(inp.onRawDelta && !wantJson);
  const send = async (usePrefill: boolean) => {
    const payload: Record<string, unknown> = {
      model: inp.model,
      max_tokens: inp.maxTokens ?? 1024,
      temperature: inp.temperature,
      messages: usePrefill ? [...nonSys, { role: "assistant" as const, content: "{" }] : nonSys,
      ...(system ? { system } : {}),
      ...(wantStream ? { stream: true } : {}),
      ...(inp.tools?.length
        ? {
            tools: inp.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
          }
        : {}),
    };
    const res = await fetch(`${inp.baseUrl.replace(/\/+$/, "")}/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: buildSignal(inp.timeoutMs ?? DEFAULT_TIMEOUT_MS, inp.abortSignal),
    });
    if (!res.ok) {
      if (usePrefill && res.status === 400) return null;
      throw new Error(
        `Anthropic HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 260)}`,
      );
    }
    if (
      wantStream &&
      (res.headers.get("content-type") || "").toLowerCase().includes("text/event-stream") &&
      res.body
    ) {
      return { streamed: await readAnthropicSse(res, inp.onRawDelta), usedPrefill: false };
    }
    return {
      data: (await res.json()) as {
        stop_reason?: string | null;
        content?: Array<
          | { type: "text"; text?: string }
          | { type: "tool_use"; id?: string; name?: string; input?: Record<string, unknown> }
        >;
        usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
      },
      usedPrefill: usePrefill,
    };
  };
  const resp = (await send(canPrefill)) ?? (canPrefill ? await send(false) : null);
  if (!resp) throw new Error("Anthropic HTTP 400: request rejected");
  if ("streamed" in resp && resp.streamed) {
    const st = resp.streamed;
    return {
      content: st.content,
      toolCalls: st.toolCalls,
      providerUsed: inp.providerLabel,
      modelUsed: inp.model,
      finishReason: st.finishReason,
      truncated: Boolean(st.truncated),
      usage: buildUsageMeta(inp, st.content, st.toolCalls, st),
    };
  }
  const texts: string[] = [];
  const toolCalls: LlmToolCall[] = [];
  for (const b of resp.data.content ?? []) {
    if (b.type === "text" && b.text) texts.push(b.text);
    else if (b.type === "tool_use" && b.name)
      toolCalls.push({
        id: b.id || `tool_${toolCalls.length}`,
        name: b.name,
        arguments: b.input ?? {},
      });
  }
  let content = texts.join("\n").trim();
  if (resp.usedPrefill && content && !content.startsWith("{")) content = `{${content}`;
  if (wantJson) content = stripJsonFence(content);
  const stopReason = resp.data.stop_reason ?? undefined;
  return {
    content,
    toolCalls,
    providerUsed: inp.providerLabel,
    modelUsed: inp.model,
    finishReason: stopReason,
    truncated: stopReason === "max_tokens",
    usage: buildUsageMeta(inp, content, toolCalls, {
      inTok: resp.data.usage?.input_tokens,
      outTok: resp.data.usage?.output_tokens,
      cached: resp.data.usage?.cache_read_input_tokens,
    }),
  };
}

async function callGeminiStyle(inp: ProviderCallInput): Promise<LlmCompletionResult> {
  const sysText = inp.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const contents: Array<{ role: "user" | "model"; parts: unknown[] }> = [];
  const toolNames = new Map<string, string>();
  for (const m of inp.messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      let parsed: unknown = { result: m.content };
      try {
        const o = JSON.parse(m.content);
        if (o && typeof o === "object" && !Array.isArray(o)) parsed = o;
      } catch {}
      const part = {
        functionResponse: {
          name: (m.toolCallId ? toolNames.get(m.toolCallId) : undefined) || "tool",
          response: parsed,
        },
      };
      const prev = contents[contents.length - 1];
      if (prev?.role === "user") prev.parts.push(part);
      else contents.push({ role: "user", parts: [part] });
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      const parts: unknown[] = [...(m.content ? [{ text: m.content }] : [])];
      for (const tc of m.toolCalls) {
        toolNames.set(tc.id, tc.name);
        parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
      }
      contents.push({ role: "model", parts });
    } else
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts:
          m.role === "user" && m.imageUrls?.length
            ? toGeminiUserParts(m.content, m.imageUrls)
            : [{ text: m.content }],
      });
  }
  const payload: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: inp.temperature,
      ...(inp.maxTokens && inp.maxTokens > 0 ? { maxOutputTokens: inp.maxTokens } : {}),
      ...(inp.jsonMode && !inp.tools?.length ? { responseMimeType: "application/json" } : {}),
    },
    ...(sysText ? { systemInstruction: { parts: [{ text: sysText }] } } : {}),
    ...(inp.tools?.length ? { tools: [{ functionDeclarations: inp.tools }] } : {}),
  };
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...inp.headers,
    ...(inp.isOAuthBearer ? { authorization: `Bearer ${inp.token}` } : {}),
  };
  const wantStream = Boolean(inp.onRawDelta && !inp.jsonMode);
  const method = wantStream ? "streamGenerateContent" : "generateContent";
  const baseUrl = `${inp.baseUrl.replace(/\/+$/, "")}/models/${encodeURIComponent(inp.model)}:${method}`;
  const query = [
    ...(wantStream ? ["alt=sse"] : []),
    ...(!inp.isOAuthBearer ? [`key=${encodeURIComponent(inp.token || "")}`] : []),
  ].join("&");
  const res = await fetch(query ? `${baseUrl}?${query}` : baseUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: buildSignal(inp.timeoutMs ?? DEFAULT_TIMEOUT_MS, inp.abortSignal),
  });
  if (!res.ok)
    throw new Error(
      `Gemini HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 260)}`,
    );
  if (
    wantStream &&
    (res.headers.get("content-type") || "").toLowerCase().includes("text/event-stream") &&
    res.body
  ) {
    const st = await readGeminiSse(res, inp.onRawDelta);
    return {
      content: st.content,
      toolCalls: st.toolCalls,
      providerUsed: inp.providerLabel,
      modelUsed: inp.model,
      finishReason: st.finishReason,
      truncated: Boolean(st.truncated),
      usage: buildUsageMeta(inp, st.content, st.toolCalls, st),
    };
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      finishReason?: string | null;
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
      cachedContentTokenCount?: number;
    };
  };
  const texts: string[] = [];
  const toolCalls: LlmToolCall[] = [];
  const gemFinish = data.candidates?.[0]?.finishReason ?? undefined;
  for (const p of data.candidates?.[0]?.content?.parts ?? []) {
    if (p.text) texts.push(p.text);
    if (p.functionCall?.name)
      toolCalls.push({
        id: `gem_${toolCalls.length}`,
        name: p.functionCall.name,
        arguments: p.functionCall.args ?? {},
      });
  }
  const content = texts.join("\n").trim();
  return {
    content,
    toolCalls,
    providerUsed: inp.providerLabel,
    modelUsed: inp.model,
    finishReason: gemFinish,
    truncated: gemFinish === "MAX_TOKENS",
    usage: buildUsageMeta(inp, content, toolCalls, {
      inTok: data.usageMetadata?.promptTokenCount,
      outTok: data.usageMetadata?.candidatesTokenCount,
      cached: data.usageMetadata?.cachedContentTokenCount,
      total: data.usageMetadata?.totalTokenCount,
    }),
  };
}

async function resolveProviderTarget(cfg: AiAgentRuntimeConfigDTO) {
  const mk = (
    kind: "openai" | "anthropic" | "gemini",
    baseUrl: string,
    token: string | null,
    providerLabel: string,
    isOAuthBearer = false,
    headers = cfg.llmCustomHeaders,
  ) => ({ kind, baseUrl, token, isOAuthBearer, headers, providerLabel });
  if (cfg.llmProvider === "anthropic") {
    if (!cfg.llmApiKey) throw new Error("Anthropic API key is missing");
    return mk(
      "anthropic",
      cfg.llmBaseUrl || "https://api.anthropic.com/v1",
      cfg.llmApiKey,
      "anthropic",
    );
  }
  if (cfg.llmProvider === "gemini") {
    if (!cfg.llmApiKey) throw new Error("Gemini API key is missing");
    return mk(
      "gemini",
      cfg.llmBaseUrl || "https://generativelanguage.googleapis.com/v1beta",
      cfg.llmApiKey,
      "gemini",
    );
  }
  if (cfg.llmProvider === "oauth_subscription") {
    const token = await ensureFreshOAuthToken(cfg);
    if (!token) throw new Error("OAuth subscription token is missing");
    if (cfg.oauthApiProtocol === "anthropic")
      return mk(
        "anthropic",
        cfg.oauthApiBaseUrl || "https://api.anthropic.com/v1",
        token,
        "oauth_anthropic",
        true,
      );
    if (cfg.oauthApiProtocol === "gemini")
      return mk(
        "gemini",
        cfg.oauthApiBaseUrl || "https://generativelanguage.googleapis.com/v1beta",
        token,
        "oauth_gemini",
        true,
      );
    return mk(
      "openai",
      cfg.oauthApiBaseUrl || cfg.llmBaseUrl || "https://api.openai.com/v1",
      token,
      "oauth_openai",
      true,
    );
  }
  if (cfg.llmProvider === "openrouter") {
    return mk(
      "openai",
      cfg.llmBaseUrl || "https://openrouter.ai/api/v1",
      cfg.llmApiKey,
      "openrouter",
      false,
      {
        ...cfg.llmCustomHeaders,
        ...(cfg.openRouterSiteUrl ? { "HTTP-Referer": cfg.openRouterSiteUrl } : {}),
        ...(cfg.openRouterAppName ? { "X-Title": cfg.openRouterAppName } : {}),
      },
    );
  }
  if (cfg.llmProvider === "modelproxy") {
    const raw = (cfg.modelProxyUrl || "").trim();
    return mk(
      "openai",
      !raw || raw === "http://localhost:8090/v1" ? "https://api.modelproxy.org/v1" : raw,
      cfg.modelProxyApiKey || cfg.llmApiKey,
      "modelproxy",
    );
  }
  return mk(
    "openai",
    cfg.llmBaseUrl || "http://localhost:11434/v1",
    cfg.llmApiKey,
    "openai_compatible",
  );
}

export async function runLlmCompletion(input: {
  config: AiAgentRuntimeConfigDTO;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  jsonMode?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  preferFastModel?: boolean;
  speakerTier?: SpeakerPrivilegeTier;
  usageContext?: AiUsageContext;
  onSentenceDelta?: (sentence: string) => void;
  onRawDelta?: (delta: string) => void;
  onToolCallsDetected?: () => void;
}): Promise<LlmCompletionResult> {
  const { config: cfg, messages, tools, jsonMode } = input;
  if (input.abortSignal?.aborted) throw makeAbortErr();
  if (cfg.llmProvider === "local_heuristic") {
    const t0 = Date.now();
    const res = runLocalHeuristic({ messages, tools, jsonMode, speakerTier: input.speakerTier });
    reportLlmUsage({
      provider: res.providerUsed,
      model: res.modelUsed,
      status: "ok",
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - t0,
      context: input.usageContext,
    });
    return res;
  }
  const rawModels = [
    ...(input.preferFastModel && cfg.llmFastModel?.trim() ? [cfg.llmFastModel.trim()] : []),
    cfg.llmModel || "gpt-4o-mini",
    ...(cfg.llmFallbackModels ?? []).map((m) => m.trim()).filter(Boolean),
  ];
  if (cfg.llmProvider === "modelproxy" && !(cfg.llmFallbackModels ?? []).length)
    rawModels.push(cfg.llmModel === "gpt-5.6-luna" ? "claude-haiku-4-5" : "gpt-5.6-luna");
  const models = Array.from(new Set(rawModels.filter(Boolean)));
  const effBaseUrl =
    cfg.llmProvider === "modelproxy"
      ? cfg.modelProxyUrl || "https://api.modelproxy.org/v1"
      : cfg.llmProvider === "oauth_subscription"
        ? cfg.oauthApiBaseUrl || cfg.llmBaseUrl || null
        : cfg.llmBaseUrl || null;

  const tryCall = async (
    model: string,
    disableStream = false,
  ): Promise<{ ok: true; res: LlmCompletionResult } | { ok: false; err: Error; ms: number }> => {
    const t0 = Date.now();
    try {
      const tgt = await resolveProviderTarget(cfg);
      const callInp: ProviderCallInput = {
        ...tgt,
        model,
        messages,
        tools,
        temperature: cfg.llmTemperature,
        jsonMode,
        maxTokens: input.maxTokens,
        timeoutMs: input.timeoutMs,
        abortSignal: input.abortSignal,
        onSentenceDelta: disableStream ? undefined : input.onSentenceDelta,
        onRawDelta: disableStream ? undefined : input.onRawDelta,
        onToolCallsDetected: input.onToolCallsDetected,
      };
      const res =
        tgt.kind === "anthropic"
          ? await callAnthropicStyle(callInp)
          : tgt.kind === "gemini"
            ? await callGeminiStyle(callInp)
            : await callOpenAiStyle(callInp);
      if (!res.content.trim() && res.toolCalls.length === 0) {
        console.warn(
          `[plushkin:llm] Empty completion (provider=${res.providerUsed} model=${res.modelUsed} reason=${res.finishReason ?? "unknown"})`,
        );
        throw new Error(
          `Empty completion from ${model} (finishReason=${res.finishReason ?? "unknown"})`,
        );
      }
      if (res.truncated) {
        console.warn(
          `[plushkin:llm] Truncated (provider=${res.providerUsed} model=${res.modelUsed} maxTokens=${input.maxTokens ?? "default"} reason=${res.finishReason ?? "length"} len=${res.content.length})`,
        );
      }
      reportLlmUsage({
        provider: res.providerUsed,
        model: res.modelUsed,
        baseUrl: effBaseUrl,
        status: "ok",
        inputTokens: res.usage?.inputTokens ?? 0,
        outputTokens: res.usage?.outputTokens ?? 0,
        cachedTokens: res.usage?.cachedTokens ?? 0,
        totalTokens: res.usage?.totalTokens ?? 0,
        providerCostUsd: res.usage?.providerCostUsd ?? null,
        latencyMs: Date.now() - t0,
        context: input.usageContext,
      });
      return { ok: true, res };
    } catch (e) {
      if (input.abortSignal?.aborted) throw makeAbortErr();
      const err = e instanceof Error ? e : new Error(String(e));
      const ms = Date.now() - t0;
      reportLlmUsage({
        provider: cfg.llmProvider,
        model,
        baseUrl: effBaseUrl,
        status: "error",
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: ms,
        errorMessage: err.message,
        context: input.usageContext,
      });
      return { ok: false, err, ms };
    }
  };

  let lastErr: Error | null = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i]!;
    const first = await tryCall(model);
    if (first.ok) return first.res;
    lastErr = first.err;
    const retryable =
      first.err.name === "TimeoutError" ||
      first.err.name === "AbortError" ||
      RETRYABLE_RE.test(first.err.message);
    if (retryable && !input.abortSignal?.aborted && (i === models.length - 1 || first.ms < 2_500)) {
      await new Promise((r) => setTimeout(r, 250));
      if (input.abortSignal?.aborted) throw makeAbortErr();
      const second = await tryCall(model, first.err.message.startsWith("Empty completion"));
      if (second.ok) return second.res;
      lastErr = second.err;
    }
  }
  console.warn("[plushkin:llm] Falling back to local_heuristic after error:", lastErr?.message);
  return runLocalHeuristic({
    messages,
    tools,
    jsonMode,
    speakerTier: input.speakerTier,
    isExternalFallback: true,
  });
}
