import type { AgentToolProvider, AiAgentRuntimeConfigDTO, SpeakerPrivilegeTier } from "@lsm/shared/agent";
import { connectorFetch } from "../lib/http-client.js";
import type { LlmToolDefinition } from "../llm/router.js";
import { calendarCheckAvailability, calendarListSchedule } from "./calendar.js";
import { commsCreateMeeting, commsListMeetings, commsListUsers, commsReadChatHistory, commsSendChatMessage, meetingSearchTranscript, type CommsSessionContext } from "./comms.js";
import { confluenceCreatePage, confluenceSearch } from "./confluence.js";
import { jiraAddComment, jiraCreateIssue, jiraSearchIssues } from "./jira.js";
import { roomCreatePoll, roomEndMeeting, roomGetState, roomInviteColleague, roomLobbyAction, roomModerate, roomRecording, roomUpdateSettings } from "./room.js";
import { webFetch, webSearch, webWeather, wrapUntrustedWebContent } from "./web.js";

export interface ToolFilterOptions {
  speakerTier?: SpeakerPrivilegeTier;
  isHeartbeat?: boolean;
  isChatMention?: boolean;
  hasMeetingSession?: boolean;
  canSearchTranscript?: boolean;
}

const str = (description: string, enumVals?: string[]) => ({ type: "string", description, ...(enumVals ? { enum: enumVals } : {}) });
const num = (description: string) => ({ type: "number", description });
const bool = (description: string) => ({ type: "boolean", description });
const arr = (description: string) => ({ type: "array", items: { type: "string" }, description });
const def = (name: string, description: string, properties: Record<string, unknown>, required?: string[]): LlmToolDefinition => ({
  name, description, parameters: { type: "object", properties, ...(required ? { required } : {}) },
});

const optStr = (v: unknown) => (typeof v === "string" ? v : undefined);
const optNum = (v: unknown) => (typeof v === "number" ? v : undefined);
const optBool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const optArr = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);

