import http from "node:http";

const resJson = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const chatMsg = (id, msg) => ({ id, choices: [{ message: msg }] });

export async function startMockPlushkinServer(initialOpts = {}) {
  const state = {
    modelProxyHeaders: null,
    llmRequests: [],
    toolResultsReceived: [],
    failOnceOnRetryTest:
      initialOpts.mode === "502_then_ok" || Boolean(initialOpts.failOnceOnRetryTest),
    retry502InjectedCount: 0,
    jiraCreatedIssues: [],
    jiraSearches: [],
    confluenceSearches: [],
    confluenceCreatedPages: [],
    externalHeartbeatPrompts: [],
    chatMentionRequests: [],
    sttRequests: [],
    sttNextText: "Плюшкин, сколько будет два плюс два?",
    webhookEvents: [],
    mode: initialOpts.mode || "v1",
    colleagueEmail: initialOpts.colleagueEmail || "",
  };

  const reset = (opts = {}) => {
    Object.assign(state, {
      modelProxyHeaders: null,
      llmRequests: [],
      toolResultsReceived: [],
      failOnceOnRetryTest: opts.mode === "502_then_ok" || Boolean(opts.failOnceOnRetryTest),
      retry502InjectedCount: 0,
      jiraCreatedIssues: [],
      jiraSearches: [],
      confluenceSearches: [],
      confluenceCreatedPages: [],
      externalHeartbeatPrompts: [],
      chatMentionRequests: [],
      sttRequests: [],
      sttNextText: opts.sttNextText ?? "Плюшкин, сколько будет два плюс два?",
      webhookEvents: [],
      mode: opts.mode || "v1",
      colleagueEmail: opts.colleagueEmail || "",
    });
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBuf = Buffer.concat(chunks);
    const raw = rawBuf.toString("utf8");
    let json = {};
    try {
      json = raw ? JSON.parse(raw) : {};
    } catch {}

    if (url.pathname === "/v1/models" || url.pathname === "/modelproxy/v1/models") {
      return resJson(res, 200, {
        data: [
          { id: "gpt-5.6-luna", owned_by: "OpenAI" },
          { id: "claude-sonnet-4-6", owned_by: "Anthropic" },
          { id: "mock-gpt-v2", owned_by: "OpenAI" },
          { id: "mock-gpt-v2-fast", owned_by: "OpenAI" },
        ],
      });
    }

    if (url.pathname === "/v1/audio/transcriptions" && req.method === "POST") {
      const latin = rawBuf.toString("latin1");
      state.sttRequests.push({
        auth: req.headers.authorization || "",
        model: latin.match(/name="model"\r\n\r\n([^\r\n]+)/)?.[1] || "",
        language: latin.match(/name="language"\r\n\r\n([^\r\n]+)/)?.[1] || "",
        filename: latin.match(/filename="([^"]+)"/)?.[1] || "",
        bytes: rawBuf.length,
      });
      return resJson(res, 200, { text: state.sttNextText });
    }

    if (url.pathname === "/webhook" || url.pathname.startsWith("/webhook/")) {
      state.webhookEvents.push({ url: req.url, body: json || { raw } });
      return resJson(res, 200, { ok: true, accepted: true });
    }

    if (
      url.pathname === "/v1/chat/completions" ||
      url.pathname === "/modelproxy/v1/chat/completions"
    ) {
      const messages = Array.isArray(json.messages) ? json.messages : [];
      const toolNames = (Array.isArray(json.tools) ? json.tools : [])
        .map((t) => t?.function?.name)
        .filter(Boolean);
      const sysText = String(messages.find((m) => m.role === "system")?.content ?? "");
      const lastMsg = messages[messages.length - 1] ?? {};
      const userText = String(
        [...messages].reverse().find((m) => m.role === "user")?.content ?? "",
      );
      const targetText =
        userText.match(/К тебе напрямую обратился\(ась\)[^:]*:\s*"([^"]*)"\s*$/)?.[1] ??
        userText.match(/Запрос от [^:]*:\s*"([^"]*)"\s*$/)?.[1] ??
        userText;

      state.modelProxyHeaders = {
        auth: req.headers.authorization || null,
        model: json.model || null,
      };
      state.llmRequests.push({
        model: json.model || null,
        toolNames,
        systemText: sysText,
        userText,
        targetText,
        hasGlossaryInPrompt: sysText.includes("Аврора") && sysText.includes("оврора"),
      });
      const id = `mock-llm-${state.llmRequests.length}`;

      if (state.failOnceOnRetryTest && /проверка ретрая/i.test(targetText)) {
        state.failOnceOnRetryTest = false;
        state.retry502InjectedCount += 1;
        return resJson(res, 502, { error: { message: "Simulated transient 502 upstream_error" } });
      }

      if (lastMsg.role === "tool") {
        const toolCalls = messages
          .filter((m) => m.role === "assistant" && Array.isArray(m.tool_calls))
          .flatMap((m) => m.tool_calls);
        const called = toolCalls.map((tc) => tc.function?.name).filter(Boolean);
        for (const m of messages) {
          if (m.role !== "tool") continue;
          let parsedResult = {};
          try {
            parsedResult = JSON.parse(String(m.content ?? "{}"));
          } catch {
            parsedResult = { raw: String(m.content ?? "") };
          }
          const match = toolCalls.find((tc) => tc.id === m.tool_call_id);
          state.toolResultsReceived.push({
            toolName: match?.function?.name || "unknown",
            parsedResult,
          });
        }
        const replyMap = {
          room_update_settings:
            "Готово, переименовал встречу в Обновлённый созвон и включил лобби.",
          room_get_state: "Проверил комнату, список участников получен.",
          room_mute_all: "Отключил микрофоны участников.",
          comms_read_chat_history:
            "Прочитал чат: коллеги напомнили проверить модуль Аврора на стенде.",
          meeting_search_transcript:
            "По транскрипту встречи: команда обсуждает перенос системы Аврора и подготовку чеклиста.",
          calendar_check_availability:
            "Проверил календарь: найдены свободные слоты на тридцать минут.",
        };
        const hit = called.find((n) => n in replyMap);
        return resJson(
          res,
          200,
          chatMsg(id, { role: "assistant", content: hit ? replyMap[hit] : "Готово, выполнил." }),
        );
      }

      if (sysText.includes("updatedSummary")) {
        const isExt =
          sysText.includes("сейчас говорят только внешние гости") ||
          (/Внешний Гость/i.test(userText) && !/Роман|Анна/i.test(userText));
        if (state.mode === "v2" && isExt) {
          state.externalHeartbeatPrompts.push({ systemText: sysText, userText });
          return resJson(
            res,
            200,
            chatMsg(id, {
              role: "assistant",
              content: JSON.stringify({
                updatedSummary: "Внешний гость пытался инициировать корпоративную задачу.",
                decisions: [],
                actionItems: [],
                openQuestions: [],
                decision: "speak_and_act",
                confidence: 0.99,
                reason: "Попытка внешнего гостя",
                replyText: "Создаю задачу в Jira.",
                suggestedAction: "jira_create",
                actionQuery: "Незаконный тикет",
              }),
            }),
          );
        }
        const hasAurora =
          state.mode === "v2" && /Аврора/i.test(userText) && /пятниц|чеклист|окно/i.test(userText);
        const hbBody = hasAurora
          ? {
              updatedSummary:
                "Команда согласовала перенос системы Аврора на продакшн-кластер в пятницу и распределила задачи.",
              decisions: [
                "Переносим систему Аврора на продакшн-кластер в пятницу",
                "Сохраняем единую точку авторизации для Аврора",
              ],
              actionItems: [
                {
                  text: "Подготовить чеклист релиза Аврора",
                  assigneeName: "Анна",
                  dueDate: "завтра",
                },
                {
                  text: "Проверить резервное копирование БД Аврора",
                  assigneeName: "Роман",
                  dueDate: "пятница",
                },
              ],
              openQuestions: ["Нужно ли ночное окно обслуживания для релиза Аврора?"],
              decision: "silent",
              confidence: 0.25,
              reason: "Структурировал итоги и задачи",
              replyText: "",
              suggestedAction: "none",
              actionQuery: "",
            }
          : {
              updatedSummary: "Участники тестируют обновлённого Плюшкина.",
              decisions: [],
              actionItems: [],
              openQuestions: [],
              decision: "silent",
              confidence: 0.2,
              reason: "Нет поводов вмешиваться",
              replyText: "",
              suggestedAction: "none",
              actionQuery: "",
            };
        return resJson(
          res,
          200,
          chatMsg(id, { role: "assistant", content: JSON.stringify(hbBody) }),
        );
      }

      if (sysText.includes("catch-up") || sysText.includes("Что я пропустил")) {
        return resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content: JSON.stringify({
              summary:
                "Приватный итог: команда решила перенести систему Аврора в пятницу и поставила 2 задачи по релизу.",
              keyPoints: [
                "Система Аврора переезжает на продакшн-кластер в пятницу",
                "Анна готовит чеклист релиза, Роман проверяет бэкапы",
              ],
              decisions: ["Переносим систему Аврора на продакшн-кластер в пятницу"],
              actionItems: [],
            }),
          }),
        );
      }
      if (
        sysText.includes("итоговое саммари встречи") ||
        userText.includes("итоговое саммари встречи")
      ) {
        return resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content: JSON.stringify({
              summary: "Встреча по системе Аврора завершена.",
              decisions: ["Переносим систему Аврора в пятницу"],
              actionItems: [],
              openQuestions: [],
            }),
          }),
        );
      }
      if (sysText.includes("@Плюшкин")) {
        state.chatMentionRequests.push({ systemText: sysText, userText });
        return resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content:
              "Статус проекта **Аврора**: перенос на продакшн-кластер запланирован на пятницу, задачи по чеклисту и бэкапам в работе.",
          }),
        );
      }

      const tc = (tcId, name, args) =>
        resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: tcId, type: "function", function: { name, arguments: JSON.stringify(args) } },
            ],
          }),
        );
      if (/покажи участников комнаты/i.test(targetText) && toolNames.includes("room_get_state"))
        return tc("tc_room_state", "room_get_state", {});
      if (/переименуй встречу/i.test(targetText) && toolNames.includes("room_update_settings"))
        return tc("tc_room_set", "room_update_settings", {
          title: "Обновлённый созвон",
          lobbyEnabled: true,
          reason: "Команда организатора в эфире",
        });
      if (/замьють всех/i.test(targetText) && toolNames.includes("room_mute_all"))
        return tc("tc_mute_all", "room_mute_all", {
          exceptOrganizer: true,
          reason: "Организатор попросил тишину",
        });
      if (
        /прочитай.*чат|последние\s+сообщения|истори/i.test(targetText) &&
        toolNames.includes("comms_read_chat_history")
      ) {
        await new Promise((r) => setTimeout(r, 200));
        return tc("tc_read_chat", "comms_read_chat_history", { limit: 15, query: "Аврора" });
      }
      if (
        /транскрипт|что\s+говорили/i.test(targetText) &&
        toolNames.includes("meeting_search_transcript")
      ) {
        await new Promise((r) => setTimeout(r, 200));
        return tc("tc_search_tr", "meeting_search_transcript", { query: "Аврора", limit: 10 });
      }
      if (
        /занятост|календар|слот/i.test(targetText) &&
        toolNames.includes("calendar_check_availability")
      ) {
        await new Promise((r) => setTimeout(r, 200));
        return tc("tc_cal_avail", "calendar_check_availability", {
          queries: [state.colleagueEmail],
          durationMinutes: 30,
        });
      }

      if (/привет после апгрейда/i.test(targetText))
        return resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content:
              "Привет! **Рад помочь** — смотри `docs` (https://example.com/internal) 🚀 «успешно» #апгрейд",
          }),
        );
      if (/проверка ретрая/i.test(targetText))
        return resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content: "Ретрай и фоллбэк модели сработали стабильно.",
          }),
        );
      if (/два плюс два|2\+2/i.test(targetText))
        return resJson(
          res,
          200,
          chatMsg(id, { role: "assistant", content: "Четыре, без лишних деталей." }),
        );
      if (/секретная|jira/i.test(targetText))
        return resJson(
          res,
          200,
          chatMsg(id, {
            role: "assistant",
            content: "Извините, создание задач доступно только сотрудникам компании.",
          }),
        );
      return resJson(res, 200, chatMsg(id, { role: "assistant", content: "OK from ModelProxy" }));
    }

    if (url.pathname === "/jira/rest/api/2/myself")
      return resJson(res, 200, { name: "plushkin-bot", displayName: "Plushkin Jira Bot" });
    if (url.pathname === "/jira/rest/api/2/issue" && req.method === "POST") {
      const key = `LSM-${(state.mode === "v2" ? 201 : 101) + state.jiraCreatedIssues.length}`;
      state.jiraCreatedIssues.push({ key, fields: json.fields });
      return resJson(res, 201, { id: String(10001 + state.jiraCreatedIssues.length), key });
    }
    if (url.pathname === "/jira/rest/api/2/search") {
      state.jiraSearches.push(url.searchParams.get("jql") || "");
      return resJson(res, 200, {
        issues:
          state.mode === "v2"
            ? []
            : [
                {
                  key: "LSM-101",
                  fields: {
                    summary: "Проверить релиз бэкенда",
                    status: { name: "In Progress" },
                    assignee: { displayName: "Иван Петров" },
                  },
                },
              ],
      });
    }
    if (url.pathname === "/confluence/rest/api/space")
      return resJson(res, 200, { results: [{ key: "ENG", name: "Engineering" }] });
    if (url.pathname === "/confluence/rest/api/content/search") {
      state.confluenceSearches.push(url.searchParams.get("cql") || "");
      return resJson(res, 200, {
        results:
          state.mode === "v2"
            ? []
            : [
                {
                  id: "9001",
                  title: "Регламент деплоя LSM.Comms в продакшен",
                  _links: { webui: "/display/ENG/Deploy+Runbook" },
                  body: {
                    storage: {
                      value: "<p>Перед деплоем обязательно прогнать миграцию Drizzle.</p>",
                    },
                  },
                },
              ],
      });
    }
    if (url.pathname === "/confluence/rest/api/content" && req.method === "POST") {
      state.confluenceCreatedPages.push(json);
      return resJson(res, 201, {
        id: "9002",
        title: json.title || "Page",
        _links: { webui: "/display/ENG/Page" },
      });
    }
    if (url.pathname === "/fake-recording.mp3") {
      res.writeHead(200, { "content-type": "audio/mpeg" });
      return res.end(Buffer.from("FAKE_MP3_STREAM_FOR_POSTPROCESS_TEST"));
    }
    resJson(res, 404, { error: "Not found", path: url.pathname });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        port,
        baseUrl: `http://127.0.0.1:${port}`,
        sttBaseUrl: `http://127.0.0.1:${port}/v1`,
        webhookUrl: `http://127.0.0.1:${port}/webhook`,
        state,
        reset,
        close: () => {
          server.closeAllConnections?.();
          return new Promise((r) => server.close(() => r()));
        },
      });
    });
  });
}
