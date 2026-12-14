import type { AiAgentRuntimeConfigDTO, SpeakerPrivilegeTier } from "@lsm/shared/agent";
import { persistRefreshedOAuthTokens } from "../config-client.js";
import { stripJsonFence } from "../lib/http-client.js";
import { type AiUsageContext, reportLlmUsage } from "../usage-tracker.js";
import {
  buildUsageMeta,
  splitSpeechSentences,
  toAnthropicUserContent,
  toGeminiUserParts,
  toOpenAiUserContent,
} from "./multimodal.js";
import {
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
  /HTTP (429|500|502|503|504)\b|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/i;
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
        message?: { content?: string | null; tool_calls?: RawToolAcc[] };
      }>;
      usage?: UsageShape;
    };
    const ch = data.choices?.[0];
    content = ch?.message?.content?.trim() ?? "";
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

function extractTargetName(cmd: string, re: RegExp): string {
  return cmd
    .replace(re, "")
    .trim()
    .replace(/^(участника|пользователя|человека|гостя|коллегу|для|у|по|пожалуйста)\s+/i, "")
    .replace(/\s+(из комнаты|со встречи|из созвона|пожалуйста|микрофон|камеру|звук).*$/i, "")
    .replace(/[.!?,;:]+$/g, "")
    .trim()
    .slice(0, 80);
}

function extractHeuristicInsights(rawLines: string[]) {
  const lines = rawLines
    .map((l) => l.trim())
    .filter((l) => l.length > 3 && !l.startsWith("===") && !l.startsWith("###"));
  const decisions: string[] = [];
  const actionItems: Array<{ text: string; assigneeName: string | null; dueDate: string | null }> =
    [];
  const openQuestions: string[] = [];
  for (const line of lines) {
    const m = line.match(/^(?:\[[^\]]+\]\s*)?([^:]{1,60}):\s*(.+)$/);
    const speaker = m?.[1]?.trim() || null;
    const body = (m?.[2] ?? line).trim();
    if (body.length < 4) continue;
    if (
      decisions.length < 10 &&
      /(решили|договорились|согласовали|утвердили|приняли решение|будем использовать|остановились на)/i.test(
        body,
      )
    )
      decisions.push(body.slice(0, 260));
    if (
      actionItems.length < 15 &&
      /(нужно|надо|задача|экшен|action|сдела[тьй]|подготов[иь]|провер[иь]|завед[иь]|отправ[иь]|напиш[иь]|назнач[иь]|постав[иь]|обнов[иь])/i.test(
        body,
      )
    ) {
      const due = body.match(
        /\b(до\s+(?:завтра|понедельника|вторника|среды|четверга|пятницы|субботы|воскресенья|конца\s+(?:дня|недели)|\d{1,2}[./]\d{1,2}))\b/i,
      );
      actionItems.push({
        text: body.slice(0, 280),
        assigneeName: speaker,
        dueDate: due?.[1] ?? null,
      });
    }
    if (
      openQuestions.length < 10 &&
      body.endsWith("?") &&
      !/(ты\s+тут|ты\s+здесь|слышишь|как\s+дела)\??$/i.test(body)
    )
      openQuestions.push((speaker ? `${speaker}: ${body}` : body).slice(0, 260));
  }
  return {
    summary:
      lines
        .slice(-6)
        .map((l) => `- ${l.slice(0, 160)}`)
        .join("\n") || "Обсуждение идёт в штатном режиме, явных поручений пока не было.",
    decisions,
    actionItems,
    openQuestions,
  };
}

const heurRes = (content: string, toolCalls: LlmToolCall[] = []): LlmCompletionResult => ({
  content,
  toolCalls,
  providerUsed: "local_heuristic",
  modelUsed: "builtin-ru-v2",
});
const heurCall = (id: string, name: string, args: Record<string, unknown>): LlmCompletionResult =>
  heurRes("", [{ id, name, arguments: args }]);

