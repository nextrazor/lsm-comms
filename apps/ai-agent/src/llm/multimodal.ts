const DATA_URL_RE = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/;

export function toOpenAiUserContent(text: string, imageUrls?: string[]): unknown {
  if (!imageUrls?.length) return text;
  return [
    { type: "text", text },
    ...imageUrls.slice(0, 4).map((url) => ({
      type: "image_url",
      image_url: { url, detail: "auto" },
    })),
  ];
}

export function toAnthropicUserContent(text: string, imageUrls?: string[]): unknown {
  if (!imageUrls?.length) return text;
  const blocks: unknown[] = [];
  for (const url of imageUrls.slice(0, 4)) {
    const m = DATA_URL_RE.exec(url);
    if (m) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: m[1]!, data: m[2]! },
      });
    }
  }
  blocks.push({ type: "text", text });
  return blocks;
}

export function toGeminiUserParts(text: string, imageUrls?: string[]): unknown[] {
  const parts: unknown[] = [];
  for (const url of (imageUrls ?? []).slice(0, 4)) {
    const m = DATA_URL_RE.exec(url);
    if (m) parts.push({ inlineData: { mimeType: m[1]!, data: m[2]! } });
  }
  parts.push({ text });
  return parts;
}

export function splitSpeechSentences(text: string): string[] {
  const s = text.trim();
  if (!s) return [];
  const out: string[] = [];
  const re = /[.!?…]+\s+/g;
  let start = 0;
  for (const m of s.matchAll(re)) {
    const end = m.index + m[0].length;
    if (s.slice(start, end).trim().length >= 25) {
      out.push(s.slice(start, end).trim());
      start = end;
    }
  }
  const rest = s.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

export function buildUsageMeta(
  inp: { messages: Array<{ content?: string; toolCalls?: unknown[] }> },
  content: string,
  toolCalls: unknown[],
  raw?: { inTok?: number; outTok?: number; cached?: number; total?: number; cost?: number | null },
) {
  const inputTokens =
    typeof raw?.inTok === "number"
      ? raw.inTok
      : Math.max(
          1,
          Math.ceil(
            inp.messages.reduce(
              (n, m) =>
                n +
                (m.content?.length ?? 0) +
                12 +
                (m.toolCalls?.length ? JSON.stringify(m.toolCalls).length : 0),
              0,
            ) / 4,
          ),
        );
  const outputTokens =
    typeof raw?.outTok === "number"
      ? raw.outTok
      : Math.max(
          1,
          Math.ceil(
            (content.length + (toolCalls.length ? JSON.stringify(toolCalls).length : 0)) / 4,
          ),
        );
  return {
    inputTokens,
    outputTokens,
    cachedTokens: raw?.cached ?? 0,
    totalTokens: raw?.total ?? inputTokens + outputTokens,
    ...(raw?.cost !== undefined ? { providerCostUsd: raw.cost } : {}),
  };
}
