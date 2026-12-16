import {
  type AiAgentRuntimeConfigDTO,
  type AiMessageSourceDTO,
  type AiMessageStepDTO,
  extractDomainFromUrl,
  parseStructuredAiOutput,
  type SpeakerPrivilegeTier,
} from "@lsm/shared/agent";
import { type LlmMessage, runLlmCompletion } from "./llm/router.js";
import { inferToolProvider } from "./tools/registry.js";
import type { AiUsageContext } from "./usage-tracker.js";

export function collectSourcesFromToolResult(
  toolName: string,
  res: Record<string, unknown>,
  sources: AiMessageSourceDTO[],
): void {
  const seen = new Set(sources.map((s) => s.url));
  const addSource = (title: string, url: string, snippet?: string) => {
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url) || sources.length >= 8) return;
    seen.add(url);
    sources.push({
      index: sources.length + 1,
      title: title.trim().slice(0, 180) || extractDomainFromUrl(url),
      url,
      domain: extractDomainFromUrl(url),
      snippet: snippet ? snippet.trim().slice(0, 220) : undefined,
      provider: inferToolProvider(toolName),
    });
  };
  if (typeof res.content === "string" && toolName === "web_search") {
    const jsonMatch = res.content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as {
          results?: Array<{ title?: string; url?: string; snippet?: string }>;
        };
        for (const item of parsed.results ?? []) {
          if (item.url) addSource(item.title || item.url, item.url, item.snippet);
        }
      } catch {
        /* ignore parse fallback */
      }
    }
  }
  if (typeof res.url === "string") {
    const label =
      typeof res.title === "string"
        ? res.title
        : typeof res.summary === "string"
          ? res.summary
          : res.url;
    addSource(label, res.url);
  }
}

export function stripThinkingTags(raw: string): string {
  return raw
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .replace(/<thinking>[\s\S]*$/gi, "")
    .trim();
}

export function buildEmptyAnswerFallback(steps: ReadonlyArray<AiMessageStepDTO>): string {
  const withSummary = steps.filter((s) => s.summary?.trim());
  if (withSummary.length > 0) {
    const lines = withSummary
      .slice(0, 6)
      .map((s) => `- **${s.label}:** ${s.summary!.trim().slice(0, 320)}`);
    return [
      "### Что удалось проверить",
      "",
      ...lines,
      "",
      "> Языковая модель не сформировала итоговый текст по собранным данным. Нажмите **«Повторить»**, чтобы перегенерировать ответ.",
    ].join("\n");
  }
  return "Языковая модель вернула пустой ответ. Нажмите **«Повторить»** или переключите режим ответа (например, на **Думать**).";
}

export async function recoverEmptyChatAnswer(input: {
  config: AiAgentRuntimeConfigDTO;
  messages: LlmMessage[];
  steps: ReadonlyArray<AiMessageStepDTO>;
  initialThinking: string | null;
  modelUsed: string;
  providerUsed: string;
  speakerTier: SpeakerPrivilegeTier;
  abortSignal?: AbortSignal;
  usageContext?: AiUsageContext;
}): Promise<{
  content: string;
  thinking: string | null;
  followUps: string[];
  modelUsed: string;
  providerUsed: string;
}> {
  const {
    config,
    messages,
    steps,
    initialThinking,
    modelUsed,
    providerUsed,
    speakerTier,
    abortSignal,
    usageContext,
  } = input;

  if (config.llmProvider !== "local_heuristic" && !abortSignal?.aborted) {
    try {
      const recoveryMessages: LlmMessage[] = [
        ...messages,
        {
          role: "user",
          content:
            "Сформируй понятный, содержательный итоговый ответ пользователю на русском языке в Markdown на основе контекста диалога и уже полученных результатов инструментов. Не оставляй ответ пустым и не ограничивайся рассуждениями.",
        },
      ];
      const rec = await runLlmCompletion({
        config,
        messages: recoveryMessages,
        tools: [],
        maxTokens: 4096,
        timeoutMs: 55_000,
        abortSignal,
        preferFastModel: false,
        speakerTier,
        usageContext,
      });
      const recParsed = parseStructuredAiOutput(rec.content);
      if (recParsed.content.trim()) {
        return {
          content: recParsed.content.trim(),
          thinking: recParsed.thinking ?? initialThinking,
          followUps: recParsed.followUps,
          modelUsed: rec.modelUsed,
          providerUsed: rec.providerUsed,
        };
      }
    } catch (err) {
      if (abortSignal?.aborted) throw err;
      console.warn(
        "[plushkin:chat-recovery] Synthesis recovery failed:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  return {
    content: buildEmptyAnswerFallback(steps),
    thinking: initialThinking,
    followUps: [],
    modelUsed,
    providerUsed,
  };
}
