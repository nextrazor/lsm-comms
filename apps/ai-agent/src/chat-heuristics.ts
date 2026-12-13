import {
  type AgentChatMentionWebhook,
  generateProceduralSvgArt,
  PLUSHKIN_SLASH_COMMANDS,
  type PlushkinResponseMode,
} from "@lsm/shared/agent";
import type { ActiveMeetingChatContext } from "./chat-assistant.js";
import {
  buildDomainCompareMarkdown,
  buildLanguageAwareCodeSnippet,
  trimWordSafe,
} from "./chat-compare.js";

export function defaultFollowUpsFor(
  command: string | null,
  mode: PlushkinResponseMode,
  isMeeting: boolean,
): string[] {
  if (command === "/summary" || isMeeting) {
    return [
      "Выдели конкретные задачи и сроки (/tasks)",
      "Какие риски и открытые вопросы остались?",
      "Оформи итоги в виде таблицы",
    ];
  }
  if (command === "/tasks") {
    return [
      "Сгруппируй задачи по приоритету",
      "Сделай короткую выжимку для руководства",
      "Создай опрос по срокам (/poll)",
    ];
  }
  if (command === "/compare") {
    return [
      "Дай финальную рекомендацию с планом внедрения",
      "Оцени риски каждого варианта",
      "Сократи до 3 главных выводов",
    ];
  }
  if (command === "/code") {
    return [
      "Добавь unit-тесты для этого кода",
      "Разбери крайние случаи и обработку ошибок",
      "Оптимизируй производительность решения",
    ];
  }
  if (mode === "deep_search") {
    return [
      "Сравни ключевые факты в таблице",
      "Сократи до 3 главных тезисов",
      "Что стоит проверить дополнительно?",
    ];
  }
  return ["Раскрой подробнее с примерами", "Оформи в виде таблицы", "Преврати в чек-лист задач"];
}

function buildHelpMarkdown(): string {
  const rows = PLUSHKIN_SLASH_COMMANDS.map(
    (c) => `| \`${c.command}\` | ${c.label} | ${c.description} |`,
  ).join("\n");
  return [
    "## Возможности Плюшкина",
    "",
    "Я работаю как **личный ИИ-ассистент** в этом чате и как **участник встреч / групповых чатов** по `@Плюшкин`.",
    "",
    "### Режимы ответа",
    "- **Быстрый** (`/fast`) — мгновенный лаконичный ответ по делу.",
    "- **Думать** (`/think`) — глубокий пошаговый разбор с блоком «Ход рассуждений».",
    "- **DeepSearch** (`/search`) — поиск по вебу, Jira, Confluence и истории чата с цитатами `[1]`.",
    "",
    "### Основные команды",
    "| Команда | Назначение | Что делает |",
    "| --- | --- | --- |",
    rows,
    "",
    "> **Совет:** В личном чате со мной можно писать напрямую без `@Плюшкин`, а под любым ответом нажать **Повторить**, **Короче**, **В таблицу** или выбрать готовое продолжение.",
  ].join("\n");
}

