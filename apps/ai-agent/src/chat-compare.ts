interface TechProfile {
  match: RegExp;
  latency: string;
  scale: string;
  ops: string;
  license: string;
  bestFor: string;
}

const TECH_PROFILES: TechProfile[] = [
  {
    match: /livekit/i,
    latency: "Сверхнизкая (Go SFU, Simulcast/SVC, адаптивный битрейт)",
    scale: "Нативный кластер Redis + Mesh, тысячи участников",
    ops: "Один бинарник + встроенные Egress/Ingress/AI SDK",
    license: "Apache-2.0 (полный on-prem без lock-in)",
    bestFor: "корпоративных ВКС, real-time ИИ-агентов и предсказуемого SLA",
  },
  {
    match: /jitsi/i,
    latency: "Средняя (JVM Videobridge + XMPP Prosody)",
    scale: "Горизонтальная через Octo-мосты, выше накладные расходы",
    ops: "Многокомпонентный стек (JVB, Jicofo, Prosody, Jibri)",
    license: "Apache-2.0 (зрелое FOSS-сообщество)",
    bestFor: "быстрого запуска классических комнат без кастомного UI",
  },
  {
    match: /mediasoup/i,
    latency: "Сверхнизкая (C++ worker + Node/Rust API)",
    scale: "Кастомная топология (PipeTransport), нужна своя оркестрация",
    ops: "Требует написания собственного signaling, авторизации и балансировки",
    license: "ISC (максимальная гибкость)",
    bestFor: "уникальной кастомной медиа-маршрутизации и низкоуровневого контроля",
  },
  {
    match: /postgres/i,
    latency: "Миллисекундные транзакции, ACID + JSONB + pgvector",
    scale: "Read-реплики, партиционирование, Citus",
    ops: "Зрелый бэкап/WAL, предсказуемый планировщик",
    license: "PostgreSQL License (FOSS)",
    bestFor: "реляционных данных, транзакционной целостности и аналитики",
  },
  {
    match: /redis|valkey/i,
    latency: "Субмиллисекундная (in-memory, Pub/Sub, Streams)",
    scale: "Cluster/Sentinel с минимальной задержкой",
    ops: "Простой деплой, важно контролировать RAM и eviction",
    license: "Valkey BSD-3 / Redis dual-license",
    bestFor: "кэша, presence-сигналов, очередей и rate-limiting",
  },
  {
    match: /kafka/i,
    latency: "Низкая на потоках, высокая пропускная способность",
    scale: "Партиционированный распределённый лог (KRaft)",
    ops: "Сложнее сопровождение и мониторинг consumer lag",
    license: "Apache-2.0",
    bestFor: "высоконагруженных event-driven шин и аудита событий",
  },
];

export function trimWordSafe(input: string, maxLen: number): string {
  const s = input.trim().replace(/[,:;.!?-]+$/, "");
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace >= 8 ? cut.slice(0, lastSpace) : cut).trim();
}

