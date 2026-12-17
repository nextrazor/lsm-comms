import {
  type ActiveGroupVideoChatDTO,
  CHAT_QUICK_REACTIONS,
  type ChatBotDTO,
  type ChatMessageDTO,
  type ConversationBotDTO,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  type CreateChatBotInput,
  canShowMessageAction,
  canUserBulkDeleteMessages,
  formatBotCommandLines,
  getLiveVideoChat,
  isBotApiUser,
  isBuiltInBotUsername,
  isInviteLinkUsable,
  isValidBotUsername,
  MESSAGE_ACTION_LABELS,
  MESSAGE_ACTION_ORDER,
  type MessageActionContext,
  messageBelongsToTopic,
  normalizeBotUsername,
  parseBotCommandLines,
  parseMessageMarkdown,
  resolveJumpTopicId,
  shouldTriggerSwipeBack,
  type TopicPermissions,
  validateWebhookUrlInput,
} from "@lsm/shared/client";

/**
 * Mobile-only Telegram-style chat helpers. Cross-client logic (plurals, grouping, topics, bots,
 * invites, swipe-to-reply math) lives in `@lsm/shared/client`; this file keeps RN-specific glue.
 * No React Native imports so `node --test` can run them.
 */

/** Double-tap reacts with the first shared quick reaction (👍), same as Web/Desktop. */
export const DOUBLE_TAP_REACTION = CHAT_QUICK_REACTIONS[0] ?? "👍";

/** Reply-icon fade range for a left swipe; its far edge equals the shared commit threshold. */
export const SWIPE_REPLY_ICON_RANGE = [-56, 0] as const;
/** Left-edge capture zone (pt) for swipe-back so wide code blocks, tables & sliders stay scrollable. */
export const SWIPE_BACK_EDGE_WIDTH = 44;
const SWIPE_BACK_MIN_DX = 12;
const SWIPE_BACK_AXIS_RATIO = 1.5;

// --- Swipe-back -------------------------------------------------------------

/** Resolves touch origin X before `onPanResponderGrant` sets `gestureState.x0` (which defaults to 0). */
export function resolveSwipeBackStartX(
  recordedStartX: number | null,
  currentPageX: number,
  dx: number,
): number {
  if (recordedStartX !== null && Number.isFinite(recordedStartX)) return recordedStartX;
  if (Number.isFinite(currentPageX) && Number.isFinite(dx)) return currentPageX - dx;
  return Number.POSITIVE_INFINITY;
}

/**
 * Left-edge swipe-back: only horizontal rightward drags starting within `SWIPE_BACK_EDGE_WIDTH`
 * (44pt) claim the gesture so inner horizontal scrollers (code, tables, sliders) keep working.
 */
export function isSwipeBackIntent(dx: number, dy: number, x0: number): boolean {
  return (
    x0 >= 0 &&
    x0 <= SWIPE_BACK_EDGE_WIDTH &&
    dx > SWIPE_BACK_MIN_DX &&
    dx > Math.abs(dy) * SWIPE_BACK_AXIS_RATIO
  );
}

export function clampSwipeBackOffset(dx: number, containerWidth: number): number {
  return Math.max(0, Math.min(Math.max(0, containerWidth), dx));
}

export function shouldCompleteSwipeBack(
  dx: number,
  dy: number,
  vx: number,
  containerWidth: number,
): boolean {
  return shouldTriggerSwipeBack(dx, dy, vx, containerWidth);
}

// --- Topics -----------------------------------------------------------------

export function totalTopicUnread(topics: readonly ConversationTopicDTO[]): number {
  return topics.reduce((sum, t) => sum + Math.max(0, t.unreadCount), 0);
}

/** Base post right fed into `getTopicPermissions`: muted/readonly members cannot create topics. */
export function resolveTopicBaseCanPost(
  conv: Pick<ConversationSummaryDTO, "myRole" | "myChatMutedUntil">,
  now: number = Date.now(),
): boolean {
  const mutedTs = conv.myChatMutedUntil ? Date.parse(conv.myChatMutedUntil) : Number.NaN;
  const isMuted = Number.isFinite(mutedTs) && mutedTs > now;
  return !isMuted && conv.myRole !== "readonly";
}

export type TopicMenuActionKey = "mute" | "edit" | "pin" | "close" | "delete";

