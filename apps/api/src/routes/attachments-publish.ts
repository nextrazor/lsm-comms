import {
  buildContentFromRichBlocks,
  type MessageFormatDTO,
  normalizeMessageFormat,
  normalizeReplyQuote,
} from "@lsm/shared";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { attachments, conversations, messages } from "../db/schema.js";
import { fireAndForget } from "../lib/async-helpers.js";
import { toAttachmentDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import type { AnyAuthToken } from "../services/auth.js";
import { touchTopicLastMessage } from "../services/chat-topics.js";
import { emitThreadSummaryUpdate } from "../services/conversation-messages.js";
import { handleFeedbackChannelComment } from "../services/feedback-channel.js";
import { handleFeedbackBotDmMessage } from "../services/feedback-dm.js";
import { scheduleLinkPreviewUnfurl } from "../services/link-preview.js";
import { emitMeetingUpdatedByConversation } from "../services/meeting-artifacts-meta.js";
import { markSenderReadAndNotifyNewMessage } from "../services/message-events.js";
import { hydrateMessages } from "../services/message-hydration.js";
import { adjustGlobalStorageUsageCache, assertUploadQuotaInTx } from "../services/quotas.js";
import type { PreparedFile } from "./attachments-types.js";
import { maybeDispatchPlushkinForAttachmentMessage } from "./plushkin-chat-extras.js";

/** Persists an attachment message (quota-checked) and fans out realtime + AI side effects. */
export async function publishAttachmentMessage(p: {
  auth: Exclude<AnyAuthToken, { kind: "connector" }>;
  conversationId: string;
  files: PreparedFile[];
  totalBytes: number;
  caption?: string;
  formatting?: MessageFormatDTO | null;
  isVoice?: boolean;
  replyToId: string | null;
  replyQuote?: string | null;
  threadRootId: string | null;
  topicId?: string | null;
}) {
  const senderId = p.auth.kind === "user" ? p.auth.sub : null;
  const hasMedia = p.files.some((f) => f.kind === "image" || f.kind === "video");
  const normalizedFormatting = normalizeMessageFormat(p.formatting);
  const normalizedQuote = p.replyToId ? normalizeReplyQuote(p.replyQuote) : null;
  const fallback = p.isVoice
    ? "Голосовое сообщение"
    : p.files.length === 1
      ? p.files[0]!.displayFileName
      : `Файлы (${p.files.length})`;
  const derivedContent =
    p.caption?.trim() ||
    (normalizedFormatting?.blocks
      ? buildContentFromRichBlocks(normalizedFormatting.blocks, fallback)
      : fallback);
  const txResult = await db.transaction(async (tx) => {
    await assertUploadQuotaInTx(tx, { userId: senderId, batchBytes: p.totalBytes });
    const [msg] = await tx
      .insert(messages)
      .values({
        conversationId: p.conversationId,
        senderId,
        senderName: p.auth.displayName,
        senderRole: p.auth.kind === "user" ? p.auth.role : "guest",
        type: p.isVoice ? "voice" : hasMedia ? "media" : "file",
        content: derivedContent,
        replyToId: p.replyToId,
        replyQuote: normalizedQuote,
        formatting: normalizedFormatting,
        threadRootId: p.threadRootId,
        topicId: p.topicId ?? null,
      })
      .returning();
    const atts = await tx
      .insert(attachments)
      .values(
        p.files.map((f) => ({
          messageId: msg!.id,
          conversationId: p.conversationId,
          s3Key: f.s3Key,
          fileName: f.displayFileName,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          kind: f.kind,
          durationSec: f.durationSec ?? null,
          waveform: f.waveform ?? null,
        })),
      )
      .returning();
    if (p.topicId && !p.threadRootId)
      await touchTopicLastMessage(p.topicId, msg!.createdAt, msg!.id, tx);
    return { msg: msg!, atts };
  });
  adjustGlobalStorageUsageCache(p.totalBytes, 0);
  const logMeta = { conversationId: p.conversationId };
  const [dto] = await hydrateMessages([txResult.msg], senderId, { includeThreadSummaries: false });
  const attDtos = txResult.atts.map(toAttachmentDto);
  getSocketServer()?.to(`conversation:${p.conversationId}`).emit("message:new", dto!);
  void emitMeetingUpdatedByConversation(p.conversationId).catch(() => {});
  if (p.threadRootId)
    fireAndForget(
      emitThreadSummaryUpdate(p.conversationId, p.threadRootId),
      undefined,
      "emitThreadSummaryUpdate",
      logMeta,
    );
  else
    fireAndForget(
      markSenderReadAndNotifyNewMessage(p.conversationId, dto!),
      undefined,
      "markSenderReadAndNotifyNewMessage",
      logMeta,
    );
  if ((p.caption?.trim() || normalizedFormatting?.blocks) && !p.isVoice)
    scheduleLinkPreviewUnfurl({
      messageId: txResult.msg.id,
      conversationId: p.conversationId,
      content: txResult.msg.content,
    });
  if (
    p.threadRootId &&
    p.auth.kind === "user" &&
    p.auth.role !== "ai_agent" &&
    p.auth.role !== "guest"
  )
    fireAndForget(
      handleFeedbackChannelComment({
        conversationId: p.conversationId,
        threadRootId: p.threadRootId,
        message: txResult.msg,
        actorName: p.auth.displayName,
        actorUserId: p.auth.sub,
      }),
      undefined,
      "handleFeedbackChannelCommentAttachment",
      logMeta,
    );
  if (!p.threadRootId) {
    if (p.auth.kind === "user" && p.auth.role !== "ai_agent" && p.auth.role !== "guest") {
      const userAuth = p.auth;
      fireAndForget(
        (async () => {
          const [conv] = await db
            .select()
            .from(conversations)
            .where(eq(conversations.id, p.conversationId))
            .limit(1);
          if (conv?.type === "dm") {
            await handleFeedbackBotDmMessage({
              auth: userAuth,
              conversation: conv,
              message: txResult.msg,
            });
          }
        })(),
        undefined,
        "handleFeedbackBotDmAttachment",
        logMeta,
      );
    }
    fireAndForget(
      maybeDispatchPlushkinForAttachmentMessage({
        auth: p.auth,
        conversationId: p.conversationId,
        message: txResult.msg,
        isVoice: Boolean(p.isVoice),
      }),
      undefined,
      "maybeDispatchPlushkinForAttachmentMessage",
      logMeta,
    );
  }
  return { message: dto, attachment: attDtos[0], attachments: attDtos };
}