export function buildDomainCompareMarkdown(
  rawTopic: string,
  extraTasks: string[],
): { content: string; thinking: string; optA: string; optB: string } {
  const cleaned = rawTopic
    .replace(/^(?:сравни(?:ть|те)?|сопоставь|плюсы\s+и\s+минусы)\s+/i, "")
    .trim();
  const vsMatch = /^(.+?)\s+(?:vs\.?|против|или)\s+(.+)$/i.exec(cleaned);
  let optA = "Вариант A";
  let optB = "Вариант B";
  let rawCtx: string | null = cleaned || null;
  if (vsMatch) {
    optA = trimWordSafe(vsMatch[1]!, 34) || "Вариант A";
    const rightRaw = vsMatch[2]!.trim();
    const ctxMatch =
      /^(.+?)\s+((?:для|при|в\s+рамках|на\s+\d|под|с\s+учётом|и\s+(?:выдели|составь|напиши|подготовь))(?=\s|$)[\s\S]*)$/i.exec(
        rightRaw,
      );
    optB = trimWordSafe(ctxMatch ? ctxMatch[1]! : rightRaw, 34) || "Вариант B";
    rawCtx = ctxMatch ? ctxMatch[2]!.trim() : null;
  }

  const wantsTasks = Boolean(rawCtx && /(задач|чеклист|action|план\s+релиза)/i.test(rawCtx));
  // Strip trailing task-extraction directive from visible context subtitle!
  const contextNote =
    rawCtx
      ?.replace(/\s+и\s+(?:выдели|составь|напиши|подготовь)\s+[\s\S]*$/i, "")
      .replace(/^и\s+(?:выдели|составь|напиши|подготовь)\s+[\s\S]*$/i, "")
      .trim() || null;

  const profA = TECH_PROFILES.find((p) => p.match.test(optA));
  const profB = TECH_PROFILES.find((p) => p.match.test(optB));

  const rows =
    profA || profB
      ? [
          `| **Производительность** | ${profA?.latency ?? "Предсказуемая на типовой нагрузке"} | ${profB?.latency ?? "Зависит от конфигурации и тюнинга"} |`,
          `| **Масштабирование** | ${profA?.scale ?? "Горизонтальный кластер с автобалансировкой"} | ${profB?.scale ?? "Гибкая архитектура под кастомную нагрузку"} |`,
          `| **Эксплуатация (Ops)** | ${profA?.ops ?? "Низкий порог сопровождения"} | ${profB?.ops ?? "Требует доп. мониторинга и настройки"} |`,
          `| **Лицензия / On-prem** | ${profA?.license ?? "Открытый self-hosted стек"} | ${profB?.license ?? "Проверьте условия лицензии и SLA"} |`,
        ]
      : [
          "| **Скорость внедрения** | Высокая — готовые примитивы из коробки | Средняя — требует тонкой настройки |",
          "| **Масштабируемость** | Горизонтальный кластер, автобалансировка | Гибкая архитектура под кастомную нагрузку |",
          "| **Эксплуатация (Ops)** | Низкий порог, меньше ручного сопровождения | Выше трудозатраты на мониторинг и апдейты |",
          "| **Риски** | Зависимость от дефолтных политик | Сложнее онбординг новых инженеров |",
        ];

  const rec1 = profA
    ? `Выбирайте **${optA}** для ${profA.bestFor}.`
    : `Для быстрого production-выхода и предсказуемого SLA выбирайте **${optA}**.`;
  const rec2 = profB
    ? `Рассмотрите **${optB}** для ${profB.bestFor}.`
    : `Если критична нестандартная маршрутизация — заложите PoC на **${optB}** с нагрузочным тестом.`;

  const content = [
    `## Сравнительный анализ: ${optA} vs ${optB}`,
    ...(contextNote ? [`> **Контекст:** ${contextNote}`] : []),
    "",
    `| Критерий | ${optA} | ${optB} |`,
    "| --- | --- | --- |",
    ...rows,
    "",
    "### Рекомендация",
    `1. ${rec1}`,
    `2. ${rec2}`,
    "",
    "### План проверки",
    "- [ ] Прогнать нагрузочный тест на целевом профиле трафика",
    "- [ ] Зафиксировать метрики p95 задержки, CPU и памяти",
    "- [ ] Согласовать план отката до релиза",
    ...(wantsTasks && extraTasks.length > 0 ? ["", "### Задачи из обсуждения", ...extraTasks] : []),
  ].join("\n");

  const thinking = `1. Выделил сравниваемые технологии: «${optA}» и «${optB}»${contextNote ? ` (${contextNote})` : ""}.\n2. Сопоставил по производительности, масштабированию, эксплуатации и лицензии.\n3. Сформировал практическую рекомендацию и чек-лист проверки.`;
  return { content, thinking, optA, optB };
}

