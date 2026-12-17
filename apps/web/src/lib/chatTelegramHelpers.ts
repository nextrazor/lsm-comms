import type {
  ConversationBanDTO,
  ConversationSummaryDTO,
  ConversationTopicDTO,
  ConversationType,
} from "@lsm/shared/client";

/**
 * Web-only Telegram-style group glue. Pure logic (topics, invites, bots, video chats, message
 * actions) lives in `@lsm/shared/client` — import it from there, never duplicate it here.
 */

/** Window event re-dispatched by the workspace socket so open invite/request panels refresh. */
export const JOIN_REQUEST_EVENT = "lsm:conversation-join-request";

/**
 * Android Chrome fires a native `contextmenu` right after a touch long-press: swallow it for this
 * long so the mouse menu never stacks on top of the touch menu.
 */
const NATIVE_MENU_SUPPRESS_MS = 650;

export function shouldSuppressNativeContextMenu(lastLongPressAt: number, now: number): boolean {
  const elapsed = now - lastLongPressAt;
  return lastLongPressAt > 0 && elapsed >= 0 && elapsed < NATIVE_MENU_SUPPRESS_MS;
}

/** Header 📞 routing: DMs ring the peer; groups open a drop-in audio video chat (never ring all). */
export type CallButtonAction = "direct" | "group_audio" | null;

export function resolveCallButtonAction(
  conversationType: ConversationType | undefined,
  canUseGroupVideoChat: boolean,
): CallButtonAction {
  if (conversationType === "dm") return "direct";
  if (conversationType === "group") return canUseGroupVideoChat ? "group_audio" : null;
  return null;
}

type NotifyPayload = { messageId: string; senderName: string; preview: string; createdAt: string };

/**
 * Sidebar row patch for a message that arrives while the chat is open. Forum groups keep their
 * counter (synced to the per-topic unread sum) because the message may target another topic.
 */
export function applyViewedMessageNotify(
  conv: ConversationSummaryDTO,
  p: NotifyPayload,
): ConversationSummaryDTO {
  return {
    ...conv,
    unreadCount: conv.topicsEnabled ? conv.unreadCount : 0,
    markedUnread: false,
    lastMessage: {
      id: p.messageId,
      senderName: p.senderName,
      content: p.preview,
      type: conv.lastMessage?.id === p.messageId ? conv.lastMessage.type : "text",
      createdAt: p.createdAt,
    },
  };
}

/** Forum sidebar counter = sum of per-topic unread counters. */
export function sumTopicUnread(
  topics: readonly Pick<ConversationTopicDTO, "unreadCount">[],
): number {
  return topics.reduce((acc, t) => acc + Math.max(0, t.unreadCount || 0), 0);
}

export function removeBan(
  bans: readonly ConversationBanDTO[],
  userId: string,
): ConversationBanDTO[] {
  return bans.filter((b) => b.userId !== userId);
}

/**
 * Collapses the desktop chat sidebar to an avatar-only rail while viewing a forum group with its
 * topics pane open, unless the user temporarily expands it for searching/browsing. Portrait mobile
 * viewports stay untouched.
 */
export function shouldCollapseChatListForTopics(opts: {
  isDesktopViewport: boolean;
  effectiveNav: string;
  activeConversation: Pick<ConversationSummaryDTO, "type" | "topicsEnabled"> | null | undefined;
  topicsPaneOpen: boolean;
  expandedOverride: boolean;
}): boolean {
  return (
    opts.isDesktopViewport &&
    opts.effectiveNav === "chats" &&
    opts.activeConversation?.type === "group" &&
    Boolean(opts.activeConversation.topicsEnabled) &&
    opts.topicsPaneOpen &&
    !opts.expandedOverride
  );
}

/** Builds a concise tooltip for compact avatar-only conversation items. */
export function formatCompactConversationTooltip(opts: {
  title: string;
  unreadCount?: number;
  markedUnread?: boolean;
  liveVideoParticipants?: number | null;
  muted?: boolean;
}): string {
  const parts = [opts.title];
  const unread = Math.max(0, Math.floor(opts.unreadCount ?? 0));
  if (unread > 0) parts.push(`Непрочитанных: ${unread}`);
  else if (opts.markedUnread) parts.push("Непрочитанное");
  if ((opts.liveVideoParticipants ?? 0) > 0) parts.push("Видеочат в эфире");
  if (opts.muted) parts.push("Без звука");
  return parts.join(" · ");
}
