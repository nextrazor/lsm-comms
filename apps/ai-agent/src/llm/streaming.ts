import { splitSpeechSentences } from "./multimodal.js";
import type { LlmToolCall } from "./router.js";

export type OpenAiRawToolAcc = { id?: string; function?: { name?: string; arguments?: string } };
export type OpenAiUsageShape = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  cost?: number;
  total_cost?: number;
};

function extractOpenAiTextPart(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const rec = part as { text?: unknown; content?: unknown };
          if (typeof rec.text === "string") return rec.text;
          if (typeof rec.content === "string") return rec.content;
        }
        return "";
      })
      .join("");
  }
  return "";
}

export function extractOpenAiNonStreamContent(message?: {
  content?: unknown;
  refusal?: string | null;
  reasoning_content?: string | null;
  reasoning?: string | null;
}): string {
  if (!message) return "";
  const text = extractOpenAiTextPart(message.content).trim() || (message.refusal?.trim() ?? "");
  const reasoning = (
    typeof message.reasoning_content === "string"
      ? message.reasoning_content
      : typeof message.reasoning === "string"
        ? message.reasoning
        : ""
  ).trim();
  if (reasoning && text) return `<thinking>${reasoning}</thinking>\n${text}`;
  if (text) return text;
  if (reasoning) return `<thinking>${reasoning}</thinking>`;
  return "";
}

function formatSseError(err: unknown): string | null {
  if (!err) return null;
  if (typeof err === "string") return err.slice(0, 260);
  if (typeof err === "object") {
    const rec = err as { message?: unknown; code?: unknown; type?: unknown };
    const msg = typeof rec.message === "string" && rec.message.trim() ? rec.message.trim() : "";
    const code =
      typeof rec.code === "string" || typeof rec.code === "number" ? String(rec.code) : "";
    if (msg) return (code ? `[${code}] ${msg}` : msg).slice(0, 260);
    if (typeof rec.type === "string") return rec.type.slice(0, 260);
  }
  return "Unknown upstream SSE error";
}

export async function readOpenAiSse(
  res: Response,
  onSentenceDelta?: (s: string) => void,
  onRawDelta?: (delta: string) => void,
  onToolCallsDetected?: () => void,
): Promise<{
  content: string;
  rawTools: OpenAiRawToolAcc[];
  usage?: OpenAiUsageShape;
  finishReason?: string;
  truncated?: boolean;
}> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let sseBuf = "";
  let fullContent = "";
  let inReasoning = false;
  let sentenceBuf = "";
  let emittedAny = false;
  let hasToolCalls = false;
  let finishReason: string | undefined;
  let usage: OpenAiUsageShape | undefined;
  const tcMap = new Map<number, { id: string; name: string; args: string }>();
  const flush = (final: boolean) => {
    if (hasToolCalls || !onSentenceDelta) return;
    const parts = splitSpeechSentences(sentenceBuf);
    if (!parts.length) return;
    const last = parts[parts.length - 1]!;
    const emitAll = final || (/[.!?…]+\s+$/.test(sentenceBuf) && last.length >= 25);
    const emitList = emitAll ? parts : parts.slice(0, -1);
    if (!emitList.length) return;
    for (const p of emitList) {
      onSentenceDelta(p);
      emittedAny = true;
    }
    sentenceBuf = emitAll
      ? ""
      : sentenceBuf
          .slice(emitList.reduce((a, p) => sentenceBuf.indexOf(p, a) + p.length, 0))
          .replace(/^\s+/, "");
  };
  const processLine = (rawLine: string): "done" | "ok" => {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line.startsWith("data:")) return "ok";
    const dataStr = line.slice(5).trim();
    if (!dataStr) return "ok";
    if (dataStr === "[DONE]") return "done";
    let chunk: {
      error?: unknown;
      choices?: Array<{
        finish_reason?: string | null;
        delta?: {
          content?: unknown;
          text?: string | null;
          refusal?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        message?: {
          content?: unknown;
          refusal?: string | null;
        };
      }>;
      usage?: OpenAiUsageShape;
    };
    try {
      chunk = JSON.parse(dataStr) as typeof chunk;
    } catch {
      return "ok";
    }
    if (chunk.error) {
      throw new Error(`OpenAI SSE error: ${formatSseError(chunk.error)}`);
    }
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const delta = choice?.delta;
    if (delta?.tool_calls?.length) {
      if (!hasToolCalls) {
        hasToolCalls = true;
        if (emittedAny) onToolCallsDetected?.();
      }
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        const cur = tcMap.get(idx) ?? { id: tc.id || `call_${idx}`, name: "", args: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        tcMap.set(idx, cur);
      }
    }
    const reasonChunk =
      typeof delta?.reasoning_content === "string" && delta.reasoning_content
        ? delta.reasoning_content
        : typeof delta?.reasoning === "string" && delta.reasoning
          ? delta.reasoning
          : "";
    if (reasonChunk && !hasToolCalls) {
      const prefix = inReasoning ? "" : "<thinking>";
      inReasoning = true;
      const wrapped = `${prefix}${reasonChunk}`;
      fullContent += wrapped;
      onRawDelta?.(wrapped);
    }
    const textChunk =
      extractOpenAiTextPart(delta?.content) ||
      (typeof delta?.text === "string" ? delta.text : "") ||
      (typeof delta?.refusal === "string" ? delta.refusal : "") ||
      (!fullContent && choice?.message
        ? extractOpenAiTextPart(choice.message.content) || choice.message.refusal || ""
        : "");
    if (textChunk) {
      const closeTag = inReasoning ? "</thinking>\n" : "";
      inReasoning = false;
      fullContent += `${closeTag}${textChunk}`;
      if (!hasToolCalls) {
        onRawDelta?.(`${closeTag}${textChunk}`);
        if (onSentenceDelta) {
          sentenceBuf += textChunk;
          flush(false);
        }
      }
    }
    return "ok";
  };
  try {
    for (let doneStream = false; !doneStream; ) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      for (let nl = sseBuf.indexOf("\n"); nl !== -1; nl = sseBuf.indexOf("\n")) {
        const line = sseBuf.slice(0, nl);
        sseBuf = sseBuf.slice(nl + 1);
        if (processLine(line) === "done") {
          doneStream = true;
          await reader.cancel().catch(() => {});
          break;
        }
      }
    }
    sseBuf += decoder.decode();
    if (sseBuf.trim()) {
      for (const tailLine of sseBuf.split("\n")) {
        if (processLine(tailLine) === "done") break;
      }
    }
    if (inReasoning) {
      fullContent += "</thinking>\n";
      if (!hasToolCalls) onRawDelta?.("</thinking>\n");
    }
    if (!hasToolCalls) flush(true);
  } catch (err) {
    if (emittedAny) onToolCallsDetected?.();
    await reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
  return {
    content: fullContent.trim(),
    rawTools: Array.from(tcMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, t]) => ({ id: t.id, function: { name: t.name, arguments: t.args } })),
    usage,
    finishReason,
    truncated: finishReason === "length",
  };
}