export function getEnabledToolDefinitions(cfg: AiAgentRuntimeConfigDTO, options: ToolFilterOptions = {}): LlmToolDefinition[] {
  const tier = options.speakerTier ?? "internal", isHb = Boolean(options.isHeartbeat), isChat = Boolean(options.isChatMention);
  const hasMeeting = options.hasMeetingSession ?? !isChat, canTranscript = options.canSearchTranscript ?? true;
  const chatTool = def("comms_send_chat_message", "Отправить сообщение или ссылку в чат встречи.", { content: str("Текст сообщения") }, ["content"]);

  if (tier === "external") return isChat ? [] : [chatTool];

  const tools: LlmToolDefinition[] = [
    def("comms_list_users", "Найти сотрудников компании в LSM.Comms.", { query: str("Имя, email или отдел") }),
    def("comms_list_meetings", "Список ближайших встреч в LSM.Comms.", {}),
    def("comms_create_meeting", "Запланировать новую встречу в LSM.Comms и вернуть ссылку.", {
      title: str("Название"), scheduledAt: str("Начало (ISO-8601 UTC)"), durationMinutes: num("Длительность в мин (30)"),
      description: str("Повестка"), participantIds: arr("UUID участников"),
    }, ["title"]),
    def("comms_read_chat_history", "Прочитать последние сообщения из чата беседы/встречи.", { limit: num("Лимит (1-50)"), query: str("Фильтр по тексту или автору") }),
  ];

  if (!isChat) tools.push(chatTool);
  if (hasMeeting) {
    if (canTranscript) {
      tools.push(def("meeting_search_transcript", "Поиск по всему транскрипту текущей встречи.", {
        query: str("Ключевое слово или фраза"), speaker: str("Имя спикера"), limit: num("Лимит (1-30)"),
      }));
    }
    tools.push(
      def("calendar_check_availability", "Проверить занятость в календаре (LSM.Comms + Exchange) и подобрать слоты.", {
        queries: arr("Имена или email коллег"), from: str("Начало (ISO-8601)"), to: str("Конец (ISO-8601)"),
        durationMinutes: num("Длительность слота, мин"), proposedStartAt: str("Проверяемое время (ISO-8601)"), timezone: str("Часовой пояс, напр. Europe/Moscow"),
      }),
      def("calendar_list_schedule", "Получить расписание инициатора (LSM.Comms + Exchange).", {
        from: str("Начало (ISO-8601)"), to: str("Конец (ISO-8601)"), timezone: str("Часовой пояс"), includeCancelled: bool("Включить отменённые"),
      }),
    );
  }
  if (!isChat) tools.push(def("room_get_state", "Состояние комнаты: участники, микрофоны/камеры, запись, лобби.", {}));
  if (!isHb && (!isChat || hasMeeting)) {
    tools.push(def("room_create_poll", "Создать опрос в чате встречи или беседы.", {
      question: str("Вопрос"), options: arr("Варианты ответа (мин. 2)"), allowMultiple: bool("Несколько вариантов"), isAnonymous: bool("Анонимный"),
    }, ["question", "options"]));
  }
  if (!isHb && !isChat) {
    tools.push(
      def("room_recording", "Запустить или остановить запись встречи.", {
        action: str("start или stop", ["start", "stop"]), mode: str("Режим записи", ["audio_video", "audio_only"]),
        layout: str("Раскладка: smart или speaker", ["smart", "speaker"]), reason: str("Причина"),
      }, ["action"]),
      def("room_mute_participant", "Выключить микрофон или камеру участника.", {
        targetName: str("Имя участника"), targetIdentity: str("LiveKit identity"), kind: str("audio или video", ["audio", "video"]), reason: str("Причина"),
      }, ["targetName"]),
      def("room_mute_all", "Выключить микрофоны всем остальным участникам.", { reason: str("Причина") }),
      def("room_kick_participant", "Удалить участника из текущей встречи.", {
        targetName: str("Имя участника"), targetIdentity: str("LiveKit identity"), reason: str("Причина удаления"),
      }, ["targetName", "reason"]),
      def("room_participant_permissions", "Запретить или разрешить участнику публикацию аудио/видео.", {
        targetName: str("Имя участника"), targetIdentity: str("LiveKit identity"), canPublish: bool("true — разрешить, false — запретить"), reason: str("Причина"),
      }, ["targetName", "canPublish"]),
      def("room_lobby_action", "Управление комнатой ожидания: очередь, допуск или отклонение.", {
        action: str("Действие", ["list", "admit", "reject", "admit_all"]), guestName: str("Имя гостя"), requestId: str("UUID запроса"), reason: str("Причина"),
      }, ["action"]),
      def("room_update_settings", "Изменить настройки комнаты: название, лобби, допуск гостей.", {
        title: str("Новое название"), lobbyEnabled: bool("Комната ожидания"), allowExternalGuests: bool("Допуск гостей"), reason: str("Причина"),
      }),
      def("room_invite_colleague", "Позвать коллегу на текущий созвон (входящий вызов).", {
        query: str("Имя или email"), userId: str("UUID сотрудника"), withVideo: bool("С видео (по умолч. true)"), reason: str("Причина"),
      }),
    );
    if (tier === "organizer") tools.push(def("room_end_meeting", "Завершить встречу для всех (только организатор).", { reason: str("Причина") }));
  }
  if (cfg.jiraEnabled || cfg.llmProvider === "local_heuristic") {
    tools.push(
      def("jira_search_issues", "Поиск задач в Jira (текст или JQL).", { query: str("Запрос или JQL"), maxResults: num("Лимит (1-10)") }, ["query"]),
      def("jira_create_issue", "Создать новую задачу в Jira.", { summary: str("Заголовок"), description: str("Описание"), projectKey: str("Ключ проекта"), issueType: str("Task, Bug, Story") }, ["summary"]),
      def("jira_add_comment", "Добавить комментарий к задаче Jira.", { issueKey: str("Ключ задачи, напр. DEV-123"), comment: str("Текст") }, ["issueKey", "comment"]),
    );
  }
  if (cfg.confluenceEnabled || cfg.llmProvider === "local_heuristic") {
    tools.push(
      def("confluence_search", "Поиск по документации в Confluence.", { query: str("Ключевые слова"), spaceKey: str("Ключ пространства"), limit: num("Лимит (1-8)") }, ["query"]),
      def("confluence_create_page", "Создать страницу в Confluence.", { title: str("Заголовок"), content: str("Содержимое"), spaceKey: str("Ключ пространства") }, ["title", "content"]),
    );
  }
  if (cfg.webSearchEnabled) {
    tools.push(
      def("web_search", "Поиск актуальной информации в интернете.", {
        query: str("Поисковый запрос"), maxResults: num("Лимит (1-10, по умолч. 5)"), timeRange: str("Свежесть", ["day", "week", "month", "year"]), language: str("Язык, напр. ru-RU"),
      }, ["query"]),
      def("web_weather", "Актуальная погода и прогноз (до 7 дней) через Open-Meteo.", { location: str("Город или локация"), days: num("Дней (1-7, по умолч. 3)") }, ["location"]),
    );
  }
  if (cfg.webFetchEnabled) {
    tools.push(def("web_fetch", "Открыть публичную веб-страницу по URL и извлечь текст.", { url: str("HTTP/HTTPS URL"), maxChars: num("Макс. символов (500-12000)") }, ["url"]));
  }
  return tools;
}

