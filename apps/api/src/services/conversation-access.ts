import type { MemberRole } from "@lsm/shared";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  conversations,
  meetingParticipants,
} from "../db/schema.js";
import { isValidUuid } from "../lib/http.js";
import type { AnyAuthToken } from "./auth.js";

/** Returns the mute deadline only while it is still in the future. */
export const activeMuteDate = (d: Date | null | undefined, nowMs = Date.now()) =>
  d && d.getTime() > nowMs ? d : null;

export type ConversationAccessMode = "read" | "post" | "comment" | "react" | "moderate" | "manage";
export interface ConversationAccessContext {
  conversation: typeof conversations.$inferSelect;
  memberRole: MemberRole | null;
  memberChatMutedUntil: Date | null;
  isMember: boolean;
  mtgCreatedById: string | null;
  hasParticipant: boolean;
  participantRole: string | null;
}
export type ConversationAccessResult =
  | {
      ok: true;
      conversation: typeof conversations.$inferSelect;
      memberRole: MemberRole | null;
      context: ConversationAccessContext;
    }
  | { ok: false; status: 403 | 404; error: string };

const formatMuteErr = (d: Date) =>
  d.getUTCFullYear() >= 2090
    ? "Вам запрещено отправлять сообщения в этом чате бессрочно"
    : `Вам запрещено отправлять сообщения в этом чате до ${d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`;

export function evaluateConversationAccess(
  auth: AnyAuthToken,
  ctx: ConversationAccessContext,
  mode: ConversationAccessMode,
): ConversationAccessResult {
  const { conversation: conv } = ctx;
  if (auth.kind === "connector") {
    if (
      (conv.type !== "meeting" && conv.type !== "dm" && conv.type !== "group") ||
      auth.conversationId !== conv.id
    )
      return { ok: false, status: 403, error: "Нет доступа к этому чату" };
    if (mode !== "read" && mode !== "post")
      return { ok: false, status: 403, error: "Недостаточно прав для этого действия" };
    if (mode === "read" && !auth.capabilities.includes("chat_read"))
      return { ok: false, status: 403, error: "У коннектора нет права chat_read" };
    if (mode === "post" && !auth.capabilities.includes("chat_write"))
      return { ok: false, status: 403, error: "У коннектора нет права chat_write" };
    return { ok: true, conversation: conv, memberRole: null, context: ctx };
  }
  if (conv.type === "meeting") {
    if (auth.kind === "guest") {
      if (auth.conversationId !== conv.id)
        return { ok: false, status: 403, error: "Нет доступа к этому чату" };
      if (auth.readonly) {
        if (mode !== "read")
          return {
            ok: false,
            status: 403,
            error: "Чат завершённой встречи доступен только для чтения",
          };
        return { ok: true, conversation: conv, memberRole: null, context: ctx };
      }
      if (mode !== "read" && mode !== "post")
        return { ok: false, status: 403, error: "Недостаточно прав для этого действия" };
      return { ok: true, conversation: conv, memberRole: null, context: ctx };
    }
    const isOrg =
      auth.role === "admin" ||
      ctx.mtgCreatedById === auth.sub ||
      ctx.participantRole === "organizer" ||
      ctx.memberRole === "owner" ||
      ctx.memberRole === "admin";
    const isMod = !isOrg && (ctx.participantRole === "moderator" || ctx.memberRole === "moderator");
    if (!ctx.isMember && !ctx.hasParticipant && !isOrg)
      return { ok: false, status: 403, error: "Нет доступа к чату этой встречи" };
    if (mode === "comment")
      return { ok: false, status: 403, error: "Обсуждения под постами в этом канале отключены" };
    if ((mode === "post" || mode === "react") && !isOrg) {
      if (ctx.memberRole === "readonly")
        return { ok: false, status: 403, error: "У вас режим только для чтения в этом чате" };
      const mute = activeMuteDate(ctx.memberChatMutedUntil);
      if (mute) return { ok: false, status: 403, error: formatMuteErr(mute) };
    }
    if (mode === "moderate" && !isOrg && !isMod)
      return { ok: false, status: 403, error: "Недостаточно прав для модерации этого чата" };
    if (mode === "manage" && !isOrg)
      return { ok: false, status: 403, error: "Недостаточно прав для управления этим чатом" };
    return { ok: true, conversation: conv, memberRole: ctx.memberRole, context: ctx };
  }
  if (auth.kind !== "user" || !ctx.isMember || !ctx.memberRole)
    return { ok: false, status: 403, error: "Нет доступа к этому чату" };
  if (mode === "post" || mode === "react" || mode === "comment") {
    if (mode === "comment" && (conv.type !== "channel" || !conv.commentsEnabled))
      return { ok: false, status: 403, error: "Обсуждения под постами в этом канале отключены" };
    if (ctx.memberRole === "readonly")
      return { ok: false, status: 403, error: "У вас режим только для чтения в этом чате" };
    const mute = activeMuteDate(ctx.memberChatMutedUntil);
    if (mute) return { ok: false, status: 403, error: formatMuteErr(mute) };
    if (
      mode === "post" &&
      conv.type === "channel" &&
      conv.isBroadcast &&
      ctx.memberRole !== "owner" &&
      ctx.memberRole !== "admin" &&
      auth.role !== "admin"
    ) {
      return {
        ok: false,
        status: 403,
        error: "В этом канале публиковать сообщения могут только администраторы",
      };
    }
  }
  if (
    mode === "moderate" &&
    !["owner", "admin", "moderator"].includes(ctx.memberRole) &&
    auth.role !== "admin"
  )
    return { ok: false, status: 403, error: "Недостаточно прав для модерации этого чата" };
  if (
    mode === "manage" &&
    ctx.memberRole !== "owner" &&
    ctx.memberRole !== "admin" &&
    auth.role !== "admin"
  )
    return { ok: false, status: 403, error: "Недостаточно прав для управления этим чатом" };
  return { ok: true, conversation: conv, memberRole: ctx.memberRole, context: ctx };
}