export interface StreamedLlmResult {
  content: string;
  toolCalls: LlmToolCall[];
  inTok?: number;
  outTok?: number;
  cached?: number;
  total?: number;
  finishReason?: string;
  truncated?: boolean;
}

export async function readAnthropicSse(
  res: Response,
  onRawDelta?: (delta: string) => void,
): Promise<StreamedLlmResult> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let sseBuf = "";
  let fullContent = "";
  let inThinking = false;
  let inTok: number | undefined;
  let outTok: number | undefined;
  let cached: number | undefined;
  let finishReason: string | undefined;
  const toolBlocks = new Map<number, { id: string; name: string; jsonBuf: string }>();

  const processLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line.startsWith("data:")) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") return;
    let ev: {
      type?: string;
      error?: unknown;
      index?: number;
      message?: { usage?: { input_tokens?: number; cache_read_input_tokens?: number } };
      usage?: { output_tokens?: number };
      content_block?: { type?: string; id?: string; name?: string };
      delta?: {
        type?: string;
        text?: string;
        thinking?: string;
        partial_json?: string;
        stop_reason?: string | null;
      };
    };
    try {
      ev = JSON.parse(dataStr) as typeof ev;
    } catch {
      return;
    }
    if (ev.type === "error" || ev.error) {
      throw new Error(`Anthropic SSE error: ${formatSseError(ev.error ?? ev)}`);
    }
    if (ev.type === "message_start" && ev.message?.usage) {
      inTok = ev.message.usage.input_tokens;
      cached = ev.message.usage.cache_read_input_tokens;
    } else if (ev.type === "message_delta") {
      if (ev.usage?.output_tokens !== undefined) outTok = ev.usage.output_tokens;
      if (ev.delta?.stop_reason) finishReason = ev.delta.stop_reason;
    } else if (
      ev.type === "content_block_start" &&
      ev.content_block?.type === "tool_use" &&
      ev.content_block.name
    ) {
      toolBlocks.set(ev.index ?? toolBlocks.size, {
        id: ev.content_block.id || `tool_${toolBlocks.size}`,
        name: ev.content_block.name,
        jsonBuf: "",
      });
    } else if (ev.type === "content_block_delta") {
      if (ev.delta?.type === "thinking_delta" && ev.delta.thinking) {
        const prefix = inThinking ? "" : "<thinking>";
        inThinking = true;
        const wrapped = `${prefix}${ev.delta.thinking}`;
        fullContent += wrapped;
        onRawDelta?.(wrapped);
      } else if (ev.delta?.type === "text_delta" && ev.delta.text) {
        const closeTag = inThinking ? "</thinking>\n" : "";
        inThinking = false;
        fullContent += `${closeTag}${ev.delta.text}`;
        onRawDelta?.(`${closeTag}${ev.delta.text}`);
      } else if (ev.delta?.type === "input_json_delta" && ev.delta.partial_json) {
        const tb = toolBlocks.get(ev.index ?? 0);
        if (tb) tb.jsonBuf += ev.delta.partial_json;
      }
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      for (let nl = sseBuf.indexOf("\n"); nl !== -1; nl = sseBuf.indexOf("\n")) {
        processLine(sseBuf.slice(0, nl));
        sseBuf = sseBuf.slice(nl + 1);
      }
    }
    sseBuf += decoder.decode();
    if (sseBuf.trim()) {
      for (const tailLine of sseBuf.split("\n")) processLine(tailLine);
    }
    if (inThinking) {
      fullContent += "</thinking>\n";
      onRawDelta?.("</thinking>\n");
    }
  } finally {
    reader.releaseLock();
  }

  const toolCalls: LlmToolCall[] = Array.from(toolBlocks.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, tb]) => {
      let args: Record<string, unknown> = {};
      try {
        if (tb.jsonBuf.trim()) args = JSON.parse(tb.jsonBuf) as Record<string, unknown>;
      } catch {
        /* ignore malformed tool json */
      }
      return { id: tb.id, name: tb.name, arguments: args };
    });

  return {
    content: fullContent.trim(),
    toolCalls,
    inTok,
    outTok,
    cached,
    finishReason,
    truncated: finishReason === "max_tokens",
  };
}

