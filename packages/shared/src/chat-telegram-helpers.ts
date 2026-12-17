import {
  botUsernameSchema,
  type FlattenedBotCommandItem,
  filterConnectedBotCommands,
  isInviteLinkUsable,
  shouldTriggerSwipeBack,
} from "./chat-telegram-schemas.js";
import type {
  ActiveGroupVideoChatDTO,
  ConversationBotDTO,
  ConversationInviteLinkDTO,
  ConversationTopicDTO,
  InviteLinkPreviewDTO,
} from "./chat-telegram-types.js";
import { isSameCalendarDay } from "./date-time.js";
import { isPlushkinBotConversation, pluralRu } from "./plushkin.js";
import type { ChatMessageDTO, ConversationSummaryDTO } from "./types.js";

// --- Russian Plurals & UI Labels --------------------------------------------

export function formatParticipantsCount(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return `${n} ${pluralRu(n, "участник", "участника", "участников")}`;
}

export function formatBotCountLabel(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return `${n} ${pluralRu(n, "бот", "бота", "ботов")}`;
}

export function formatTopicsCountLabel(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return `${n} ${pluralRu(n, "тема", "темы", "тем")}`;
}

export function formatCommandsCountLabel(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return `${n} ${pluralRu(n, "команда", "команды", "команд")}`;
}

/** Group header subtitle: "5 участников · 2 бота" (single `·` separator, bots only when present). */
export function formatGroupHeaderSubtitle(memberCount: number, botCount = 0): string {
  const members = formatParticipantsCount(memberCount);
  return botCount > 0 ? `${members} · ${formatBotCountLabel(botCount)}` : members;
}

export function formatGroupPrivacyLabel(type: "group" | "channel", isPublic: boolean): string {
  if (type === "channel") return isPublic ? "Публичный канал" : "Приватный канал";
  return isPublic ? "Публичная группа" : "Приватная группа";
}

export function formatInviteLinkMeta(
  link: Pick<
    ConversationInviteLinkDTO,
    "useCount" | "maxUses" | "expiresAt" | "revokedAt" | "requiresApproval"
  >,
  nowMs = Date.now(),
): string {
  const parts: string[] = [
    typeof link.maxUses === "number"
      ? `${link.useCount} из ${link.maxUses}`
      : `${link.useCount} ${pluralRu(link.useCount, "вступление", "вступления", "вступлений")}`,
  ];
  if (link.revokedAt) parts.push("отозвана");
  else if (!isInviteLinkUsable(link, nowMs)) parts.push("истекла");
  else if (link.expiresAt) {
    const hoursLeft = Math.ceil((Date.parse(link.expiresAt) - nowMs) / 3_600_000);
    if (hoursLeft > 0) {
      parts.push(
        hoursLeft >= 48
          ? `истекает через ${Math.ceil(hoursLeft / 24)} дн.`
          : `истекает через ${hoursLeft} ч`,
      );
    }
  }
  if (link.requiresApproval) parts.push("по заявке");
  return parts.join(" · ");
}

// --- Bot vs AI Classification -----------------------------------------------

/** Automated sender peer shape accepted by `isBotApiUser` and `isPlushkinDm`. */
export type BotPeerLike = { role?: string; email?: string | null } | null | undefined;

/** Bot API & built-in non-Plushkin bots (`@bots.lsm.local` or `helper-bot@lsm.local`). */
export function isBotApiUser(user: BotPeerLike): boolean {
  return (
    user?.role === "ai_agent" &&
    /(?:@bots\.lsm\.local$|^helper-bot@lsm\.local$)/i.test(user.email ?? "")
  );
}

/** Plushkin DM only: a DM with a Bot API bot is a regular bot chat, not the AI assistant. */
export function isPlushkinDm(conv: { type?: string; peerUser?: BotPeerLike }): boolean {
  return isPlushkinBotConversation(conv) && !isBotApiUser(conv.peerUser);
}

