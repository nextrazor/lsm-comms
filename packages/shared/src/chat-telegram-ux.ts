import { patchConversationList } from "./chat-telegram-helpers.js";
import type {
  ActiveGroupVideoChatDTO,
  ConversationBanDTO,
  ConversationTopicDTO,
  InviteLinkPreviewDTO,
} from "./chat-telegram-types.js";
import { pluralRu } from "./plushkin.js";
import { QUICK_CHAT_REACTIONS } from "./quick-reactions.js";
import type {
  ChatMessageDTO,
  ConversationSummaryDTO,
  ConversationType,
  MemberRole,
  UserRole,
} from "./types.js";

/** Unified top-row quick reactions across Web, Desktop and Mobile context menus. */
export const CHAT_QUICK_REACTIONS: readonly string[] = QUICK_CHAT_REACTIONS.slice(0, 6);

/** Unified touch long-press threshold (ms) for Mobile/PWA and native Expo. */
export const CHAT_LONG_PRESS_MS = 380;

/** Shared dark/light chat colour tokens (canvas, bubbles, AA fills, badges, danger). */
export const CHAT_THEME_TOKENS = {
  dark: {
    chatBg: "#0d1016",
    bubbleIn: "#1a1f2a",
    bubbleInBorder: "rgba(255, 255, 255, 0.09)",
    bubbleOut: "#24497d",
    bubbleOutBorder: "rgba(96, 165, 250, 0.36)",
    bubbleOutText: "#f3f7fd",
    bubbleOutMeta: "rgba(243, 247, 253, 0.76)",
    accentFill: "#2f6fde",
    liveFill: "#047857",
    danger: "#f43f5e",
    botBadgeBg: "rgba(59, 130, 246, 0.16)",
    botBadgeText: "#93c5fd",
  },
  light: {
    chatBg: "#e8eff7",
    bubbleIn: "#ffffff",
    bubbleInBorder: "rgba(15, 23, 42, 0.08)",
    bubbleOut: "#d6e8ff",
    bubbleOutBorder: "transparent",
    bubbleOutText: "#0f172a",
    bubbleOutMeta: "rgba(15, 23, 42, 0.62)",
    accentFill: "#2563eb",
    liveFill: "#047857",
    danger: "#dc2626",
    botBadgeBg: "rgba(37, 99, 235, 0.12)",
    botBadgeText: "#1d4ed8",
  },
} as const;

/** Canonical Telegram-ordered message context-menu actions and unified Russian labels. */
export const MESSAGE_ACTION_ORDER = [
  "reply",
  "edit",
  "pin",
  "copy",
  "forward",
  "discuss",
  "select",
  "delete",
] as const;

export const MESSAGE_ACTION_LABELS = {
  reply: "Ответить",
  quoteSelected: "Цитировать выделенное",
  quoteFragment: "Цитировать фрагмент",
  edit: "Изменить",
  pin: "Закрепить",
  unpin: "Открепить",
  copy: "Копировать",
  copySelected: "Копировать выделенное",
  forward: "Переслать",
  discuss: "Обсудить",
  select: "Выделить",
  delete: "Удалить",
} as const;

export interface TopicPermissions {
  canCreate: boolean;
  canModerate: boolean;
  canManage: boolean;
  canPostClosed: boolean;
}

/** Canonical forum-topic permission matrix shared by Web, Desktop and Mobile. */
export function getTopicPermissions(opts: {
  memberRole?: string | null;
  userRole?: string | null;
  canPost: boolean;
}): TopicPermissions {
  const isPlatformAdmin = opts.userRole === "admin";
  const canManage = isPlatformAdmin || opts.memberRole === "owner" || opts.memberRole === "admin";
  const canModerate = canManage || opts.memberRole === "moderator";
  return {
    canCreate: opts.canPost,
    canModerate,
    canManage,
    canPostClosed: canModerate,
  };
}

/** Moderators/admins may edit any topic; authors may edit their own non-General topic when allowed to post. */
export function canEditTopic(
  topic: Pick<ConversationTopicDTO, "createdById" | "isGeneral">,
  perms: TopicPermissions,
  currentUserId?: string | null,
): boolean {
  if (topic.isGeneral) return perms.canModerate;
  if (perms.canModerate) return true;
  return Boolean(perms.canCreate && currentUserId && topic.createdById === currentUserId);
}

