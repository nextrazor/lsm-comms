import { z } from "zod";
import type { ChatMessageDTO } from "./types.js";

export const TOPIC_ICON_PRESETS = [
  "💬",
  "📢",
  "🚀",
  "🛠️",
  "🎨",
  "📋",
  "💡",
  "🔥",
  "🐛",
  "📚",
  "🔒",
  "⚡",
] as const;

export const TOPIC_COLOR_PRESETS = [
  "#3b82f6",
  "#10b981",
  "#8b5cf6",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#ef4444",
  "#6366f1",
] as const;

export const CHAT_BOT_KINDS = ["builtin_ai", "webhook", "api"] as const;
export const JOIN_REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;
export const BOT_SIGNATURE_HEADER = "X-LSM-Bot-Signature";
export const BOT_TIMESTAMP_HEADER = "X-LSM-Bot-Timestamp";

const uuid = () => z.string().uuid();
const trimStr = (min: number, max: number) => z.string().trim().min(min).max(max);

// --- Topics ---
export const createTopicSchema = z.object({
  title: trimStr(1, 80),
  iconEmoji: trimStr(1, 16).default("💬"),
  iconColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#3b82f6"),
});

export const updateTopicSchema = z
  .object({
    title: trimStr(1, 80).optional(),
    iconEmoji: trimStr(1, 16).optional(),
    iconColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    isPinned: z.boolean().optional(),
    isClosed: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.title !== undefined ||
      d.iconEmoji !== undefined ||
      d.iconColor !== undefined ||
      d.isPinned !== undefined ||
      d.isClosed !== undefined,
    { message: "At least one topic field must be provided" },
  );

export const updateTopicPreferencesSchema = z.object({
  mutedUntil: z.string().datetime({ offset: true }).nullable(),
});

// --- Invite Links & Join Requests ---
export const createInviteLinkSchema = z.object({
  label: z.string().trim().max(80).nullable().optional(),
  requiresApproval: z.boolean().default(false),
  expiresInHours: z.number().int().min(1).max(8760).nullable().optional(),
  maxUses: z.number().int().min(1).max(10000).nullable().optional(),
});

export const resolveJoinRequestSchema = z.object({
  decision: z.enum(["approve", "reject"]),
});

// --- Group Live Video Chats ---
export const startGroupVideoChatSchema = z.object({
  title: trimStr(1, 120).optional(),
  withVideo: z.boolean().default(true),
  notifyMembers: z.boolean().default(false),
});

// --- Chat Bots ---
export const botUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(32)
  .regex(/^[a-z][a-z0-9_]{2,31}$/, "Имя бота: латиница, цифры и _, от 3 символов");

export const botCommandSchema = z.object({
  command: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v.startsWith("/") ? v : `/${v}`))
    .pipe(z.string().regex(/^\/[a-z0-9_]{1,31}$/, "Команда: /latin_name")),
  description: trimStr(1, 120),
});

const botDisplayNameSchema = trimStr(2, 80).refine(
  (v) => !/[\p{Cf}\p{Cc}]/u.test(v),
  "Название не должно содержать скрытые или управляющие символы",
);

export const createChatBotSchema = z.object({
  username: botUsernameSchema,
  displayName: botDisplayNameSchema,
  description: z.string().trim().max(300).nullable().optional(),
  webhookUrl: z.string().trim().url().max(500).nullable().optional(),
  webhookSecret: z.string().min(16).max(256).nullable().optional(),
  commands: z.array(botCommandSchema).max(30).default([]),
  isPublic: z.boolean().default(false),
});

export const updateChatBotSchema = z.object({
  displayName: botDisplayNameSchema.optional(),
  description: z.string().trim().max(300).nullable().optional(),
  webhookUrl: z.string().trim().url().max(500).nullable().optional(),
  webhookSecret: z.string().min(16).max(256).nullable().optional(),
  commands: z.array(botCommandSchema).max(30).optional(),
  isPublic: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
});

export const attachBotToConversationSchema = z.object({
  botId: uuid(),
  receiveAllMessages: z.boolean().default(false),
  canPost: z.boolean().default(true),
});