/** True ONLY for Plushkin AI assistant outputs (summaries or messages with AI pipeline metadata). */
export function isPlushkinAiMessage(msg: Pick<ChatMessageDTO, "type" | "aiMeta">): boolean {
  return msg.type === "ai_summary" || Boolean(msg.aiMeta);
}

/** Lowercase badge beside an automated sender: "AI" for Plushkin, "бот" for Bot API/helper bots. */
export function getAutomatedSenderBadge(
  msg: Pick<ChatMessageDTO, "senderRole" | "type" | "aiMeta">,
): "AI" | "бот" | null {
  if (isPlushkinAiMessage(msg)) return "AI";
  if (msg.senderRole === "ai_agent") return "бот";
  return null;
}

// --- Invite Links & Deep Links ----------------------------------------------

export const GROUP_INVITE_CODE_RE = /^[A-Za-z0-9_-]{6,64}$/;
const GROUP_INVITE_PATH_RE = /^\/(?:join|group-invite)\/([A-Za-z0-9_-]{6,64})$/i;
const GROUP_INVITE_URL_RE =
  /(?:^|\/|:\/\/)(?:join|group-invite)\/([A-Za-z0-9_-]{6,64})(?=[/?#]|$)/i;

export function parseGroupInvitePath(pathname: string): string | null {
  return GROUP_INVITE_PATH_RE.exec(pathname.replace(/\/+$/, ""))?.[1] ?? null;
}

export function extractGroupInviteCodeFromUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (GROUP_INVITE_CODE_RE.test(trimmed)) return trimmed;
  return GROUP_INVITE_URL_RE.exec(trimmed)?.[1] ?? null;
}

export function buildInviteShareUrl(
  baseUrl: string,
  code: string,
  invitePath?: string | null,
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const suffix = invitePath?.startsWith("/") ? invitePath : `/join/${encodeURIComponent(code)}`;
  return `${base}${suffix}`;
}

export const INVITE_EXPIRY_PRESETS: ReadonlyArray<{ label: string; hours: number | null }> = [
  { label: "Без срока", hours: null },
  { label: "1 час", hours: 1 },
  { label: "24 часа", hours: 24 },
  { label: "7 дней", hours: 168 },
];

export type InvitePreviewState =
  | "invalid"
  | "already_member"
  | "pending_approval"
  | "request"
  | "join";

export function resolveInvitePreviewState(preview: InviteLinkPreviewDTO): InvitePreviewState {
  if (!preview.valid) return "invalid";
  if (preview.alreadyMember) return "already_member";
  if (preview.pendingApproval) return "pending_approval";
  return preview.requiresApproval ? "request" : "join";
}

// --- Topics Canonical Sorting & Scoping -------------------------------------

/** Canonical topic order: pinned first, then General, then most recent activity, then id. */
export function sortTopics<
  T extends Pick<
    ConversationTopicDTO,
    "id" | "isPinned" | "isGeneral" | "lastMessageAt" | "createdAt"
  >,
>(topics: readonly T[]): T[] {
  const activity = (t: T) => Date.parse(t.lastMessageAt ?? t.createdAt) || 0;
  return [...topics].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.isGeneral !== b.isGeneral) return a.isGeneral ? -1 : 1;
    const diff = activity(b) - activity(a);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

export const TOPIC_FOREVER_MUTE_ISO = "2099-12-31T23:59:59.000Z";

export function isTopicMuted(
  topic: Pick<ConversationTopicDTO, "mutedUntil"> | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!topic?.mutedUntil) return false;
  const ts = Date.parse(topic.mutedUntil);
  return Number.isFinite(ts) && ts > nowMs;
}

export function nextTopicMutedUntil(
  topic: Pick<ConversationTopicDTO, "mutedUntil"> | null | undefined,
  nowMs = Date.now(),
): string | null {
  return isTopicMuted(topic, nowMs) ? null : TOPIC_FOREVER_MUTE_ISO;
}

export function applyTopicPreferences(
  topics: readonly ConversationTopicDTO[],
  topicId: string,
  mutedUntil: string | null,
): ConversationTopicDTO[] {
  return topics.map((t) => (t.id === topicId ? { ...t, mutedUntil } : t));
}