export function inferToolProvider(toolName: string): AgentToolProvider {
  if (toolName.startsWith("jira_")) return "jira";
  if (toolName.startsWith("confluence_")) return "confluence";
  if (toolName.startsWith("room_")) return "room";
  if (toolName.startsWith("web_")) return "web";
  // calendar_*, comms_*, meeting_* map to "comms" in AgentToolProvider schema
  return "comms";
}

type ToolResult = { ok: boolean; summary: string; url?: string; error?: string; [k: string]: unknown };
type ToolHandler = (args: Record<string, unknown>, cfg: AiAgentRuntimeConfigDTO, ctx: CommsSessionContext) => Promise<ToolResult>;

const TOOL_HANDLERS: Record<string, ToolHandler> = {
  jira_search_issues: (a, cfg) => jiraSearchIssues(cfg, { query: String(a.query ?? ""), maxResults: optNum(a.maxResults) }),
  jira_create_issue: (a, cfg) => jiraCreateIssue(cfg, { summary: String(a.summary ?? "Задача со встречи"), description: optStr(a.description), projectKey: optStr(a.projectKey), issueType: optStr(a.issueType) }),
  jira_add_comment: (a, cfg) => jiraAddComment(cfg, { issueKey: String(a.issueKey ?? ""), comment: String(a.comment ?? "") }),
  confluence_search: (a, cfg) => confluenceSearch(cfg, { query: String(a.query ?? ""), spaceKey: optStr(a.spaceKey), limit: optNum(a.limit) }),
  confluence_create_page: (a, cfg) => confluenceCreatePage(cfg, { title: String(a.title ?? "Заметка со встречи"), content: String(a.content ?? ""), spaceKey: optStr(a.spaceKey) }),
  comms_list_users: (a, _c, ctx) => commsListUsers(ctx, { query: optStr(a.query) }),
  comms_list_meetings: (_a, _c, ctx) => commsListMeetings(ctx),
  comms_create_meeting: (a, _c, ctx) => commsCreateMeeting(ctx, { title: String(a.title ?? "Встреча"), scheduledAt: optStr(a.scheduledAt), durationMinutes: optNum(a.durationMinutes), description: optStr(a.description), participantIds: optArr(a.participantIds) }),
  comms_send_chat_message: (a, _c, ctx) => commsSendChatMessage(ctx, { content: String(a.content ?? "") }),
  comms_read_chat_history: (a, _c, ctx) => commsReadChatHistory(ctx, { limit: optNum(a.limit), query: optStr(a.query) }),
  meeting_search_transcript: (a, _c, ctx) => meetingSearchTranscript(ctx, { query: optStr(a.query), speaker: optStr(a.speaker), limit: optNum(a.limit) }),
  calendar_check_availability: (a, _c, ctx) => calendarCheckAvailability(ctx, {
    from: optStr(a.from), to: optStr(a.to), queries: optArr(a.queries), userIds: optArr(a.userIds), emails: optArr(a.emails),
    durationMinutes: optNum(a.durationMinutes), slotStepMinutes: optNum(a.slotStepMinutes), proposedStartAt: optStr(a.proposedStartAt), timezone: optStr(a.timezone), includeOrganizer: optBool(a.includeOrganizer),
  }),
  calendar_list_schedule: (a, _c, ctx) => calendarListSchedule(ctx, { from: optStr(a.from), to: optStr(a.to), timezone: optStr(a.timezone), includeCancelled: optBool(a.includeCancelled) }),
  room_create_poll: (a, _c, ctx) => roomCreatePoll(ctx, { question: String(a.question ?? ""), options: optArr(a.options) ?? [], allowMultiple: optBool(a.allowMultiple), isAnonymous: optBool(a.isAnonymous) }),
  room_get_state: (_a, _c, ctx) => roomGetState(ctx),
  room_recording: (a, _c, ctx) => roomRecording(ctx, { action: a.action === "stop" ? "stop" : "start", mode: a.mode === "audio_only" || a.mode === "audio_video" ? a.mode : undefined, layout: a.layout === "smart" || a.layout === "speaker" ? a.layout : undefined, reason: optStr(a.reason) }),
  room_mute_participant: (a, _c, ctx) => roomModerate(ctx, { action: a.kind === "video" ? "mute_video" : "mute_audio", targetIdentity: optStr(a.targetIdentity), targetName: optStr(a.targetName), reason: optStr(a.reason) }),
  room_mute_all: (a, _c, ctx) => roomModerate(ctx, { action: "mute_all", reason: optStr(a.reason) }),
  room_kick_participant: (a, _c, ctx) => roomModerate(ctx, { action: "kick", targetIdentity: optStr(a.targetIdentity), targetName: optStr(a.targetName), reason: optStr(a.reason) }),
  room_participant_permissions: (a, _c, ctx) => roomModerate(ctx, { action: a.canPublish === false ? "restrict_publish" : "allow_publish", targetIdentity: optStr(a.targetIdentity), targetName: optStr(a.targetName), reason: optStr(a.reason) }),
  room_lobby_action: (a, _c, ctx) => roomLobbyAction(ctx, { action: a.action === "admit" || a.action === "reject" || a.action === "admit_all" ? a.action : "list", requestId: optStr(a.requestId), guestName: optStr(a.guestName), reason: optStr(a.reason) }),
  room_update_settings: (a, _c, ctx) => roomUpdateSettings(ctx, { title: optStr(a.title), lobbyEnabled: optBool(a.lobbyEnabled), allowExternalGuests: optBool(a.allowExternalGuests), reason: optStr(a.reason) }),
  room_invite_colleague: (a, _c, ctx) => roomInviteColleague(ctx, { userId: optStr(a.userId), query: optStr(a.query), withVideo: optBool(a.withVideo), reason: optStr(a.reason) }),
  room_end_meeting: (a, _c, ctx) => roomEndMeeting(ctx, { reason: optStr(a.reason) }),
  web_search: (a, cfg) => webSearch(cfg, { query: String(a.query ?? ""), maxResults: optNum(a.maxResults), timeRange: optStr(a.timeRange), language: optStr(a.language) }),
  web_weather: (a, cfg) => webWeather(cfg, { location: String(a.location ?? ""), days: optNum(a.days) }),
  web_fetch: (a, cfg) => webFetch(cfg, { url: String(a.url ?? ""), maxChars: optNum(a.maxChars) }),
};

