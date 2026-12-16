import type { SpeakerPrivilegeTier } from "@lsm/shared/agent";
import type { LlmCompletionResult, LlmMessage, LlmToolCall, LlmToolDefinition } from "./router.js";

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
    tool: "comms_get_meeting_results",
    re: /(результат[ыах]?\s+встреч|итог[иах]?\s+(?:последн\w+\s+)?встреч|саммари\s+встреч|что\s+было\s+на\s+встреч)/i,
    run: (c) => heurCall("heur_meet_res", "comms_get_meeting_results", { query: c.slice(0, 120) }),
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

export function runLocalHeuristic(input: {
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
