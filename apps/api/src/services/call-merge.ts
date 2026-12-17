import type { MergeCallsResponse } from "@lsm/shared";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { clearCallPresence, getActiveCallParticipantIds } from "../realtime/socket.js";
import type { UserTokenPayload } from "./auth.js";
import {
  buildParticipantJoinResponse,
  clearGroupRingStopTimer,
  getMemberUserIds,
} from "./call-lifecycle-helpers.js";
import { listLivekitParticipants } from "./livekit.js";
import {
  callWithVideoMap,
  cancelAllRingingInvitesForCall,
  clearMissedTimer,
  emitToRooms,
} from "./meeting-ops.js";
import { postSystemMessage } from "./system-message.js";
import { sendCallEndedPush } from "./web-push.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractUserIdFromLivekitIdentity(identity: string): string | null {
  if (!identity.startsWith("user:")) return null;
  const raw = identity.slice(5);
  return UUID_RE.test(raw) ? raw : null;
}

export function collectMergeCandidateUserIds(opts: {
  initiatorUserId: string;
  activeSocketUserIds: Iterable<string>;
  livekitIdentities: Iterable<string>;
  acceptedParticipantUserIds: Iterable<string>;
  sourceCreatedById?: string | null;
  sourceKind: "meeting" | "direct_call";
}): string[] {
  const result = new Set<string>();
  for (const id of opts.activeSocketUserIds) if (id) result.add(id);
  for (const identity of opts.livekitIdentities) {
    const uid = extractUserIdFromLivekitIdentity(identity);
    if (uid) result.add(uid);
  }
  for (const id of opts.acceptedParticipantUserIds) if (id) result.add(id);
  if (opts.sourceKind === "direct_call" && opts.sourceCreatedById) {
    result.add(opts.sourceCreatedById);
  }
  result.delete(opts.initiatorUserId);
  return Array.from(result);
}

