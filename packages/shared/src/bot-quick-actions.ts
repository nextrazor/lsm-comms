import type { ComposerBotCommand } from "./chat-telegram-helpers.js";
import { FEEDBACK_BOT_PRESETS } from "./feedback.js";

export type BotQuickActionMode = "send" | "insert" | "toggle_prefix";

export interface BotQuickActionButton {
  readonly id: string;
  readonly label: string;
  readonly emoji?: string;
  readonly command: string;
  readonly description: string;
  readonly mode: BotQuickActionMode;
  readonly insertText?: string;
}

const FEEDBACK_BOT_USERNAME_SET: ReadonlySet<string> = new Set([
  FEEDBACK_BOT_PRESETS.lsm_ai.botUsername,
  FEEDBACK_BOT_PRESETS.comms.botUsername,
]);

const BUILT_IN_BOT_EMAIL_TO_USERNAME: Readonly<Record<string, string>> = {
  [FEEDBACK_BOT_PRESETS.lsm_ai.botEmail]: FEEDBACK_BOT_PRESETS.lsm_ai.botUsername,
  [FEEDBACK_BOT_PRESETS.comms.botEmail]: FEEDBACK_BOT_PRESETS.comms.botUsername,
  "helper-bot@lsm.local": "helper_bot",
};

export function isFeedbackBotUsername(username: string | null | undefined): boolean {
  return Boolean(username && FEEDBACK_BOT_USERNAME_SET.has(username.trim().toLowerCase()));
}

/** Maps a built-in DM bot user's synthetic email to its canonical username, or null. */
export function resolveBuiltInDmBotUsername(email: string | null | undefined): string | null {
  if (!email) return null;
  return BUILT_IN_BOT_EMAIL_TO_USERNAME[email.trim().toLowerCase()] ?? null;
}

const FEEDBACK_DM_QUICK_ACTIONS: readonly BotQuickActionButton[] = [
  {
    id: "fb-new",
    emoji: "🆕",
    label: "Новое обращение",
    command: "/new",
    description: "Начать новое обращение",
    mode: "send",
  },
  {
    id: "fb-incidents",
    emoji: "⚠️",
    label: "Статус провайдеров",
    command: "/incidents",
    description: "Показать текущие проблемы провайдеров (L1)",
    mode: "send",
  },
  {
    id: "fb-status",
    emoji: "📋",
    label: "Мои обращения",
    command: "/status",
    description: "Статус ваших обращений и провайдеров",
    mode: "send",
  },
  {
    id: "fb-close",
    emoji: "✅",
    label: "Закрыть обращение",
    command: "/close",
    description: "Закрыть текущее открытое обращение",
    mode: "send",
  },
  {
    id: "fb-help",
    emoji: "❓",
    label: "Справка",
    command: "/help",
    description: "Как отправить обращение и скриншоты",
    mode: "send",
  },
];

const HELPER_DM_QUICK_ACTIONS: readonly BotQuickActionButton[] = [
  {
    id: "helper-ping",
    emoji: "🏓",
    label: "Ping",
    command: "/ping",
    description: "Проверка связи",
    mode: "send",
  },
  {
    id: "helper-time",
    emoji: "🕒",
    label: "Время",
    command: "/time",
    description: "Текущее время",
    mode: "send",
  },
  {
    id: "helper-roll",
    emoji: "🎲",
    label: "Кубик",
    command: "/roll",
    description: "Бросить кубик",
    mode: "send",
  },
  {
    id: "helper-decide",
    emoji: "🤔",
    label: "Выбор",
    command: "/decide",
    description: "Выбрать вариант: /decide a | b",
    mode: "insert",
    insertText: "/decide ",
  },
  {
    id: "helper-help",
    emoji: "❓",
    label: "Команды",
    command: "/help",
    description: "Список команд",
    mode: "send",
  },
];

/**
 * Fallback composer slash-commands for built-in DM bots. Used before `listChatBots`
 * resolves and for guest users who cannot query the employee-only `/api/chat/bots` directory.
 */
export function buildBuiltInDmBotCommands(
  botUsername: string | null | undefined,
): ComposerBotCommand[] {
  const norm = botUsername?.trim().toLowerCase() ?? "";
  if (isFeedbackBotUsername(norm)) {
    return FEEDBACK_DM_QUICK_ACTIONS.map((a) => ({
      command: a.command,
      description: a.description,
      botUsername: norm,
    }));
  }
  if (norm === "helper_bot") {
    return HELPER_DM_QUICK_ACTIONS.map((a) => ({
      command: a.command,
      description: a.description,
      botUsername: norm,
    }));
  }
  return [];
}

/** Builds Telegram-style quick-action buttons for a direct chat with a bot. */
export function buildBotDmQuickActions(
  botUsername: string | null | undefined,
  commands: readonly ComposerBotCommand[],
): BotQuickActionButton[] {
  const norm = botUsername?.trim().toLowerCase() ?? "";
  if (isFeedbackBotUsername(norm)) {
    return [...FEEDBACK_DM_QUICK_ACTIONS];
  }
  if (norm === "helper_bot") {
    return [...HELPER_DM_QUICK_ACTIONS];
  }
  if (commands.length === 0) return [];
  return commands.slice(0, 6).map((c) => ({
    id: `cmd:${c.botUsername}:${c.command}`,
    label: c.command,
    command: c.command,
    description: c.description,
    mode: "insert",
    insertText: `${c.command} `,
  }));
}

/** Slash commands available inside a feedback channel post's comment thread. */
export function buildFeedbackThreadBotCommands(botUsername: string): ComposerBotCommand[] {
  return [
    {
      command: "/internal",
      description: "Скрытая заметка команды (не отправляется автору)",
      botUsername,
    },
  ];
}

/** Quick toggle buttons available inside a feedback channel post's comment thread. */
export function buildFeedbackThreadQuickActions(): BotQuickActionButton[] {
  return [
    {
      id: "fb-thread-internal",
      emoji: "🔒",
      label: "Скрытая заметка",
      command: "/internal",
      description: "Не отправлять этот комментарий автору (/internal)",
      mode: "toggle_prefix",
      insertText: "/internal ",
    },
  ];
}

/** Toggles a command prefix (such as `/internal `) at the beginning of a draft message. */
export function toggleCommandPrefix(
  text: string,
  prefix: string,
): {
  nextText: string;
  active: boolean;
} {
  const cleanPrefix = prefix.trim();
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matchRe = new RegExp(`^\\s*${escaped}(?:\\s+|$)`, "i");
  if (matchRe.test(text)) {
    return { nextText: text.replace(matchRe, ""), active: false };
  }
  const body = text.replace(/^\s+/, "");
  return { nextText: `${cleanPrefix} ${body}`, active: true };
}

/** Checks whether the draft currently starts with the given command prefix (e.g. `/internal`). */
export function hasCommandPrefix(text: string, prefix: string): boolean {
  const cleanPrefix = prefix.trim();
  if (!cleanPrefix) return false;
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*${escaped}(?:\\s|$)`, "i").test(text);
}
