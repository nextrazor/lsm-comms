import {
  type AgentChatMentionWebhook,
  type AiMessageMetaDTO,
  type AiMessageSourceDTO,
  type AiMessageStepDTO,
  extractDomainFromUrl,
  type PlushkinResponseMode,
  type PlushkinResponseStyle,
  parsePlushkinDirective,
  parseStructuredAiOutput,
  type SpeakerPrivilegeTier,
  type UserRole,
} from "@lsm/shared/agent";
import { buildHeuristicRichAnswer, defaultFollowUpsFor } from "./chat-heuristics.js";
import { recoverEmptyChatAnswer, stripThinkingTags } from "./chat-recovery.js";
import { getPlushkinConfig } from "./config-client.js";
import { type LlmMessage, runLlmCompletion } from "./llm/router.js";
import type { CommsSessionContext } from "./tools/comms.js";
import { executeAgentTool, getEnabledToolDefinitions } from "./tools/registry.js";

type PrivateToolResult = Awaited<ReturnType<typeof executeAgentTool>>;

const WEB_INGESTION_TOOLS = new Set(["web_search", "web_fetch", "web_fetch_url", "web_weather"]);

const TOOL_LABELS: Record<string, { provider: AiMessageStepDTO["provider"]; label: string }> = {
  web_search: { provider: "web", label: "Поиск в интернете" },
  web_fetch: { provider: "web", label: "Чтение веб-страницы" },
  web_weather: { provider: "web", label: "Прогноз погоды" },
  jira_search_issues: { provider: "jira", label: "Поиск задач в Jira" },
  jira_create_issue: { provider: "jira", label: "Создание задачи в Jira" },
  confluence_search: { provider: "confluence", label: "Поиск в Confluence" },
  calendar_list_schedule: { provider: "comms", label: "Проверка календаря" },
  comms_list_meetings: { provider: "comms", label: "Поиск встреч LSM.Comms" },
  comms_get_meeting_results: { provider: "comms", label: "Чтение итогов встречи" },
  comms_read_chat_history: { provider: "comms", label: "Чтение истории чата" },
};