export function upsertTopic(
  topics: readonly ConversationTopicDTO[],
  topic: ConversationTopicDTO,
  keepLocalUnread = false,
): ConversationTopicDTO[] {
  const prev = topics.find((t) => t.id === topic.id);
  const next =
    prev && keepLocalUnread
      ? {
          ...topic,
          unreadCount: prev.unreadCount,
          mutedUntil: prev.mutedUntil ?? null,
        }
      : topic;
  return sortTopics([...topics.filter((t) => t.id !== topic.id), next]);
}

export function removeTopic(
  topics: readonly ConversationTopicDTO[],
  topicId: string,
): ConversationTopicDTO[] {
  return topics.filter((t) => t.id !== topicId);
}

export type FeedTopic = Pick<ConversationTopicDTO, "id" | "isGeneral">;

export function messageBelongsToTopic(
  msg: Pick<ChatMessageDTO, "topicId">,
  topic: FeedTopic | null | undefined,
): boolean {
  if (!topic) return true;
  if (topic.isGeneral) return !msg.topicId || msg.topicId === topic.id;
  return msg.topicId === topic.id;
}

export function buildMessageScopeKey(
  conversationId: string,
  threadRootId?: string | null,
  topicId?: string | null,
): string {
  return `${conversationId}:${threadRootId ?? ""}${topicId ? `#${topicId}` : ""}`;
}

export function applyIncomingMessageToTopics(
  topics: readonly ConversationTopicDTO[],
  msg: Pick<
    ChatMessageDTO,
    "id" | "topicId" | "senderId" | "senderName" | "content" | "type" | "createdAt"
  >,
  ctx: { activeTopicId: string | null; currentUserId?: string },
): ConversationTopicDTO[] {
  const targetId = msg.topicId ?? topics.find((t) => t.isGeneral)?.id;
  const target = topics.find((t) => t.id === targetId);
  if (!target || target.lastMessage?.id === msg.id) return [...topics];
  const bumpUnread = ctx.activeTopicId !== target.id && msg.senderId !== ctx.currentUserId;
  const { id, senderName, content, type, createdAt } = msg;
  return upsertTopic(topics, {
    ...target,
    messageCount: target.messageCount + 1,
    unreadCount: bumpUnread ? target.unreadCount + 1 : target.unreadCount,
    lastMessageAt: createdAt,
    lastMessage: { id, senderName, content, type, createdAt },
  });
}

export type TopicsBackTarget = "topics-list" | "chats-list";

export function resolveTopicsBackTarget(state: {
  isMobile: boolean;
  topicsEnabled: boolean;
  activeTopicId: string | null;
}): TopicsBackTarget {
  return state.isMobile && state.topicsEnabled && state.activeTopicId
    ? "topics-list"
    : "chats-list";
}

// --- Bot Slash Commands & Validation ----------------------------------------

export interface ComposerBotCommand {
  command: string;
  description: string;
  botUsername: string;
}

const BUILT_IN_BOT_USERNAME_SET: ReadonlySet<string> = new Set([
  "plushkin",
  "helper_bot",
  "lsm_ai_feedback",
  "comms_feedback",
]);

/** True for built-in platform bots (`@plushkin`, `@helper_bot`, feedback bots) whose tokens/deletion are locked. */
export function isBuiltInBotUsername(username: string): boolean {
  return BUILT_IN_BOT_USERNAME_SET.has(username.trim().toLowerCase());
}

/** Filters bots to enabled, posting-allowed bots capable of receiving chat commands. */
export function toComposerBotCommands(
  bots: readonly Pick<
    ConversationBotDTO,
    "username" | "commands" | "canPost" | "isEnabled" | "kind" | "hasWebhook"
  >[],
): ComposerBotCommand[] {
  return bots
    .filter((b) => {
      if (!b.canPost || b.isEnabled === false) return false;
      if (b.kind === "api" && !isBuiltInBotUsername(b.username)) return false;
      if (b.kind === "webhook" && b.hasWebhook === false) return false;
      return true;
    })
    .flatMap((b) => b.commands.map((c) => ({ ...c, botUsername: b.username })));
}

