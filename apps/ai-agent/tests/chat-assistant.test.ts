import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import type { AgentChatMentionWebhook } from "@lsm/shared/agent";
import { buildDefaultAiRuntimeConfig } from "@lsm/shared/agent";
import { handleEnhancedChatMention } from "../src/chat-assistant.js";
import { buildHeuristicRichAnswer } from "../src/chat-heuristics.js";
import { handlePrivateMeetingAsk } from "../src/chat-private.js";
import {
  toAnthropicUserContent,
  toGeminiUserParts,
  toOpenAiUserContent,
} from "../src/llm/multimodal.js";
import { readAnthropicSse, readGeminiSse, readOpenAiSse } from "../src/llm/streaming.js";
import { runAgentTurnWithTools } from "../src/session-manager.js";
import { buildCombinedMeetingTranscript } from "../src/stt/postprocess.js";

function makePayload(
  overrides: Partial<AgentChatMentionWebhook> & { apiBaseUrl?: string } = {},
): AgentChatMentionWebhook {
  const { apiBaseUrl, ...rest } = overrides;
  return {
    event: "chat.mention",
    timestamp: new Date().toISOString(),
    conversationId: "conv-1",
    conversationType: "dm",
    conversationTitle: "Плюшкин",
    messageId: "msg-1",
    rawContent: "/help",
    prompt: "/help",
    mode: "fast",
    isDirectBotChat: true,
    requester: {
      userId: "user-1",
      displayName: "Роман",
      role: "employee",
      tier: "internal",
    },
    api: {
      baseUrl: apiBaseUrl ?? "http://127.0.0.1:4000",
      bearerToken: "test-token",
    },
    recentMessages: [],
    ...rest,
  };
}

test("buildHeuristicRichAnswer generates structured Markdown for slash commands and refinements", () => {
  const help = buildHeuristicRichAnswer({
    payload: makePayload({ prompt: "/help", rawContent: "/help" }),
    mode: "fast",
    command: "/help",
    cleanedPrompt: "",
  });
  assert.ok(help.content.includes("| Команда |"));
  assert.ok(help.followUps.length >= 2);

  const compare = buildHeuristicRichAnswer({
    payload: makePayload({
      prompt: "/compare LiveKit SFU vs Mediasoup для корпоративных ВКС на 200 участников",
      mode: "thinking",
    }),
    mode: "thinking",
    command: "/compare",
    cleanedPrompt: "LiveKit SFU vs Mediasoup для корпоративных ВКС на 200 участников",
  });
  assert.ok(compare.content.includes("| Критерий | LiveKit SFU | Mediasoup |"));
  assert.ok(compare.content.includes("для корпоративных ВКС на 200 участников"));
  assert.ok(!compare.content.includes("на 200 у |"));
  assert.ok((compare.thinking ?? "").length > 10);
  assert.ok(compare.followUps.length >= 2);

  const tasks = buildHeuristicRichAnswer({
    payload: makePayload({
      conversationType: "group",
      prompt: "/tasks",
      recentMessages: [
        {
          id: "m-a",
          senderName: "Иван",
          senderRole: "employee",
          type: "text",
          content: "Нужно обновить Docker-образ к пятнице",
          createdAt: new Date().toISOString(),
        },
        {
          id: "m-b",
          senderName: "Ольга",
          senderRole: "employee",
          type: "text",
          content: "Важно проверить TURN на 443 порту",
          createdAt: new Date().toISOString(),
        },
      ],
    }),
    mode: "fast",
    command: "/tasks",
    cleanedPrompt: "",
  });
  assert.ok(tasks.content.includes("- [ ]"));
  assert.ok(tasks.content.includes("Иван"));

  const code = buildHeuristicRichAnswer({
    payload: makePayload({ prompt: "/code асинхронный retry на Python" }),
    mode: "fast",
    command: "/code",
    cleanedPrompt: "асинхронный retry на Python",
  });
  assert.ok(code.content.includes("```python"));

  const sqlCode = buildHeuristicRichAnswer({
    payload: makePayload({ prompt: "/code SQL запрос последних сообщений" }),
    mode: "fast",
    command: "/code",
    cleanedPrompt: "SQL запрос последних сообщений",
  });
  assert.ok(sqlCode.content.includes("```sql"));

  const refinedTable = buildHeuristicRichAnswer({
    payload: makePayload({ prompt: "Оформи ответ в виде наглядной Markdown-таблицы" }),
    mode: "thinking",
    command: null,
    cleanedPrompt: "Оформи ответ в виде наглядной Markdown-таблицы",
  });
  assert.ok(refinedTable.content.includes("|"));
});

