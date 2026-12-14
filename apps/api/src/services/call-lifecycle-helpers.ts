import type { JoinMeetingResponse } from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import {
  getActiveCallParticipantIds,
  getSocketServer,
  unmarkUserInLivekitCall,
} from "../realtime/socket.js";
import type { UserTokenPayload } from "./auth.js";
import {
  createLivekitParticipantToken,
  listLivekitParticipants,
  removeLivekitParticipant,
} from "./livekit.js";
import {
  buildMeetingSummary,
  clearInviteMissedTimer,
  clearMissedTimer,
  emitCallInviteUpdated,
  emitToRooms,
  endMeetingLifecycle,
  hydrateCallInvites,
  invitePulseKey,
  MISSED_CALL_TIMEOUT_MS,
} from "./meeting-ops.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";
import { sendCallEndedPush } from "./web-push.js";

const groupRingStopTimers = new Map<string, NodeJS.Timeout>();

export function clearGroupRingStopTimer(callId: string): void {
  const timer = groupRingStopTimers.get(callId);
  if (!timer) return;
  clearTimeout(timer);
  groupRingStopTimers.delete(callId);
}

export function stopCallLifecycleHelpers(): void {
  for (const timer of groupRingStopTimers.values()) clearTimeout(timer);
  groupRingStopTimers.clear();
}

export const getMemberUserIds = (conversationId: string): Promise<string[]> =>
  db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId))
    .then((r) => r.map((x) => x.userId));

export const isConversationMember = (conversationId: string, userId: string): Promise<boolean> =>
  db
    .select({ id: conversationMembers.id })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    )
    .limit(1)
    .then((r) => Boolean(r[0]));

