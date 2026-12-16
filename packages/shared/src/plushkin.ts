import { z } from "zod";
import type { MessageType, UserRole } from "./types.js";

export const PLUSHKIN_BOT_EMAIL = "plushkin@ai.lsm.local";
export const PLUSHKIN_CONTEXT_RESET_MARKER = "Новый контекст диалога с Плюшкиным";

export const PLUSHKIN_RESPONSE_MODES = ["fast", "thinking", "deep_search"] as const;
export type PlushkinResponseMode = (typeof PLUSHKIN_RESPONSE_MODES)[number];

export const PLUSHKIN_REFINEMENTS = ["shorter", "longer", "table", "tasks"] as const;
export type PlushkinRefinementKind = (typeof PLUSHKIN_REFINEMENTS)[number];

export type AiMessageFeedback = "up" | "down";

export interface AgentChatMentionRecentMessageDTO {
  id: string;
  senderName: string;
  senderRole: UserRole;
  type: MessageType;
  content: string;
  createdAt: string;
}

export interface AgentChatMentionAttachmentDTO {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: "image" | "text" | "audio" | "file";
  textExcerpt?: string;
  imageDataUrl?: string;
  audioBase64?: string;
}

export function pluralRu(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = abs % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export interface AiMessageStepDTO {
  provider: string;
  toolName: string;
  label: string;
  status: "running" | "ok" | "error";
  summary?: string;
  url?: string | null;
  durationMs?: number;
}

export interface AiMessageSourceDTO {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet?: string;
  provider?: string;
}

export interface AiMessageVersionDTO {
  content: string;
  mode: PlushkinResponseMode;
  thinking?: string | null;
  steps?: AiMessageStepDTO[];
  sources?: AiMessageSourceDTO[];
  followUps?: string[];
  latencyMs?: number;
  modelUsed?: string;
  providerUsed?: string;
  command?: string | null;
  createdAt: string;
}

export interface AiMessageMetaDTO {
  mode: PlushkinResponseMode;
  thinking?: string | null;
  steps?: AiMessageStepDTO[];
  sources?: AiMessageSourceDTO[];
  followUps?: string[];
  latencyMs?: number;
  modelUsed?: string;
  providerUsed?: string;
  promptText?: string;
  promptMessageId?: string | null;
  feedback?: AiMessageFeedback | null;
  command?: string | null;
  versions?: AiMessageVersionDTO[];
  activeVersionIndex?: number;
}

export type ConversationAiProgressStage = "thinking" | "tool" | "writing" | "done" | "error";

export interface ConversationAiProgressEventDTO {
  conversationId: string;
  requestId: string;
  seq?: number;
  stage: ConversationAiProgressStage;
  mode: PlushkinResponseMode;
  label: string;
  thinking?: string | null;
  steps?: AiMessageStepDTO[];
  partialContent?: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface PlushkinModeDef {
  id: PlushkinResponseMode;
  label: string;
  shortLabel: string;
  description: string;
  command: string;
}

export const PLUSHKIN_MODE_CATALOG: readonly PlushkinModeDef[] = [
  {
    id: "fast",
    label: "Быстрый",
    shortLabel: "Быстрый",
    description: "Мгновенный и лаконичный ответ по делу",
    command: "/fast",
  },
  {
    id: "thinking",
    label: "Думать",
    shortLabel: "Думать",
    description: "Пошаговый разбор с видимым ходом рассуждений",
    command: "/think",
  },
  {
    id: "deep_search",
    label: "DeepSearch",
    shortLabel: "Поиск",
    description: "Поиск по вебу, Jira, Confluence и чату с источниками",
    command: "/search",
  },
];

export interface PlushkinSlashCommandDef {
  command: string;
  aliases?: readonly string[];
  label: string;
  description: string;
  usage: string;
  category: "mode" | "analysis" | "workspace" | "meeting";
  mode?: PlushkinResponseMode;
  requiresMeeting?: boolean;
}

export const PLUSHKIN_SLASH_COMMANDS: readonly PlushkinSlashCommandDef[] = [
  {
    command: "/think",
    aliases: ["/reason"],
    label: "Глубокий анализ",
    description: "Пошаговые рассуждения, плюсы/минусы и рекомендации",
    usage: "/think <вопрос или задача>",
    category: "mode",
    mode: "thinking",
  },
  {
    command: "/search",
    aliases: ["/deep", "/web"],
    label: "Поиск с источниками",
    description: "Найти факты в интернете и базе знаний с цитатами [1]",
    usage: "/search <поисковый запрос>",
    category: "mode",
    mode: "deep_search",
  },
  {
    command: "/fast",
    label: "Быстрый ответ",
    description: "Короткий и чёткий ответ без лишнего",
    usage: "/fast <вопрос>",
    category: "mode",
    mode: "fast",
  },
  {
    command: "/summary",
    aliases: ["/sum", "/итоги"],
    label: "Резюме обсуждения",
    description: "Структурированная выжимка чата или текущей встречи",
    usage: "/summary",
    category: "analysis",
  },
  {
    command: "/tasks",
    aliases: ["/actions", "/задачи"],
    label: "Выделить задачи",
    description: "Список action items с ответственными и сроками",
    usage: "/tasks",
    category: "analysis",
  },
  {
    command: "/compare",
    aliases: ["/vs"],
    label: "Сравнить в таблице",
    description: "Сравнительная Markdown-таблица с выводами",
    usage: "/compare <вариант A> vs <вариант B>",
    category: "analysis",
    mode: "thinking",
  },
  {
    command: "/code",
    label: "Помощь с кодом",
    description: "Написать, отрефакторить или разобрать код",
    usage: "/code <описание задачи>",
    category: "analysis",
    mode: "thinking",
  },
  {
    command: "/imagine",
    aliases: ["/нарисуй", "/img"],
    label: "Сгенерировать визуал",
    description: "Создать иллюстрацию, инфографику или визуальную схему по описанию",
    usage: "/imagine <описание изображения или схемы>",
    category: "analysis",
  },
  {
    command: "/remember",
    aliases: ["/запомни"],
    label: "Запомнить факт",
    description: "Сохранить важный факт в долговременную память между тредами",
    usage: "/remember <факт о проекте, стеке или предпочтениях>",
    category: "workspace",
  },
  {
    command: "/weather",
    aliases: ["/погода"],
    label: "Прогноз погоды",
    description: "Актуальная погода и прогноз по городу",
    usage: "/weather <город>",
    category: "workspace",
    mode: "deep_search",
  },
  {
    command: "/jira",
    label: "Задачи Jira",
    description: "Найти или создать задачу в Jira",
    usage: "/jira <запрос или описание задачи>",
    category: "workspace",
  },
  {
    command: "/wiki",
    aliases: ["/confluence"],
    label: "Поиск в Confluence",
    description: "Найти регламент, спецификацию или статью в базе знаний",
    usage: "/wiki <тема>",
    category: "workspace",
    mode: "deep_search",
  },
  {
    command: "/schedule",
    aliases: ["/calendar"],
    label: "Календарь и слоты",
    description: "Проверить расписание или подобрать свободное время",
    usage: "/schedule [коллеги или дата]",
    category: "workspace",
  },
  {
    command: "/poll",
    label: "Создать опрос",
    description: "Опубликовать голосование прямо в чате",
    usage: "/poll <вопрос>",
    category: "meeting",
  },
  {
    command: "/help",
    aliases: ["/команды"],
    label: "Справка по командам",
    description: "Показать все возможности и команды Плюшкина",
    usage: "/help",
    category: "workspace",
  },
];

export interface PlushkinStarterPrompt {
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
  mode: PlushkinResponseMode;
  tag: string;
}

export const PLUSHKIN_DM_STARTERS: readonly PlushkinStarterPrompt[] = [
  {
    id: "deep-compare",
    title: "Сравнить варианты в таблице",
    subtitle: "Архитектурный разбор плюсов, рисков и рекомендаций",
    prompt: "/compare LiveKit SFU vs Mediasoup для корпоративных ВКС на 200 участников",
    mode: "thinking",
    tag: "Анализ",
  },
  {
    id: "deep-search",
    title: "Найти актуальные факты",
    subtitle: "Веб-поиск с кликабельными источниками и выжимкой",
    prompt: "/search последние обновления WebRTC и браузерного кодека AV1",
    mode: "deep_search",
    tag: "DeepSearch",
  },
  {
    id: "code-helper",
    title: "Разобрать или написать код",
    subtitle: "Чистое решение с блоками кода и чек-листом проверок",
    prompt: "/code Напиши TypeScript утилиту с retry и exponential backoff с AbortSignal",
    mode: "thinking",
    tag: "Код",
  },
  {
    id: "workspace-ops",
    title: "Календарь, Jira и Confluence",
    subtitle: "Расписание, поиск регламентов и создание задач за секунду",
    prompt: "/help",
    mode: "fast",
    tag: "Команды",
  },
];

export const PLUSHKIN_MEETING_QUICK_PROMPTS: ReadonlyArray<{
  id: string;
  label: string;
  prompt: string;
  mode: PlushkinResponseMode;
}> = [
  { id: "m-summary", label: "Итоги", prompt: "/summary", mode: "fast" },
  { id: "m-tasks", label: "Задачи", prompt: "/tasks", mode: "fast" },
  {
    id: "m-decisions",
    label: "Решения",
    prompt: "Какие решения мы уже приняли на этой встрече и какие вопросы остались открытыми?",
    mode: "thinking",
  },
  {
    id: "m-poll",
    label: "Опрос",
    prompt: "/poll Устраивает ли всех текущий план релиза?",
    mode: "fast",
  },
];

export interface ParsedPlushkinDirective {
  command: string | null;
  modeOverride: PlushkinResponseMode | null;
  cleanedPrompt: string;
  rawPrompt: string;
}

export function parsePlushkinDirective(raw: string): ParsedPlushkinDirective {
  const trimmed = raw.trim();
  const match = /^(\/[\p{L}\p{N}_-]+)(?:\s+([\s\S]*))?$/u.exec(trimmed);
  if (!match) {
    return { command: null, modeOverride: null, cleanedPrompt: trimmed, rawPrompt: trimmed };
  }
  const token = match[1]!.toLowerCase();
  const rest = (match[2] ?? "").trim();
  const def = PLUSHKIN_SLASH_COMMANDS.find(
    (c) => c.command === token || c.aliases?.includes(token),
  );
  if (!def) {
    return { command: null, modeOverride: null, cleanedPrompt: trimmed, rawPrompt: trimmed };
  }
  return {
    command: def.command,
    modeOverride: def.mode ?? null,
    cleanedPrompt: rest,
    rawPrompt: trimmed,
  };
}

export function extractDomainFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl;
  }
}

