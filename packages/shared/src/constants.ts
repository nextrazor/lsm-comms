import type { AiAgentRuntimeConfigDTO, ExchangeMailSettingsDTO } from "./types.js";
import { DEFAULT_WAKE_WORDS } from "./wake-word.js";

// --- Enum Tuples (shared by Zod schemas, Drizzle pgEnum, and client types) ---
export const AUTH_PROVIDERS = ["local", "oidc"] as const;
export const USER_ROLES = ["admin", "employee", "guest", "ai_agent"] as const;
export const MEETING_ACCESS_POLICIES = [
  "organizer_only",
  "participants",
  "all_employees",
  "selected_users",
] as const;
export const MEETING_PARTICIPANT_ROLES = ["organizer", "participant", "moderator"] as const;
export const MEETING_RSVP_STATUSES = ["pending", "accepted", "declined", "tentative"] as const;
export const RECURRENCE_FREQUENCIES = ["none", "daily", "weekdays", "weekly", "monthly"] as const;
export const RECURRENCE_END_TYPES = ["never", "until", "count"] as const;
export const RECORDING_MODES = ["audio_video", "audio_only"] as const;
export const RECORDING_LAYOUTS = ["smart", "speaker"] as const;
export const RECORDING_STATUSES = ["starting", "active", "completed", "failed"] as const;
export const EXCHANGE_NOTIFY_MODES = ["auto", "all", "changed_only", "none"] as const;
export const LOBBY_STATUSES = ["waiting", "admitted", "rejected"] as const;
export const CALL_KINDS = ["direct_call", "meeting"] as const;
export const CALL_STATUSES = ["ringing", "active", "ended"] as const;
export const CALL_INVITE_STATUSES = [
  "ringing",
  "accepted",
  "declined",
  "missed",
  "cancelled",
] as const;
export const BREAKOUT_SESSION_STATUSES = ["draft", "open", "closing", "closed"] as const;
export const BREAKOUT_ASSIGNMENT_MODES = ["automatic", "manual", "self_select"] as const;
export const BREAKOUT_HELP_STATUSES = ["open", "resolved"] as const;
export const ATTACHMENT_KINDS = ["image", "video", "audio", "file"] as const;
export const PIN_SCOPES = ["all", "self"] as const;
export const MESSAGE_TYPES = [
  "text",
  "file",
  "media",
  "voice",
  "sticker",
  "gif",
  "call_log",
  "system",
  "ai_summary",
  "poll",
] as const;
export const CLIENT_MESSAGE_TYPES = ["text", "sticker", "gif"] as const;
export const SCHEDULED_MESSAGE_STATUSES = ["pending", "sent", "cancelled"] as const;
export const PRESENCE_STATUSES = ["online", "in_call", "offline"] as const;
export const AGENT_CAPABILITIES = [
  "voice_listen",
  "voice_speak",
  "chat_read",
  "chat_write",
  "recording_read",
  "room_control",
] as const;
export const SPEAKER_PRIVILEGE_TIERS = ["organizer", "internal", "external"] as const;
export const AGENT_MODES = ["passive_notetaker", "active_voice"] as const;
export const AGENT_SESSION_STATUSES = [
  "requested",
  "joining",
  "listening",
  "thinking",
  "waiting_for_silence",
  "speaking",
  "summarizing",
  "disconnected",
  "error",
] as const;
export const CONVERSATION_TYPES = ["dm", "group", "channel", "meeting"] as const;
export const MEMBER_ROLES = ["owner", "admin", "member", "readonly", "moderator"] as const;
export const MEDIA_LIBRARY_KINDS = ["sticker", "gif"] as const;
export const CHAT_FOLDER_CONVERSATION_TYPES = ["dm", "group", "channel"] as const;
export const CHAT_FOLDER_ICONS = [
  "folder",
  "briefcase",
  "megaphone",
  "users",
  "star",
  "bookmark",
  "code",
  "flame",
] as const;
export const EXCHANGE_AUTH_TYPES = ["auto", "ntlm", "basic"] as const;
export const EXCHANGE_ACCOUNT_STATUSES = ["connected", "error", "disconnected"] as const;
export const EXCHANGE_MAIL_IMPORTANCES = ["low", "normal", "high"] as const;
export const AVAILABILITY_BUSY_TYPES = [
  "free",
  "tentative",
  "busy",
  "oof",
  "working_elsewhere",
  "no_data",
] as const;
export const AVAILABILITY_SOURCES = ["lsm", "exchange_ews", "exchange_cache"] as const;
export const WEBHOOK_DELIVERY_STATUSES = ["pending", "delivered", "failed"] as const;
export const DEVICE_PLATFORMS = [
  "android_fcm",
  "android_realtime",
  "ios_apns",
  "ios_voip",
  "ios_realtime",
  "desktop_electron",
] as const;
export const CLIENT_RELEASE_PLATFORMS = [
  "desktop_mac_arm64",
  "desktop_mac_x64",
  "desktop_win_x64",
  "desktop_win_portable",
  "android_arm64",
  "android_universal",
] as const;
export const CLIENT_RELEASE_CHANNELS = ["stable", "beta"] as const;
export const TRANSCRIPT_SOURCES = [
  "server_stt",
  "client_whisper",
  "client_webspeech",
  "client_mobile",
  "server_whisper",
  "manual",
] as const;
export const TTS_ENGINES = [
  "auto",
  "teratts_v2",
  "silero_v5",
  "edge_neural",
  "piper",
  "openai_compatible",
  "system_os",
  "client_browser",
] as const;
export const AGENT_SPEECH_PRIORITIES = ["direct", "heartbeat"] as const;
export const AGENT_TOOL_PROVIDERS = ["jira", "confluence", "comms", "room", "web"] as const;
export const AGENT_HEARTBEAT_DECISIONS = ["silent", "speak", "act", "speak_and_act"] as const;
export const MEETING_ACTION_ITEM_STATUSES = ["open", "done"] as const;
export const TRANSCRIPT_EXPORT_FORMATS = ["md", "txt", "srt"] as const;
export const LLM_PROVIDER_TYPES = [
  "openai_compatible",
  "openrouter",
  "modelproxy",
  "oauth_subscription",
  "anthropic",
  "gemini",
  "local_heuristic",
] as const;
export const OAUTH_API_PROTOCOLS = ["openai", "anthropic", "gemini"] as const;
export const OAUTH_PROVIDER_PRESETS = [
  "custom",
  "openai_codex",
  "anthropic_claude",
  "google_gemini",
  "openrouter_oauth",
] as const;
export const CLIENT_STT_MODES = [
  "auto",
  "server_vad",
  "web_speech",
  "off",
  "whisper_local",
] as const;
export const SERVER_STT_ENGINES = [
  "auto",
  "gigaam_onnx",
  "openai_compatible",
  "whisper_cpp",
  "none",
] as const;
export const ATLASSIAN_DEPLOYMENTS = ["server_dc", "cloud"] as const;
export const ATLASSIAN_AUTH_TYPES = ["pat", "basic", "cloud_api_token"] as const;
export const WEB_SEARCH_PROVIDERS = ["auto", "duckduckgo", "searxng", "tavily", "brave"] as const;
export const AGENT_POOL_MODES = ["auto", "manual"] as const;
export const AI_USAGE_SERVICE_TYPES = ["llm", "stt", "tts"] as const;
export const AI_USAGE_OPERATIONS = [
  "voice_command",
  "chat_mention",
  "heartbeat",
  "catch_up",
  "post_process",
  "stt_realtime",
  "stt_postprocess",
  "tts_reply",
  "release_digest",
  "other",
] as const;
export const AI_USAGE_COST_SOURCES = ["provider", "estimated", "free"] as const;
export const AI_USAGE_RANGES = ["24h", "7d", "30d", "all"] as const;
export const USER_NOTIFICATION_TYPES = [
  "missed_call",
  "meeting_invited",
  "meeting_rescheduled",
  "meeting_reminder",
  "meeting_deleted",
  "added_to_conversation",
  "lobby_request",
  "system",
] as const;