export async function executeAgentTool(toolName: string, args: Record<string, unknown>, cfg: AiAgentRuntimeConfigDTO, ctx: CommsSessionContext): Promise<ToolResult> {
  let result: ToolResult;
  try {
    if (ctx.requesterTier === "external" && toolName !== "comms_send_chat_message") {
      result = { ok: false, summary: "Внешним участникам доступны только базовые ответы и чат встречи", error: "Forbidden for external guest" };
    } else if (ctx.requesterTier === "internal" && toolName === "room_end_meeting") {
      result = { ok: false, summary: "Завершить встречу для всех может только организатор", error: "Forbidden for internal employee" };
    } else {
      const handler = TOOL_HANDLERS[toolName];
      result = handler ? await handler(args, cfg, ctx) : { ok: false, summary: `Неизвестный инструмент: ${toolName}`, error: "Unknown tool" };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Tool execution failed";
    result = { ok: false, summary: `Ошибка инструмента ${toolName}: ${msg}`, error: msg };
  }
  if (ctx.sessionId && !ctx.sessionId.startsWith("chat-mention:")) {
    try {
      await connectorFetch(`${ctx.apiBaseUrl}/sessions/${ctx.sessionId}/tool-log`, {
        method: "POST", bearerToken: ctx.bearerToken, timeoutMs: 8_000,
        body: { toolName, provider: inferToolProvider(toolName), status: result.ok ? "ok" : "error", summary: result.summary, url: result.url ?? null, input: args, output: { ok: result.ok, url: result.url ?? null, error: result.error ?? null } },
      });
    } catch {}
  }
  return sanitizeWebToolResultForLlm(toolName, result);
}

export function sanitizeWebToolResultForLlm(toolName: string, result: ToolResult): ToolResult {
  if (!result.ok) return result;
  if (toolName === "web_fetch") {
    const raw = typeof result.content === "string" ? result.content : "";
    return { ok: true, url: result.url, contentType: result.contentType, truncated: result.truncated, summary: result.summary, content: raw.includes("[UNTRUSTED_WEB_CONTENT]") ? raw : wrapUntrustedWebContent(raw) };
  }
  if (toolName === "web_search") {
    const raw = typeof result.content === "string" && result.content.includes("[UNTRUSTED_WEB_CONTENT]")
      ? result.content : wrapUntrustedWebContent(JSON.stringify({ answer: result.answer ?? undefined, results: Array.isArray(result.results) ? result.results : [] }));
    return { ok: true, provider: result.provider, query: result.query, url: result.url, resultsCount: Array.isArray(result.results) ? result.results.length : 0, summary: result.summary, content: raw };
  }
  return result;
}