export function isPlushkinBotConversation(conv: {
  type?: string;
  peerUser?: { role?: string; email?: string | null } | null;
  title?: string | null;
}): boolean {
  if (conv.type !== "dm") return false;
  if (conv.peerUser?.email && /@bots\.lsm\.local$/i.test(conv.peerUser.email)) return false;
  if (conv.peerUser?.role === "ai_agent") return true;
  if (conv.peerUser?.email?.toLowerCase() === PLUSHKIN_BOT_EMAIL) return true;
  return false;
}

export function parseStructuredAiOutput(rawContent: string): {
  content: string;
  thinking: string | null;
  followUps: string[];
} {
  let content = rawContent.trim();
  let thinking: string | null = null;
  const thinkRe = /<thinking>([\s\S]*?)<\/thinking>/i;
  const thinkMatch = thinkRe.exec(content);
  if (thinkMatch) {
    const extracted = thinkMatch[1]!.trim();
    if (extracted) thinking = extracted.slice(0, 4000);
    content = content.replace(thinkRe, "").trim();
  }
  let followUps: string[] = [];
  const followRe = /<followups>([\s\S]*?)<\/followups>/i;
  const followMatch = followRe.exec(content);
  if (followMatch) {
    content = content.replace(followRe, "").trim();
    try {
      const parsed = JSON.parse(followMatch[1]!.trim());
      if (Array.isArray(parsed)) {
        followUps = parsed
          .map((x) => String(x ?? "").trim())
          .filter((x) => x.length >= 4 && x.length <= 120)
          .slice(0, 3);
      }
    } catch {
      followUps = followMatch[1]!
        .split("\n")
        .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
        .filter((x) => x.length >= 4 && x.length <= 120)
        .slice(0, 3);
    }
  }
  return { content, thinking, followUps };
}