export function filterComposerBotCommands(
  commands: readonly ComposerBotCommand[],
  query: string,
): FlattenedBotCommandItem[] {
  const byBot = new Map<string, Array<{ command: string; description: string }>>();
  for (const c of commands) {
    const list = byBot.get(c.botUsername) ?? [];
    list.push({ command: c.command, description: c.description });
    byBot.set(c.botUsername, list);
  }
  return filterConnectedBotCommands(
    [...byBot].map(([username, list]) => ({
      botId: username,
      username,
      displayName: username,
      commands: list,
    })),
    query,
  );
}

export function extractSlashQuery(text: string, cursor: number): string | null {
  if (!text.startsWith("/")) return null;
  const head = text.slice(0, Math.max(0, cursor));
  return /\s/.test(head) ? null : head.slice(1);
}

export function applyBotCommandInsert(text: string, item: FlattenedBotCommandItem): string {
  return `${item.insertText}${text.replace(/^\/\S*/, "").replace(/^\s+/, "")}`;
}

export function normalizeBotUsername(raw: string): string {
  return raw.trim().replace(/^@/, "").toLowerCase();
}

export function isValidBotUsername(raw: string): boolean {
  return botUsernameSchema.safeParse(raw).success;
}

const BOT_COMMAND_LINE_RE = /^\/?([a-z0-9_]{1,31})\s*(?:[-–—:]\s*|\s+)(.+)$/i;

export function parseBotCommandLines(text: string): {
  commands: Array<{ command: string; description: string }>;
  invalidLines: string[];
} {
  const commands: Array<{ command: string; description: string }> = [];
  const invalidLines: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = BOT_COMMAND_LINE_RE.exec(line);
    const description = m?.[2]?.trim().slice(0, 120);
    if (!m?.[1] || !description) {
      invalidLines.push(line);
      continue;
    }
    const command = `/${m[1].toLowerCase()}`;
    if (seen.has(command)) continue;
    seen.add(command);
    commands.push({ command, description });
  }
  return { commands, invalidLines };
}

export function formatBotCommandLines(
  commands: ReadonlyArray<{ command: string; description: string }>,
): string {
  return commands.map((c) => `${c.command} — ${c.description}`).join("\n");
}

const PRIVATE_HOST_RE =
  /^(?:localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[.*\])$/i;

export function validateWebhookUrlInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Некорректный URL";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "Только http(s)-адреса";
  if (url.username || url.password) return "URL не должен содержать логин и пароль";
  if (PRIVATE_HOST_RE.test(url.hostname)) return "Адрес во внутренней сети недоступен для ботов";
  return null;
}

// --- Grouping, Swipes & Live Video Chat Helpers -----------------------------

const MESSAGE_GROUP_WINDOW_MS = 180_000;
const SWIPE_BACK_EDGE_PX = 28;
const MOBILE_MAX_VIEWPORT_PX = 768;
const SWIPE_REPLY_MAX_PX = 72;
const SWIPE_REPLY_COMMIT_PX = 56;
const LONG_PRESS_SLOP_PX = 8;

export type GroupableMessage = Pick<
  ChatMessageDTO,
  "type" | "senderId" | "senderName" | "senderRole" | "aiMeta" | "createdAt"
>;

export interface MessageGroupPosition {
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  isGroupedWithPrev: boolean;
}

export type BubbleStackPosition = "single" | "first" | "mid" | "last";

const isServiceMsg = (m: GroupableMessage) => m.type === "system" || m.type === "call_log";

function isSameMessageGroup(
  a: GroupableMessage | undefined,
  b: GroupableMessage | undefined,
): boolean {
  if (!a || !b || isServiceMsg(a) || isServiceMsg(b)) return false;
  if (isPlushkinAiMessage(a) !== isPlushkinAiMessage(b)) return false;
  if ((a.senderRole === "ai_agent") !== (b.senderRole === "ai_agent")) return false;
  const sameSender =
    a.senderId && b.senderId ? a.senderId === b.senderId : a.senderName === b.senderName;
  if (!sameSender) return false;
  const delta = Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return (
    Number.isFinite(delta) &&
    delta <= MESSAGE_GROUP_WINDOW_MS &&
    isSameCalendarDay(a.createdAt, b.createdAt)
  );
}

