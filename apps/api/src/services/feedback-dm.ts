import {
  FEEDBACK_BOT_PRESETS,
  FEEDBACK_STATUS_META,
  type FeedbackProduct,
  type FeedbackTicketStatus,
  isFeedbackTicketClosedStatus,
  parseBotSlashCommand,
} from "@lsm/shared";
import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  conversationMembers,
  type conversations,
  feedbackMessageLinks,
  feedbackTickets,
  type messages,
  users,
} from "../db/schema.js";
import type { UserTokenPayload } from "./auth.js";
import { type FeedbackBotBundle, loadFeedbackBotBundleByUserId } from "./feedback-bots.js";
import {
  addBotReaction,
  allocateTicketCode,
  clearTerminalFeedbackReactions,
  formatChannelTicketPost,
  formatIncidentsListForUser,
  loadMessageAttachments,
  postFeedbackMessage,
  updateChannelPostStatusBadge,
} from "./feedback-ticket-helpers.js";
import { notifyConversationMembers } from "./message-events.js";
import { listProviderIncidents, runFirstLineTriage } from "./provider-status.js";

const FOLLOWUP_TEXT_WINDOW_MS = 3 * 60_000;
const FOLLOWUP_ATTACHMENT_WINDOW_MS = 10 * 60_000;
const FORCE_NEW_TTL_MS = 10 * 60_000;
const forceNewTicketMap = new Map<string, number>();

async function findFeedbackBotInDm(
  conversationId: string,
  senderId: string,
): Promise<FeedbackBotBundle | null> {
  const members = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        ne(conversationMembers.userId, senderId),
      ),
    );
  for (const m of members) {
    const bundle = await loadFeedbackBotBundleByUserId(m.userId);
    if (bundle) return bundle;
  }
  return null;
}

async function resolveDmTargetTicket(p: {
  dmConversationId: string;
  product: FeedbackProduct;
  replyToId: string | null;
  hasAttachments: boolean;
  userId: string;
}): Promise<typeof feedbackTickets.$inferSelect | null> {
  if (p.replyToId) {
    const [byAnchor] = await db
      .select()
      .from(feedbackTickets)
      .where(
        and(
          eq(feedbackTickets.dmConversationId, p.dmConversationId),
          eq(feedbackTickets.dmAnchorMessageId, p.replyToId),
        ),
      )
      .limit(1);
    if (byAnchor) return byAnchor;
    const [link] = await db
      .select({ ticketId: feedbackMessageLinks.ticketId })
      .from(feedbackMessageLinks)
      .where(eq(feedbackMessageLinks.dmMessageId, p.replyToId))
      .limit(1);
    if (link) {
      const [linked] = await db
        .select()
        .from(feedbackTickets)
        .where(eq(feedbackTickets.id, link.ticketId))
        .limit(1);
      if (linked) return linked;
    }
  }

  const forceKey = `${p.dmConversationId}:${p.userId}`;
  const forceUntil = forceNewTicketMap.get(forceKey);
  if (forceUntil !== undefined) {
    forceNewTicketMap.delete(forceKey);
    if (forceUntil > Date.now()) return null;
  }

  const [latestOpen] = await db
    .select()
    .from(feedbackTickets)
    .where(
      and(
        eq(feedbackTickets.dmConversationId, p.dmConversationId),
        eq(feedbackTickets.product, p.product),
        ne(feedbackTickets.status, "resolved"),
        ne(feedbackTickets.status, "rejected"),
      ),
    )
    .orderBy(desc(feedbackTickets.lastActivityAt))
    .limit(1);

  if (!latestOpen) return null;
  if (latestOpen.status === "waiting_user") return latestOpen;
  const elapsedMs = Date.now() - latestOpen.lastActivityAt.getTime();
  const windowMs = p.hasAttachments ? FOLLOWUP_ATTACHMENT_WINDOW_MS : FOLLOWUP_TEXT_WINDOW_MS;
  return elapsedMs <= windowMs ? latestOpen : null;
}