export async function mergeCallIntoTarget(opts: {
  sourceCall: typeof callSessions.$inferSelect;
  targetCall: typeof callSessions.$inferSelect;
  auth: UserTokenPayload;
  chatToken: string;
}): Promise<MergeCallsResponse> {
  const { sourceCall, auth, chatToken } = opts;
  let targetCall = opts.targetCall;

  if (sourceCall.id === targetCall.id) {
    throw new HttpError(400, "Нельзя объединить звонок сам с собой");
  }
  if (sourceCall.status === "ended") {
    throw new HttpError(409, "Второй звонок уже завершён");
  }
  if (targetCall.status === "ended") {
    throw new HttpError(409, "Первый звонок уже завершён");
  }

  const now = new Date();
  if (targetCall.status === "ringing") {
    const [activated] = await db
      .update(callSessions)
      .set({ status: "active" })
      .where(and(eq(callSessions.id, targetCall.id), eq(callSessions.status, "ringing")))
      .returning();
    if (activated) targetCall = activated;
    clearMissedTimer(targetCall.id);
  }

  const [acceptedRows, lkParticipants] = await Promise.all([
    db
      .select({ userId: meetingParticipants.userId })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, sourceCall.id),
          eq(meetingParticipants.rsvpStatus, "accepted"),
        ),
      ),
    listLivekitParticipants(sourceCall.livekitRoomName).catch(() => []),
  ]);

  const candidateIds = collectMergeCandidateUserIds({
    initiatorUserId: auth.sub,
    activeSocketUserIds: getActiveCallParticipantIds(sourceCall.id),
    livekitIdentities: lkParticipants.map((p) => p.identity),
    acceptedParticipantUserIds: acceptedRows.map((r) => r.userId),
    sourceCreatedById: sourceCall.createdById,
    sourceKind: sourceCall.kind,
  });

  let movedUserIds: string[] = [];
  if (candidateIds.length > 0) {
    const validUsers = await db
      .select({ id: users.id, role: users.role, isBlocked: users.isBlocked })
      .from(users)
      .where(inArray(users.id, candidateIds));
    movedUserIds = validUsers
      .filter((u) => !u.isBlocked && (targetCall.allowExternalGuests || u.role !== "guest"))
      .map((u) => u.id);
  }

  const withVideo = callWithVideoMap.get(targetCall.id) ?? true;
  if (movedUserIds.length > 0) {
    await db
      .insert(meetingParticipants)
      .values(
        movedUserIds.map((userId) => ({
          callSessionId: targetCall.id,
          userId,
          role: "participant" as const,
          rsvpStatus: "accepted" as const,
        })),
      )
      .onConflictDoUpdate({
        target: [meetingParticipants.callSessionId, meetingParticipants.userId],
        set: { rsvpStatus: "accepted" },
      });

    await db.insert(callInvites).values(
      movedUserIds.map((inviteeId) => ({
        callSessionId: targetCall.id,
        inviterId: auth.sub,
        inviteeId,
        withVideo,
        status: "accepted" as const,
        respondedAt: now,
      })),
    );

    if (targetCall.kind === "meeting") {
      await db
        .insert(conversationMembers)
        .values(
          movedUserIds.map((userId) => ({
            conversationId: targetCall.conversationId,
            userId,
            role: "member" as const,
          })),
        )
        .onConflictDoNothing();
      emitToRooms(
        movedUserIds.map((u) => `user:${u}`),
        "meeting:updated",
        { meetingId: targetCall.id },
      );
    }
  }

  const targetTitle = targetCall.title?.trim() || "Общий звонок";
  const mergedPayload = {
    sourceCallId: sourceCall.id,
    targetCallId: targetCall.id,
    targetCallKind: targetCall.kind,
    targetTitle,
    mergedByUserId: auth.sub,
    mergedByName: auth.displayName,
  };
  emitToRooms(
    [...movedUserIds.map((u) => `user:${u}`), `call:${sourceCall.id}`],
    "call:merged",
    mergedPayload,
  );

  // Close the merged secondary call when it's a direct call or owned/moderated by the merger.
  const shouldCloseSource =
    sourceCall.kind === "direct_call" ||
    sourceCall.createdById === auth.sub ||
    auth.role === "admin";

  if (shouldCloseSource) {
    clearMissedTimer(sourceCall.id);
    clearGroupRingStopTimer(sourceCall.id);
    await cancelAllRingingInvitesForCall(sourceCall);
    const [endedSource] = await db
      .update(callSessions)
      .set({ status: "ended", endedAt: now })
      .where(and(eq(callSessions.id, sourceCall.id), ne(callSessions.status, "ended")))
      .returning();
    if (endedSource) {
      callWithVideoMap.delete(sourceCall.id);
      clearCallPresence(sourceCall.id);
      const sourceMemberIds = await getMemberUserIds(sourceCall.conversationId);
      const notifyUserIds = Array.from(new Set([...sourceMemberIds, ...movedUserIds]));
      await postSystemMessage(
        sourceCall.conversationId,
        `Звонок объединён с «${targetTitle}» (${auth.displayName})`,
        { type: "call_log", notifyMembers: false },
      );
      emitToRooms(
        [
          ...notifyUserIds.map((u) => `user:${u}`),
          `conversation:${sourceCall.conversationId}`,
          `call:${sourceCall.id}`,
        ],
        "call:ended",
        { callId: sourceCall.id, reason: "merged" },
      );
      void sendCallEndedPush(notifyUserIds, sourceCall.id, sourceCall.conversationId);
    }
  }

  if (movedUserIds.length > 0) {
    await postSystemMessage(
      targetCall.conversationId,
      `Участники из «${sourceCall.title || "второго звонка"}» перенесены в этот созвон (${movedUserIds.length})`,
      { type: "call_log", notifyMembers: false },
    );
  }

  const targetSession = await buildParticipantJoinResponse(targetCall, auth, chatToken);
  return {
    ok: true,
    sourceCallId: sourceCall.id,
    targetCallId: targetCall.id,
    targetCallKind: targetCall.kind,
    targetTitle,
    movedUserIds,
    targetSession,
  };
}