export type MessageAction =
  | "react"
  | "reply"
  | "copy"
  | "forward"
  | "pin"
  | "edit"
  | "select"
  | "discuss"
  | "delete";

export interface MessageActionContext {
  currentUserId?: string;
  canPost: boolean;
  canModerate: boolean;
  isEmployee: boolean;
  isThread?: boolean;
  conversationType?: ConversationType;
  commentsEnabled?: boolean;
}

type ActionMessage = Pick<
  ChatMessageDTO,
  "type" | "senderId" | "content" | "deletedAt" | "threadRootId" | "commentCount"
>;

const COPYABLE_TYPES: ReadonlySet<ChatMessageDTO["type"]> = new Set([
  "text",
  "ai_summary",
  "file",
  "media",
]);

/** Single source of truth for message context-menu actions across Web, Desktop and Mobile. */
export function canShowMessageAction(
  action: MessageAction,
  msg: ActionMessage,
  ctx: MessageActionContext,
): boolean {
  if (msg.deletedAt || msg.type === "system" || msg.type === "call_log") return false;
  const isOwn = Boolean(ctx.currentUserId && msg.senderId === ctx.currentUserId);
  switch (action) {
    case "react":
      return ctx.isEmployee;
    case "pin":
      return ctx.isEmployee && !ctx.isThread;
    case "reply":
      return ctx.canPost;
    case "copy":
      return COPYABLE_TYPES.has(msg.type) && msg.content.trim().length > 0;
    case "forward":
      return ctx.isEmployee && Boolean(ctx.currentUserId);
    case "edit":
      return isOwn && msg.type === "text" && ctx.canPost;
    case "select":
      return ctx.isEmployee && Boolean(ctx.currentUserId);
    case "discuss":
      return (
        ctx.conversationType === "channel" &&
        !ctx.isThread &&
        !msg.threadRootId &&
        (Boolean(ctx.commentsEnabled) || (msg.commentCount ?? 0) > 0)
      );
    case "delete":
      return Boolean(ctx.currentUserId) && (isOwn || ctx.canModerate);
  }
}

export function formatPollVoteTotal(count: number): string {
  const n = Math.max(0, Math.floor(count));
  if (n <= 0) return "Нет голосов";
  return `${n} ${pluralRu(n, "голос", "голоса", "голосов")}`;
}

/** Shifts a conversation's cached `topicCount` in sidebar/topic-list state without re-fetching. */
export function adjustConversationTopicCount(
  list: ConversationSummaryDTO[],
  conversationId: string,
  delta: number,
): ConversationSummaryDTO[] {
  return patchConversationList(list, conversationId, (c) => ({
    topicCount: Math.max(0, (c.topicCount ?? 0) + delta),
  }));
}

export function isSystemMessagePreview(senderRole?: string | null, type?: string | null): boolean {
  return senderRole === "system" || type === "system" || type === "call_log";
}

/** Shared title, live pill and organizer-first subtitle for Web & Mobile video-chat banners. */
export function formatVideoChatBanner(
  videoChat: Pick<ActiveGroupVideoChatDTO, "title" | "startedByName" | "participantCount">,
): { title: string; subtitle: string; liveLabel: string } {
  const title = videoChat.title?.trim() || "Видеочат";
  const count = Math.max(0, Math.floor(videoChat.participantCount));
  const participants =
    count === 0
      ? "ожидание участников"
      : `${count} ${pluralRu(count, "участник", "участника", "участников")}`;
  const organizer = videoChat.startedByName?.trim();
  return {
    title,
    subtitle: organizer ? `Организатор: ${organizer} · ${participants}` : participants,
    liveLabel: "В эфире",
  };
}

/** Effective post permission inside a topic: respects closed state unless the user moderates. */
export function isTopicWritableForUser(
  topic: Pick<ConversationTopicDTO, "isClosed"> | null | undefined,
  perms: Pick<TopicPermissions, "canPostClosed">,
  baseCanPost: boolean,
): boolean {
  return baseCanPost && (!topic?.isClosed || perms.canPostClosed);
}