async function handleDmSlashCommand(p: {
  bundle: FeedbackBotBundle;
  auth: UserTokenPayload;
  dmConversationId: string;
  command: string;
  args: string;
}): Promise<"handled" | { createNewWithText: string }> {
  const { bundle, auth, dmConversationId, command, args } = p;
  const preset = FEEDBACK_BOT_PRESETS[bundle.config.product];
  switch (command) {
    case "/help":
    case "/start": {
      const welcome = bundle.config.welcomeMessage?.trim() || preset.welcomeMessage;
      await postFeedbackMessage({
        bot: bundle.bot,
        conversationId: dmConversationId,
        content: welcome,
      });
      return "handled";
    }
    case "/incidents": {
      const incidents = await listProviderIncidents({
        product: bundle.config.product,
        includeResolved: false,
      });
      await postFeedbackMessage({
        bot: bundle.bot,
        conversationId: dmConversationId,
        content: formatIncidentsListForUser(bundle.config.product, incidents),
      });
      return "handled";
    }
    case "/status": {
      const [incidents, myTickets] = await Promise.all([
        listProviderIncidents({ product: bundle.config.product, includeResolved: false }),
        db
          .select()
          .from(feedbackTickets)
          .where(
            and(
              eq(feedbackTickets.authorUserId, auth.sub),
              eq(feedbackTickets.product, bundle.config.product),
            ),
          )
          .orderBy(desc(feedbackTickets.createdAt))
          .limit(5),
      ]);
      const parts = [formatIncidentsListForUser(bundle.config.product, incidents)];
      if (myTickets.length === 0) {
        parts.push("", "У вас пока нет зарегистрированных обращений.");
      } else {
        parts.push("", "**Ваши последние обращения:**");
        for (const t of myTickets) {
          const meta = FEEDBACK_STATUS_META[t.status];
          parts.push(
            `- **${t.ticketCode}** · ${meta.emoji} ${meta.label} — ${t.summary.slice(0, 80)}`,
          );
        }
      }
      await postFeedbackMessage({
        bot: bundle.bot,
        conversationId: dmConversationId,
        content: parts.join("\n"),
      });
      return "handled";
    }
    case "/new": {
      forceNewTicketMap.set(`${dmConversationId}:${auth.sub}`, Date.now() + FORCE_NEW_TTL_MS);
      if (args.trim()) return { createNewWithText: args.trim() };
      await postFeedbackMessage({
        bot: bundle.bot,
        conversationId: dmConversationId,
        content:
          "🆕 Готов принять новое обращение! Напишите сообщение и приложите скриншоты или файлы.",
      });
      return "handled";
    }
    case "/close": {
      const [open] = await db
        .select()
        .from(feedbackTickets)
        .where(
          and(
            eq(feedbackTickets.dmConversationId, dmConversationId),
            eq(feedbackTickets.product, bundle.config.product),
            ne(feedbackTickets.status, "resolved"),
            ne(feedbackTickets.status, "rejected"),
          ),
        )
        .orderBy(desc(feedbackTickets.lastActivityAt))
        .limit(1);
      if (!open) {
        await postFeedbackMessage({
          bot: bundle.bot,
          conversationId: dmConversationId,
          content: "У вас нет открытых обращений для закрытия.",
        });
        return "handled";
      }
      const now = new Date();
      await db
        .update(feedbackTickets)
        .set({ status: "resolved", resolvedById: auth.sub, resolvedAt: now, updatedAt: now })
        .where(eq(feedbackTickets.id, open.id));
      await postFeedbackMessage({
        bot: bundle.bot,
        conversationId: open.channelConversationId,
        threadRootId: open.channelPostMessageId,
        content: `✅ Автор (${auth.displayName}) закрыл обращение командой \`/close\`.`,
      });
      await addBotReaction(open.channelPostMessageId, bundle.bot.userId, "✅");
      await updateChannelPostStatusBadge(
        open.channelConversationId,
        open.channelPostMessageId,
        "resolved",
      );
      const closeNotice = await postFeedbackMessage({
        bot: bundle.bot,
        conversationId: dmConversationId,
        content: `✅ Обращение **${open.ticketCode}** закрыто. Чтобы создать новое, просто напишите сюда.`,
      });
      await db.insert(feedbackMessageLinks).values({
        ticketId: open.id,
        direction: "bot_notice",
        dmMessageId: closeNotice.id,
        channelMessageId: open.channelPostMessageId,
      });
      return "handled";
    }
    default:
      return { createNewWithText: `${command} ${args}`.trim() };
  }
}