test("handleEnhancedChatMention emits progress stages and persists rich aiMeta via API callbacks", async () => {
  const progressEvents: Array<Record<string, unknown>> = [];
  let replyPayload: Record<string, unknown> | null = null;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      if (req.url === "/api/v1/connector/chat-mention/progress") {
        progressEvents.push(parsed);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/api/v1/connector/chat-mention/reply") {
        replyPayload = parsed;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const result = await handleEnhancedChatMention({
      payload: makePayload({
        apiBaseUrl: `${baseUrl}/api/v1/connector`,
        rawContent: "/help",
        prompt: "/help",
        mode: "fast",
      }),
      buildContextPrompts: () => [],
      getToolProgressMeta: (toolName) => ({ provider: "comms", label: toolName }),
    });

    assert.equal(result.ok, true);
    assert.ok(progressEvents.length >= 1);
    assert.equal(progressEvents[0]?.stage, "thinking");
    assert.equal(typeof progressEvents[0]?.seq, "number");

    assert.ok(replyPayload !== null);
    const body = replyPayload as { content?: string; aiMeta?: Record<string, unknown> };
    assert.ok(body.content?.includes("## Возможности Плюшкина"));
    assert.ok(body.aiMeta);
    assert.equal(body.aiMeta.mode, "fast");
    assert.equal(body.aiMeta.command, "/help");
    assert.ok(Array.isArray(body.aiMeta.followUps) && body.aiMeta.followUps.length >= 2);
    assert.ok(
      body.aiMeta.latencyMs === undefined ||
        (typeof body.aiMeta.latencyMs === "number" && body.aiMeta.latencyMs >= 100),
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("heuristics clean transcript suffix, handle multi-intent compare, and private meeting ask works", async () => {
  const cleanedSummary = buildHeuristicRichAnswer({
    payload: makePayload({
      conversationType: "meeting",
      prompt: "/summary",
      recentMessages: [
        {
          id: "t-1",
          senderName: "Александр (транскрипт)",
          senderRole: "employee",
          type: "text",
          content: "Нужно подготовить тестовый стенд к четвергу",
          createdAt: new Date().toISOString(),
        },
      ],
    }),
    mode: "fast",
    command: "/summary",
    cleanedPrompt: "",
  });
  assert.ok(cleanedSummary.content.includes("Александр"));
  assert.ok(!cleanedSummary.content.includes("(транскрипт)"));

  const multiIntent = buildHeuristicRichAnswer({
    payload: makePayload({
      prompt: "/compare LiveKit vs Mediasoup и выдели задачи для пилота",
      mode: "thinking",
    }),
    mode: "thinking",
    command: "/compare",
    cleanedPrompt: "LiveKit vs Mediasoup и выдели задачи для пилота",
  });
  assert.ok(multiIntent.content.includes("| Критерий |"));
  assert.ok(multiIntent.content.includes("- [ ]"));

  const priv = await handlePrivateMeetingAsk({
    meetingTitle: "Планирование Q3",
    conversationId: "conv-meeting-1",
    requesterName: "Роман",
    prompt: "/summary",
    mode: "fast",
    recentMessages: [
      {
        id: "t-2",
        senderName: "Елена (транскрипт)",
        senderRole: "employee",
        type: "text",
        content: "Решили мигрировать TURN на порт 443",
        createdAt: new Date().toISOString(),
      },
    ],
  });
  assert.ok(priv.answer.includes("Елена"));
  assert.ok(!priv.answer.includes("(транскрипт)"));
  assert.equal(priv.aiMeta.mode, "fast");

  const imgUrl = "data:image/png;base64,iVBORw0KGgo=";
  const oai = toOpenAiUserContent("Разбери скриншот", [imgUrl]) as Array<Record<string, unknown>>;
  assert.equal(oai.length, 2);
  assert.equal(oai[1]?.type, "image_url");
  const anth = toAnthropicUserContent("Разбери скриншот", [imgUrl]) as Array<
    Record<string, unknown>
  >;
  assert.equal(anth[0]?.type, "image");
  const gem = toGeminiUserParts("Разбери скриншот", [imgUrl]) as Array<Record<string, unknown>>;
  assert.ok("inlineData" in (gem[0] ?? {}));

  const anthStream = new Response(
    [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Привет, "}}',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Плюшкин!"}}',
      'data: {"type":"message_delta","usage":{"output_tokens":4}}',
      "",
    ].join("\n"),
    { headers: { "content-type": "text/event-stream" } },
  );
  const anthDeltas: string[] = [];
  const anthRes = await readAnthropicSse(anthStream, (d) => anthDeltas.push(d));
  assert.equal(anthRes.content, "Привет, Плюшкин!");
  assert.deepEqual(anthDeltas, ["Привет, ", "Плюшкин!"]);

  const gemStream = new Response(
    [
      'data: {"candidates":[{"content":{"parts":[{"text":"Итоги "}]}}]}',
      'data: {"candidates":[{"content":{"parts":[{"text":"встречи"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":3}}',
      "",
    ].join("\n"),
    { headers: { "content-type": "text/event-stream" } },
  );
  const gemDeltas: string[] = [];
  const gemRes = await readGeminiSse(gemStream, (d) => gemDeltas.push(d));
  assert.equal(gemRes.content, "Итоги встречи");
  assert.deepEqual(gemDeltas, ["Итоги ", "встречи"]);

  // Native reasoning token streams (OpenAI/DeepSeek/Grok, Anthropic thinking_delta, Gemini thought)
  const oaiReasonStream = new Response(
    [
      'data: {"choices":[{"delta":{"reasoning_content":"Шаг 1. "}}]}',
      'data: {"choices":[{"delta":{"content":"Ответ."}}]}',
      "data: [DONE]",
      "",
    ].join("\n"),
    { headers: { "content-type": "text/event-stream" } },
  );
  const oaiReasonRes = await readOpenAiSse(oaiReasonStream);
  assert.equal(oaiReasonRes.content, "<thinking>Шаг 1. </thinking>\nОтвет.");

  const anthThinkStream = new Response(
    [
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Думаю..."}}',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Готово"}}',
      "",
    ].join("\n"),
    { headers: { "content-type": "text/event-stream" } },
  );
  const anthThinkRes = await readAnthropicSse(anthThinkStream);
  assert.equal(anthThinkRes.content, "<thinking>Думаю...</thinking>\nГотово");

  const gemThinkStream = new Response(
    [
      'data: {"candidates":[{"content":{"parts":[{"text":"Анализ","thought":true}]}}]}',
      'data: {"candidates":[{"content":{"parts":[{"text":"Итог"}]}}]}',
      "",
    ].join("\n"),
    { headers: { "content-type": "text/event-stream" } },
  );
  const gemThinkRes = await readGeminiSse(gemThinkStream);
  assert.equal(gemThinkRes.content, "<thinking>Анализ</thinking>\nИтог");
});