/** Web parity: any member can mute; moderators close/reopen ANY topic; pin/delete skip General. */
export function buildTopicMenuActions(
  topic: Pick<ConversationTopicDTO, "isGeneral">,
  perms: Pick<TopicPermissions, "canModerate" | "canManage">,
  canEdit: boolean,
  canMute = true,
): TopicMenuActionKey[] {
  const keys: TopicMenuActionKey[] = canMute ? ["mute"] : [];
  if (canEdit) keys.push("edit");
  if (perms.canModerate && !topic.isGeneral) keys.push("pin");
  if (perms.canModerate) keys.push("close");
  if (perms.canManage && !topic.isGeneral) keys.push("delete");
  return keys;
}

type FeedTopicScope = Pick<ConversationTopicDTO, "id" | "isGeneral"> | null | undefined;

/** `listMessages` scope for pins/search: only forum groups narrow requests to the open topic. */
export function buildTopicQueryScope(
  topicsEnabled: boolean | undefined,
  topic: FeedTopicScope,
): { topicId?: string } {
  return topicsEnabled && topic ? { topicId: topic.id } : {};
}

/** Client-side safety net so pins/search hits from other topics never leak into the open one. */
export function filterMessagesToTopic<T extends Pick<ChatMessageDTO, "topicId">>(
  messages: T[],
  topicsEnabled: boolean | undefined,
  topic: FeedTopicScope,
): T[] {
  if (!topicsEnabled || !topic) return messages;
  return messages.filter((m) => messageBelongsToTopic(m, topic));
}

/** Jump target topic when it differs from the open one (`null` = stay in the current feed). */
export function resolveTopicSwitchForJump(
  conversation: Pick<ConversationSummaryDTO, "type" | "topicsEnabled">,
  message: Pick<ChatMessageDTO, "topicId">,
  topics: readonly Pick<ConversationTopicDTO, "id" | "isGeneral">[],
  activeTopicId: string | null,
): string | null {
  const target = resolveJumpTopicId(conversation, message, topics);
  return target && target !== activeTopicId ? target : null;
}

/** True when an initial jump in a forum group must wait for topics to load before resolving General. */
export function shouldWaitForTopicsBeforeJump(opts: {
  topicsEnabled?: boolean;
  isThread: boolean;
  activeTopicId?: string | null;
  topicsLoaded: boolean;
}): boolean {
  return Boolean(opts.topicsEnabled) && !opts.isThread && !opts.activeTopicId && !opts.topicsLoaded;
}

/** Draft/reply storage key scoped per thread or forum topic so drafts never leak across topics. */
export function buildComposerDraftKey(
  conversationId: string,
  opts?: { threadRootId?: string | null; topicId?: string | null },
): string {
  if (opts?.threadRootId) return `${conversationId}:${opts.threadRootId}`;
  if (opts?.topicId) return `${conversationId}:topic:${opts.topicId}`;
  return conversationId;
}

/** Read-only composer banner copy (muted, thread comments blocked, readonly, closed topic, channel). */
export function resolveComposerReadOnlyMessage(opts: {
  isChatMuted: boolean;
  chatMuteBanner: string | null;
  isThreadCommentsBlocked: boolean;
  myRole?: ConversationSummaryDTO["myRole"];
  isTopicClosed?: boolean;
}): string {
  if (opts.isChatMuted) {
    return opts.chatMuteBanner || "Вам временно ограничена отправка сообщений";
  }
  if (opts.isThreadCommentsBlocked) return "Комментарии под этим постом отключены";
  if (opts.myRole === "readonly") return "У вас режим только чтения в этом чате";
  if (opts.isTopicClosed) return "Тема закрыта для новых сообщений";
  return "Публиковать сообщения могут только администраторы канала";
}

// --- Sidebar unread sync (forum groups) ---------------------------------------

/**
 * Unread counter after a `conversation:message_notify`. The notify payload carries no topicId, so
 * an OPEN forum group keeps its counter: the topic-aware `message:new` path decides instead.
 */
export function nextNotifyUnreadCount(
  current: number,
  opts: { isViewingNow: boolean; topicsEnabled: boolean },
): number {
  if (!opts.isViewingNow) return current + 1;
  return opts.topicsEnabled ? current : 0;
}

export interface OpenForumTopic {
  conversationId: string;
  /** `null` while the Topics list (no feed) is shown. */
  topicId: string | null;
  topics: readonly Pick<ConversationTopicDTO, "id" | "isGeneral">[];
}