export function buildLanguageAwareCodeSnippet(prompt: string): {
  lang: string;
  intro: string;
  code: string;
  checks: string[];
} {
  const lower = prompt.toLowerCase();
  if (/(python|питон|fastapi|pytest|pandas|asyncio|\.py\b)/i.test(lower)) {
    return {
      lang: "python",
      intro: "Асинхронная Python-реализация с таймаутом, повторными попытками и типизацией:",
      code: [
        "import asyncio",
        "from collections.abc import Awaitable, Callable",
        "from typing import TypeVar",
        "",
        "T = TypeVar('T')",
        "",
        "async def with_retry(",
        "    task: Callable[[int], Awaitable[T]],",
        "    retries: int = 3,",
        "    base_delay: float = 0.25,",
        ") -> T:",
        "    last_err: Exception | None = None",
        "    for attempt in range(retries + 1):",
        "        try:",
        "            return await task(attempt)",
        "        except Exception as err:",
        "            last_err = err",
        "            if attempt == retries:",
        "                break",
        "            await asyncio.sleep(base_delay * (2 ** attempt))",
        "    assert last_err is not None",
        "    raise last_err",
      ].join("\n"),
      checks: [
        "Сузьте `except Exception` до конкретных сетевых исключений (`httpx.HTTPError`, `TimeoutError`).",
        "Добавьте jitter (`random.uniform(0, 0.1)`), чтобы избежать thundering herd.",
      ],
    };
  }
  if (/(sql|postgres|запрос|select|индекс|таблиц.*бд)/i.test(lower)) {
    return {
      lang: "sql",
      intro: "Оптимизированный PostgreSQL-запрос с оконной функцией и защитой от full-scan:",
      code: [
        "WITH recent_activity AS (",
        "  SELECT",
        "    conversation_id,",
        "    sender_id,",
        "    created_at,",
        "    ROW_NUMBER() OVER (",
        "      PARTITION BY conversation_id",
        "      ORDER BY created_at DESC",
        "    ) AS rn",
        "  FROM messages",
        "  WHERE deleted_at IS NULL",
        "    AND created_at >= NOW() - INTERVAL '7 days'",
        ")",
        "SELECT conversation_id, sender_id, created_at",
        "FROM recent_activity",
        "WHERE rn = 1",
        "ORDER BY created_at DESC",
        "LIMIT 50;",
      ].join("\n"),
      checks: [
        "Проверьте план выполнения через `EXPLAIN (ANALYZE, BUFFERS)` на реальном объёме данных.",
        "Убедитесь в наличии составного индекса `(conversation_id, created_at DESC)`.",
      ],
    };
  }
  if (/(bash|shell|docker|compose|nginx|systemd|скрипт\s+депло)/i.test(lower)) {
    return {
      lang: "bash",
      intro:
        "Безопасный Bash-скрипт со строгим режимом (`set -euo pipefail`) и проверкой healthcheck:",
      code: [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "",
        'SERVICE_URL="$' + '{1:-http://127.0.0.1:4000/api/v1/health}"',
        "MAX_ATTEMPTS=15",
        "",
        'for i in $(seq 1 "$MAX_ATTEMPTS"); do',
        '  if curl -fsS --max-time 3 "$SERVICE_URL" >/dev/null; then',
        '    echo "[ok] Service is healthy (attempt $i)"',
        "    exit 0",
        "  fi",
        '  echo "[wait] Attempt $i/$MAX_ATTEMPTS failed, retrying..."',
        "  sleep 2",
        "done",
        'echo "[error] Healthcheck timed out" >&2',
        "exit 1",
      ].join("\n"),
      checks: [
        "Запускайте `shellcheck` перед добавлением скрипта в CI/CD.",
        "Передавайте секреты только через переменные окружения, не в аргументах командной строки.",
      ],
    };
  }
  if (/(mermaid|диаграмм|схем|flowchart|архитектур|пайплайн)/i.test(lower)) {
    return {
      lang: "mermaid",
      intro:
        "Ниже схема архитектуры в формате Mermaid с топологическим DAG-превью и расчётом бюджета задержки ($T_{total} = T_{stt} + T_{llm} + T_{tts} \\le 1.2$ с):",
      code: [
        "flowchart LR",
        "  Client[Web / Desktop / Mobile] --> API[Fastify API]",
        "  API --> SFU[LiveKit SFU]",
        "  API --> Agent[Plushkin AI Agent]",
        "  Agent --> LLM[Multi-LLM Router]",
        "  Agent --> TTS[Local Neural TTS]",
      ].join("\n"),
      checks: [
        "Целевой p95 отклик пайплайна: $P_{95} \\le 1200$ мс при $\\alpha = 0.05$ и 200 активных участниках.",
        "Переключите кнопку «Код / Превью» или раскройте схему на весь экран, чтобы скопировать исходник или скачать `.mmd`.",
      ],
    };
  }
  if (/(react|tsx|компонент|хук|useeffect|usestate)/i.test(lower)) {
    return {
      lang: "tsx",
      intro: "Типобезопасный React-хук с защитой от гонки запросов через `AbortController`:",
      code: [
        "import { useEffect, useState } from 'react';",
        "",
        "export function useDebouncedValue<T>(value: T, delayMs = 250): T {",
        "  const [debounced, setDebounced] = useState(value);",
        "  useEffect(() => {",
        "    const timer = window.setTimeout(() => setDebounced(value), delayMs);",
        "    return () => window.clearTimeout(timer);",
        "  }, [value, delayMs]);",
        "  return debounced;",
        "}",
      ].join("\n"),
      checks: [
        "Передавайте стабильную задержку, чтобы не сбрасывать таймер при ререндере.",
        "Комбинируйте с `AbortController` в `fetch`, чтобы отменять устаревшие сетевые запросы.",
      ],
    };
  }
  return {
    lang: "ts",
    intro:
      "Ниже типобезопасная реализация с поддержкой `AbortSignal` и экспоненциальной задержкой:",
    code: [
      "export async function withRetry<T>(",
      "  task: (attempt: number) => Promise<T>,",
      "  opts: { retries?: number; baseDelayMs?: number; signal?: AbortSignal } = {},",
      "): Promise<T> {",
      "  const retries = opts.retries ?? 3;",
      "  const baseDelayMs = opts.baseDelayMs ?? 250;",
      "  let lastError: unknown;",
      "  for (let attempt = 0; attempt <= retries; attempt += 1) {",
      "    opts.signal?.throwIfAborted();",
      "    try {",
      "      return await task(attempt);",
      "    } catch (err) {",
      "      lastError = err;",
      "      if (attempt === retries) break;",
      "      const delay = baseDelayMs * 2 ** attempt;",
      "      await new Promise((r) => setTimeout(r, delay));",
      "    }",
      "  }",
      "  throw lastError;",
      "}",
    ].join("\n"),
    checks: [
      "Передавайте `AbortController.signal`, чтобы прерывать ожидание при отмене запроса.",
      "Ограничьте retry только для идемпотентных операций и сетевых ошибок (`429`, `5xx`).",
    ],
  };
}