export async function assertConversationsAccessBatch(
  auth: AnyAuthToken,
  conversationIds: string[],
  mode: ConversationAccessMode,
): Promise<Map<string, ConversationAccessResult>> {
  const uniq = Array.from(new Set(conversationIds));
  const map = new Map<string, ConversationAccessResult>();
  const validIds = uniq.filter((id) => {
    const ok = isValidUuid(id);
    if (!ok) map.set(id, { ok: false, status: 404, error: "Чат не найден" });
    return ok;
  });
  if (validIds.length === 0) return map;
  const whereIds =
    validIds.length === 1
      ? eq(conversations.id, validIds[0]!)
      : inArray(conversations.id, validIds);
  if (auth.kind !== "user") {
    for (const conv of await db.select().from(conversations).where(whereIds)) {
      map.set(
        conv.id,
        evaluateConversationAccess(
          auth,
          {
            conversation: conv,
            memberRole: null,
            memberChatMutedUntil: null,
            isMember: false,
            mtgCreatedById: null,
            hasParticipant: false,
            participantRole: null,
          },
          mode,
        ),
      );
    }
  } else {
    const rows = await db
      .select({
        conversation: conversations,
        memberId: conversationMembers.id,
        memberRole: conversationMembers.role,
        memberChatMutedUntil: conversationMembers.chatMutedUntil,
        mtgCreatedById: callSessions.createdById,
        participantId: meetingParticipants.id,
        participantRole: meetingParticipants.role,
      })
      .from(conversations)
      .leftJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversations.id),
          eq(conversationMembers.userId, auth.sub),
        ),
      )
      .leftJoin(
        callSessions,
        and(eq(callSessions.conversationId, conversations.id), eq(callSessions.kind, "meeting")),
      )
      .leftJoin(
        meetingParticipants,
        and(
          eq(meetingParticipants.callSessionId, callSessions.id),
          eq(meetingParticipants.userId, auth.sub),
        ),
      )
      .where(whereIds);
    for (const r of rows) {
      if (map.has(r.conversation.id)) continue;
      map.set(
        r.conversation.id,
        evaluateConversationAccess(
          auth,
          {
            conversation: r.conversation,
            memberRole: r.memberRole ?? null,
            memberChatMutedUntil: r.memberChatMutedUntil ?? null,
            isMember: r.memberId !== null,
            mtgCreatedById: r.mtgCreatedById ?? null,
            hasParticipant: r.participantId !== null,
            participantRole: r.participantRole ?? null,
          },
          mode,
        ),
      );
    }
  }
  for (const id of validIds)
    if (!map.has(id)) map.set(id, { ok: false, status: 404, error: "Чат не найден" });
  return map;
}

export const assertConversationAccess = async (
  auth: AnyAuthToken,
  conversationId: string,
  mode: ConversationAccessMode,
): Promise<ConversationAccessResult> =>
  (await assertConversationsAccessBatch(auth, [conversationId], mode)).get(conversationId)!;