/** Resolves the target topic id when jumping to a message in a forum group (else `null`). */
export function resolveJumpTopicId(
  conversation: Pick<ConversationSummaryDTO, "type" | "topicsEnabled"> | null | undefined,
  message: Pick<ChatMessageDTO, "topicId">,
  topics: readonly Pick<ConversationTopicDTO, "id" | "isGeneral">[],
): string | null {
  if (conversation?.type !== "group" || !conversation.topicsEnabled) return null;
  return message.topicId ?? topics.find((t) => t.isGeneral)?.id ?? null;
}

/** Caps unread badge labels at 999+ so list counters match backend query bounds. */
export function formatUnreadBadge(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return n > 999 ? "999+" : String(n);
}

/** Bulk-delete is allowed for moderators (any message) or employees selecting only own messages. */
export function canUserBulkDeleteMessages(
  selected: readonly Pick<ChatMessageDTO, "senderId" | "deletedAt" | "type">[],
  currentUserId: string | undefined,
  canModerate: boolean,
): boolean {
  if (!currentUserId || selected.length === 0) return false;
  if (canModerate) return selected.some((m) => !m.deletedAt);
  return selected.every(
    (m) =>
      !m.deletedAt && m.type !== "system" && m.type !== "call_log" && m.senderId === currentUserId,
  );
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

export const BANNED_MEMBERS_HEADING = "Заблокированные участники";
export const BANNED_MEMBERS_HINT =
  "Не могут вернуться по инвайт-ссылке и не видят новых сообщений, пока ограничение не снято.";

/** Formats ban timestamp & actor without a leading middot so wrapping rows never start with punctuation. */
export function formatBanMeta(ban: Pick<ConversationBanDTO, "bannedAt" | "bannedByName">): {
  dateLabel: string;
  actorLabel: string | null;
} {
  const ms = Date.parse(ban.bannedAt);
  const dateLabel = Number.isFinite(ms)
    ? new Date(ms).toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const actor = ban.bannedByName?.trim();
  return { dateLabel, actorLabel: actor ? `удалил(а) ${actor}` : null };
}

/** Shared labels, approval notice and cooldown submit state for Web & Mobile invite join sheets. */
export function formatInviteSheetCopy(
  preview: Pick<
    InviteLinkPreviewDTO,
    "conversationType" | "requiresApproval" | "alreadyMember" | "valid" | "reason"
  >,
): {
  title: string;
  approvalBadge: string | null;
  submitLabel: string;
  cancelLabel: string;
  disabledReason: string | null;
  canSubmit: boolean;
} {
  const isChannel = preview.conversationType === "channel";
  let submitLabel: string;
  if (preview.alreadyMember) submitLabel = isChannel ? "Открыть канал" : "Открыть группу";
  else if (preview.requiresApproval) submitLabel = "Подать заявку";
  else submitLabel = isChannel ? "Подписаться" : "Вступить в группу";
  const reason = preview.reason?.trim() || null;
  return {
    title: isChannel ? "Приглашение в канал" : "Приглашение в группу",
    approvalBadge:
      preview.requiresApproval && !preview.alreadyMember
        ? "Вступление по одобрению администратора"
        : null,
    submitLabel,
    cancelLabel: "Отмена",
    disabledReason: !preview.alreadyMember && reason ? reason : null,
    canSubmit: preview.alreadyMember || (preview.valid && !reason),
  };
}

/** Pin-for-all permission matching backend `POST /messages/:id/pin` across Web and Mobile. */
export function canPinForAllInConversation(
  convType: ConversationType,
  memberRole: MemberRole | null | undefined,
  userRole: UserRole | null | undefined,
  topicWritable: boolean,
): boolean {
  if (convType === "dm") return true;
  const isMod =
    userRole === "admin" ||
    memberRole === "owner" ||
    memberRole === "admin" ||
    memberRole === "moderator";
  if (convType === "channel") return isMod;
  return isMod || topicWritable;
}
