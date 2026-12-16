import type { AttachmentDTO, ChatMessageDTO, ReplyPreviewDTO } from "@lsm/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { attachments, messages, personalMessagePins, reactions, users } from "../db/schema.js";
import { toAttachmentDto, toIso, toIsoOrNull } from "../lib/serializers.js";
import {
  aggregateReactions,
  buildPollsMap,
  buildThreadSummariesMap,
  type ReactionRow,
} from "./conversation-messages.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";

/** Expands raw message rows into DTOs (attachments, reactions, replies, polls, thread stats). */
export async function hydrateMessages(
  rows: Array<typeof messages.$inferSelect>,
  currentUserId: string | null,
  options?: { hideAiSummary?: boolean; includeThreadSummaries?: boolean },
): Promise<ChatMessageDTO[]> {
  if (rows.length === 0) return [];
  const msgIds = rows.map((r) => r.id);
  const rootIds =
    options?.includeThreadSummaries === false
      ? []
      : Array.from(new Set(rows.filter((r) => r.threadRootId === null).map((r) => r.id)));
  const senderIds = Array.from(
    new Set(rows.map((r) => r.senderId).filter((id): id is string => Boolean(id))),
  );
  const replyIds = Array.from(
    new Set(rows.map((r) => r.replyToId).filter((id): id is string => Boolean(id))),
  );
  const sharedConvId =
    rows.length > 0 && rows.every((r) => r.conversationId === rows[0]!.conversationId)
      ? rows[0]!.conversationId
      : undefined;
  const pollIds = Array.from(
    new Set(rows.filter((r) => !r.deletedAt && Boolean(r.pollId)).map((r) => r.pollId!)),
  );
  const [attRows, reactRows, parentRows, pinRows, pollsById, senderRows, threadSummaries] =
    await Promise.all([
      db
        .select()
        .from(attachments)
        .where(inArray(attachments.messageId, msgIds))
        .orderBy(asc(attachments.createdAt)),
      db
        .select({
          messageId: reactions.messageId,
          userId: reactions.userId,
          emoji: reactions.emoji,
          displayName: users.displayName,
        })
        .from(reactions)
        .leftJoin(users, eq(reactions.userId, users.id))
        .where(inArray(reactions.messageId, msgIds))
        .orderBy(asc(reactions.createdAt)),
      replyIds.length > 0
        ? db
            .select({
              id: messages.id,
              senderName: messages.senderName,
              content: messages.content,
              type: messages.type,
              deletedAt: messages.deletedAt,
            })
            .from(messages)
            .where(inArray(messages.id, replyIds))
        : Promise.resolve([]),
      currentUserId
        ? db
            .select({
              messageId: personalMessagePins.messageId,
              pinnedAt: personalMessagePins.pinnedAt,
            })
            .from(personalMessagePins)
            .where(
              and(
                eq(personalMessagePins.userId, currentUserId),
                inArray(personalMessagePins.messageId, msgIds),
              ),
            )
        : Promise.resolve([]),
      buildPollsMap(pollIds, currentUserId),
      senderIds.length > 0
        ? db
            .select({
              id: users.id,
              avatarUrl: users.avatarUrl,
              statusEmoji: users.statusEmoji,
              statusText: users.statusText,
            })
            .from(users)
            .where(inArray(users.id, senderIds))
        : Promise.resolve([]),
      rootIds.length > 0
        ? buildThreadSummariesMap(rootIds, sharedConvId)
        : Promise.resolve(new Map()),
    ]);
  const senderById = new Map(senderRows.map((u) => [u.id, u]));
  const personalPins = new Map(pinRows.map((p) => [p.messageId, toIso(p.pinnedAt)]));
  const attsByMsg = new Map<string, AttachmentDTO[]>();
  const reactionsByMsg = new Map<string, ReactionRow[]>();
  const replyById = new Map<string, ReplyPreviewDTO>();
  attRows.forEach((a) => {
    (attsByMsg.get(a.messageId) ?? attsByMsg.set(a.messageId, []).get(a.messageId)!).push(
      toAttachmentDto(a),
    );
  });
  reactRows.forEach((r) => {
    (reactionsByMsg.get(r.messageId) ?? reactionsByMsg.set(r.messageId, []).get(r.messageId)!).push(
      r,
    );
  });
  parentRows.forEach((p) => {
    if (!(options?.hideAiSummary && p.type === "ai_summary"))
      replyById.set(p.id, {
        id: p.id,
        senderName: p.senderName,
        content: p.deletedAt ? "" : p.content,
        type: p.type,
      });
  });
  return rows.map((r) => {
    const del = Boolean(r.deletedAt);
    const sp = r.senderId ? senderById.get(r.senderId) : undefined;
    const ts = r.threadRootId === null ? threadSummaries.get(r.id) : undefined;
    const rx = reactionsByMsg.get(r.id);
    return {
      id: r.id,
      conversationId: r.conversationId,
      senderId: r.senderId,
      senderName: r.senderName,
      senderRole: r.senderRole,
      senderAvatarUrl: sp ? ensureSignedAvatarUrl("user", sp.id, sp.avatarUrl) : null,
      senderStatusEmoji: sp?.statusEmoji ?? null,
      senderStatusText: sp?.statusText ?? null,
      type: r.type,
      content: del ? "" : r.content,
      replyToId: r.replyToId,
      threadRootId: r.threadRootId ?? null,
      topicId: r.topicId ?? null,
      ...(r.threadRootId === null
        ? {
            commentCount: ts?.commentCount ?? 0,
            lastCommentAt: ts?.lastCommentAt ?? null,
            recentCommentAuthors: ts?.recentCommentAuthors ?? [],
          }
        : {}),
      pinnedAt: toIsoOrNull(r.pinnedAt),
      personalPinnedAt: personalPins.get(r.id) ?? null,
      createdAt: toIso(r.createdAt),
      editedAt: toIsoOrNull(r.editedAt),
      deletedAt: toIsoOrNull(r.deletedAt),
      forwardedFrom:
        !del && (r.forwardedFromSenderName || r.forwardedFromMessageId || r.forwardedFromChatTitle)
          ? {
              messageId: r.forwardedFromMessageId ?? null,
              senderName: r.forwardedFromSenderName ?? "Пользователь",
              chatTitle: r.forwardedFromChatTitle ?? null,
            }
          : null,
      linkPreviews: del ? [] : Array.isArray(r.linkPreviews) ? r.linkPreviews : [],
      poll: !del && r.pollId ? (pollsById.get(r.pollId) ?? null) : null,
      attachments: del ? [] : (attsByMsg.get(r.id) ?? []),
      reactions: rx ? aggregateReactions(rx, currentUserId) : [],
      replyTo: r.replyToId
        ? (() => {
            const base = replyById.get(r.replyToId);
            if (!base) return null;
            return !del && r.replyQuote ? { ...base, quoteText: r.replyQuote } : base;
          })()
        : null,
      aiMeta: del ? null : (r.aiMeta ?? null),
      formatting: del ? null : (r.formatting ?? null),
    };
  });
}