/** A foreign message in the open forum group that lands OUTSIDE the topic being read stays unread. */
export function isUnreadOutsideOpenTopic(
  msg: Pick<ChatMessageDTO, "conversationId" | "topicId" | "senderId" | "threadRootId">,
  open: OpenForumTopic | null,
  currentUserId: string,
): boolean {
  if (!open || msg.conversationId !== open.conversationId) return false;
  if (msg.threadRootId || msg.senderId === currentUserId) return false;
  if (!open.topicId) return true;
  const target = resolveJumpTopicId(
    { type: "group", topicsEnabled: true },
    { topicId: msg.topicId ?? null },
    open.topics,
  );
  return target !== open.topicId;
}

// --- Invites ----------------------------------------------------------------

export type InviteJoinOutcome = "joined" | "pending_approval";

export function describeInviteJoinOutcome(outcome: InviteJoinOutcome): string {
  return outcome === "joined"
    ? "Вы вступили в чат"
    : "Заявка отправлена — дождитесь одобрения администратора";
}

/** Active invite link actions (Copy/Share/Revoke) hide for revoked, expired, or exhausted links. */
export function isInviteLinkActionable(
  link: {
    revokedAt?: string | null;
    expiresAt?: string | null;
    maxUses?: number | null;
    useCount: number;
  },
  nowMs = Date.now(),
): boolean {
  return isInviteLinkUsable(link, nowMs);
}

// --- Video chat & list badges ----------------------------------------------

export function formatLiveBadge(participantCount: number): string {
  return `В эфире · ${Math.max(0, Math.floor(participantCount))}`;
}

/** Joining an existing group video chat follows its mode: audio-only chats keep the camera off. */
export function resolveVideoChatJoinWithVideo(
  videoChat: Pick<ActiveGroupVideoChatDTO, "withVideo"> | null,
): boolean {
  return videoChat?.withVideo ?? true;
}

export interface ConfirmAlertButton {
  text: string;
  style: "cancel" | "destructive";
  onPress?: () => void;
}

/** Ending a group video chat kicks everyone, so it always goes through a destructive confirm. */
export function buildEndVideoChatConfirm(onEnd: () => void): {
  title: string;
  message: string;
  buttons: ConfirmAlertButton[];
} {
  return {
    title: "Завершить видеочат для всех?",
    message: "Текущий видеочат будет закрыт для всех участников группы.",
    buttons: [
      { text: "Отмена", style: "cancel" },
      { text: "Завершить", style: "destructive", onPress: onEnd },
    ],
  };
}

/** Removing a member also bans re-joining by invite link, so the confirm spells that out. */
export function buildRemoveMemberConfirm(
  displayName: string,
  onRemove: () => void,
): { title: string; message: string; buttons: ConfirmAlertButton[] } {
  return {
    title: "Удалить участника?",
    message: `${displayName} будет удалён из чата и не сможет вернуться по ссылке-приглашению, пока его не разблокируют.`,
    buttons: [
      { text: "Отмена", style: "cancel" },
      { text: "Удалить", style: "destructive", onPress: onRemove },
    ],
  };
}

export interface ConversationRowBadges {
  liveCount: number | null;
  /** "бот" pill: only a DM with a Bot API bot (groups with attached bots get none, like Web/Telegram). */
  isBotDm: boolean;
}

/** Row badges; private/public status lives in chat info only (no lock glyph in the list). */
export function getConversationRowBadges(
  conv: Pick<ConversationSummaryDTO, "type" | "activeVideoChat" | "peerUser">,
): ConversationRowBadges {
  const live = getLiveVideoChat(conv.activeVideoChat);
  return {
    liveCount: live ? live.participantCount : null,
    isBotDm: conv.type === "dm" && isBotApiUser(conv.peerUser),
  };
}

// --- Message context menu -------------------------------------------------

export type MessageMenuActionKey = (typeof MESSAGE_ACTION_ORDER)[number];

export interface MessageMenuAction {
  key: MessageMenuActionKey;
  label: string;
  destructive: boolean;
}

const REACTION_BTN_COMPACT = 34;
const REACTION_BTN_REGULAR = 40;
const REACTION_COMPACT_BELOW_WIDTH = 360;

/** Quick-reaction button side: 34pt on narrow (<360pt) phones so 6 emoji + "more" never clip. */
export function getReactionButtonSize(screenWidth: number): number {
  return screenWidth < REACTION_COMPACT_BELOW_WIDTH ? REACTION_BTN_COMPACT : REACTION_BTN_REGULAR;
}

/** Outer width of the reaction strip (buttons + gaps + padding + border) for a given count. */
export function computeReactionStripWidth(count: number, buttonSize: number): number {
  const gap = 2;
  const paddingX = 6;
  const border = 1;
  return count * buttonSize + Math.max(0, count - 1) * gap + 2 * (paddingX + border);
}