export function buildRefinementPrompt(
  refinement: PlushkinRefinementKind,
  originalPrompt: string,
): { prompt: string; mode: PlushkinResponseMode } {
  const base = originalPrompt.trim();
  switch (refinement) {
    case "shorter":
      return {
        prompt: `Сократи предыдущий ответ до 3–5 самых важных тезисов по запросу: «${base}»`,
        mode: "fast",
      };
    case "longer":
      return {
        prompt: `Раскрой подробнее с примерами, деталями и подводными камнями запрос: «${base}»`,
        mode: "thinking",
      };
    case "table":
      return {
        prompt: `Оформи ответ по запросу «${base}» в виде наглядной Markdown-таблицы с критериями и выводами`,
        mode: "thinking",
      };
    case "tasks":
      return {
        prompt: `Преврати ответ по запросу «${base}» в пошаговый чек-лист конкретных задач с приоритетами`,
        mode: "fast",
      };
  }
}

export const plushkinResponseModeSchema = z.enum(PLUSHKIN_RESPONSE_MODES);
export const plushkinRefinementSchema = z.enum(PLUSHKIN_REFINEMENTS);

export const aiMessageStepSchema = z.object({
  provider: z.string().trim().min(1).max(40),
  toolName: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  status: z.enum(["running", "ok", "error"]),
  summary: z.string().trim().max(500).optional(),
  url: z.string().trim().max(1000).nullable().optional(),
  durationMs: z.number().int().min(0).max(300_000).optional(),
});

export const aiMessageSourceSchema = z.object({
  index: z.number().int().min(1).max(50),
  title: z.string().trim().min(1).max(240),
  url: z.string().trim().url().max(1000),
  domain: z.string().trim().min(1).max(160),
  snippet: z.string().trim().max(400).optional(),
  provider: z.string().trim().max(40).optional(),
});