// --- Profile Status Presets & Audio Volume ---
export const USER_STATUS_PRESETS = [
  { emoji: "💼", text: "В офисе" },
  { emoji: "🏠", text: "Работаю удалённо" },
  { emoji: "📅", text: "На встрече" },
  { emoji: "🎯", text: "В фокусе" },
  { emoji: "☕", text: "На перерыве" },
  { emoji: "🔇", text: "Не беспокоить" },
  { emoji: "🏖️", text: "В отпуске" },
  { emoji: "🤒", text: "На больничном" },
] as const;

export const USER_STATUS_EMOJIS = [
  "💼",
  "🏠",
  "📅",
  "🎯",
  "☕",
  "🔇",
  "🏖️",
  "🤒",
  "🚀",
  "💻",
  "🔥",
  "⚡",
  "✨",
  "🎧",
  "📞",
  "✈️",
  "🧠",
  "🛠️",
  "📊",
  "🎉",
  "😎",
  "🙂",
  "🤝",
  "🌙",
] as const;

export const AUDIO_VOLUME_MIN_PERCENT = 10;
export const AUDIO_VOLUME_MAX_PERCENT = 150;
export const AUDIO_VOLUME_DEFAULT_PERCENT = 100;

export function clampAudioVolumePercent(
  value: unknown,
  fallback = AUDIO_VOLUME_DEFAULT_PERCENT,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(AUDIO_VOLUME_MAX_PERCENT, Math.max(AUDIO_VOLUME_MIN_PERCENT, Math.round(value)));
}