export type BulkDeleteMode = "clean" | "own";

/**
 * Web parity for multi-select delete: moderators batch-clean any selection, other members
 * delete one-by-one only when every selected message is their own; otherwise nothing.
 */
export function resolveBulkDeleteMode(
  selected: readonly Pick<ChatMessageDTO, "senderId" | "deletedAt" | "type">[],
  currentUserId: string | undefined,
  canModerate: boolean,
): BulkDeleteMode | null {
  if (!canUserBulkDeleteMessages(selected, currentUserId, canModerate)) return null;
  return canModerate ? "clean" : "own";
}

/** Telegram-ordered actions (shared order + RU labels); visibility only via `canShowMessageAction`. */
export function buildMessageMenuActions(
  message: Pick<
    ChatMessageDTO,
    | "type"
    | "senderId"
    | "content"
    | "deletedAt"
    | "threadRootId"
    | "commentCount"
    | "pinnedAt"
    | "personalPinnedAt"
  >,
  ctx: MessageActionContext,
): MessageMenuAction[] {
  const isPinned = Boolean(message.pinnedAt || message.personalPinnedAt);
  return MESSAGE_ACTION_ORDER.filter((key) => canShowMessageAction(key, message, ctx)).map(
    (key) => ({
      key,
      label: key === "pin" && isPinned ? MESSAGE_ACTION_LABELS.unpin : MESSAGE_ACTION_LABELS[key],
      destructive: key === "delete",
    }),
  );
}

// --- Bubble shape & taps ---------------------------------------------------

const BUBBLE_RADIUS = 18;
const BUBBLE_JOIN_RADIUS = 6;
const BUBBLE_TAIL_RADIUS = 4;

export interface BubbleCornerRadii {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomLeftRadius: number;
  borderBottomRightRadius: number;
}

/** Grouped stack: inner corners on the sender's side tighten, the last bubble gets a small tail. */
export function getBubbleCornerRadii(opts: {
  isMine: boolean;
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
}): BubbleCornerRadii {
  const top = opts.isFirstInGroup ? BUBBLE_RADIUS : BUBBLE_JOIN_RADIUS;
  const bottom = opts.isLastInGroup ? BUBBLE_TAIL_RADIUS : BUBBLE_JOIN_RADIUS;
  return opts.isMine
    ? {
        borderTopLeftRadius: BUBBLE_RADIUS,
        borderTopRightRadius: top,
        borderBottomLeftRadius: BUBBLE_RADIUS,
        borderBottomRightRadius: bottom,
      }
    : {
        borderTopLeftRadius: top,
        borderTopRightRadius: BUBBLE_RADIUS,
        borderBottomLeftRadius: bottom,
        borderBottomRightRadius: BUBBLE_RADIUS,
      };
}

const DOUBLE_TAP_WINDOW_MS = 300;

export function isDoubleTap(lastTapAt: number, now: number): boolean {
  return lastTapAt > 0 && now - lastTapAt <= DOUBLE_TAP_WINDOW_MS;
}

// --- Bots ------------------------------------------------------------------

/** Bot management (attach/create/edit) is available in groups AND channels, never in DMs. */
export function canManageConversationBots(type: ConversationSummaryDTO["type"]): boolean {
  return type === "group" || type === "channel";
}

/** Built-in platform bots (`@plushkin`, `@helper_bot`) never show Edit/Rotate/Delete actions. */
export function canEditOrDeleteBot(
  bot: Pick<ChatBotDTO, "canManage" | "kind" | "username">,
): boolean {
  return bot.canManage && bot.kind !== "builtin_ai" && !isBuiltInBotUsername(bot.username);
}

export interface BotCardActionState {
  isPaused: boolean;
  canEnable: boolean;
  /** True when the primary Connect/Disconnect button is interactive (disconnect stays enabled if paused). */
  canToggleAttachment: boolean;
  canEditOrDelete: boolean;
}

/** UI state for a bot card in `MobileChatBotsModal` (both catalog and connected cards). */
export function getBotCardActionState(
  bot: Pick<ChatBotDTO, "canManage" | "kind" | "username" | "isEnabled">,
  isConnected: boolean,
): BotCardActionState {
  const isPaused = !bot.isEnabled;
  return {
    isPaused,
    canEnable: bot.canManage && isPaused,
    canToggleAttachment: isConnected || !isPaused,
    canEditOrDelete: canEditOrDeleteBot(bot),
  };
}

