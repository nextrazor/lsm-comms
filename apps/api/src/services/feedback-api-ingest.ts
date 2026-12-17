import {
  type FeedbackMetadataDTO,
  type FeedbackProduct,
  type FeedbackSubmitResponseDTO,
  type FeedbackTicketCategory,
  type FeedbackTicketCommentDTO,
  type FeedbackTicketDetailDTO,
  type FeedbackTicketStatus,
  isFeedbackTicketClosedStatus,
  isInternalFeedbackComment,
} from "@lsm/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  feedbackMessageLinks,
  feedbackTickets,
  messages,
  providerIncidents,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import type { UserTokenPayload } from "./auth.js";
import { findOrCreateBotDm } from "./chat-bot-registry.js";
import {
  findCommsUserByEmail,
  loadFeedbackBotBundleByProduct,
  toFeedbackTicketDTO,
} from "./feedback-bots.js";
import {
  addBotReaction,
  allocateTicketCode,
  clearTerminalFeedbackReactions,
  type FeedbackUploadFile,
  formatChannelTicketPost,
  postFeedbackMessage,
  updateChannelPostStatusBadge,
  uploadFeedbackFilesToS3,
} from "./feedback-ticket-helpers.js";
import { notifyConversationMembers } from "./message-events.js";
import { hydrateMessages } from "./message-hydration.js";
import { runFirstLineTriage, toProviderIncidentDTO } from "./provider-status.js";