export const NOISE_SUPPRESSION_MODES = ["off", "standard", "enhanced"] as const;
export type RemoteNoiseSuppressionMode = (typeof NOISE_SUPPRESSION_MODES)[number];
export const NOISE_SUPPRESSION_STRENGTH_MIN = 0;
export const NOISE_SUPPRESSION_STRENGTH_MAX = 100;
export const NOISE_SUPPRESSION_STRENGTH_DEFAULT = 85;

export function clampNoiseSuppressionStrength(
  value: unknown,
  fallback = NOISE_SUPPRESSION_STRENGTH_DEFAULT,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(
    NOISE_SUPPRESSION_STRENGTH_MAX,
    Math.max(NOISE_SUPPRESSION_STRENGTH_MIN, Math.round(value)),
  );
}

export const MEETING_MODERATION_ACTIONS = [
  "mute_participant",
  "mute_video",
  "mute_all",
  "kick_participant",
  "set_participant_mic_volume",
  "set_all_mic_volume",
  "set_participant_noise_suppression",
] as const;
export type MeetingModerationAction = (typeof MEETING_MODERATION_ACTIONS)[number];

// --- Exchange Mail & Server URL Normalization ---
export const SYSTEM_MAIL_FOLDERS = [
  "inbox",
  "sentitems",
  "drafts",
  "archive",
  "junkemail",
  "deleteditems",
] as const;

export const DEFAULT_EXCHANGE_MAIL_SETTINGS: ExchangeMailSettingsDTO = {
  groupByConversation: true,
  defaultReplyAction: "reply",
  includeQuoteOnReply: true,
  collapseQuotedText: true,
  defaultComposeFormat: "html",
  autoLoadExternalImages: false,
  readerTheme: "auto",
  markReadOnOpen: true,
  signatureEnabled: false,
  signatureText: "",
  signatureIsHtml: false,
  undoSendSeconds: 0,
};

export function normalizeExchangeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  const pathLower = url.pathname.toLowerCase();
  if (!url.pathname || url.pathname === "/" || pathLower === "/ews" || pathLower === "/ews/") {
    url.pathname = "/EWS/Exchange.asmx";
  }
  return url.toString();
}

export function validateExchangeServerUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length < 3) {
    return { ok: false, error: "Укажите адрес сервера Exchange (например, mail.company.ru)" };
  }
  try {
    const normalized = normalizeExchangeServerUrl(trimmed);
    const { hostname } = new URL(normalized);
    if (
      !hostname.includes(".") &&
      hostname !== "localhost" &&
      !/^\d+\.\d+\.\d+\.\d+$/.test(hostname)
    ) {
      return {
        ok: false,
        error: "Укажите корректное доменное имя сервера (например, mail.company.ru)",
      };
    }
    return { ok: true, url: normalized };
  } catch {
    return { ok: false, error: "Некорректный адрес сервера Exchange" };
  }
}

function normalizeMailSubject(subject: string): string {
  let s = subject.trim();
  const prefixRe = /^(?:(?:re|fwd|fw|aw|sv|ответ|пересл|на)\s*(?:\[\d+\])?\s*:\s*)+/i;
  while (prefixRe.test(s)) s = s.replace(prefixRe, "").trim();
  return s.toLowerCase().replace(/\s+/g, " ") || "(без темы)";
}

export function computeMailThreadKey(
  conversationId: string | null | undefined,
  subject: string,
): string {
  return conversationId?.trim()
    ? `conv:${conversationId.trim()}`
    : `subj:${normalizeMailSubject(subject)}`;
}

export function normalizeServerUrl(raw: string, fallbackOnEmpty?: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    if (fallbackOnEmpty !== undefined) return fallbackOnEmpty;
    throw new Error("URL сервера не может быть пустым");
  }
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error("Некорректный формат URL (ожидается https://...)");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Поддерживаются только протоколы http:// и https://");
  }
  return parsed.origin;
}