/** Guests must skip bots & group video chat endpoints that return 403 for guest tokens. */
export function shouldFetchTelegramPrivilegedData(isGuest: boolean): boolean {
  return !isGuest;
}

/** Slash commands in a bot DM come only from an enabled bot (disabled bots stay silent, Web parity). */
export function findEnabledDmBot<T extends Pick<ChatBotDTO, "userId" | "isEnabled">>(
  bots: readonly T[],
  peerUserId: string,
): T | null {
  return bots.find((b) => b.userId === peerUserId && b.isEnabled) ?? null;
}

/** Telegram privacy mode: bots only see commands/mentions unless `receiveAllMessages` is on. */
export function isBotPrivacyModeOn(bot: Pick<ConversationBotDTO, "receiveAllMessages">): boolean {
  return !bot.receiveAllMessages;
}

// --- Folder chips ----------------------------------------------------------

/** Scroll offset that centres a chip inside the horizontal folder bar (never negative). */
export function computeChipScrollX(
  chipX: number,
  chipWidth: number,
  viewportWidth: number,
): number {
  return Math.max(0, Math.round(chipX + chipWidth / 2 - viewportWidth / 2));
}

// --- Bot editor form ---------------------------------------------------------

export interface BotEditorFormState {
  displayName: string;
  username: string;
  description: string;
  webhookUrl: string;
  webhookSecret: string;
  commands: string;
  isPublic: boolean;
}

export const EMPTY_BOT_FORM: BotEditorFormState = {
  displayName: "",
  username: "",
  description: "",
  webhookUrl: "",
  webhookSecret: "",
  commands: "",
  isPublic: false,
};

export function botToEditorForm(bot: ChatBotDTO): BotEditorFormState {
  return {
    displayName: bot.displayName,
    username: bot.username,
    description: bot.description ?? "",
    webhookUrl: bot.webhookUrl ?? "",
    webhookSecret: "",
    commands: formatBotCommandLines(bot.commands),
    isPublic: bot.isPublic,
  };
}

export type BotEditorValidation =
  | { ok: true; input: CreateChatBotInput }
  | { ok: false; error: string };

/**
 * Validates the create/edit form and builds the API payload. In edit mode the username is fixed
 * and an empty webhook secret keeps the stored one (never echoed back by the API).
 */
export function buildBotEditorInput(
  form: BotEditorFormState,
  mode: "create" | "edit",
): BotEditorValidation {
  const displayName = form.displayName.trim();
  if (displayName.length < 2) return { ok: false, error: "Имя бота — от 2 символов" };
  if (mode === "create" && !isValidBotUsername(normalizeBotUsername(form.username))) {
    return { ok: false, error: "Username: латиница, цифры и _, от 3 символов" };
  }
  const webhookError = validateWebhookUrlInput(form.webhookUrl);
  if (webhookError) return { ok: false, error: webhookError };
  const parsed = parseBotCommandLines(form.commands);
  if (parsed.invalidLines.length > 0) {
    return { ok: false, error: `Не распознано: ${parsed.invalidLines.join("; ")}` };
  }
  const webhookUrl = form.webhookUrl.trim();
  const secret = form.webhookSecret.trim();
  return {
    ok: true,
    input: {
      username: normalizeBotUsername(form.username),
      displayName,
      description: form.description.trim() || null,
      webhookUrl: webhookUrl || null,
      ...(secret ? { webhookSecret: secret } : {}),
      commands: parsed.commands,
      isPublic: form.isPublic,
    },
  };
}

const SENSITIVE_URL_QUERY_PARAMS = new Set(["token", "access_token", "jwt", "auth"]);

/** Strips authentication query parameters so URLs never leak session tokens when formatted/shared. */
export function stripSensitiveUrlParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    let changed = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_URL_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? parsed.toString() : rawUrl;
  } catch {
    return rawUrl;
  }
}

/** Web parity: hide poll vote bars & percentages until the viewer votes, cannot vote, or poll closes. */
export function shouldShowPollResults(
  poll: { closedAt?: string | null; options: readonly { votedByMe: boolean }[] },
  canVote: boolean,
): boolean {
  return Boolean(poll.closedAt) || !canVote || poll.options.some((o) => o.votedByMe);
}

/**
 * Returns true when a markdown message ends in a paragraph so trailing inline
 * time/ticks spacer & overlay fit cleanly without colliding with blocks/lists/code.
 */
export function canEmbedTrailingMeta(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;
  const parsed = parseMessageMarkdown(trimmed);
  if (parsed.length === 0) return true;
  return parsed[parsed.length - 1]?.type === "paragraph";
}