export const updateConversationBotSchema = z
  .object({
    receiveAllMessages: z.boolean().optional(),
    canPost: z.boolean().optional(),
  })
  .refine((d) => d.receiveAllMessages !== undefined || d.canPost !== undefined, {
    message: "At least one field must be provided",
  });

export const botApiSendMessageSchema = z.object({
  conversationId: uuid(),
  content: trimStr(1, 8000),
  replyToId: uuid().optional(),
  topicId: uuid().optional(),
});

// --- Shared Pure Helpers ---
export interface ParsedBotSlashCommand {
  command: string;
  targetUsername: string | null;
  args: string;
}

export function parseBotSlashCommand(text: string): ParsedBotSlashCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!match) return null;
  return {
    command: `/${match[1]!.toLowerCase()}`,
    targetUsername: match[2] ? match[2].toLowerCase() : null,
    args: (match[3] ?? "").trim(),
  };
}

export interface FlattenedBotCommandItem {
  key: string;
  botId: string;
  botUsername: string;
  botDisplayName: string;
  command: string;
  description: string;
  insertText: string;
}

export function filterConnectedBotCommands(
  bots: Array<{
    botId: string;
    username: string;
    displayName: string;
    commands: Array<{ command: string; description: string }>;
  }>,
  query: string,
): FlattenedBotCommandItem[] {
  const q = query.trim().toLowerCase().replace(/^\//, "");
  const items: FlattenedBotCommandItem[] = [];
  const commandBots = new Map<string, Set<string>>();
  for (const bot of bots) {
    for (const cmd of bot.commands) {
      const k = cmd.command.toLowerCase();
      const set = commandBots.get(k) ?? new Set<string>();
      set.add(bot.username.toLowerCase());
      commandBots.set(k, set);
    }
  }
  for (const bot of bots) {
    for (const cmd of bot.commands) {
      const cleanCmd = cmd.command.replace(/^\//, "").toLowerCase();
      if (
        !q ||
        cleanCmd.includes(q) ||
        bot.username.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q)
      ) {
        const collides = (commandBots.get(cmd.command.toLowerCase())?.size ?? 0) > 1;
        const suffix = collides ? `@${bot.username}` : "";
        items.push({
          key: `${bot.botId}:${cmd.command}`,
          botId: bot.botId,
          botUsername: bot.username,
          botDisplayName: bot.displayName,
          command: cmd.command,
          description: cmd.description,
          insertText: `${cmd.command}${suffix} `,
        });
      }
    }
  }
  return items.slice(0, 16);
}

export function formatVideoChatParticipantLabel(count: number): string {
  const abs = Math.max(0, Math.floor(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return `${abs} участник`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${abs} участника`;
  return `${abs} участников`;
}

export function clampContextMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 12,
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - menuHeight - margin);
  return {
    left: Math.round(Math.max(margin, Math.min(x, maxLeft))),
    top: Math.round(Math.max(margin, Math.min(y, maxTop))),
  };
}

export function shouldTriggerSwipeBack(
  dx: number,
  dy: number,
  vx: number,
  containerWidth: number,
): boolean {
  if (dx <= 0) return false;
  if (Math.abs(dy) > Math.max(80, dx * 0.85)) return false;
  return dx >= Math.max(88, containerWidth * 0.28) || (dx >= 44 && vx >= 0.45);
}

export function isBotUserMessage(msg: Pick<ChatMessageDTO, "senderRole" | "type">): boolean {
  return msg.senderRole === "ai_agent" || msg.type === "ai_summary";
}

export function isInviteLinkUsable(
  link: {
    revokedAt?: string | null;
    expiresAt?: string | null;
    maxUses?: number | null;
    useCount: number;
  },
  nowMs = Date.now(),
): boolean {
  if (link.revokedAt) return false;
  if (link.expiresAt) {
    const exp = Date.parse(link.expiresAt);
    if (Number.isFinite(exp) && exp <= nowMs) return false;
  }
  if (typeof link.maxUses === "number" && link.useCount >= link.maxUses) return false;
  return true;
}
