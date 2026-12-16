import {
  type AgentChatMentionWebhook,
  type AiAgentRuntimeConfigDTO,
  type AiMessageMetaDTO,
  type AiMessageSourceDTO,
  type AiMessageStepDTO,
  type PlushkinResponseMode,
  parsePlushkinDirective,
  parseStructuredAiOutput,
  type SpeakerPrivilegeTier,
  type TranscriptUtteranceDTO,
} from "@lsm/shared/agent";
import { buildHeuristicRichAnswer, defaultFollowUpsFor } from "./chat-heuristics.js";
import {
  collectSourcesFromToolResult,
  recoverEmptyChatAnswer,
  stripThinkingTags,
} from "./chat-recovery.js";
import { getPlushkinConfig } from "./config-client.js";
import { connectorFetch, postConnectorQuiet } from "./lib/http-client.js";
import { type LlmMessage, runLlmCompletion } from "./llm/router.js";
import { transcribeAudioChunk } from "./stt/transcriber.js";
import type { CommsSessionContext } from "./tools/comms.js";
import { executeAgentTool, getEnabledToolDefinitions } from "./tools/registry.js";

export interface ActiveMeetingChatContext {
  sessionId: string;
  bearerToken: string;
  rollingSummary: string;
  transcriptBuffer: TranscriptUtteranceDTO[];
}

const WEB_INGESTION_TOOLS = new Set(["web_fetch", "web_search"]);
const BLOCKED_AFTER_WEB =
  "Blocked: cannot invoke privileged action automatically after reading untrusted web content in the same turn. Ask the user for explicit confirmation first.";

function makeProgressEmitter(
  payload: AgentChatMentionWebhook,
  requestId: string,
  mode: PlushkinResponseMode,
  startedAt: string,
) {
  let seq = 0;
  return {
    emit: (patch: {
      stage: "thinking" | "tool" | "writing" | "done" | "error";
      label: string;
      thinking?: string | null;
      steps?: AiMessageStepDTO[];
      partialContent?: string | null;
    }) => {
      seq += 1;
      void postConnectorQuiet(
        `${payload.api.baseUrl}/chat-mention/progress`,
        {
          method: "POST",
          bearerToken: payload.api.bearerToken,
          timeoutMs: 4_000,
          body: {
            conversationId: payload.conversationId,
            requestId,
            seq,
            mode,
            startedAt,
            ...patch,
          },
        },
        "plushkin:chat-progress",
      );
    },
  };
}

const activeChatAbortControllers = new Map<string, AbortController>();

export function abortPlushkinChatRequest(requestId: string): boolean {
  const ctrl = activeChatAbortControllers.get(requestId);
  if (!ctrl) return false;
  ctrl.abort(new Error("USER_STOPPED"));
  activeChatAbortControllers.delete(requestId);
  return true;
}

export async function handleEnhancedChatMention(input: {
  payload: AgentChatMentionWebhook;
  activeMeeting?: ActiveMeetingChatContext;
  buildContextPrompts: (cfg: AiAgentRuntimeConfigDTO, tier: SpeakerPrivilegeTier) => string[];
  getToolProgressMeta: (
    toolName: string,
    status: "running" | "done" | "error",
  ) => { provider: string; label: string };
}): Promise<{ ok: boolean }> {
  const { payload } = input;
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const requestId = payload.requestId || `chat-${payload.messageId}`;
  const controller = new AbortController();
  activeChatAbortControllers.set(requestId, controller);
  try {
    return await executeEnhancedChatMention({
      ...input,
      startedMs,
      startedAt,
      requestId,
      controller,
    });
  } finally {
    activeChatAbortControllers.delete(requestId);
  }
}

