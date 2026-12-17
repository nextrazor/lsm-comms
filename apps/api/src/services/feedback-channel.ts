import {
  FEEDBACK_STATUS_META,
  type FeedbackTicketStatus,
  isInternalFeedbackComment,
  resolveFeedbackStatusFromReaction,
  resolveFeedbackStatusFromReactionList,
} from "@lsm/shared";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  feedbackMessageLinks,
  feedbackTickets,
  type messages,
  reactions,
  users,
} from "../db/schema.js";
import { findOrCreateBotDm } from "./chat-bot-registry.js";
import { loadFeedbackBotBundleByChannelId } from "./feedback-bots.js";
import {
  loadMessageAttachments,
  postFeedbackMessage,
  updateChannelPostStatusBadge,
} from "./feedback-ticket-helpers.js";

/** Mirrors a support team comment under a feedback channel post back to the user's DM. */
export async function handleFeedbackChannelComment(p: {
  conversationId: string;
  threadRootId: string;
  message: typeof messages.$inferSelect;
  actorName: string;
  actorUserId: string | null;
}): Promise<boolean> {
  const bundle = await loadFeedbackBotBundleByChannelId(p.conversationId);
  if (!bundle || p.actorUserId === bundle.bot.userId) return false;
  if (isInternalFeedbackComment(p.message.content)) return false;

  const [ticket] = await db
    .select()
    .from(feedbackTickets)
    .where(eq(feedbackTickets.channelPostMessageId, p.threadRootId))
    .limit(1);
  if (!ticket) return false;

  const clonedAttachments = await loadMessageAttachments(p.message.id);
  let dmConversationId = ticket.dmConversationId;
  if (!dmConversationId && ticket.authorUserId) {
    const [author] = await db
      .select({ id: users.id, role: users.role, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, ticket.authorUserId))
      .limit(1);
    if (author) {
      const dm = await findOrCreateBotDm(
        { kind: "user", sub: author.id, role: author.role, displayName: author.displayName },
        bundle.bot,
      );
      dmConversationId = dm.conversationId;
    }
  }

  let dmReplyId: string | null = null;
  if (dmConversationId) {
    const body = p.message.content.trim();
    const content = `💬 **Ответ по обращению ${ticket.ticketCode}** (${p.actorName}):\n${body || "Прикреплённые файлы"}`;
    const dmReply = await postFeedbackMessage({
      bot: bundle.bot,
      conversationId: dmConversationId,
      replyToId: ticket.dmAnchorMessageId,
      content,
      attachmentsList: clonedAttachments,
    });
    dmReplyId = dmReply.id;
  }

  const nextStatus: FeedbackTicketStatus =
    ticket.status === "new" || ticket.status === "provider_issue" ? "waiting_user" : ticket.status;
  const now = new Date();
  await db
    .update(feedbackTickets)
    .set({
      ...(dmConversationId && !ticket.dmConversationId ? { dmConversationId } : {}),
      status: nextStatus,
      lastActivityAt: now,
      updatedAt: now,
    })
    .where(eq(feedbackTickets.id, ticket.id));
  await db.insert(feedbackMessageLinks).values({
    ticketId: ticket.id,
    direction: "channel_to_user",
    dmMessageId: dmReplyId,
    channelMessageId: p.message.id,
  });
  if (nextStatus !== ticket.status) {
    await updateChannelPostStatusBadge(
      ticket.channelConversationId,
      ticket.channelPostMessageId,
      nextStatus,
    );
  }
  return true;
}

const reactionQueueByMessage = new Map<string, Promise<unknown>>();

/** Handles support team reaction toggles on a feedback channel post -> updates status & notifies user. */
export async function handleFeedbackChannelReaction(p: {
  conversationId: string;
  messageId: string;
  emoji: string;
  added: boolean;
  actorUserId: string;
  actorName: string;
}): Promise<boolean> {
  const prev = reactionQueueByMessage.get(p.messageId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => processFeedbackChannelReaction(p));
  reactionQueueByMessage.set(p.messageId, next);
  try {
    return await next;
  } finally {
    if (reactionQueueByMessage.get(p.messageId) === next) {
      reactionQueueByMessage.delete(p.messageId);
    }
  }
}

async function processFeedbackChannelReaction(p: {
  conversationId: string;
  messageId: string;
  emoji: string;
  added: boolean;
  actorUserId: string;
  actorName: string;
}): Promise<boolean> {
  const bundle = await loadFeedbackBotBundleByChannelId(p.conversationId);
  if (!bundle || p.actorUserId === bundle.bot.userId) return false;

  const [ticket] = await db
    .select()
    .from(feedbackTickets)
    .where(eq(feedbackTickets.channelPostMessageId, p.messageId))
    .limit(1);
  if (!ticket) return false;

  const toggledStatus = resolveFeedbackStatusFromReaction(p.emoji);
  if (!toggledStatus) return false;

  let nextStatus: FeedbackTicketStatus;
  if (p.added) {
    nextStatus = toggledStatus;
  } else {
    const remaining = await db
      .select({ emoji: reactions.emoji })
      .from(reactions)
      .where(and(eq(reactions.messageId, p.messageId), ne(reactions.userId, bundle.bot.userId)));
    nextStatus = resolveFeedbackStatusFromReactionList(remaining.map((r) => r.emoji)) ?? "new";
  }

  if (nextStatus === ticket.status) return true;

  const now = new Date();
  const isTerminal = nextStatus === "resolved" || nextStatus === "rejected";
  await db
    .update(feedbackTickets)
    .set({
      status: nextStatus,
      resolvedById: isTerminal ? p.actorUserId : null,
      resolvedAt: isTerminal ? now : null,
      lastActivityAt: now,
      updatedAt: now,
    })
    .where(eq(feedbackTickets.id, ticket.id));

  await updateChannelPostStatusBadge(
    ticket.channelConversationId,
    ticket.channelPostMessageId,
    nextStatus,
  );

  if (ticket.dmConversationId) {
    const meta = FEEDBACK_STATUS_META[nextStatus];
    const extra =
      nextStatus === "resolved"
        ? " Если проблема сохраняется — ответьте на это сообщение."
        : nextStatus === "waiting_user"
          ? " Напишите уточнения в ответ на это сообщение."
          : "";
    const statusNotice = await postFeedbackMessage({
      bot: bundle.bot,
      conversationId: ticket.dmConversationId,
      replyToId: ticket.dmAnchorMessageId,
      content: `${meta.emoji} Статус обращения **${ticket.ticketCode}** обновлён: **${meta.label}** (${p.actorName}).${extra}`,
    });
    await db.insert(feedbackMessageLinks).values({
      ticketId: ticket.id,
      direction: "bot_notice",
      dmMessageId: statusNotice.id,
      channelMessageId: ticket.channelPostMessageId,
    });
  }
  return true;
}