const formatCallDuration = (createdAt: Date): string => {
  const s = Math.max(1, Math.round((Date.now() - createdAt.getTime()) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export async function buildParticipantJoinResponse(
  callRow: typeof callSessions.$inferSelect,
  auth: UserTokenPayload,
  chatToken: string,
): Promise<JoinMeetingResponse> {
  const identity = `user:${auth.sub}`;
  const isExternal = auth.role === "guest";
  const [userRow] = await db
    .select({ avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.id, auth.sub))
    .limit(1);
  const [lkToken, meeting] = await Promise.all([
    createLivekitParticipantToken({
      roomName: callRow.livekitRoomName,
      identity,
      name: auth.displayName,
      isExternal,
      avatarUrl: ensureSignedAvatarUrl("user", auth.sub, userRow?.avatarUrl),
    }),
    buildMeetingSummary(callRow, auth),
  ]);
  return {
    meeting,
    livekit: { url: env.LIVEKIT_PUBLIC_URL, roomName: callRow.livekitRoomName, token: lkToken },
    chatToken,
    participant: { identity, displayName: auth.displayName, isExternal },
  };
}

export async function acceptPendingCallInvitesForUser(
  call: Pick<typeof callSessions.$inferSelect, "id" | "conversationId">,
  userId: string,
): Promise<number> {
  const acceptedRows = await db
    .update(callInvites)
    .set({ status: "accepted", respondedAt: new Date() })
    .where(
      and(
        eq(callInvites.callSessionId, call.id),
        eq(callInvites.inviteeId, userId),
        eq(callInvites.status, "ringing"),
      ),
    )
    .returning();
  if (acceptedRows.length === 0) return 0;

  for (const dto of await hydrateCallInvites(acceptedRows)) {
    clearInviteMissedTimer(dto.id);
    emitCallInviteUpdated(call, dto);
    void sendCallEndedPush([userId], call.id, call.conversationId, {
      pulseKey: invitePulseKey(dto.id),
    });
  }
  getSocketServer()?.to(`user:${userId}`).emit("call:answered_elsewhere", { callId: call.id });
  return acceptedRows.length;
}

export async function ensureMeetingJoinMembershipAndAcceptInvites(
  meeting: typeof callSessions.$inferSelect,
  userId: string,
): Promise<void> {
  await Promise.all([
    db
      .insert(conversationMembers)
      .values({ conversationId: meeting.conversationId, userId, role: "member" })
      .onConflictDoNothing(),
    db
      .insert(meetingParticipants)
      .values({
        callSessionId: meeting.id,
        userId,
        role: meeting.createdById === userId ? "organizer" : "participant",
        rsvpStatus: "accepted",
      })
      .onConflictDoUpdate({
        target: [meetingParticipants.callSessionId, meetingParticipants.userId],
        set: { rsvpStatus: "accepted" },
      }),
    acceptPendingCallInvitesForUser(meeting, userId),
  ]);
}

function scheduleGroupRingTimeout(
  call: Pick<
    typeof callSessions.$inferSelect,
    "id" | "conversationId" | "createdById" | "createdAt"
  >,
): void {
  if (groupRingStopTimers.has(call.id)) return;
  const remainingMs = Math.max(
    1_000,
    call.createdAt.getTime() + MISSED_CALL_TIMEOUT_MS - Date.now(),
  );
  const timer = setTimeout(() => {
    groupRingStopTimers.delete(call.id);
    void (async () => {
      const [latest] = await db
        .select({ status: callSessions.status })
        .from(callSessions)
        .where(eq(callSessions.id, call.id))
        .limit(1);
      if (!latest || latest.status === "ended") return;
      const [memberIds, participantRows] = await Promise.all([
        getMemberUserIds(call.conversationId),
        db
          .select({ userId: meetingParticipants.userId })
          .from(meetingParticipants)
          .where(eq(meetingParticipants.callSessionId, call.id)),
      ]);
      const activeIds = new Set([
        ...participantRows.map((p) => p.userId),
        ...Array.from(getActiveCallParticipantIds(call.id)),
      ]);
      const unanswered = memberIds.filter((u) => u !== call.createdById && !activeIds.has(u));
      if (unanswered.length === 0) return;
      emitToRooms(
        unanswered.map((u) => `user:${u}`),
        "call:answered_elsewhere",
        { callId: call.id },
      );
      void sendCallEndedPush(unanswered, call.id, call.conversationId);
    })().catch(() => {});
  }, remainingMs);
  timer.unref?.();
  groupRingStopTimers.set(call.id, timer);
}

export async function transitionRingingDirectCallToActive(
  call: typeof callSessions.$inferSelect,
  auth: UserTokenPayload,
  memberIds: string[],
  isConversationMemberFlag: boolean,
): Promise<typeof callSessions.$inferSelect> {
  let activeCall = call;
  if (call.status === "ringing") {
    const [updated] = await db
      .update(callSessions)
      .set({ status: "active" })
      .where(and(eq(callSessions.id, call.id), eq(callSessions.status, "ringing")))
      .returning();
    if (updated) activeCall = updated;
    else {
      const [latest] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, call.id))
        .limit(1);
      if (latest) activeCall = latest;
    }
  }

  clearMissedTimer(activeCall.id);
  const role = activeCall.createdById === auth.sub ? "organizer" : "participant";
  await db
    .insert(meetingParticipants)
    .values({ callSessionId: activeCall.id, userId: auth.sub, role, rsvpStatus: "accepted" })
    .onConflictDoNothing();

  getSocketServer()?.to(`user:${auth.sub}`).emit("call:answered_elsewhere", {
    callId: activeCall.id,
  });
  emitToRooms(
    memberIds.map((u) => `user:${u}`),
    "call:accepted",
    {
      callId: activeCall.id,
      conversationId: activeCall.conversationId,
      acceptedByName: auth.displayName,
    },
  );

  if (isConversationMemberFlag) {
    if (memberIds.length > 2) {
      void sendCallEndedPush([auth.sub], activeCall.id, activeCall.conversationId, {
        stopPulse: false,
      });
      scheduleGroupRingTimeout(activeCall);
    } else {
      const targets = memberIds.filter((u) => u !== activeCall.createdById);
      void sendCallEndedPush(targets, activeCall.id, activeCall.conversationId);
    }
  }
  return activeCall;
}

export async function leaveOrEndDirectCall(
  call: typeof callSessions.$inferSelect,
  userId: string,
): Promise<{ ok: true; leftOnly: boolean }> {
  if (call.status === "ended") return { ok: true, leftOnly: false };
  const memberIds = await getMemberUserIds(call.conversationId);
  if (memberIds.length > 2 && call.status === "active") {
    const [lkParticipants, socketParticipantIds] = await Promise.all([
      listLivekitParticipants(call.livekitRoomName),
      Promise.resolve(getActiveCallParticipantIds(call.id)),
    ]);
    const hasOtherHumanInLk = lkParticipants.some(
      (p) =>
        p.identity !== `user:${userId}` &&
        !p.identity.startsWith("agent:") &&
        !p.identity.startsWith("ai:"),
    );
    const hasOtherSocket = Array.from(socketParticipantIds).some((uid) => uid !== userId);
    if (hasOtherHumanInLk || hasOtherSocket) {
      await removeLivekitParticipant(call.livekitRoomName, `user:${userId}`).catch(() => {});
      unmarkUserInLivekitCall(userId, call.id, call.livekitRoomName);
      return { ok: true, leftOnly: true };
    }
  }

  clearGroupRingStopTimer(call.id);
  const wasRinging = call.status === "ringing";
  await endMeetingLifecycle({
    session: call,
    reason: "call_ended",
    mode: "end",
    systemMessage: wasRinging
      ? "Отмененный звонок"
      : `Звонок завершен (${formatCallDuration(call.createdAt)})`,
    systemMessageType: "call_log",
    emitCallEndedToMembers: memberIds,
    directCallReason: wasRinging ? "cancelled" : "ended",
    deleteRoom: true,
    asyncTeardown: true,
  });
  return { ok: true, leftOnly: false };
}

export async function finishRoomEndedLifecycle(
  target: typeof callSessions.$inferSelect,
): Promise<void> {
  clearGroupRingStopTimer(target.id);
  const isDirect = target.kind === "direct_call";
  const memberIds = isDirect ? await getMemberUserIds(target.conversationId) : undefined;
  await endMeetingLifecycle({
    session: target,
    reason: "room_finished",
    mode: "end",
    ...(isDirect
      ? {
          emitCallEndedToMembers: memberIds,
          directCallReason: target.status === "ringing" ? "cancelled" : "ended",
        }
      : {}),
    actor: { id: null, name: "LiveKit", role: "system" },
    auditAction: "meeting.ended",
    auditSummary: `Комната встречи «${target.title}» завершена (room_finished)`,
  });
}