export async function readGeminiSse(
  res: Response,
  onRawDelta?: (delta: string) => void,
): Promise<StreamedLlmResult> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let sseBuf = "";
  let fullContent = "";
  let inThinking = false;
  let inTok: number | undefined;
  let outTok: number | undefined;
  let cached: number | undefined;
  let total: number | undefined;
  let finishReason: string | undefined;
  const toolCalls: LlmToolCall[] = [];

  const processLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line.startsWith("data:")) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") return;
    let chunk: {
      error?: unknown;
      candidates?: Array<{
        finishReason?: string | null;
        content?: {
          parts?: Array<{
            text?: string;
            thought?: boolean;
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
    try {
      chunk = JSON.parse(dataStr) as typeof chunk;
    } catch {
      return;
    }
    if (chunk.error) {
      throw new Error(`Gemini SSE error: ${formatSseError(chunk.error)}`);
    }
    if (chunk.usageMetadata) {
      inTok = chunk.usageMetadata.promptTokenCount;
      outTok = chunk.usageMetadata.candidatesTokenCount;
      cached = chunk.usageMetadata.cachedContentTokenCount;
      total = chunk.usageMetadata.totalTokenCount;
    }
    const cand = chunk.candidates?.[0];
    if (cand?.finishReason) finishReason = cand.finishReason;
    for (const p of cand?.content?.parts ?? []) {
      if (p.text) {
        if (p.thought) {
          const prefix = inThinking ? "" : "<thinking>";
          inThinking = true;
          const wrapped = `${prefix}${p.text}`;
          fullContent += wrapped;
          onRawDelta?.(wrapped);
        } else {
          const closeTag = inThinking ? "</thinking>\n" : "";
          inThinking = false;
          fullContent += `${closeTag}${p.text}`;
          onRawDelta?.(`${closeTag}${p.text}`);
        }
      }
      if (p.functionCall?.name) {
        toolCalls.push({
          id: `gem_${toolCalls.length}`,
          name: p.functionCall.name,
          arguments: p.functionCall.args ?? {},
        });
      }
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      for (let nl = sseBuf.indexOf("\n"); nl !== -1; nl = sseBuf.indexOf("\n")) {
        processLine(sseBuf.slice(0, nl));
        sseBuf = sseBuf.slice(nl + 1);
      }
    }
    sseBuf += decoder.decode();
    if (sseBuf.trim()) {
      for (const tailLine of sseBuf.split("\n")) processLine(tailLine);
    }
    if (inThinking) {
      fullContent += "</thinking>\n";
      onRawDelta?.("</thinking>\n");
    }
  } finally {
    reader.releaseLock();
  }

  return {
    content: fullContent.trim(),
    toolCalls,
    inTok,
    outTok,
    cached,
    total,
    finishReason,
    truncated: finishReason === "MAX_TOKENS",
  };
}