/** Submits feedback via external HTTP API (JSON+base64 or multipart/form-data, e.g. from LSM.AI v3). */
export async function submitExternalFeedbackTicket(p: {
  product: FeedbackProduct;
  message: string;
  title?: string;
  category?: FeedbackTicketCategory;
  authorName: string;
  authorEmail?: string;
  authorLogin?: string;
  authorUser?: UserTokenPayload | null;
  metadata?: FeedbackMetadataDTO;
  files: readonly FeedbackUploadFile[];
}): Promise<FeedbackSubmitResponseDTO> {
  const bundle = await loadFeedbackBotBundleByProduct(p.product);
  if (!bundle.config.isEnabled || !bundle.bot.isEnabled) {
    throw new HttpError(403, "Приём обратной связи для этого продукта временно отключён");
  }
  if (!bundle.config.channelConversationId) {
    throw new HttpError(500, "Канал обратной связи не настроен");
  }

  const matchedUser = p.authorUser
    ? {
        id: p.authorUser.sub,
        role: p.authorUser.role,
        displayName: p.authorUser.displayName,
        email: p.authorEmail ?? null,
      }
    : await findCommsUserByEmail(p.authorEmail);

  const uploaded = await uploadFeedbackFilesToS3(p.product, p.files, matchedUser?.id ?? null);

  const triage = bundle.config.autoTriageEnabled
    ? await runFirstLineTriage({
        product: p.product,
        text: p.message,
        providerHint: p.metadata?.provider ?? null,
        errorCode: p.metadata?.errorCode ?? null,
        errorText: p.metadata?.errorText ?? null,
      })
    : {
        isProviderIssue: false,
        confidence: "low" as const,
        detectedProvider: p.metadata?.provider ?? null,
        matchedIncident: null,
        activeIncidents: [],
        userMessage: null,
      };

  const ticketCode = await allocateTicketCode(bundle.config.id);
  const initialStatus: FeedbackTicketStatus = triage.isProviderIssue ? "provider_issue" : "new";
  const displayName = p.authorName.trim() || matchedUser?.displayName || "Пользователь";
  const email = p.authorEmail?.trim() || matchedUser?.email || null;

  const channelPost = await postFeedbackMessage({
    bot: bundle.bot,
    conversationId: bundle.config.channelConversationId,
    content: formatChannelTicketPost({
      ticketCode,
      product: p.product,
      status: initialStatus,
      source: "api",
      authorName: displayName,
      authorEmail: email,
      authorLogin: p.authorLogin ?? null,
      title: p.title ?? null,
      category: p.category ?? (triage.isProviderIssue ? "provider_issue" : "bug"),
      content: p.message,
      metadata: p.metadata ?? null,
      triage,
    }),
    attachmentsList: uploaded,
  });
  if (triage.isProviderIssue) {
    await addBotReaction(channelPost.id, bundle.bot.userId, "⚠️");
  }

  let dmConversationId: string | null = null;
  let dmAnchorMessageId: string | null = null;
  if (matchedUser) {
    const dm = await findOrCreateBotDm(
      {
        kind: "user",
        sub: matchedUser.id,
        role: matchedUser.role,
        displayName: matchedUser.displayName,
      },
      bundle.bot,
    );
    dmConversationId = dm.conversationId;
    const receiptText = [
      `📥 Обращение **${ticketCode}** отправлено через API${p.title ? ` («${p.title}»)` : ""}.`,
      triage.isProviderIssue && triage.userMessage
        ? `⚠️ **Первая линия:** ${triage.userMessage}`
        : "Ответы команды и смена статуса придут в этот чат.",
    ].join("\n");
    const receipt = await postFeedbackMessage({
      bot: bundle.bot,
      conversationId: dmConversationId,
      content: receiptText,
    });
    dmAnchorMessageId = receipt.id;
  }

  const now = new Date();
  const [ticket] = await db
    .insert(feedbackTickets)
    .values({
      product: p.product,
      ticketCode,
      source: "api",
      status: initialStatus,
      category: p.category ?? (triage.isProviderIssue ? "provider_issue" : "bug"),
      authorUserId: matchedUser?.id ?? null,
      authorName: displayName,
      authorEmail: email,
      authorLogin: p.authorLogin ?? null,
      dmConversationId,
      channelConversationId: bundle.config.channelConversationId,
      channelPostMessageId: channelPost.id,
      dmAnchorMessageId,
      title: p.title ?? null,
      summary: p.message.slice(0, 280),
      metadata: p.metadata ?? null,
      matchedIncidentId: triage.matchedIncident?.id ?? null,
      matchedProvider: triage.detectedProvider ?? null,
      attachmentsCount: uploaded.length,
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  if (dmAnchorMessageId) {
    await db.insert(feedbackMessageLinks).values({
      ticketId: ticket!.id,
      direction: "bot_notice",
      dmMessageId: dmAnchorMessageId,
      channelMessageId: channelPost.id,
    });
  }

  return { ok: true, ticket: toFeedbackTicketDTO(ticket!), triage };
}

/** Loads ticket status, matched provider incident, and public (non-internal) comments. */
export async function getFeedbackTicketDetail(
  product: FeedbackProduct,
  ticketCode: string,
): Promise<FeedbackTicketDetailDTO> {
  const [ticket] = await db
    .select()
    .from(feedbackTickets)
    .where(
      and(
        eq(feedbackTickets.product, product),
        sql`upper(${feedbackTickets.ticketCode}) = ${ticketCode.trim().toUpperCase()}`,
      ),
    )
    .limit(1);
  if (!ticket) throw new HttpError(404, "Обращение не найдено");

  const [bundle, incidentRow, rawComments] = await Promise.all([
    loadFeedbackBotBundleByProduct(product),
    ticket.matchedIncidentId
      ? db
          .select()
          .from(providerIncidents)
          .where(eq(providerIncidents.id, ticket.matchedIncidentId))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
    db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, ticket.channelConversationId),
          eq(messages.threadRootId, ticket.channelPostMessageId),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(asc(messages.createdAt))
      .limit(100),
  ]);

  const publicRaw = rawComments.filter((m) => !isInternalFeedbackComment(m.content));
  const hydrated = await hydrateMessages(publicRaw, null, { includeThreadSummaries: false });
  const comments: FeedbackTicketCommentDTO[] = hydrated.map((m) => ({
    id: m.id,
    senderName: m.senderName,
    fromSupport: m.senderId !== bundle.bot.userId,
    content: m.content,
    attachments: m.attachments ?? [],
    createdAt: m.createdAt,
  }));

  return {
    ok: true,
    ticket: toFeedbackTicketDTO(ticket),
    matchedIncident: incidentRow ? toProviderIncidentDTO(incidentRow) : null,
    comments,
  };
}

/** Appends a follow-up comment (and optional screenshots/files) to an existing ticket via API. */
export async function addExternalFeedbackComment(p: {
  product: FeedbackProduct;
  ticketCode: string;
  message: string;
  authorName?: string;
  files: readonly FeedbackUploadFile[];
}): Promise<{ ok: true; commentId: string }> {
  const bundle = await loadFeedbackBotBundleByProduct(p.product);
  const [ticket] = await db
    .select()
    .from(feedbackTickets)
    .where(
      and(
        eq(feedbackTickets.product, p.product),
        sql`upper(${feedbackTickets.ticketCode}) = ${p.ticketCode.trim().toUpperCase()}`,
      ),
    )
    .limit(1);
  if (!ticket) throw new HttpError(404, "Обращение не найдено");

  const uploaded = await uploadFeedbackFilesToS3(p.product, p.files, ticket.authorUserId);
  const label = p.authorName?.trim() || ticket.authorName;
  const wasClosed = isFeedbackTicketClosedStatus(ticket.status);
  const commentMsg = await postFeedbackMessage({
    bot: bundle.bot,
    conversationId: ticket.channelConversationId,
    threadRootId: ticket.channelPostMessageId,
    content: wasClosed
      ? `🔄 **Обращение переоткрыто автором (${label}, API):** ${p.message.trim()}`
      : `💬 **Автор (${label}, API):** ${p.message.trim()}`,
    attachmentsList: uploaded,
  });

  const nextStatus: FeedbackTicketStatus = wasClosed
    ? "new"
    : ticket.status === "waiting_user"
      ? "in_progress"
      : ticket.status;
  const now = new Date();
  await db
    .update(feedbackTickets)
    .set({
      status: nextStatus,
      ...(wasClosed ? { resolvedAt: null, resolvedById: null } : {}),
      attachmentsCount: ticket.attachmentsCount + uploaded.length,
      lastActivityAt: now,
      updatedAt: now,
    })
    .where(eq(feedbackTickets.id, ticket.id));
  await db.insert(feedbackMessageLinks).values({
    ticketId: ticket.id,
    direction: "user_to_channel",
    dmMessageId: null,
    channelMessageId: commentMsg.id,
  });
  if (wasClosed) {
    await clearTerminalFeedbackReactions(ticket.channelPostMessageId);
  }
  if (nextStatus !== ticket.status) {
    await updateChannelPostStatusBadge(
      ticket.channelConversationId,
      ticket.channelPostMessageId,
      nextStatus,
    );
  }
  if (wasClosed) {
    await notifyConversationMembers(ticket.channelConversationId);
  }
  return { ok: true, commentId: commentMsg.id };
}