export function computeMessageGrouping(
  messages: readonly GroupableMessage[],
): MessageGroupPosition[] {
  const links = messages.map((m, i) => (i > 0 ? isSameMessageGroup(messages[i - 1], m) : false));
  return messages.map((_, i) => {
    const isGroupedWithPrev = links[i] ?? false;
    const isGroupedWithNext = links[i + 1] ?? false;
    return {
      isFirstInGroup: !isGroupedWithPrev,
      isLastInGroup: !isGroupedWithNext,
      isGroupedWithPrev,
    };
  });
}

export function getBubbleStackPosition(withPrev: boolean, withNext: boolean): BubbleStackPosition {
  if (withPrev && withNext) return "mid";
  if (withPrev) return "last";
  if (withNext) return "first";
  return "single";
}

export function clampSwipeReplyOffset(dx: number, max = SWIPE_REPLY_MAX_PX): number {
  if (!Number.isFinite(dx) || dx >= 0) return 0;
  const pull = -dx;
  const eased =
    pull <= SWIPE_REPLY_COMMIT_PX
      ? pull
      : SWIPE_REPLY_COMMIT_PX + (pull - SWIPE_REPLY_COMMIT_PX) * 0.35;
  return -Math.min(max, Math.round(eased));
}

export function shouldCommitSwipeReply(offset: number, threshold = SWIPE_REPLY_COMMIT_PX): boolean {
  return Number.isFinite(offset) && offset <= -threshold;
}

export type TouchAxis = "pending" | "horizontal" | "vertical";

export function classifyTouchAxis(dx: number, dy: number): TouchAxis {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax > 10 && ax > ay * 1.4) return "horizontal";
  if (ay > 10 || ax > 10) return "vertical";
  return "pending";
}

export function exceedsLongPressSlop(dx: number, dy: number, slop = LONG_PRESS_SLOP_PX): boolean {
  return Math.hypot(dx, dy) > slop;
}

export function shouldBeginSwipeBack(
  startX: number,
  viewportWidth: number,
  edge = SWIPE_BACK_EDGE_PX,
): boolean {
  return (
    viewportWidth > 0 && viewportWidth < MOBILE_MAX_VIEWPORT_PX && startX >= 0 && startX <= edge
  );
}

export function shouldCommitSwipeBack(
  dx: number,
  dy: number,
  durationMs: number,
  width: number,
): boolean {
  const vx = durationMs > 0 ? dx / durationMs : 0;
  return shouldTriggerSwipeBack(dx, dy, vx, width);
}

export function getLiveVideoChat(
  videoChat: ActiveGroupVideoChatDTO | null | undefined,
): ActiveGroupVideoChatDTO | null {
  return videoChat?.status === "active" ? videoChat : null;
}

export function isInGroupVideoChat(
  videoChat: ActiveGroupVideoChatDTO | null | undefined,
  activeCallMeetingId: string | null | undefined,
): boolean {
  const live = getLiveVideoChat(videoChat);
  return Boolean(live && activeCallMeetingId && live.callSessionId === activeCallMeetingId);
}

export type ConversationListPatch = Partial<
  Pick<ConversationSummaryDTO, "activeVideoChat" | "botCount" | "topicCount" | "topicsEnabled">
>;

export function patchConversationList(
  list: ConversationSummaryDTO[],
  conversationId: string,
  patch: ConversationListPatch | ((conv: ConversationSummaryDTO) => ConversationListPatch),
): ConversationSummaryDTO[] {
  const idx = list.findIndex((c) => c.id === conversationId);
  if (idx === -1) return list;
  const current = list[idx]!;
  const copy = [...list];
  copy[idx] = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
  return copy;
}