export function buildHeuristicRichAnswer(input: {
  payload: AgentChatMentionWebhook;
  mode: PlushkinResponseMode;
  command: string | null;
  cleanedPrompt: string;
  activeMeeting?: ActiveMeetingChatContext;
  toolSummary?: string;
}): { content: string; thinking: string | null; followUps: string[] } {
  const { payload, mode, command, cleanedPrompt, activeMeeting, toolSummary } = input;
  const lower = cleanedPrompt.toLowerCase();
  const recentHuman = (payload.recentMessages ?? []).filter(
    (m) => m.senderRole !== "ai_agent" && m.type === "text" && m.id !== payload.messageId,
  );
  const isMeeting = Boolean(activeMeeting || payload.conversationType === "meeting");

  if (command === "/remember") {
    const fact = cleanedPrompt.trim();
    const notes = payload.memoryNotes ?? [];
    return {
      content: fact
        ? [
            "## Запомнил в долговременной памяти",
            "",
            `> **Сохранено:** ${fact}`,
            "",
            `Теперь я буду учитывать этот факт во всех ваших диалогах и встречах (всего в памяти: **${notes.length || 1}/15**). Управлять фактами можно в меню **Стиль → Память Плюшкина**.`,
          ].join("\n")
        : "Укажите факт после команды, например: `/remember Наш стек — TypeScript, Fastify и LiveKit SFU`.",
      thinking: null,
      followUps: [
        "Покажи, что ты помнишь о моём проекте",
        "/remember Сделай акцент на on-premise и FOSS",
        "/help",
      ],
    };
  }

  if (command === "/imagine") {
    const subject = cleanedPrompt.trim() || "Архитектура ИИ-ассистента Плюшкин";
    const svg = generateProceduralSvgArt(subject, "dark");
    return {
      content: [
        `## Визуальная концепция: ${trimWordSafe(subject, 64)}`,
        "",
        `\`\`\`svg\n${svg}\n\`\`\``,
        "",
        "> Векторный превью готов: нажмите **Код / Превью**, разверните на весь экран или скачайте `.svg`.",
      ].join("\n"),
      thinking:
        mode !== "fast"
          ? "Подобрал цветовую палитру и композицию по описанию, сгенерировал векторную SVG-иллюстрацию с безопасным sandbox-превью."
          : null,
      followUps: [
        "Сделай минималистичную схему этой идеи в Mermaid",
        "Опиши концепцию в 3 тезисах для презентации",
        `/imagine ${trimWordSafe(subject, 36)} — светлая инфографика`,
      ],
    };
  }

  if (command === "/help" || /что\s+(ты\s+)?умеешь|список\s+команд|помощь/i.test(lower)) {
    return {
      content: buildHelpMarkdown(),
      thinking:
        mode !== "fast"
          ? "Пользователь запросил обзор возможностей. Сформировал структурированную таблицу всех slash-команд и режимов работы."
          : null,
      followUps: [
        "/compare LiveKit vs Mediasoup",
        "/summary",
        "/code TypeScript debounce с отменой",
      ],
    };
  }

  const cleanSpeaker = (name: string) => name.replace(/\s*\(транскрипт\)$/, "").trim();

  if (
    command === "/summary" ||
    /(итог|саммари|резюме|кратко\s+о\s+ч[её]м|что\s+обсуждали)/i.test(lower)
  ) {
    const srcLines = [
      ...(activeMeeting?.transcriptBuffer
        .slice(-12)
        .map((u) => `**${cleanSpeaker(u.speakerName)}:** ${u.text}`) ?? []),
      ...recentHuman.slice(-10).map((m) => `**${cleanSpeaker(m.senderName)}:** ${m.content}`),
    ];
    const decisions = srcLines.filter((l) =>
      /(решил|договорил|согласовал|утвердил|выкатыва|релиз)/i.test(l),
    );
    const tasks = srcLines.filter((l) =>
      /(нужно|надо|провер|подготов|задач|сдела|напиш|созда)/i.test(l),
    );
    const content = [
      `## Резюме: ${payload.conversationTitle}`,
      "",
      activeMeeting?.rollingSummary
        ? `> ${activeMeeting.rollingSummary}`
        : `Проанализировано **${srcLines.length}** последних реплик и сообщений контекста.`,
      "",
      "### Ключевые тезисы",
      ...(srcLines.length > 0
        ? srcLines.slice(-5).map((l) => `- ${l.slice(0, 200)}`)
        : ["- В текущем окне контекста пока мало сообщений — напишите детали, и я соберу сводку."]),
      ...(decisions.length > 0
        ? ["", "### Принятые решения", ...decisions.slice(0, 4).map((d) => `- ${d.slice(0, 180)}`)]
        : []),
      ...(tasks.length > 0
        ? ["", "### Выявленные задачи", ...tasks.slice(0, 5).map((t) => `- [ ] ${t.slice(0, 180)}`)]
        : []),
    ].join("\n");
    return {
      content,
      thinking:
        mode !== "fast"
          ? `Проанализировал ${srcLines.length} сообщений/реплик, выделил ${decisions.length} решений и ${tasks.length} потенциальных задач.`
          : null,
      followUps: defaultFollowUpsFor("/summary", mode, isMeeting),
    };
  }

  if (
    command === "/tasks" ||
    /(какие\s+задачи|список\s+задач|экшен|action\s*items|чек-?лист)/i.test(lower)
  ) {
    const pool = [
      ...(activeMeeting?.transcriptBuffer.slice(-15).map((u) => ({
        who: cleanSpeaker(u.speakerName),
        text: u.text,
      })) ?? []),
      ...recentHuman.slice(-12).map((m) => ({ who: cleanSpeaker(m.senderName), text: m.content })),
    ];
    const items = pool.filter((x) =>
      /(нужно|надо|провер|подготов|задач|сдела|напиш|созда|релиз|sla|квот|откат)/i.test(x.text),
    );
    const rows = (items.length > 0 ? items : pool.slice(-4)).slice(0, 6);
    const content = [
      "## План задач и ответственных",
      "",
      ...(rows.length > 0
        ? [
            "| Статус | Задача | Инициатор | Приоритет |",
            "| :---: | --- | --- | :---: |",
            ...rows.map(
              (r, i) =>
                `| [ ] | ${r.text.replace(/\|/g, "/").slice(0, 120)} | ${r.who} | ${i === 0 ? "Высокий" : "Средний"} |`,
            ),
            "",
            "### Чек-лист контроля",
            ...rows.map((r) => `- [ ] **${r.who}:** ${r.text.slice(0, 160)}`),
          ]
        : [
            "- [ ] Уточнить состав задач и ответственных в текущем треде.",
            "- [ ] Зафиксировать сроки выполнения и критерии готовности.",
          ]),
    ].join("\n");
    return {
      content,
      thinking:
        mode !== "fast"
          ? `Извлёк ${rows.length} пунктов действий из контекста, расставил приоритеты и сгруппировал в таблицу + чек-лист.`
          : null,
      followUps: defaultFollowUpsFor("/tasks", mode, isMeeting),
    };
  }

  if (payload.attachments && payload.attachments.length > 0 && !command) {
    const attLines = payload.attachments.map((a) => {
      const kb = Math.max(1, Math.round(a.sizeBytes / 1024));
      const kindLabel =
        a.kind === "image"
          ? "Изображение"
          : a.kind === "audio"
            ? "Аудио / голосовое"
            : a.kind === "text"
              ? "Текстовый документ"
              : "Файл";
      return `| \`${a.fileName}\` | ${kindLabel} | ${kb} КБ |`;
    });
    const textPreviews = payload.attachments
      .filter((a) => a.textExcerpt)
      .map((a) => {
        const lines = a.textExcerpt!.split("\n").length;
        const snippet = a.textExcerpt!.slice(0, 320).replace(/\n+/g, " ");
        return `- **${a.fileName}** (${lines} строк): ${snippet}${a.textExcerpt!.length > 320 ? "…" : ""}`;
      });
    return {
      content: [
        "## Анализ вложений",
        "",
        "| Файл | Тип | Размер |",
        "| --- | --- | ---: |",
        ...attLines,
        "",
        ...(textPreviews.length > 0
          ? ["### Извлечённое содержимое", ...textPreviews, ""]
          : [
              "> Вложения получены. Подключите vision/STT-провайдер в настройках AI-агента для глубокого распознавания медиа или уточните, что нужно извлечь.",
              "",
            ]),
        "### Что могу сделать дальше",
        "- [ ] Сформировать краткую выжимку по ключевым пунктам документа",
        "- [ ] Превратить содержимое в список задач (`/tasks`) или таблицу (`/compare`)",
      ].join("\n"),
      thinking: `Проверил ${payload.attachments.length} вложение(я): извлёк текстовые фрагменты (${textPreviews.length}) и подготовил структурированный разбор.`,
      followUps: [
        "Сделай короткую выжимку по файлу",
        "Выдели задачи из этого документа (/tasks)",
        "Оформи ключевые данные в таблицу",
      ],
    };
  }

  if (
    command === "/compare" ||
    payload.refinement === "table" ||
    /(сравни|таблиц|vs\b|против|плюсы\s+и\s+минусы)/i.test(lower)
  ) {
    const topic = cleanedPrompt || "Вариант A vs Вариант B";
    const contextTasks = recentHuman
      .slice(-4)
      .map((m) => `- [ ] **${cleanSpeaker(m.senderName)}:** ${m.content.slice(0, 140)}`);
    const cmp = buildDomainCompareMarkdown(topic, contextTasks);
    return {
      content: cmp.content,
      thinking: cmp.thinking,
      followUps: defaultFollowUpsFor("/compare", mode, isMeeting),
    };
  }

  if (
    command === "/code" ||
    /(напиши\s+код|typescript|python|sql|bash|react|функци|утилит|скрипт|пример\s+кода)/i.test(
      lower,
    )
  ) {
    const snippet = buildLanguageAwareCodeSnippet(cleanedPrompt || payload.rawContent);
    const content = [
      `## Решение: ${trimWordSafe(cleanedPrompt || "Утилита с retry и отменой", 72)}`,
      "",
      snippet.intro,
      "",
      `\`\`\`${snippet.lang}`,
      snippet.code,
      "```",
      "",
      "### Что важно проверить",
      ...snippet.checks.map((c) => `- ${c}`),
    ].join("\n");
    return {
      content,
      thinking:
        snippet.lang === "mermaid"
          ? "1. Определил ключевые узлы и связи архитектуры.\n2. Построил направленный граф Mermaid с формулой SLA.\n3. Подготовил автоматический SVG-превью и чек-лист проверки."
          : `1. Определил целевой стек (${snippet.lang.toUpperCase()}) и требования из запроса.\n2. Подготовил типобезопасный, готовый к запуску фрагмент кода.\n3. Добавил практический чек-лист проверки перед деплоем.`,
      followUps:
        snippet.lang === "mermaid"
          ? [
              "Добавь обработку ошибок и ретраи в эту схему",
              "Переведи архитектуру в sequenceDiagram",
              "Опиши SLA и метрики для каждого узла",
            ]
          : defaultFollowUpsFor("/code", mode, isMeeting),
    };
  }

  const contextHint =
    recentHuman.length > 0
      ? `\n\n### Контекст обсуждения\n${recentHuman
          .slice(-3)
          .map((m) => `- **${cleanSpeaker(m.senderName)}:** ${m.content.slice(0, 140)}`)
          .join("\n")}`
      : "";
  const toolBlock = toolSummary ? `\n\n> **Результат инструмента:** ${toolSummary}` : "";

  if (payload.refinement === "shorter") {
    return {
      content: [
        "### Коротко — главное",
        `- **Суть:** ${cleanedPrompt.slice(0, 160)}`,
        "- **Действие:** разбить на 2–3 конкретных шага и закрепить ответственных.",
        "- **Контроль:** проверить результат на коротком чек-листе перед релизом.",
      ].join("\n"),
      thinking: null,
      followUps: [
        "Раскрой подробнее с примерами",
        "Оформи в виде таблицы",
        "Создай задачи (/tasks)",
      ],
    };
  }

  const queryWords = (cleanedPrompt || payload.rawContent)
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/iu)
    .filter((w) => w.length >= 4);
  const matchedContext =
    queryWords.length > 0
      ? recentHuman.filter((m) => {
          const lc = m.content.toLowerCase();
          return queryWords.some((w) => lc.includes(w.slice(0, Math.max(4, w.length - 1))));
        })
      : [];
  if (matchedContext.length > 0) {
    const rest = recentHuman.filter((m) => !matchedContext.includes(m)).slice(-2);
    return {
      content: [
        "### По материалам обсуждения",
        "",
        `По запросу **«${cleanedPrompt || payload.rawContent}»** зафиксировано следующее:`,
        ...matchedContext
          .slice(-4)
          .map((m) => `- **${cleanSpeaker(m.senderName)}:** ${m.content.slice(0, 220)}`),
        ...(rest.length > 0
          ? [
              "",
              "#### Связанный контекст",
              ...rest.map((m) => `- **${cleanSpeaker(m.senderName)}:** ${m.content.slice(0, 160)}`),
            ]
          : []),
        toolBlock,
      ]
        .filter(Boolean)
        .join("\n"),
      thinking:
        mode !== "fast"
          ? `1. Проанализировал ${recentHuman.length} реплик контекста.\n2. Выделил ${matchedContext.length} релевантных фрагмента по ключевым терминам.\n3. Сформировал конспект без лишнего шума.`
          : null,
      followUps: defaultFollowUpsFor(command, mode, isMeeting),
    };
  }

  const modeHeading =
    mode === "deep_search"
      ? "### Результат поиска и анализа"
      : mode === "thinking"
        ? "### Разбор задачи"
        : "### Ответ Плюшкина";

  return {
    content: [
      modeHeading,
      "",
      `Разобрал запрос: **«${cleanedPrompt || payload.rawContent}»**.`,
      toolBlock,
      "",
      "#### Ключевые шаги",
      "1. **Цель и критерии** — зафиксируйте измеримый результат и ограничения по срокам.",
      "2. **Быстрая проверка** — выполните минимальный пилот или сверку по текущим данным.",
      "3. **Фиксация** — перенесите принятые решения в задачи (`/tasks`) или страницу Confluence (`/wiki`).",
      contextHint,
    ]
      .filter(Boolean)
      .join("\n"),
    thinking:
      mode !== "fast"
        ? `1. Определил интент запроса (${command ?? mode}).\n2. Проверил ${recentHuman.length} сообщений контекста.\n3. Структурировал ответ по шагам с возможностью быстрого уточнения.`
        : null,
    followUps: defaultFollowUpsFor(command, mode, isMeeting),
  };
}