export const aiMessageVersionSchema = z.object({
  content: z.string().min(1).max(16_000),
  mode: plushkinResponseModeSchema.default("fast"),
  thinking: z.string().max(4000).nullable().optional(),
  steps: z.array(aiMessageStepSchema).max(20).optional(),
  sources: z.array(aiMessageSourceSchema).max(20).optional(),
  followUps: z.array(z.string().trim().min(1).max(140)).max(5).optional(),
  latencyMs: z.number().int().min(0).max(300_000).optional(),
  modelUsed: z.string().trim().max(120).optional(),
  providerUsed: z.string().trim().max(80).optional(),
  command: z.string().trim().max(40).nullable().optional(),
  createdAt: z.string(),
});

export const aiMessageMetaSchema = z.object({
  mode: plushkinResponseModeSchema.default("fast"),
  thinking: z.string().max(4000).nullable().optional(),
  steps: z.array(aiMessageStepSchema).max(20).optional(),
  sources: z.array(aiMessageSourceSchema).max(20).optional(),
  followUps: z.array(z.string().trim().min(1).max(140)).max(5).optional(),
  latencyMs: z.number().int().min(0).max(300_000).optional(),
  modelUsed: z.string().trim().max(120).optional(),
  providerUsed: z.string().trim().max(80).optional(),
  promptText: z.string().max(2000).optional(),
  promptMessageId: z.string().uuid().nullable().optional(),
  feedback: z.enum(["up", "down"]).nullable().optional(),
  command: z.string().trim().max(40).nullable().optional(),
  versions: z.array(aiMessageVersionSchema).max(10).optional(),
  activeVersionIndex: z.number().int().min(0).max(9).optional(),
});

export const plushkinFeedbackSchema = z.object({
  feedback: z.enum(["up", "down"]).nullable(),
});

export const plushkinRegenerateSchema = z.object({
  mode: plushkinResponseModeSchema.optional(),
  refinement: plushkinRefinementSchema.optional(),
});

export const plushkinVersionSwitchSchema = z.object({
  versionIndex: z.number().int().min(0).max(9),
});

export const plushkinEditResendSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  aiMode: plushkinResponseModeSchema.optional(),
});

export const plushkinStopSchema = z.object({
  requestId: z.string().trim().min(1).max(120).optional(),
});

export const plushkinCreateThreadSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
});

export const plushkinThreadRenameSchema = z.object({
  title: z.string().trim().min(1).max(100),
});

export const plushkinPrivateAskHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(3000),
});

export const plushkinPrivateAskSchema = z.object({
  prompt: z.string().trim().min(1).max(3000),
  mode: plushkinResponseModeSchema.optional(),
  history: z.array(plushkinPrivateAskHistoryItemSchema).max(12).optional(),
});

export const PLUSHKIN_RESPONSE_STYLES = ["balanced", "concise", "detailed", "technical"] as const;
export type PlushkinResponseStyle = (typeof PLUSHKIN_RESPONSE_STYLES)[number];

export interface PlushkinUserPreferencesDTO {
  responseStyle: PlushkinResponseStyle;
  customInstructions: string;
  memoryNotes?: string[];
}

export const plushkinUserPreferencesSchema = z.object({
  responseStyle: z.enum(PLUSHKIN_RESPONSE_STYLES).default("balanced"),
  customInstructions: z.string().trim().max(1500).default(""),
  memoryNotes: z.array(z.string().trim().min(1).max(200)).max(15).optional(),
});

export const connectorChatMentionProgressSchema = z.object({
  conversationId: z.string().uuid(),
  requestId: z.string().trim().min(1).max(120),
  seq: z.number().int().min(0).max(100_000).optional(),
  stage: z.enum(["thinking", "tool", "writing", "done", "error"]),
  mode: plushkinResponseModeSchema.default("fast"),
  label: z.string().trim().min(1).max(240),
  thinking: z.string().max(2000).nullable().optional(),
  steps: z.array(aiMessageStepSchema).max(20).optional(),
  partialContent: z.string().max(8000).nullable().optional(),
  startedAt: z.string().optional(),
});

export const connectorChatMentionReplySchema = z.object({
  conversationId: z.string().uuid(),
  content: z.string().trim().min(1).max(16_000),
  replyToId: z.string().uuid().nullable().optional(),
  threadRootId: z.string().uuid().nullable().optional(),
  topicId: z.string().uuid().nullable().optional(),
  replaceMessageId: z.string().uuid().nullable().optional(),
  type: z.enum(["text", "ai_summary"]).default("text"),
  senderName: z.string().trim().min(1).max(80).optional(),
  aiMeta: aiMessageMetaSchema.nullable().optional(),
  requestId: z.string().trim().min(1).max(120).optional(),
});