/** Handles an incoming employee message (text or attachments) inside a DM with a feedback bot. */
export async function handleFeedbackBotDmMessage(p: {
  auth: UserTokenPayload;
  conversation: typeof conversations.$inferSelect;
  message: typeof messages.$inferSelect;
}): Promise<boolean> {
  if (p.conversation.type !== "dm") return false;
  if (p.auth.role === "ai_agent" || p.auth.role === "guest") return false;

  const bundle = await findFeedbackBotInDm(p.conversation.id, p.auth.sub);
  if (!bundle?.config.isEnabled || !bundle.bot.isEnabled) return false;
  if (!bundle.config.channelConversationId) return false;

  const clonedAttachments = await loadMessageAttachments(p.message.id);
  let effectiveText = p.message.content.trim();

  if (clonedAttachments.length === 0) {
    const parsed = parseBotSlashCommand(effectiveText);
    if (parsed) {
      const cmdRes = await handleDmSlashCommand({
        bundle,
        auth: p.auth,
        dmConversationId: p.conversation.id,
        command: parsed.command,
        args: parsed.args,
      });
      if (cmdRes === "handled") return true;
      effectiveText = cmdRes.createNewWithText;
    }
  }

  const existingTicket = await resolveDmTargetTicket({
    dmConversationId: p.conversation.id,
    product: bundle.config.product,
    replyToId: p.message.replyToId,
    hasAttachments: clonedAttachments.length > 0,
    userId: p.auth.sub,
  });

  if (existingTicket) {
    const wasClosed = isFeedbackTicketClosedStatus(existingTicket.status);
    const commentText = wasClosed
      ? clonedAttachments.length > 0 && effectiveText
        ? `🔄 **Обращение переоткрыто автором (${p.auth.displayName}):** ${effectiveText}`
        : clonedAttachments.length > 0
          ? `🔄 **Обращение переоткрыто автором (${p.auth.displayName}) — приложены файлы (${clonedAttachments.length})**`
          : `🔄 **Обращение переоткрыто автором (${p.auth.displayName}):** ${effectiveText}`
      : clonedAttachments.length > 0 && effectiveText
        ? `💬 **Автор (${p.auth.displayName}):** ${effectiveText}`
        : clonedAttachments.length > 0
          ? `📎 **Автор (${p.auth.displayName}) приложил(а) файлы (${clonedAttachments.length})**`
          : `💬 **Автор (${p.auth.displayName}):** ${effectiveText}`;
    const channelComment = await postFeedbackMessage({
      bot: bundle.bot,
      conversationId: existingTicket.channelConversationId,
      threadRootId: existingTicket.channelPostMessageId,
      content: commentText,
      attachmentsList: clonedAttachments,
    });
    const nextStatus: FeedbackTicketStatus = wasClosed
      ? "new"
      : existingTicket.status === "waiting_user"
        ? "in_progress"
        : existingTicket.status;
    const now = new Date();
    await db
      .update(feedbackTickets)
      .set({
        status: nextStatus,
        ...(wasClosed ? { resolvedAt: null, resolvedById: null } : {}),
        attachmentsCount: existingTicket.attachmentsCount + clonedAttachments.length,
        lastActivityAt: now,
        updatedAt: now,
      })
      .where(eq(feedbackTickets.id, existingTicket.id));
    await db.insert(feedbackMessageLinks).values({
      ticketId: existingTicket.id,
      direction: "user_to_channel",
      dmMessageId: p.message.id,
      channelMessageId: channelComment.id,
    });
    if (wasClosed) {
      await clearTerminalFeedbackReactions(existingTicket.channelPostMessageId);
    }
    if (nextStatus !== existingTicket.status) {
      await updateChannelPostStatusBadge(
        existingTicket.channelConversationId,
        existingTicket.channelPostMessageId,
        nextStatus,
      );
    }
    if (wasClosed) {
      await notifyConversationMembers(existingTicket.channelConversationId);
    }
    await postFeedbackMessage({
      bot: bundle.bot,
      conversationId: p.conversation.id,
      replyToId: p.message.id,
      content: wasClosed
        ? `🔄 Обращение **${existingTicket.ticketCode}** переоткрыто и возвращено команде. (Для нового обращения отправьте \`/new\`.)`
        : `📎 Дополнение передано в обращение **${existingTicket.ticketCode}**. (Для нового обращения отправьте \`/new\`.)`,
    });
    return true;
  }

  const triage = bundle.config.autoTriageEnabled
    ? await runFirstLineTriage({ product: bundle.config.product, text: effectiveText })
    : null;
  const ticketCode = await allocateTicketCode(bundle.config.id);
  const initialStatus: FeedbackTicketStatus = triage?.isProviderIssue ? "provider_issue" : "new";
  const [authorRow] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, p.auth.sub))
    .limit(1);

  const channelPost = await postFeedbackMessage({
    bot: bundle.bot,
    conversationId: bundle.config.channelConversationId,
    content: formatChannelTicketPost({
      ticketCode,
      product: bundle.config.product,
      status: initialStatus,
      source: "bot_dm",
      authorName: p.auth.displayName,
      authorEmail: authorRow?.email ?? null,
      content: effectiveText || "Вложение без текстового описания",
      triage,
    }),
    attachmentsList: clonedAttachments,
  });
  if (triage?.isProviderIssue) {
    await addBotReaction(channelPost.id, bundle.bot.userId, "⚠️");
  }

  const dmReplyLines: string[] = [];
  if (triage?.isProviderIssue && triage.userMessage) {
    dmReplyLines.push(`⚠️ **Первая линия поддержки:** ${triage.userMessage}`);
    if (triage.matchedIncident?.externalUrl) {
      dmReplyLines.push(`Статус провайдера: ${triage.matchedIncident.externalUrl}`);
    }
    dmReplyLines.push(
      "",
      `Ваше обращение также зарегистрировано как **${ticketCode}** — если проблема не связана с этим сбоем, команда ответит вам прямо здесь.`,
    );
  } else {
    dmReplyLines.push(
      `✅ Обращение **${ticketCode}** принято и передано команде.`,
      "Ответы и смена статуса придут в этот чат. Чтобы добавить скриншоты или уточнения — ответьте на это сообщение (для нового обращения: `/new`).",
    );
    if (triage && triage.activeIncidents.length > 0) {
      const names = Array.from(new Set(triage.activeIncidents.map((i) => i.providerName))).join(
        ", ",
      );
      dmReplyLines.push(
        "",
        `_Примечание первой линии: сейчас есть активные уведомления по провайдерам (${names}). Подробнее: \`/incidents\`._`,
      );
    }
  }

  const dmReceipt = await postFeedbackMessage({
    bot: bundle.bot,
    conversationId: p.conversation.id,
    replyToId: p.message.id,
    content: dmReplyLines.join("\n"),
  });

  const now = new Date();
  const [ticket] = await db
    .insert(feedbackTickets)
    .values({
      product: bundle.config.product,
      ticketCode,
      source: "bot_dm",
      status: initialStatus,
      category: triage?.isProviderIssue ? "provider_issue" : "bug",
      authorUserId: p.auth.sub,
      authorName: p.auth.displayName,
      authorEmail: authorRow?.email ?? null,
      dmConversationId: p.conversation.id,
      channelConversationId: bundle.config.channelConversationId,
      channelPostMessageId: channelPost.id,
      dmAnchorMessageId: dmReceipt.id,
      summary: (effectiveText || "Обращение с вложениями").slice(0, 280),
      matchedIncidentId: triage?.matchedIncident?.id ?? null,
      matchedProvider: triage?.detectedProvider ?? null,
      attachmentsCount: clonedAttachments.length,
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await db.insert(feedbackMessageLinks).values([
    {
      ticketId: ticket!.id,
      direction: "user_to_channel",
      dmMessageId: p.message.id,
      channelMessageId: channelPost.id,
    },
    {
      ticketId: ticket!.id,
      direction: "bot_notice",
      dmMessageId: dmReceipt.id,
      channelMessageId: channelPost.id,
    },
  ]);

  return true;
}
