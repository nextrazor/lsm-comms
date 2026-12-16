import type { CallInviteDTO } from "@lsm/shared";
import { and, eq, inArray, lt } from "drizzle-orm";
import { db } from "../db/index.js";
import { callInvites, callSessions, conversationMembers, users } from "../db/schema.js";
import { fireAndForget } from "../lib/async-helpers.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { clearCallPresence, getSocketServer } from "../realtime/socket.js";
import { reapAbandonedGroupVideoChats, syncGroupVideoChatOnCallEnded } from "./group-video-chat.js";
import {
  createAndEmitUserNotification,
  createAndEmitUserNotificationsBatch,
  postSystemMessage,
} from "./system-message.js";
import { sendCallMissedPush } from "./web-push.js";

/** Group video chats nobody attended for this long are ended by the stale reaper. */
export const ABANDONED_VIDEO_CHAT_MS = 3 * 60_000;

export async function reapStaleCallsAndInvites(
  cutoff: Date,
  hooks: {
    clearMissedTimer: (callId: string) => void;
    clearInviteMissedTimer: (inviteId: string) => void;
    deleteCallWithVideo: (callId: string) => void;
  },
): Promise<void> {
  const now = new Date();
  const [expiredCalls, expiredInvites] = await Promise.all([
    db
      .update(callSessions)
      .set({ status: "ended", endedAt: now })
      .where(
        and(
          eq(callSessions.kind, "direct_call"),
          eq(callSessions.status, "ringing"),
          lt(callSessions.createdAt, cutoff),
        ),
      )
      .returning({
        id: callSessions.id,
        conversationId: callSessions.conversationId,
        createdById: callSessions.createdById,
      }),
    db
      .update(callInvites)
      .set({ status: "missed", respondedAt: now })
      .where(and(eq(callInvites.status, "ringing"), lt(callInvites.createdAt, cutoff)))
      .returning(),
  ]);

  await reapAbandonedGroupVideoChats(new Date(now.getTime() - ABANDONED_VIDEO_CHAT_MS)).catch(
    (err: unknown) => console.warn("[stale-reaper] abandoned video chat reap failed", err),
  );

  const io = getSocketServer();
  for (const r of expiredCalls) {
    hooks.clearMissedTimer(r.id);
    hooks.deleteCallWithVideo(r.id);
    clearCallPresence(r.id);
    await syncGroupVideoChatOnCallEnded(r.id, { postLog: false }).catch(() => {});
    try {
      const [callerRow, members] = await Promise.all([
        r.createdById
          ? db
              .select({ displayName: users.displayName })
              .from(users)
              .where(eq(users.id, r.createdById))
              .limit(1)
          : Promise.resolve([]),
        db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(eq(conversationMembers.conversationId, r.conversationId)),
      ]);
      const callerName = callerRow[0]?.displayName ?? "Коллега";
      const memberIds = members.map((m) => m.userId);
      await postSystemMessage(r.conversationId, `Пропущенный звонок от ${callerName}`, {
        type: "call_log",
        notifyMembers: true,
      });
      if (io) {
        for (const room of [
          ...memberIds.map((u) => `user:${u}`),
          `conversation:${r.conversationId}`,
        ]) {
          io.to(room).emit("call:ended", { callId: r.id, reason: "missed" });
        }
      }
      const missedRecipients = memberIds.filter((u) => u !== r.createdById);
      if (missedRecipients.length > 0) {
        await createAndEmitUserNotificationsBatch(
          io,
          missedRecipients.map((userId) => ({
            userId,
            type: "missed_call",
            title: "Пропущенный звонок",
            body: `Пропущенный звонок от ${callerName}`,
            payload: {
              callId: r.id,
              callerId: r.createdById,
              callerName,
              conversationId: r.conversationId,
            },
          })),
        );
        fireAndForget(
          sendCallMissedPush({
            recipientUserIds: missedRecipients,
            callId: r.id,
            conversationId: r.conversationId,
            callerName,
          }),
          undefined,
          "sendCallMissedPush",
          { callId: r.id },
        );
      }
    } catch {
      /* ignore transient stale reaper error */
    }
  }

  if (expiredInvites.length === 0) return;

  const userIds = Array.from(
    new Set(expiredInvites.flatMap((inv) => [inv.inviterId, inv.inviteeId])),
  );
  const callIds = Array.from(new Set(expiredInvites.map((inv) => inv.callSessionId)));
  const [userRows, callRows] = await Promise.all([
    userIds.length
      ? db
          .select({ id: users.id, displayName: users.displayName, email: users.email })
          .from(users)
          .where(inArray(users.id, userIds))
      : Promise.resolve([]),
    callIds.length
      ? db
          .select({
            id: callSessions.id,
            conversationId: callSessions.conversationId,
            kind: callSessions.kind,
            title: callSessions.title,
          })
          .from(callSessions)
          .where(inArray(callSessions.id, callIds))
      : Promise.resolve([]),
  ]);
  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const callMap = new Map(callRows.map((c) => [c.id, c]));

  for (const inv of expiredInvites) {
    hooks.clearInviteMissedTimer(inv.id);
    const call = callMap.get(inv.callSessionId);
    if (!call) continue;
    const inviter = userMap.get(inv.inviterId);
    const invitee = userMap.get(inv.inviteeId);
    const inviterName = inviter?.displayName ?? "Коллега";
    const dto: CallInviteDTO = {
      id: inv.id,
      callSessionId: inv.callSessionId,
      inviterId: inv.inviterId,
      inviterName,
      inviteeId: inv.inviteeId,
      inviteeName: invitee?.displayName ?? "Участник",
      inviteeEmail: invitee?.email ?? null,
      withVideo: inv.withVideo,
      status: inv.status,
      createdAt: toIso(inv.createdAt),
      respondedAt: toIsoOrNull(inv.respondedAt),
    };
    try {
      if (io) {
        for (const room of new Set([
          `call:${call.id}`,
          `conversation:${call.conversationId}`,
          `user:${inv.inviterId}`,
          `user:${inv.inviteeId}`,
        ])) {
          io.to(room).emit("call:invite_updated", { callSessionId: call.id, invite: dto });
        }
        io.to(`user:${inv.inviteeId}`).emit("call:ended", { callId: call.id, reason: "missed" });
      }
      await createAndEmitUserNotification(io, {
        userId: inv.inviteeId,
        type: "missed_call",
        title: "Пропущенный звонок",
        body:
          call.kind === "meeting" && call.title?.trim()
            ? `${inviterName} звал(а) вас на встречу «${call.title.trim()}»`
            : `Пропущенный звонок от ${inviterName}`,
        payload: {
          callId: call.id,
          callerId: inv.inviterId,
          callerName: inviterName,
          conversationId: call.conversationId,
        },
      });
      fireAndForget(
        sendCallMissedPush({
          recipientUserIds: [inv.inviteeId],
          callId: call.id,
          conversationId: call.conversationId,
          callerName: inviterName,
          callKind: call.kind,
          conversationTitle: call.title,
          pulseKey: `invite:${inv.id}`,
        }),
        undefined,
        "sendCallMissedPush",
        { callId: call.id },
      );
    } catch {
      /* ignore transient stale reaper error */
    }
  }
}