async function executeEnhancedChatMention(input: {
  payload: AgentChatMentionWebhook;
  activeMeeting?: ActiveMeetingChatContext;
  buildContextPrompts: (cfg: AiAgentRuntimeConfigDTO, tier: SpeakerPrivilegeTier) => string[];
  getToolProgressMeta: (
    toolName: string,
    status: "running" | "done" | "error",
  ) => { provider: string; label: string };
  startedMs: number;
  startedAt: string;
  requestId: string;
  controller: AbortController;
}): Promise<{ ok: boolean }> {
  const {
    payload,
    activeMeeting,
    buildContextPrompts,
    getToolProgressMeta,
    startedMs,
    startedAt,
    requestId,
    controller,
  } = input;
  const cfg = await getPlushkinConfig();
  const tier: SpeakerPrivilegeTier =
    payload.requester.role === "guest" ? "external" : payload.requester.tier;
  const rawPromptInitial = (payload.prompt || payload.rawContent || "").trim();
  const audioAtt = payload.attachments?.find((a) => a.audioBase64);
  let transcribedVoice = "";
  if (audioAtt?.audioBase64) {
    try {
      const stt = await transcribeAudioChunk(cfg, {
        audioBase64: audioAtt.audioBase64,
        mimeType: audioAtt.mimeType,
        language: "ru",
      });
      if (stt.text?.trim()) transcribedVoice = stt.text.trim();
    } catch {
      /* fallback to attachment metadata */
    }
  }
  const rawPrompt = transcribedVoice
    ? `${transcribedVoice}${rawPromptInitial && !rawPromptInitial.startsWith("Пользователь отправил голосовое") ? `\n(${rawPromptInitial})` : ""}`
    : rawPromptInitial;
  const directive = parsePlushkinDirective(rawPrompt);
  const mode: PlushkinResponseMode = directive.modeOverride ?? payload.mode ?? "fast";
  const effectivePrompt = directive.cleanedPrompt || rawPrompt;
  const progress = makeProgressEmitter(payload, requestId, mode, startedAt);
  const steps: AiMessageStepDTO[] = [];
  const sources: AiMessageSourceDTO[] = [];

  progress.emit({
    stage: "thinking",
    label:
      mode === "deep_search"
        ? "Готовлю поиск по источникам..."
        : mode === "thinking"
          ? "Анализирую запрос по шагам..."
          : "Формирую ответ...",
  });

  if (
    directive.command === "/help" ||
    directive.command === "/remember" ||
    directive.command === "/imagine"
  ) {
    const built = buildHeuristicRichAnswer({
      payload,
      mode,
      command: directive.command,
      cleanedPrompt: effectivePrompt,
      activeMeeting,
    });
    const helpElapsed = Date.now() - startedMs;
    const aiMeta: AiMessageMetaDTO = {
      mode,
      thinking: built.thinking,
      followUps: built.followUps,
      ...(helpElapsed >= 100 ? { latencyMs: helpElapsed } : {}),
      modelUsed: directive.command === "/imagine" ? "plushkin-visual" : "plushkin-commands",
      providerUsed: "builtin",
      promptText: rawPrompt.slice(0, 1500),
      promptMessageId: payload.messageId,
      command: directive.command,
    };
    const res = await connectorFetch(`${payload.api.baseUrl}/chat-mention/reply`, {
      method: "POST",
      bearerToken: payload.api.bearerToken,
      timeoutMs: 12_000,
      body: {
        conversationId: payload.conversationId,
        content: built.content,
        replyToId: payload.isDirectBotChat ? null : payload.messageId,
        replaceMessageId: payload.replaceMessageId ?? null,
        type: "text",
        senderName: cfg.agentName,
        aiMeta,
        requestId,
      },
    });
    return { ok: res.ok };
  }

  const allowTranscript = payload.canAccessMeetingTranscript !== false;

  const modeInstructions =
    mode === "thinking"
      ? [
          "РЕЖИМ ГЛУБОКОГО АНАЛИЗА (Thinking):",
          "- Сначала кратко изложи ход рассуждений (2–5 пунктов) внутри тегов <thinking>...</thinking>.",
          "- Затем дай глубокий, структурированный ответ в Markdown: заголовки (##/###), списки, таблицы для сравнений, блоки кода с языком.",
        ].join("\n")
      : mode === "deep_search"
        ? [
            "РЕЖИМ DEEPSEARCH (Поиск с источниками):",
            "- Используй доступные инструменты поиска (web_search, web_weather, confluence_search, jira_search_issues, comms_read_chat_history), если вопрос требует фактов, новостей или данных компании.",
            "- Ссылайся на источники в тексте как [1], [2] и формулируй чёткую выжимку с выводами.",
          ].join("\n")
        : "РЕЖИМ БЫСТРЫЙ (Fast): отвечай ёмко, структурированно и по делу, используя Markdown (списки, выделения, таблицы при необходимости).";

  const commandHint = directive.command
    ? `Пользователь вызвал slash-команду ${directive.command}. Выполни именно её назначение.`
    : "";

  const styleHint =
    payload.responseStyle === "concise"
      ? "СТИЛЬ ОТВЕТА: максимально кратко, телеграфно, без воды."
      : payload.responseStyle === "detailed"
        ? "СТИЛЬ ОТВЕТА: подробно, с примерами, аргументацией и edge-cases."
        : payload.responseStyle === "technical"
          ? "СТИЛЬ ОТВЕТА: инженерный, точные термины, команды, схемы и код."
          : "";
  const customHint = payload.customInstructions?.trim()
    ? `ПЕРСОНАЛЬНЫЕ ИНСТРУКЦИИ ПОЛЬЗОВАТЕЛЯ:\n${payload.customInstructions.trim()}`
    : "";
  const memoryHint = payload.memoryNotes?.length
    ? `ДОЛГОВРЕМЕННАЯ ПАМЯТЬ ПОЛЬЗОВАТЕЛЯ (учитывай в ответах):\n${payload.memoryNotes.map((n) => `- ${n}`).join("\n")}`
    : "";

  const systemPrompt = [
    `Ты — ${cfg.agentName}, продвинутый корпоративный ИИ-ассистент уровня Grok в LSM.Comms («${payload.conversationTitle}», ${payload.conversationType}).`,
    "Формат вывода: чистый и наглядный Markdown (## заголовки, списки, чек-листы `- [ ]`, таблицы `| ... |`, блоки кода ```lang, LaTeX `$...$`/`$$...$$`, схемы `mermaid`).",
    "Инструменты LSM.Comms: если спрашивают об итогах, решениях, задачах или содержании прошедших/недавних встреч — используй `comms_get_meeting_results` (можно сразу передать `query` с названием/темой) или `comms_list_meetings` (показывает прошедшие и предстоящие встречи). Инструмент `comms_read_chat_history` читает только текущий чат.",
    "Всегда давай содержательный итоговый ответ пользователю после вызова инструментов (никогда не отвечай пусто или одним словом «Готово!»). Если данных по запросу не нашлось — прямо объясни, что именно проверил и что не найдено.",
    modeInstructions,
    styleHint,
    customHint,
    memoryHint,
    commandHint,
    'В самом конце ответа добавь 2–3 полезных коротких продолжения в формате <followups>["короткий следующий вопрос 1", "вопрос 2", "вопрос 3"]</followups>.',
    ...buildContextPrompts(cfg, tier),
  ]
    .filter(Boolean)
    .join("\n");

  const imageUrls = (payload.attachments ?? [])
    .map((a) => a.imageDataUrl)
    .filter((u): u is string => Boolean(u));

  const attachmentsBlock =
    payload.attachments && payload.attachments.length > 0
      ? [
          "Прикреплённые файлы/медиа к запросу:",
          ...payload.attachments.map((a) =>
            a.textExcerpt
              ? `- ${a.fileName} (${a.mimeType}, ${Math.max(1, Math.round(a.sizeBytes / 1024))} КБ):\n\`\`\`\n${a.textExcerpt}\n\`\`\``
              : `- ${a.fileName} (${a.kind}, ${a.mimeType}, ${Math.max(1, Math.round(a.sizeBytes / 1024))} КБ${a.imageDataUrl ? ", изображение прикреплено для визуального анализа" : ""})`,
          ),
        ].join("\n")
      : "";

  // Native multi-turn conversation history for LLM (preserving user/assistant turn boundaries!)
  const historyTurns: LlmMessage[] = [];
  for (const m of (payload.recentMessages ?? []).slice(-18)) {
    if (m.id === payload.messageId || !m.content.trim()) continue;
    const role: "user" | "assistant" = m.senderRole === "ai_agent" ? "assistant" : "user";
    const text =
      role === "assistant"
        ? m.content
        : `[${m.createdAt.slice(11, 16)}] ${m.senderName.replace(/\s*\(транскрипт\)$/, "")}: ${m.content}`;
    const prev = historyTurns[historyTurns.length - 1];
    if (prev && prev.role === role) prev.content = `${prev.content}\n${text}`;
    else historyTurns.push({ role, content: text });
  }

  const finalUserText = [
    allowTranscript && activeMeeting?.rollingSummary
      ? `Контекст активной встречи:\n${activeMeeting.rollingSummary}`
      : "",
    attachmentsBlock,
    `${payload.requester.displayName}: ${effectivePrompt}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const tools = getEnabledToolDefinitions(cfg, {
    speakerTier: tier,
    isChatMention: true,
    hasMeetingSession: Boolean(activeMeeting),
    canSearchTranscript: allowTranscript,
  });

  const toolCtx: CommsSessionContext = {
    apiBaseUrl: payload.api.baseUrl,
    bearerToken: payload.api.bearerToken,
    conversationId: payload.conversationId,
    sessionId: `chat-mention:${requestId}`,
    requesterUserId: payload.requester.userId,
    requesterIdentity: `user:${payload.requester.userId}`,
    requesterName: payload.requester.displayName,
    requesterTier: tier,
    transcriptBuffer: allowTranscript ? activeMeeting?.transcriptBuffer : undefined,
    calendarSessionId: activeMeeting?.sessionId ?? null,
    calendarBearerToken: activeMeeting?.bearerToken ?? null,
  };

  let rawAnswer = "";
  let modelUsed = cfg.llmModel || "builtin-ru-v2";
  let providerUsed: string = cfg.llmProvider;
  let webIngested = false;
  let lastToolSummary = "";

  const forcedToolCall =
    cfg.llmProvider === "local_heuristic" && tier !== "external"
      ? directive.command === "/weather" && tools.some((t) => t.name === "web_weather")
        ? { name: "web_weather", args: { location: effectivePrompt || "Москва", days: 3 } }
        : directive.command === "/search" && tools.some((t) => t.name === "web_search")
          ? { name: "web_search", args: { query: effectivePrompt, maxResults: 5 } }
          : directive.command === "/jira" && tools.some((t) => t.name === "jira_search_issues")
            ? { name: "jira_search_issues", args: { query: effectivePrompt || "status != Done" } }
            : directive.command === "/wiki" && tools.some((t) => t.name === "confluence_search")
              ? { name: "confluence_search", args: { query: effectivePrompt } }
              : directive.command === "/schedule" &&
                  tools.some((t) => t.name === "calendar_list_schedule")
                ? { name: "calendar_list_schedule", args: {} }
                : directive.command === "/poll" && tools.some((t) => t.name === "room_create_poll")
                  ? {
                      name: "room_create_poll",
                      args: {
                        question: effectivePrompt || "Согласны с предложением?",
                        options: ["Да", "Нет", "Нужно обсудить"],
                      },
                    }
                  : null
      : null;

  if (forcedToolCall) {
    const t0 = Date.now();
    const meta = getToolProgressMeta(forcedToolCall.name, "running");
    const runningStep: AiMessageStepDTO = {
      provider: meta.provider,
      toolName: forcedToolCall.name,
      label: meta.label,
      status: "running",
    };
    steps.push(runningStep);
    progress.emit({ stage: "tool", label: meta.label, steps: [...steps] });
    const res = await executeAgentTool(forcedToolCall.name, forcedToolCall.args, cfg, toolCtx);
    const doneMeta = getToolProgressMeta(forcedToolCall.name, res.ok ? "done" : "error");
    runningStep.status = res.ok ? "ok" : "error";
    runningStep.label = doneMeta.label;
    runningStep.summary = res.summary;
    runningStep.url = res.url ?? null;
    runningStep.durationMs = Date.now() - t0;
    lastToolSummary = res.summary || "";
    collectSourcesFromToolResult(forcedToolCall.name, res, sources);
    progress.emit({ stage: "writing", label: "Оформляю результат...", steps: [...steps] });
  }

  let usedHeuristicRich = false;
  let heuristicThinking: string | null = null;
  let heuristicFollowUps: string[] = [];
  let llmMessages: LlmMessage[] = [];

  if (cfg.llmProvider === "local_heuristic") {
    usedHeuristicRich = true;
    providerUsed = "local_heuristic";
    modelUsed = "plushkin-grok-v3";
    const built = buildHeuristicRichAnswer({
      payload,
      mode,
      command: directive.command,
      cleanedPrompt: effectivePrompt,
      activeMeeting,
      toolSummary: lastToolSummary,
    });
    rawAnswer = built.content;
    heuristicThinking = built.thinking;
    heuristicFollowUps = built.followUps;
  } else {
    llmMessages = [
      { role: "system", content: systemPrompt },
      ...historyTurns,
      {
        role: "user",
        content: finalUserText,
        ...(imageUrls.length > 0 ? { imageUrls } : {}),
      },
    ];
    const maxSteps = mode === "deep_search" ? 5 : 4;
    for (let stepIdx = 0; stepIdx <= maxSteps; stepIdx += 1) {
      if (controller.signal.aborted) return { ok: true };
      const isLast = stepIdx === maxSteps;
      let streamedText = "";
      let lastStreamEmit = 0;
      const comp = await runLlmCompletion({
        config: cfg,
        messages: llmMessages,
        ...(isLast ? (webIngested ? { tools: [] } : {}) : { tools: webIngested ? [] : tools }),
        maxTokens: mode === "fast" ? 4096 : 8192,
        timeoutMs: mode === "fast" ? 55_000 : 95_000,
        abortSignal: controller.signal,
        preferFastModel: mode === "fast",
        speakerTier: tier,
        usageContext: {
          operation: "chat_mention",
          callSessionId: activeMeeting?.sessionId ?? null,
          conversationId: payload.conversationId,
        },
        onRawDelta: (delta) => {
          if (controller.signal.aborted) return;
          streamedText += delta;
          const now = Date.now();
          if (now - lastStreamEmit >= 160) {
            lastStreamEmit = now;
            const liveThinkMatch = /<thinking>([\s\S]*?)(?:<\/thinking>|$)/i.exec(streamedText);
            const liveThinking = liveThinkMatch?.[1]?.trim().slice(0, 1800) ?? null;
            const cleanedPreview = streamedText
              .replace(/<thinking>[\s\S]*?(?:<\/thinking>|$)/gi, "")
              .replace(/<followups>[\s\S]*$/gi, "")
              .trim();
            if (cleanedPreview || liveThinking) {
              progress.emit({
                stage: cleanedPreview ? "writing" : "thinking",
                label: cleanedPreview ? "Плюшкин пишет ответ..." : "Плюшкин рассуждает...",
                thinking: liveThinking,
                steps: steps.length ? [...steps] : undefined,
                partialContent: cleanedPreview ? cleanedPreview.slice(0, 6000) : null,
              });
            }
          }
        },
      });
      if (controller.signal.aborted) return { ok: true };
      modelUsed = comp.modelUsed;
      providerUsed = comp.providerUsed;
      if (isLast || comp.toolCalls.length === 0) {
        rawAnswer = comp.content;
        break;
      }
      llmMessages.push({
        role: "assistant",
        content: stripThinkingTags(comp.content),
        toolCalls: comp.toolCalls,
      });
      for (const tc of comp.toolCalls) {
        const t0 = Date.now();
        const runMeta = getToolProgressMeta(tc.name, "running");
        const stepEntry: AiMessageStepDTO = {
          provider: runMeta.provider,
          toolName: tc.name,
          label: runMeta.label,
          status: "running",
        };
        steps.push(stepEntry);
        progress.emit({ stage: "tool", label: runMeta.label, steps: [...steps] });
        const res = webIngested
          ? { ok: false, summary: BLOCKED_AFTER_WEB, error: BLOCKED_AFTER_WEB }
          : await executeAgentTool(tc.name, tc.arguments, cfg, toolCtx);
        if (!webIngested && WEB_INGESTION_TOOLS.has(tc.name)) webIngested = true;
        const doneMeta = getToolProgressMeta(tc.name, res.ok ? "done" : "error");
        stepEntry.status = res.ok ? "ok" : "error";
        stepEntry.label = doneMeta.label;
        stepEntry.summary = res.summary;
        stepEntry.url = res.url ?? null;
        stepEntry.durationMs = Date.now() - t0;
        collectSourcesFromToolResult(tc.name, res, sources);
        llmMessages.push({ role: "tool", toolCallId: tc.id, content: JSON.stringify(res) });
      }
      progress.emit({
        stage: "writing",
        label: "Синтезирую ответ по собранным данным...",
        steps: [...steps],
      });
    }
  }

  let parsed = usedHeuristicRich
    ? { content: rawAnswer, thinking: heuristicThinking, followUps: heuristicFollowUps }
    : parseStructuredAiOutput(rawAnswer);

  if (!parsed.content.trim()) {
    const recovered = await recoverEmptyChatAnswer({
      config: cfg,
      messages: llmMessages,
      steps,
      initialThinking: parsed.thinking,
      modelUsed,
      providerUsed,
      speakerTier: tier,
      abortSignal: controller.signal,
      usageContext: {
        operation: "chat_mention",
        callSessionId: activeMeeting?.sessionId ?? null,
        conversationId: payload.conversationId,
      },
    });
    if (controller.signal.aborted) return { ok: true };
    parsed = {
      content: recovered.content,
      thinking: recovered.thinking,
      followUps: recovered.followUps.length > 0 ? recovered.followUps : parsed.followUps,
    };
    modelUsed = recovered.modelUsed;
    providerUsed = recovered.providerUsed;
  }

  const finalContent = parsed.content.trim().slice(0, 15_800);
  const followUps =
    parsed.followUps.length > 0
      ? parsed.followUps
      : defaultFollowUpsFor(directive.command, mode, Boolean(activeMeeting));

  const elapsedMs = Date.now() - startedMs;
  const aiMeta: AiMessageMetaDTO = {
    mode,
    thinking: parsed.thinking,
    ...(steps.length > 0 ? { steps } : {}),
    ...(sources.length > 0 ? { sources } : {}),
    followUps,
    ...(elapsedMs >= 100 ? { latencyMs: elapsedMs } : {}),
    modelUsed,
    providerUsed,
    promptText: rawPrompt.slice(0, 1500),
    promptMessageId: payload.messageId,
    command: directive.command,
  };

  if (controller.signal.aborted) return { ok: true };
  if (usedHeuristicRich && heuristicThinking) {
    progress.emit({
      stage: "thinking",
      label: "Плюшкин структурирует ответ...",
      thinking: heuristicThinking.slice(0, 1800),
      steps: steps.length ? [...steps] : undefined,
    });
  }

  const res = await connectorFetch(`${payload.api.baseUrl}/chat-mention/reply`, {
    method: "POST",
    bearerToken: payload.api.bearerToken,
    timeoutMs: 12_000,
    body: {
      conversationId: payload.conversationId,
      content: finalContent,
      replyToId: payload.isDirectBotChat ? null : payload.messageId,
      replaceMessageId: payload.replaceMessageId ?? null,
      type: "text",
      senderName: cfg.agentName,
      aiMeta,
      requestId,
    },
  });
  return { ok: res.ok };
}