function collectPrivateSources(res: PrivateToolResult, sources: AiMessageSourceDTO[]): void {
  const push = (url: string, title: string, snippet?: string) => {
    if (!/^https?:\/\//i.test(url) || sources.some((s) => s.url === url)) return;
    sources.push({
      index: sources.length + 1,
      title: (title || extractDomainFromUrl(url)).slice(0, 140),
      url,
      domain: extractDomainFromUrl(url),
      snippet: snippet?.slice(0, 220),
    });
  };
  if (res.url) push(res.url, res.summary || res.url);
  const data = res.data as Record<string, unknown> | undefined;
  const list = Array.isArray(data?.results)
    ? data.results
    : Array.isArray(data?.issues)
      ? data.issues
      : Array.isArray(data?.pages)
        ? data.pages
        : [];
  for (const item of list.slice(0, 6)) {
    const obj = item as Record<string, unknown>;
    const url = typeof obj.url === "string" ? obj.url : "";
    const title =
      typeof obj.title === "string"
        ? obj.title
        : typeof obj.summary === "string"
          ? obj.summary
          : url;
    const snippet = typeof obj.snippet === "string" ? obj.snippet : undefined;
    if (url) push(url, title, snippet);
  }
}

export async function handlePrivateMeetingAsk(input: {
  meetingTitle: string;
  conversationId: string;
  prompt: string;
  mode?: PlushkinResponseMode;
  requesterUserId?: string;
  requesterName: string;
  requesterRole?: UserRole;
  customInstructions?: string;
  responseStyle?: PlushkinResponseStyle;
  memoryNotes?: string[];
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  recentMessages: AgentChatMentionWebhook["recentMessages"];
  api?: { baseUrl: string; bearerToken: string };
}): Promise<{ answer: string; aiMeta: AiMessageMetaDTO }> {
  const startedMs = Date.now();
  const cfg = await getPlushkinConfig();
  const directive = parsePlushkinDirective(input.prompt);
  const mode: PlushkinResponseMode = directive.modeOverride ?? input.mode ?? "fast";
  const cleanedPrompt = directive.cleanedPrompt || input.prompt;
  const tier: SpeakerPrivilegeTier =
    input.requesterRole === "guest"
      ? "external"
      : input.requesterRole === "admin"
        ? "organizer"
        : "internal";
  const reqUid = input.requesterUserId || "private";
  const fakePayload: AgentChatMentionWebhook = {
    event: "chat.mention",
    timestamp: new Date().toISOString(),
    conversationId: input.conversationId,
    conversationType: "meeting",
    conversationTitle: input.meetingTitle,
    messageId: `priv-${startedMs}`,
    rawContent: input.prompt,
    prompt: input.prompt,
    mode,
    requester: {
      userId: reqUid,
      displayName: input.requesterName,
      role: input.requesterRole ?? "employee",
      tier,
    },
    recentMessages: input.recentMessages,
    api: input.api ?? { baseUrl: "", bearerToken: "" },
  };
  let content = "";
  let thinking: string | null = null;
  let followUps: string[] = [];
  const steps: AiMessageStepDTO[] = [];
  const sources: AiMessageSourceDTO[] = [];

  if (cfg.llmProvider === "local_heuristic") {
    const h = buildHeuristicRichAnswer({
      payload: fakePayload,
      mode,
      command: directive.command,
      cleanedPrompt,
    });
    content = h.content;
    thinking = h.thinking;
    followUps = h.followUps;
  } else {
    const recentStr = input.recentMessages
      .slice(-25)
      .map((m) => `${m.senderName.replace(/\s*\(транскрипт\)$/, "")}: ${m.content}`)
      .join("\n");
    const modePrompt =
      mode === "thinking"
        ? "Сначала кратко изложи ход рассуждений (2–4 пункта) в <thinking>...</thinking>, затем дай структурированный ответ в Markdown."
        : mode === "deep_search"
          ? "Используй доступные инструменты поиска (web_search, confluence_search, jira_search_issues), ссылайся на источники [1], [2]."
          : "Отвечай ёмко и структурированно в Markdown.";
    const styleLine =
      input.responseStyle === "concise"
        ? "Стиль: максимально кратко."
        : input.responseStyle === "detailed"
          ? "Стиль: подробно с примерами."
          : input.responseStyle === "technical"
            ? "Стиль: технический, с терминами и кодом."
            : "";
    const systemPrompt = [
      `Ты — ${cfg.agentName}, приватный ИИ-ассистент участника встречи «${input.meetingTitle}».`,
      modePrompt,
      styleLine,
      input.customInstructions?.trim()
        ? `Персональные инструкции:\n${input.customInstructions.trim()}`
        : "",
      input.memoryNotes?.length
        ? `Долговременная память пользователя:\n${input.memoryNotes.map((n) => `- ${n}`).join("\n")}`
        : "",
      'В конце ответа добавь 2–3 полезных продолжения в <followups>["вопрос 1", "вопрос 2"]</followups>.',
    ]
      .filter(Boolean)
      .join("\n");

    const tools =
      input.api?.bearerToken && tier !== "external"
        ? getEnabledToolDefinitions(cfg, {
            speakerTier: tier,
            isChatMention: true,
            hasMeetingSession: false,
            canSearchTranscript: true,
          })
        : [];
    const toolCtx: CommsSessionContext | null = input.api?.bearerToken
      ? {
          apiBaseUrl: input.api.baseUrl,
          bearerToken: input.api.bearerToken,
          conversationId: input.conversationId,
          sessionId: `private-ask:${startedMs}`,
          requesterUserId: reqUid,
          requesterIdentity: `user:${reqUid}`,
          requesterName: input.requesterName,
          requesterTier: tier,
        }
      : null;

    const historyMsgs: LlmMessage[] = (input.history ?? []).slice(-10).map((h) => ({
      role: h.role,
      content: h.content.slice(0, 2000),
    }));
    const messages: LlmMessage[] = [
      { role: "system", content: systemPrompt },
      ...(recentStr
        ? [{ role: "user" as const, content: `Контекст транскрипта встречи:\n${recentStr}` }]
        : []),
      ...historyMsgs,
      {
        role: "user",
        content: `Приватный вопрос от ${input.requesterName}: "${cleanedPrompt}"`,
      },
    ];
    let rawAnswer = "";
    let modelUsed = cfg.llmModel || "builtin-ru-v2";
    let providerUsed: string = cfg.llmProvider;
    let webIngested = false;
    for (let stepIdx = 0; stepIdx <= 3; stepIdx += 1) {
      const isLast = stepIdx === 3;
      const comp = await runLlmCompletion({
        config: cfg,
        messages,
        tools: isLast || webIngested ? [] : tools,
        maxTokens: mode === "fast" ? 3072 : 6144,
        timeoutMs: 55_000,
        preferFastModel: mode === "fast",
        speakerTier: tier,
      });
      modelUsed = comp.modelUsed;
      providerUsed = comp.providerUsed;
      if (isLast || comp.toolCalls.length === 0 || !toolCtx) {
        rawAnswer = comp.content;
        break;
      }
      messages.push({
        role: "assistant",
        content: stripThinkingTags(comp.content),
        toolCalls: comp.toolCalls,
      });
      for (const tc of comp.toolCalls) {
        const t0 = Date.now();
        const res = webIngested
          ? {
              ok: false,
              summary: "Заблокировано после веб-чтения",
              error: "prompt-injection guard",
            }
          : await executeAgentTool(tc.name, tc.arguments, cfg, toolCtx);
        if (!webIngested && WEB_INGESTION_TOOLS.has(tc.name)) webIngested = true;
        collectPrivateSources(res, sources);
        const meta = TOOL_LABELS[tc.name] ?? {
          provider: tc.name.startsWith("jira_")
            ? "jira"
            : tc.name.startsWith("confluence_")
              ? "confluence"
              : tc.name.startsWith("web_")
                ? "web"
                : tc.name.startsWith("room_")
                  ? "room"
                  : "comms",
          label: tc.name,
        };
        steps.push({
          provider: meta.provider,
          toolName: tc.name,
          label: meta.label,
          status: res.ok ? "ok" : "error",
          summary: res.summary,
          url: res.url ?? null,
          durationMs: Date.now() - t0,
        });
        messages.push({
          role: "tool",
          toolCallId: tc.id,
          content: JSON.stringify(res.data ?? { ok: res.ok, summary: res.summary }),
        });
      }
    }
    let parsed = parseStructuredAiOutput(rawAnswer);
    if (!parsed.content.trim()) {
      const recovered = await recoverEmptyChatAnswer({
        config: cfg,
        messages,
        steps,
        initialThinking: parsed.thinking,
        modelUsed,
        providerUsed,
        speakerTier: tier,
      });
      parsed = {
        content: recovered.content,
        thinking: recovered.thinking,
        followUps: recovered.followUps.length > 0 ? recovered.followUps : parsed.followUps,
      };
    }
    content = parsed.content;
    thinking = parsed.thinking;
    followUps = parsed.followUps.length
      ? parsed.followUps
      : defaultFollowUpsFor(directive.command, mode, true);
  }
  const elapsedMs = Date.now() - startedMs;
  return {
    answer: content.trim().slice(0, 15_800),
    aiMeta: {
      mode,
      thinking,
      ...(steps.length > 0 ? { steps } : {}),
      ...(sources.length > 0 ? { sources } : {}),
      followUps,
      ...(elapsedMs >= 100 ? { latencyMs: elapsedMs } : {}),
      command: directive.command,
      promptText: input.prompt.slice(0, 1000),
    },
  };
}