interface HeuristicRule {
  tool?: string;
  re: RegExp;
  run: (cmd: string, lower: string, avail: Set<string>) => LlmCompletionResult | null;
}
const HEURISTIC_RULES: HeuristicRule[] = [
  {
    tool: "room_recording",
    re: /(включи|запусти|поставь|начни|стартуй).*запис/i,
    run: (c) =>
      heurCall("heur_rec_start", "room_recording", {
        action: "start",
        reason: `Запрос участника: ${c}`,
      }),
  },
  {
    tool: "room_recording",
    re: /(останови|выключи|прекрати|стоп).*запис/i,
    run: (c) =>
      heurCall("heur_rec_stop", "room_recording", {
        action: "stop",
        reason: `Запрос участника: ${c}`,
      }),
  },
  {
    tool: "room_mute_all",
    re: /(замьют|выключи\s+микрофон|отключи\s+звук|заглуши).*(всем|всех|остальн)/i,
    run: (c) => heurCall("heur_mute_all", "room_mute_all", { reason: `Запрос участника: ${c}` }),
  },
  {
    tool: "room_kick_participant",
    re: /(кик|удали|выгони|исключи|отключи\s+от\s+встреч)/i,
    run: (c) => {
      const t = extractTargetName(
        c,
        /^.*?(?:кикни|кик|удали|выгони|исключи|отключи\s+от\s+встречи)\s+/i,
      );
      return t
        ? heurCall("heur_kick", "room_kick_participant", {
            targetName: t,
            reason: `Запрос участника: ${c}`,
          })
        : null;
    },
  },
  {
    tool: "room_mute_participant",
    re: /(замьют|выключи\s+микрофон|отключи\s+микрофон|заглуши|выключи\s+звук)/i,
    run: (c) => {
      const t = extractTargetName(
        c,
        /^.*?(?:замьють|замьют|выключи\s+микрофон|отключи\s+микрофон|заглуши|выключи\s+звук)\s+/i,
      );
      return t
        ? heurCall("heur_mute", "room_mute_participant", {
            targetName: t,
            kind: "audio",
            reason: `Запрос участника: ${c}`,
          })
        : null;
    },
  },
  {
    tool: "room_lobby_action",
    re: /(впусти|пусти|прими|отклони|кто\s+в\s+ожидании|лобби|комнат[аеу]\s+ожидания)/i,
    run: (c, l) =>
      heurCall("heur_lobby", "room_lobby_action", {
        action: /кто\s+в\s+ожидании|покажи|список/i.test(l)
          ? "list"
          : /отклони|не\s+пускай/i.test(l)
            ? "reject"
            : /всех|всю/i.test(l)
              ? "admit_all"
              : "admit",
        reason: `Запрос участника: ${c}`,
      }),
  },
  {
    tool: "room_get_state",
    re: /(кто\s+в\s+комнате|кто\s+на\s+встрече|список\s+участников|статус\s+комнаты)/i,
    run: () => heurCall("heur_state", "room_get_state", {}),
  },
  {
    re: /(заверши|закрой|закончи)\s+встреч/i,
    run: (c, _l, avail) =>
      avail.has("room_end_meeting")
        ? heurCall("heur_end", "room_end_meeting", { reason: `Команда организатора: ${c}` })
        : heurRes("Завершить встречу для всех может только её организатор."),
  },
  {
    tool: "jira_create_issue",
    re: /(поставь|создай|заведи|оформи).*(задач|тикет|баг|jira|джир)/i,
    run: (c) =>
      heurCall("heur_jira_c", "jira_create_issue", {
        summary:
          c
            .replace(/^.*?(задачу|тикет|баг|в jira|в джире|в джиру)\s*/i, "")
            .replace(/^[:,-]\s*/, "")
            .trim()
            .slice(0, 120) || "Задача по итогам встречи",
        description: `Создано Плюшкиным по запросу со встречи:\n${c}`,
      }),
  },
  {
    tool: "jira_search_issues",
    re: /(найди|поищи|проверь|статус|какие).*(задач|тикет|jira|джир)/i,
    run: (c) =>
      heurCall("heur_jira_s", "jira_search_issues", {
        query:
          c
            .replace(/^.*?(jira|джир[аеу]?|задач[иу]?|тикет[ы]?)\s*/i, "")
            .trim()
            .slice(0, 100) || "status != Done",
      }),
  },
  {
    tool: "confluence_search",
    re: /(найди|поищи|посмотри|что написано|документац|регламент|инструкц|confluence|конфлю|вики|wiki)/i,
    run: (c) =>
      heurCall("heur_conf", "confluence_search", {
        query:
          c
            .replace(
              /^.*?(документаци[ию]|регламент[е]?|confluence|конфлю[еэ]?нс[е]?|вики|wiki|по)\s+/i,
              "",
            )
            .trim()
            .slice(0, 100) || c.slice(0, 80),
      }),
  },
  {
    tool: "comms_create_meeting",
    re: /(назначь|запланируй|создай|поставь).*(встреч|созвон|синк|митинг)/i,
    run: (c) => {
      const d = new Date(Date.now() + 86_400_000);
      d.setMinutes(0, 0, 0);
      const m = c.match(/(?:встречу|созвон|синк)\s+(?:по\s+|на тему\s+)?(.{3,80})/i);
      return heurCall("heur_meet", "comms_create_meeting", {
        title: m?.[1]?.trim() || "Следующий синк команды",
        scheduledAt: d.toISOString(),
        durationMinutes: 30,
      });
    },
  },
  {
    tool: "room_create_poll",
    re: /(создай|запусти|сделай|проведи).*(опрос|голосование)/i,
    run: (c) =>
      heurCall("heur_poll", "room_create_poll", {
        question:
          c.replace(/^.*?(?:опрос|голосование)\s*(?:на тему|по вопросу|про|о)?\s*/i, "").trim() ||
          "Согласны с предложением?",
        options: ["Да", "Нет", "Нужно обсудить"],
      }),
  },
  {
    tool: "calendar_check_availability",
    re: /(когда\s+свобод|проверь\s+занятост|подбери\s+слот|свободное\s+окно|свободен\s+ли)/i,
    run: () => heurCall("heur_cal_av", "calendar_check_availability", { durationMinutes: 30 }),
  },
  {
    tool: "calendar_list_schedule",
    re: /(мо[ёе]\s+расписани|что\s+в\s+календаре|какие\s+встречи\s+сегодня|расписание\s+на)/i,
    run: () => heurCall("heur_cal_sc", "calendar_list_schedule", {}),
  },
  {
    tool: "web_weather",
    re: /(погод[аеуы]|прогноз\s+погод|температур[аеу]|будет\s+ли\s+(?:дождь|снег))/i,
    run: (c) =>
      heurCall("heur_weather", "web_weather", {
        location: (
          c.match(
            /(?:в|во|для)\s+([А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z\s-]{1,40}?)(?:\s+(?:на|сегодня|завтра|послезавтра|сейчас)|\?|$)/i,
          )?.[1] ?? "Москва"
        ).trim(),
        days: 3,
      }),
  },
  {
    tool: "web_fetch",
    re: /https?:\/\/[^\s<>"']+/i,
    run: (c) => {
      const m = c.match(/https?:\/\/[^\s<>"']+/i);
      return m?.[0] ? heurCall("heur_fetch", "web_fetch", { url: m[0] }) : null;
    },
  },
  {
    tool: "web_search",
    re: /(погугли|найди\s+в\s+интернете|поищи\s+в\s+интернете|поиск\s+в\s+сети|курс\s+(?:доллара|евро|рубля|валют)|последние\s+новости|что\s+нового\s+в|свежие\s+новости)/i,
    run: (c) =>
      heurCall("heur_web_s", "web_search", {
        query:
          c
            .replace(/^.*?(?:погугли|найди\s+в\s+интернете|поищи\s+в\s+интернете)\s*/i, "")
            .trim()
            .slice(0, 140) || c.slice(0, 120),
      }),
  },
  {
    tool: "meeting_search_transcript",
    re: /(что\s+говорил|найди\s+в\s+транскрипте|напомни\s+что\s+обсуждали|поищи\s+в\s+записи|кто\s+сказал)/i,
    run: (c) =>
      heurCall("heur_tr", "meeting_search_transcript", {
        query: c
          .replace(/^.*?(?:говорил[аи]?|сказал[аи]?|обсуждали|транскрипте)\s*(?:про|о|об)?\s*/i, "")
          .trim()
          .slice(0, 100),
      }),
  },
  {
    tool: "comms_read_chat_history",
    re: /(что\s+писали\s+в\s+чате|прочитай\s+чат|истори[яю]\s+чата|последние\s+сообщения)/i,
    run: () => heurCall("heur_chat_h", "comms_read_chat_history", { limit: 15 }),
  },
  {
    tool: "comms_send_chat_message",
    re: /(напиши|отправь|скинь).*(чат|сообщен)/i,
    run: (c) => {
      const msg = c.replace(/^.*?(?:в\s+чат|чат|сообщение)\s*/i, "").trim();
      return msg ? heurCall("heur_chat_s", "comms_send_chat_message", { content: msg }) : null;
    },
  },
];

function runLocalHeuristic(input: {
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  jsonMode?: boolean;
  speakerTier?: SpeakerPrivilegeTier;
  isExternalFallback?: boolean;
}): LlmCompletionResult {
  const lastUser = [...input.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const lastTool = [...input.messages].reverse().find((m) => m.role === "tool");
  const lower = lastUser.toLowerCase();
  if (lastTool) {
    try {
      const p = JSON.parse(lastTool.content) as {
        ok?: boolean;
        summary?: string;
        url?: string;
        error?: string;
      };
      return p.ok === false || p.error
        ? heurRes(p.summary || `Не получилось выполнить запрос: ${p.error}.`)
        : heurRes(
            p.url
              ? `${p.summary ?? "Готово."} Ссылку отправил в чат.`
              : `${p.summary ?? "Готово."}`,
          );
    } catch {
      return heurRes("Готово, выполнил.");
    }
  }
  if (input.jsonMode) {
    const raw = lastUser.split("\n").map((l) => l.trim());
    const spk = raw.filter((l) => l.startsWith("[") || l.includes(":"));
    const ex = extractHeuristicInsights(spk.length ? spk : raw);
    if (lower.includes("catch-up") || lower.includes("что я пропустил"))
      return heurRes(
        JSON.stringify({
          summary: ex.summary,
          keyPoints: spk.slice(-5).map((l) => l.slice(0, 180)),
          decisions: ex.decisions,
          actionItems: ex.actionItems,
        }),
      );
    if (lower.includes("итоговое саммари") || lower.includes("структурированное саммари"))
      return heurRes(JSON.stringify(ex));
    const canAct = input.speakerTier !== "external";
    const wJira =
      canAct &&
      /(заведи|завести|завед[ёе]м|создай|создать|создадим|поставь|поставить|поставим)\s+(задач|тикет|баг).*(jira|джир)/i.test(
        lastUser,
      );
    const wConf =
      canAct &&
      /(найди|найти|посмотри|посмотреть|проверь|проверить).*(confluence|конфлю|документац|регламент)/i.test(
        lastUser,
      );
    const wMeet =
      canAct &&
      /(назначь|назначить|назначим|запланируй|запланировать|запланируем|поставь|поставить)\s+встреч/i.test(
        lastUser,
      );
    if (wJira || wConf || wMeet) {
      return heurRes(
        JSON.stringify({
          ...ex,
          updatedSummary: ex.summary,
          decision: "speak_and_act",
          confidence: 0.86,
          reason: wJira
            ? "Участники договорились создать задачу в Jira"
            : wConf
              ? "В обсуждении возник вопрос по документации Confluence"
              : "Участники договорились назначить следующую встречу",
          replyText: wJira
            ? "Коллеги, я зафиксировал задачу и завёл её в Джира."
            : wConf
              ? "Коллеги, сейчас проверю документацию в Конфлюенс и пришлю ссылку в чат."
              : "Коллеги, запланирую следующую встречу и отправлю ссылку в чат.",
          suggestedAction: wJira ? "jira_create" : wConf ? "confluence_search" : "comms_meeting",
          actionQuery: spk[spk.length - 1] ?? "",
        }),
      );
    }
    return heurRes(
      JSON.stringify({
        ...ex,
        updatedSummary: ex.summary,
        decision: "silent",
        confidence: 0.35,
        reason: "Идёт рабочее обсуждение, вмешательство не требуется.",
        replyText: "",
      }),
    );
  }

  const cmdM = lastUser.match(/(?:напрямую обратился(?:\(ась\))?|Запрос от)[^:]*:\s*"([^"]+)"/i);
  const cmdFocus = (cmdM?.[1] ?? lastUser).trim();
  const cmdLower = cmdFocus.toLowerCase();
  const avail = new Set((input.tools ?? []).map((t) => t.name));
  if (
    input.speakerTier === "external" &&
    /(запис|замьют|заглуш|микрофон|кик|удали|выгони|впусти|лобби|заверши\s+встреч|jira|джир|confluence|конфлю|позови|сотрудник|назначь\s+встреч|календар|занятост|расписан|опрос|истори[юя]\s+чат|транскрипт)/i.test(
      cmdLower,
    )
  ) {
    return heurRes(
      "Извините, внешним гостям управление комнатой и корпоративными сервисами недоступно.",
    );
  }
  for (const rule of HEURISTIC_RULES) {
    if ((!rule.tool || avail.has(rule.tool)) && rule.re.test(cmdLower)) {
      const hit = rule.run(cmdFocus, cmdLower, avail);
      if (hit) return hit;
    }
  }
  if (lower.includes("итоговое саммари встречи") || lower.includes("сформируй саммари")) {
    const bullets = lastUser
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 8 && !l.startsWith("###") && !l.startsWith("Сформируй"))
      .slice(0, 12)
      .map((l) => `- ${l.slice(0, 180)}`)
      .join("\n");
    return heurRes(
      [
        "### Итоги встречи (Плюшкин)",
        "",
        "**Ключевые тезисы обсуждения:**",
        bullets || "- Зафиксирован транскрипт встречи.",
      ].join("\n"),
    );
  }
  if (
    /(повтори|что\s+(ты\s+)?хотел\s+сказать|что\s+(ты\s+)?говорил|договори|скажи\s+ещ[её]\s+раз|ещ[её]\s+раз\s+повтори|продолжи|теперь\s+говори)/i.test(
      cmdLower,
    )
  ) {
    const intM = lastUser.match(
      /ВАЖНО\s+[—-]\s+твоя\s+последняя\s+недосказанная\/перебитая\s+реплика[^:]*:\s*\n"([^"]+)"/i,
    );
    const spkM = lastUser.match(/Твоя\s+последняя\s+сказанная\s+реплика:\s*\n"([^"]+)"/i);
    const mem = intM?.[1]?.trim() || spkM?.[1]?.trim();
    if (mem) return heurRes(intM?.[1] ? `Я хотел сказать следующее: ${mem}` : `Повторяю: ${mem}`);
  }
  if (/^(привет|здравствуй|добрый\s+(день|вечер|утро)|хай)/i.test(cmdLower))
    return heurRes("Привет! Я на связи, чем помочь?");
  if (/(как\s+(твои\s+)?дела|как\s+ты|как\s+жизнь|как\s+настроение)/i.test(cmdLower))
    return heurRes("Всё отлично, слушаю встречу и готов помочь. Что нужно сделать?");
  if (/^(спасибо|благодарю|круто|молодец|супер|отлично)/i.test(cmdLower))
    return heurRes("Пожалуйста! Если понадоблюсь, просто позови.");
  if (
    /(что\s+(ты\s+)?умеешь|какие\s+функции|чем\s+(можешь\s+)?помочь|расскажи\s+о\s+себе)/i.test(
      cmdLower,
    )
  ) {
    return heurRes(
      input.speakerTier === "external"
        ? "Могу ответить на вопросы по встрече и написать сообщение в общий чат."
        : "Могу включать запись, управлять микрофонами, впускать гостей, звать коллег, заводить задачи в Джира, искать в Конфлюенс и подводить итоги.",
    );
  }
  if (/(скажи\s+что|ты\s+тут|ты\s+здесь|слышишь\s+меня|проверка)/i.test(cmdLower))
    return heurRes("Да, я здесь и всё слышу. Чем помочь?");
  return heurRes(
    input.isExternalFallback
      ? "Извини, языковая модель сейчас подвисла и не ответила. Повтори, пожалуйста, через пару секунд."
      : "Я здесь и слушаю. Уточни, пожалуйста, что именно нужно сделать.",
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
        onSentenceDelta: input.onSentenceDelta,
        onRawDelta: input.onRawDelta,
        onToolCallsDetected: input.onToolCallsDetected,
      };
      const res =
        tgt.kind === "anthropic"
          ? await callAnthropicStyle(callInp)
          : tgt.kind === "gemini"
            ? await callGeminiStyle(callInp)
            : await callOpenAiStyle(callInp);
      if (res.truncated) {
        console.warn(
          `[plushkin:llm] Truncated by token limit (provider=${res.providerUsed} model=${res.modelUsed} maxTokens=${input.maxTokens ?? "default"} reason=${res.finishReason ?? "length"} len=${res.content.length})`,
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
      const second = await tryCall(model);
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