test("SSE readers detect length truncation & trailing lines, and runAgentTurnWithTools auto-retries truncated replies", async () => {
  // Trailing SSE line without final newline + finish_reason=length
  const oaiTrunc = await readOpenAiSse(
    new Response(
      'data: {"choices":[{"delta":{"content":"Искать информац"},"finish_reason":"length"}]}',
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  assert.equal(oaiTrunc.content, "Искать информац");
  assert.equal(oaiTrunc.finishReason, "length");
  assert.equal(oaiTrunc.truncated, true);

  const anthTrunc = await readAnthropicSse(
    new Response(
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Обрез"}}\n' +
        'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":50}}',
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  assert.equal(anthTrunc.content, "Обрез");
  assert.equal(anthTrunc.truncated, true);

  const gemTrunc = await readGeminiSse(
    new Response(
      'data: {"candidates":[{"content":{"parts":[{"text":"Планировщ"}]},"finishReason":"MAX_TOKENS"}]}',
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  assert.equal(gemTrunc.content, "Планировщ");
  assert.equal(gemTrunc.truncated, true);

  const seenMaxTokens: number[] = [];
  let prefetchResetCount = 0;
  const turn = await runAgentTurnWithTools({
    cfg: buildDefaultAiRuntimeConfig(),
    systemPrompt: "Отвечай кратко.",
    userPrompt: "Что ты умеешь?",
    speakerTier: "internal",
    apiBaseUrl: "http://127.0.0.1:4000/api/v1/connector",
    bearerToken: "tok",
    conversationId: "conv-1",
    sessionId: "sess-1",
    onToolCallsDetected: () => {
      prefetchResetCount += 1;
    },
    completeFn: async (inp) => {
      seenMaxTokens.push(inp.maxTokens ?? 0);
      if (seenMaxTokens.length === 1) {
        return {
          content: "Я могу искать информац",
          toolCalls: [],
          providerUsed: "modelproxy",
          modelUsed: "gpt-6.1-terra",
          finishReason: "length",
          truncated: true,
        };
      }
      return {
        content: "Я могу искать информацию, проверять расписание и помогать на встречах.",
        toolCalls: [],
        providerUsed: "modelproxy",
        modelUsed: "gpt-6.1-terra",
        finishReason: "stop",
        truncated: false,
      };
    },
  });
  assert.ok((seenMaxTokens[0] ?? 0) >= 2400);
  assert.ok((seenMaxTokens[1] ?? 0) >= 4800);
  assert.equal(prefetchResetCount, 1);
  assert.equal(
    turn.spokenText,
    "Я могу искать информацию, проверять расписание и помогать на встречах.",
  );

  // Combined post-meeting transcript interleaves participant utterances and AI agent answers chronologically
  const combined = buildCombinedMeetingTranscript({
    clientSegments: [
      {
        id: "u1",
        meetingId: "m1",
        conversationId: "c1",
        speakerId: "user-1",
        speakerIdentity: "user:user-1",
        speakerName: "Роман",
        text: "Плюшкин, что такое Lanit Smart Manufacturing?",
        isFinal: true,
        source: "server_stt",
        language: "ru",
        confidence: 0.95,
        wakeWordDetected: true,
        wakeCommand: "что такое Lanit Smart Manufacturing?",
        startedAt: "2026-12-13T20:36:01.000Z",
        endedAt: "2026-12-13T20:36:04.000Z",
        createdAt: "2026-12-13T20:36:04.000Z",
      },
      {
        id: "u2",
        meetingId: "m1",
        conversationId: "c1",
        speakerId: "user-1",
        speakerIdentity: "user:user-1",
        speakerName: "Роман",
        text: "Спасибо, зафиксируем это.",
        isFinal: true,
        source: "server_stt",
        language: "ru",
        confidence: 0.98,
        wakeWordDetected: false,
        wakeCommand: null,
        startedAt: "2026-12-13T20:36:25.000Z",
        endedAt: "2026-12-13T20:36:27.000Z",
        createdAt: "2026-12-13T20:36:27.000Z",
      },
    ],
    agentMessages: [
      {
        id: "a1",
        senderName: "Плюшкин",
        content: "Это российская цифровая платформа для планирования и управления производством.",
        createdAt: "2026-12-13T20:36:11.000Z",
      },
    ],
  });
  const idxQ = combined.indexOf("Роман: Плюшкин, что такое");
  const idxA = combined.indexOf("Плюшкин (ИИ-ассистент): Это российская цифровая платформа");
  const idxThx = combined.indexOf("Роман: Спасибо, зафиксируем это.");
  assert.ok(idxQ >= 0 && idxA > idxQ && idxThx > idxA);
});