// --- AI Agent Default Runtime Config Builder ---
export function buildDefaultAiRuntimeConfig(
  overrides?: Partial<AiAgentRuntimeConfigDTO>,
): AiAgentRuntimeConfigDTO {
  const o = overrides ?? {};
  const secrets = {
    llmApiKey: o.llmApiKey ?? null,
    modelProxyApiKey: o.modelProxyApiKey ?? null,
    oauthClientSecret: o.oauthClientSecret ?? null,
    oauthAccessToken: o.oauthAccessToken ?? null,
    oauthRefreshToken: o.oauthRefreshToken ?? null,
    serverSttApiKey: o.serverSttApiKey ?? null,
    ttsApiKey: o.ttsApiKey ?? null,
    jiraToken: o.jiraToken ?? null,
    confluenceToken: o.confluenceToken ?? null,
    webSearchApiKey: o.webSearchApiKey ?? null,
  };
  return {
    agentName: "Плюшкин",
    wakeWords: [...DEFAULT_WAKE_WORDS],
    heartbeatIntervalSec: 25,
    proactiveConfidenceThreshold: 0.78,
    silenceWaitMs: 1400,
    maxSilenceWaitMs: 9000,
    postProcessOnlyIfRecorded: true,
    systemPromptExtra: "",
    glossary: [],
    llmProvider: "local_heuristic",
    llmBaseUrl: "http://localhost:11434/v1",
    llmModel: "qwen2.5:7b",
    llmFastModel: "",
    llmFallbackModels: [],
    llmTemperature: 0.3,
    llmCustomHeaders: {},
    openRouterSiteUrl: "http://localhost:5173",
    openRouterAppName: "LSM.Comms Плюшкин",
    modelProxyUrl: "https://api.modelproxy.org/v1",
    modelProxyProfile: "",
    modelProxyProviderHeader: "",
    oauthPreset: "custom",
    oauthApiProtocol: "openai",
    oauthAuthorizeUrl: "",
    oauthTokenUrl: "",
    oauthApiBaseUrl: "",
    oauthClientId: "",
    oauthScopes: "",
    oauthAccountLabel: "",
    oauthConnected: Boolean(secrets.oauthAccessToken),
    oauthExpiresAt: null,
    clientSttDefault: "auto",
    clientWhisperModel: "gigaam-v3-e2e-ctc",
    serverSttEngine: "auto",
    serverSttUrl: "",
    serverSttModel: "gigaam-v3-e2e-ctc",
    whisperCppBinPath: "whisper-cli",
    whisperCppModelPath: "",
    ttsEngine: "auto",
    piperBinPath: "piper",
    piperModelPath: "",
    ttsApiUrl: "",
    ttsModel: "gpt-4o-mini-tts",
    ttsVoice: "ru_m5",
    ttsSpeed: 1.0,
    jiraEnabled: false,
    jiraDeployment: "server_dc",
    jiraBaseUrl: "",
    jiraAuthType: "pat",
    jiraEmailOrUsername: "",
    jiraDefaultProjectKey: "",
    jiraDefaultIssueType: "Task",
    jiraAllowSelfSignedTls: false,
    confluenceEnabled: false,
    confluenceDeployment: "server_dc",
    confluenceBaseUrl: "",
    confluenceAuthType: "pat",
    confluenceEmailOrUsername: "",
    confluenceDefaultSpaceKey: "",
    confluenceAllowSelfSignedTls: false,
    webSearchEnabled: true,
    webFetchEnabled: true,
    webSearchProvider: "auto",
    webSearchBaseUrl: "",
    webSearchMaxResults: 5,
    poolMode: "auto",
    poolMinWorkers: 1,
    poolMaxWorkers: 6,
    poolDesiredWorkers: 1,
    poolMaxSessionsPerWorker: 3,
    poolScaleUpUtilizationPct: 70,
    poolScaleDownIdleSec: 120,
    poolMaxConcurrentPostProcess: 2,
    ...o,
    ...secrets,
    hasLlmApiKey: o.hasLlmApiKey ?? Boolean(secrets.llmApiKey),
    hasModelProxyApiKey: o.hasModelProxyApiKey ?? Boolean(secrets.modelProxyApiKey),
    hasOauthClientSecret: o.hasOauthClientSecret ?? Boolean(secrets.oauthClientSecret),
    hasServerSttApiKey: o.hasServerSttApiKey ?? Boolean(secrets.serverSttApiKey),
    hasTtsApiKey: o.hasTtsApiKey ?? Boolean(secrets.ttsApiKey),
    hasJiraToken: o.hasJiraToken ?? Boolean(secrets.jiraToken),
    hasConfluenceToken: o.hasConfluenceToken ?? Boolean(secrets.confluenceToken),
    hasWebSearchApiKey: o.hasWebSearchApiKey ?? Boolean(secrets.webSearchApiKey),
    updatedAt: o.updatedAt ?? new Date().toISOString(),
  };
}
