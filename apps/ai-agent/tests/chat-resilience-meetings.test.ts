import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { type AgentChatMentionWebhook, buildDefaultAiRuntimeConfig } from "@lsm/shared/agent";
import { handleEnhancedChatMention } from "../src/chat-assistant.js";
import {
  buildEmptyAnswerFallback,
  recoverEmptyChatAnswer,
  stripThinkingTags,
} from "../src/chat-recovery.js";
import { invalidatePlushkinConfigCache, setPlushkinConfigSnapshot } from "../src/config-client.js";
import { runLlmCompletion } from "../src/llm/router.js";
import {
  extractOpenAiNonStreamContent,
  readAnthropicSse,
  readGeminiSse,
  readOpenAiSse,
} from "../src/llm/streaming.js";
import { commsGetMeetingResults, commsListMeetings } from "../src/tools/comms.js";
import { getEnabledToolDefinitions } from "../src/tools/registry.js";

test("SSE readers throw on inline upstream error payloads and parse array content parts", async () => {
  const errSse = new Response(
    'data: {"error":{"message":"upstream overloaded","code":503}}\n\ndata: [DONE]\n\n',
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
  await assert.rejects(
    () => readOpenAiSse(errSse),
    /OpenAI SSE error: \[503\] upstream overloaded/,
  );

  const anthErr = new Response('data: {"type":"error","error":{"message":"rate limit"}}\n\n', {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
  await assert.rejects(() => readAnthropicSse(anthErr), /Anthropic SSE error: rate limit/);

  const gemErr = new Response('data: {"error":{"message":"quota exceeded","code":429}}\n\n', {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
  await assert.rejects(() => readGeminiSse(gemErr), /Gemini SSE error: \[429\] quota exceeded/);

  const partsSse = new Response(
    [
      'data: {"choices":[{"delta":{"content":[{"type":"text","text":"Итоги "},{"type":"text","text":"встречи LSM"}]}}]}',
      'data: {"choices":[{"finish_reason":"stop","delta":{}}]}',
      "data: [DONE]",
    ].join("\n\n"),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
  const parsedSse = await readOpenAiSse(partsSse);
  assert.equal(parsedSse.content, "Итоги встречи LSM");

  assert.equal(
    extractOpenAiNonStreamContent({
      content: [{ type: "text", text: "Готовый ответ" }],
      reasoning_content: "Шаг 1",
    }),
    "<thinking>Шаг 1</thinking>\nГотовый ответ",
  );
  assert.equal(
    stripThinkingTags("<thinking>внутренний ход</thinking>\nЧистый текст"),
    "Чистый текст",
  );
});

test("runLlmCompletion falls back to primary model when fast model returns an empty SSE completion", async () => {
  const seenModels: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        model?: string;
        stream?: boolean;
      };
      const model = body.model ?? "";
      seenModels.push(`${model}:${body.stream ? "stream" : "json"}`);
      if (model === "gpt-6-luna") {
        // Simulate fast reasoning model returning HTTP 200 empty stream with no content and no tool_calls
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { content: "Основные итоги встречи по направлению LSM готовы." },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 },
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");

  try {
    const cfg = {
      ...buildDefaultAiRuntimeConfig(),
      llmProvider: "openai_compatible" as const,
      llmBaseUrl: `http://127.0.0.1:${addr.port}`,
      llmApiKey: "test-key",
      llmModel: "gpt-6.1-terra",
      llmFastModel: "gpt-6-luna",
    };

    const res = await runLlmCompletion({
      config: cfg,
      messages: [{ role: "user", content: "Расскажи итоги встречи LSM" }],
      preferFastModel: true,
      onRawDelta: () => {},
    });

    assert.equal(res.modelUsed, "gpt-6.1-terra");
    assert.ok(res.content.includes("Основные итоги встречи по направлению LSM"));
    assert.ok(seenModels.some((m) => m.startsWith("gpt-6-luna:")));
    assert.ok(seenModels.some((m) => m.startsWith("gpt-6.1-terra:")));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("recoverEmptyChatAnswer synthesizes answer via primary model and never falls back to bare Готово!", async () => {
  let receivedNoTools = false;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        tools?: unknown[];
      };
      receivedNoTools = !body.tools || body.tools.length === 0;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content:
                  '## Итоги встречи LSM\n- Согласовали релиз v0.3\n<followups>["Показать задачи", "Открыть транскрипт"]</followups>',
              },
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");

  try {
    const cfg = {
      ...buildDefaultAiRuntimeConfig(),
      llmProvider: "openai_compatible" as const,
      llmBaseUrl: `http://127.0.0.1:${addr.port}`,
      llmApiKey: "test-key",
      llmModel: "gpt-6.1-terra",
      llmFastModel: "gpt-6-luna",
    };

    const recovered = await recoverEmptyChatAnswer({
      config: cfg,
      messages: [{ role: "user", content: "Итоги встречи LSM?" }],
      steps: [
        {
          provider: "comms",
          toolName: "comms_get_meeting_results",
          label: "Итоги встречи получены",
          status: "ok",
          summary: "Встреча «LSM - Еженедельная встреча по направлению» · итоги готовы",
        },
      ],
      initialThinking: "Проверил список встреч",
      modelUsed: "gpt-6-luna",
      providerUsed: "openai_compatible",
      speakerTier: "internal",
    });

    assert.equal(receivedNoTools, true);
    assert.ok(recovered.content.includes("Итоги встречи LSM"));
    assert.equal(recovered.thinking, "Проверил список встреч");
    assert.deepEqual(recovered.followUps, ["Показать задачи", "Открыть транскрипт"]);
    assert.equal(recovered.modelUsed, "gpt-6.1-terra");

    const fallbackWithSteps = buildEmptyAnswerFallback([
      {
        provider: "comms",
        toolName: "comms_list_meetings",
        label: "Список встреч получен",
        status: "ok",
        summary: "Найдено встреч: 3",
      },
    ]);
    assert.ok(fallbackWithSteps.includes("Список встреч получен"));
    assert.ok(!fallbackWithSteps.includes("Готово!"));

    const fallbackPlain = buildEmptyAnswerFallback([]);
    assert.ok(fallbackPlain.includes("Повторить"));
    assert.ok(!fallbackPlain.includes("Готово!"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("commsGetMeetingResults searches meetings with query, loads insights/transcript, and enforces guest RBAC", async () => {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    if (req.url?.startsWith("/comms/meetings?")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          meetings: [
            {
              id: "meet-upcoming",
              title: "LSM - Следующий синк",
              status: "active",
              scheduledAt: "2026-12-20T10:00:00.000Z",
              url: "https://comms.example.local/m/upcoming",
              hasSummary: false,
              hasTranscript: false,
            },
            {
              id: "meet-lsm-last",
              title: "LSM - Еженедельная встреча по направлению",
              status: "ended",
              scheduledAt: "2026-12-15T12:30:00.000Z",
              endedAt: "2026-12-15T13:35:00.000Z",
              url: "https://comms.example.local/m/lsm-weekly",
              hasSummary: true,
              hasTranscript: true,
              transcriptSegmentsCount: 15,
            },
          ],
        }),
      );
      return;
    }
    if (req.url === "/comms/meetings/meet-lsm-last/results") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          meeting: {
            id: "meet-lsm-last",
            title: "LSM - Еженедельная встреча по направлению",
            status: "ended",
            scheduledAt: "2026-12-15T12:30:00.000Z",
            endedAt: "2026-12-15T13:35:00.000Z",
            durationMinutes: 60,
            url: "https://comms.example.local/m/lsm-weekly",
          },
          accessDenied: false,
          participants: [{ displayName: "Роман Новиков", role: "organizer" }],
          insights: {
            summary: "Обсудили дорожную карту LSM.Comms и стабилизацию релизов.",
            decisions: ["Включить автодеплой после проверки активных звонков"],
            actionItems: [{ id: "a1", text: "Доработать чат с Плюшкиным", status: "open" }],
            openQuestions: ["Когда проводим пилот мобильного приложения?"],
            updatedAt: "2026-12-15T13:40:00.000Z",
          },
          totalTranscriptSegments: 15,
          transcript: [
            {
              speakerName: "Роман Новиков",
              text: "Подведём итоги недели по LSM.",
              startedAt: "2026-12-15T12:32:00.000Z",
            },
          ],
          chatMessages: [],
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const guestRes = await commsGetMeetingResults(
      {
        apiBaseUrl: baseUrl,
        bearerToken: "tok",
        conversationId: "conv-1",
        sessionId: "chat-mention:1",
        requesterTier: "external",
      },
      { query: "LSM" },
    );
    assert.equal(guestRes.ok, false);
    assert.equal(requests.length, 0);

    const ctx = {
      apiBaseUrl: baseUrl,
      bearerToken: "tok",
      conversationId: "conv-1",
      sessionId: "chat-mention:2",
      requesterUserId: "u-1",
      requesterTier: "internal" as const,
    };

    const listRes = await commsListMeetings(ctx, { query: "LSM", status: "all" });
    assert.equal(listRes.ok, true);
    if (listRes.ok) {
      assert.equal(listRes.meetings.length, 2);
      assert.ok(listRes.summary.includes("есть итоги"));
    }

    const res = await commsGetMeetingResults(ctx, { query: "нарпавлению LSM" });
    assert.equal(res.ok, true);
    if (res.ok && "insights" in res) {
      assert.equal(res.title, "LSM - Еженедельная встреча по направлению");
      assert.equal(res.url, "https://comms.example.local/m/lsm-weekly");
      assert.equal(res.insights?.decisions.length, 1);
      assert.equal(res.transcript?.length, 1);
      assert.ok(res.summary.includes("итоги готовы"));
    }

    const cfg = buildDefaultAiRuntimeConfig();
    const employeeTools = getEnabledToolDefinitions(cfg, {
      speakerTier: "internal",
      isChatMention: true,
      hasMeetingSession: false,
    });
    assert.ok(employeeTools.some((t) => t.name === "comms_get_meeting_results"));

    const guestTools = getEnabledToolDefinitions(cfg, {
      speakerTier: "external",
      isChatMention: true,
      hasMeetingSession: false,
    });
    assert.equal(
      guestTools.some((t) => t.name === "comms_get_meeting_results"),
      false,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("handleEnhancedChatMention recovers from fast-model empty stream after meeting results tool call", async () => {
  let replyPayload: unknown = null;
  let llmCalls = 0;

  const llmServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        model?: string;
        messages?: Array<{ role: string; content?: string }>;
      };
      llmCalls += 1;
      const hasToolMsg = (body.messages ?? []).some((m) => m.role === "tool");
      if (!hasToolMsg) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(
          [
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"comms_get_meeting_results","arguments":"{\\"query\\":\\"нарпавлению LSM\\"}"}}]}}]}',
            'data: {"choices":[{"finish_reason":"tool_calls","delta":{}}]}',
            "data: [DONE]",
          ].join("\n\n"),
        );
        return;
      }
      if (body.model === "gpt-6-luna") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content:
                  "## Итоги встречи LSM\n\n- Согласовали план релиза.\n- Назначили задачи команде.",
              },
            },
          ],
        }),
      );
    });
  });

  const apiServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      if (req.url?.startsWith("/api/v1/connector/comms/meetings?")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            meetings: [
              {
                id: "meet-lsm-1",
                title: "LSM - Еженедельная встреча по направлению",
                status: "ended",
                scheduledAt: "2026-12-15T12:30:00.000Z",
                endedAt: "2026-12-15T13:35:00.000Z",
                url: "https://comms.example.local/m/lsm-weekly",
                hasSummary: true,
                hasTranscript: true,
                transcriptSegmentsCount: 15,
              },
            ],
          }),
        );
        return;
      }
      if (req.url === "/api/v1/connector/comms/meetings/meet-lsm-1/results") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            meeting: {
              id: "meet-lsm-1",
              title: "LSM - Еженедельная встреча по направлению",
              status: "ended",
              scheduledAt: "2026-12-15T12:30:00.000Z",
              endedAt: "2026-12-15T13:35:00.000Z",
              durationMinutes: 60,
              url: "https://comms.example.local/m/lsm-weekly",
            },
            accessDenied: false,
            participants: [{ displayName: "Роман Новиков", role: "organizer" }],
            insights: {
              summary: "Согласовали план релиза и распределили задачи.",
              decisions: ["Выпустить обновление после проверки тестов"],
              actionItems: [{ id: "a1", text: "Доработать Плюшкина", status: "open" }],
              openQuestions: [],
              updatedAt: "2026-12-15T13:40:00.000Z",
            },
            totalTranscriptSegments: 15,
            transcript: [],
            chatMessages: [],
          }),
        );
        return;
      }
      if (req.url === "/api/v1/connector/chat-mention/progress") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/api/v1/connector/chat-mention/reply") {
        replyPayload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await Promise.all([
    new Promise<void>((resolve) => llmServer.listen(0, "127.0.0.1", () => resolve())),
    new Promise<void>((resolve) => apiServer.listen(0, "127.0.0.1", () => resolve())),
  ]);
  const llmAddr = llmServer.address();
  const apiAddr = apiServer.address();
  assert.ok(llmAddr && typeof llmAddr === "object");
  assert.ok(apiAddr && typeof apiAddr === "object");

  setPlushkinConfigSnapshot(
    buildDefaultAiRuntimeConfig({
      llmProvider: "openai_compatible",
      llmBaseUrl: `http://127.0.0.1:${llmAddr.port}`,
      llmApiKey: "test-key",
      llmModel: "gpt-6.1-terra",
      llmFastModel: "gpt-6-luna",
    }),
  );

  try {
    const payload: AgentChatMentionWebhook = {
      event: "chat.mention",
      timestamp: new Date().toISOString(),
      conversationId: "conv-dm-1",
      conversationType: "dm",
      conversationTitle: "Плюшкин",
      messageId: "msg-lsm-q",
      requestId: "req-lsm-e2e",
      rawContent: "Ты можешь рассказать о последних результатах встречи по нарпавлению LSM?",
      prompt: "Ты можешь рассказать о последних результатах встречи по нарпавлению LSM?",
      mode: "fast",
      isDirectBotChat: true,
      requester: {
        userId: "user-1",
        displayName: "Роман Новиков",
        role: "employee",
        tier: "internal",
      },
      api: {
        baseUrl: `http://127.0.0.1:${apiAddr.port}/api/v1/connector`,
        bearerToken: "test-token",
      },
      recentMessages: [],
    };

    const res = await handleEnhancedChatMention({
      payload,
      buildContextPrompts: () => [],
      getToolProgressMeta: (toolName) => ({ provider: "comms", label: toolName }),
    });

    assert.equal(res.ok, true);
    assert.ok(llmCalls >= 3);
    assert.ok(replyPayload !== null);
    const saved = replyPayload as {
      content?: string;
      aiMeta?: {
        modelUsed?: string;
        steps?: Array<{ toolName: string; status: string }>;
        sources?: Array<{ url: string; title: string }>;
      };
    };
    assert.ok(saved.content?.includes("Итоги встречи LSM"));
    assert.notEqual(saved.content, "Готово!");
    assert.equal(saved.aiMeta?.modelUsed, "gpt-6.1-terra");
    assert.equal(saved.aiMeta?.steps?.[0]?.toolName, "comms_get_meeting_results");
    assert.equal(saved.aiMeta?.steps?.[0]?.status, "ok");
    assert.equal(saved.aiMeta?.sources?.[0]?.url, "https://comms.example.local/m/lsm-weekly");
  } finally {
    invalidatePlushkinConfigCache();
    await Promise.all([
      new Promise<void>((resolve) => llmServer.close(() => resolve())),
      new Promise<void>((resolve) => apiServer.close(() => resolve())),
    ]);
  }
});
