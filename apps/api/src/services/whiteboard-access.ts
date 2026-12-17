import type {
  CallStatus,
  WhiteboardAccessPolicy,
  WhiteboardEditPolicy,
  WhiteboardPermissionsDTO,
  WhiteboardScope,
} from "@lsm/shared";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  breakoutAssignments,
  breakoutRooms,
  breakoutSessions,
  callSessions,
  conversationMembers,
  meetingParticipants,
  meetingWhiteboards,
  whiteboardShares,
  type whiteboards,
} from "../db/schema.js";
import { isValidUuid } from "../lib/http.js";
import type { AnyAuthToken, GuestTokenPayload, UserTokenPayload } from "./auth.js";
import { getCallModerationRights } from "./meeting-security.js";

export type WhiteboardRow = typeof whiteboards.$inferSelect;

export interface WhiteboardAccessEvalInput {
  actor: Exclude<AnyAuthToken, { kind: "connector" }>;
  board: {
    ownerId: string | null;
    scope: WhiteboardScope;
    editPolicy: WhiteboardEditPolicy;
    accessPolicy: WhiteboardAccessPolicy;
  };
  directShare: { canEdit: boolean } | null;
  meetingLink: {
    meetingId: string;
    meetingStatus: CallStatus;
    canViewMeeting: boolean;
    canModerateMeeting: boolean;
    breakoutRoomId: string | null;
    canAccessBreakout: boolean;
  } | null;
  requestedBreakoutRoomId?: string | null;
}

export const DENY_ALL_WHITEBOARD_PERMS: WhiteboardPermissionsDTO = {
  canView: false,
  canEdit: false,
  canModerate: false,
  canDelete: false,
};

/** Pure access-control evaluator for unit testing and server enforcement. */
export function evaluateWhiteboardPermissions(
  input: WhiteboardAccessEvalInput,
): WhiteboardPermissionsDTO {
  const { actor, board, directShare, meetingLink, requestedBreakoutRoomId } = input;
  const isUser = actor.kind === "user";
  const isAdmin = isUser && actor.role === "admin";
  const isOwner = isUser && Boolean(board.ownerId) && board.ownerId === actor.sub;

  if (actor.kind === "guest") {
    if (!meetingLink || meetingLink.meetingId !== actor.meetingId) return DENY_ALL_WHITEBOARD_PERMS;
    if (meetingLink.breakoutRoomId !== null) {
      if (actor.readonly) return DENY_ALL_WHITEBOARD_PERMS;
      if (
        requestedBreakoutRoomId !== undefined &&
        requestedBreakoutRoomId !== meetingLink.breakoutRoomId
      ) {
        return DENY_ALL_WHITEBOARD_PERMS;
      }
      if (!meetingLink.canAccessBreakout) return DENY_ALL_WHITEBOARD_PERMS;
    } else if (requestedBreakoutRoomId) {
      return DENY_ALL_WHITEBOARD_PERMS;
    }
    return {
      canView: true,
      canEdit: !actor.readonly && board.editPolicy === "all_participants",
      canModerate: false,
      canDelete: false,
    };
  }

  if (meetingLink) {
    if (meetingLink.breakoutRoomId !== null) {
      const canEnterBreakout = meetingLink.canModerateMeeting || meetingLink.canAccessBreakout;
      if (!canEnterBreakout) return DENY_ALL_WHITEBOARD_PERMS;
    }
    if (isAdmin || isOwner || meetingLink.canModerateMeeting) {
      return { canView: true, canEdit: true, canModerate: true, canDelete: true };
    }
    if (meetingLink.canViewMeeting) {
      const canEdit = board.editPolicy === "all_participants" || Boolean(directShare?.canEdit);
      return { canView: true, canEdit, canModerate: false, canDelete: false };
    }
  }

  if (isAdmin || isOwner) {
    return { canView: true, canEdit: true, canModerate: true, canDelete: true };
  }

  if (board.scope === "breakout") {
    return DENY_ALL_WHITEBOARD_PERMS;
  }

  if (actor.role === "guest") {
    if (!directShare) return DENY_ALL_WHITEBOARD_PERMS;
    return {
      canView: true,
      canEdit: directShare.canEdit && board.editPolicy === "all_participants",
      canModerate: false,
      canDelete: false,
    };
  }

  if (board.accessPolicy === "employees") {
    return {
      canView: true,
      canEdit: board.editPolicy === "all_participants" || Boolean(directShare?.canEdit),
      canModerate: false,
      canDelete: false,
    };
  }

  if (directShare) {
    return {
      canView: true,
      canEdit: directShare.canEdit && board.editPolicy === "all_participants",
      canModerate: false,
      canDelete: false,
    };
  }

  return DENY_ALL_WHITEBOARD_PERMS;
}

export async function canActorAccessBreakoutRoom(
  actor: UserTokenPayload | GuestTokenPayload,
  callSession: {
    id: string;
    conversationId: string;
    kind: "meeting" | "direct_call";
    createdById: string | null;
  },
  breakoutRoomId: string,
  canModerateMeeting: boolean,
): Promise<boolean> {
  if (actor.kind === "guest" && actor.readonly) return false;
  if (canModerateMeeting) return true;
  const [activeSession] = await db
    .select({ id: breakoutSessions.id, allowSelfSelect: breakoutSessions.allowSelfSelect })
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSession.id),
        inArray(breakoutSessions.status, ["open", "closing"]),
      ),
    )
    .limit(1);
  if (!activeSession) return false;
  const [room] = await db
    .select({ id: breakoutRooms.id })
    .from(breakoutRooms)
    .where(
      and(
        eq(breakoutRooms.id, breakoutRoomId),
        eq(breakoutRooms.breakoutSessionId, activeSession.id),
      ),
    )
    .limit(1);
  if (!room) return false;
  const identity = actor.kind === "user" ? `user:${actor.sub}` : actor.sub;
  const [assignment] = await db
    .select({
      breakoutRoomId: breakoutAssignments.breakoutRoomId,
      currentRoomId: breakoutAssignments.currentRoomId,
    })
    .from(breakoutAssignments)
    .where(
      and(
        eq(breakoutAssignments.breakoutSessionId, activeSession.id),
        eq(breakoutAssignments.participantIdentity, identity),
      ),
    )
    .limit(1);
  if (assignment?.currentRoomId) {
    return assignment.currentRoomId === breakoutRoomId;
  }
  return assignment?.breakoutRoomId === breakoutRoomId;
}

async function resolveDirectShare(
  actor: UserTokenPayload | GuestTokenPayload,
  boardId: string,
): Promise<{ canEdit: boolean } | null> {
  if (actor.kind !== "user") return null;
  const convRows = await db
    .select({ conversationId: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(eq(conversationMembers.userId, actor.sub));
  const convIds = convRows.map((r) => r.conversationId);
  const shares = await db
    .select({ canEdit: whiteboardShares.canEdit })
    .from(whiteboardShares)
    .where(
      and(
        eq(whiteboardShares.whiteboardId, boardId),
        convIds.length > 0
          ? or(
              and(
                eq(whiteboardShares.targetType, "user"),
                eq(whiteboardShares.targetId, actor.sub),
              ),
              and(
                eq(whiteboardShares.targetType, "conversation"),
                inArray(whiteboardShares.targetId, convIds),
              ),
            )
          : and(eq(whiteboardShares.targetType, "user"), eq(whiteboardShares.targetId, actor.sub)),
      ),
    );
  if (shares.length === 0) return null;
  return { canEdit: shares.some((s) => s.canEdit) };
}

export async function resolveMeetingRightsForActor(
  actor: UserTokenPayload | GuestTokenPayload,
  meetingId: string,
): Promise<{
  meeting: typeof callSessions.$inferSelect | null;
  canViewMeeting: boolean;
  canModerateMeeting: boolean;
}> {
  if (!isValidUuid(meetingId)) {
    return { meeting: null, canViewMeeting: false, canModerateMeeting: false };
  }
  const [meeting] = await db
    .select()
    .from(callSessions)
    .where(eq(callSessions.id, meetingId))
    .limit(1);
  if (!meeting) return { meeting: null, canViewMeeting: false, canModerateMeeting: false };
  if (actor.kind === "guest") {
    return {
      meeting,
      canViewMeeting: actor.meetingId === meeting.id,
      canModerateMeeting: false,
    };
  }
  if (actor.role === "guest") {
    return { meeting, canViewMeeting: false, canModerateMeeting: false };
  }
  const rights = await getCallModerationRights(actor, meeting);
  if (rights.canModerate) {
    return { meeting, canViewMeeting: true, canModerateMeeting: true };
  }
  const [[part], [mem]] = await Promise.all([
    db
      .select({ id: meetingParticipants.id })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meeting.id),
          eq(meetingParticipants.userId, actor.sub),
        ),
      )
      .limit(1),
    db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, meeting.conversationId),
          eq(conversationMembers.userId, actor.sub),
        ),
      )
      .limit(1),
  ]);
  return { meeting, canViewMeeting: Boolean(part || mem), canModerateMeeting: false };
}

export async function resolveWhiteboardAccess(
  auth: AnyAuthToken,
  board: WhiteboardRow,
  opts?: { meetingId?: string | null; breakoutRoomId?: string | null },
): Promise<{
  permissions: WhiteboardPermissionsDTO;
  meetingLink: WhiteboardAccessEvalInput["meetingLink"];
}> {
  if (auth.kind === "connector")
    return { permissions: DENY_ALL_WHITEBOARD_PERMS, meetingLink: null };
  const directShare = await resolveDirectShare(auth, board.id);
  const candidateLinks = await db
    .select()
    .from(meetingWhiteboards)
    .where(
      opts?.meetingId
        ? and(
            eq(meetingWhiteboards.whiteboardId, board.id),
            eq(meetingWhiteboards.callSessionId, opts.meetingId),
          )
        : eq(meetingWhiteboards.whiteboardId, board.id),
    )
    .orderBy(desc(meetingWhiteboards.createdAt))
    .limit(10);

  let bestPerms = evaluateWhiteboardPermissions({
    actor: auth,
    board,
    directShare,
    meetingLink: null,
    requestedBreakoutRoomId: opts?.breakoutRoomId,
  });
  let bestLink: WhiteboardAccessEvalInput["meetingLink"] = null;

  for (const link of candidateLinks) {
    const rights = await resolveMeetingRightsForActor(auth, link.callSessionId);
    if (!rights.meeting || !rights.canViewMeeting) continue;
    if (
      opts?.breakoutRoomId !== undefined &&
      (link.breakoutRoomId ?? null) !== opts.breakoutRoomId
    ) {
      continue;
    }
    const canAccessBreakout =
      link.breakoutRoomId !== null
        ? await canActorAccessBreakoutRoom(
            auth,
            rights.meeting,
            link.breakoutRoomId,
            rights.canModerateMeeting,
          )
        : false;
    const candidateMeetingLink: NonNullable<WhiteboardAccessEvalInput["meetingLink"]> = {
      meetingId: rights.meeting.id,
      meetingStatus: rights.meeting.status,
      canViewMeeting: rights.canViewMeeting,
      canModerateMeeting: rights.canModerateMeeting,
      breakoutRoomId: link.breakoutRoomId ?? null,
      canAccessBreakout,
    };
    const candidatePerms = evaluateWhiteboardPermissions({
      actor: auth,
      board,
      directShare,
      meetingLink: candidateMeetingLink,
      requestedBreakoutRoomId: opts?.breakoutRoomId,
    });
    if (
      candidatePerms.canView &&
      (!bestPerms.canView ||
        (candidatePerms.canModerate && !bestPerms.canModerate) ||
        (candidatePerms.canEdit && !bestPerms.canEdit))
    ) {
      bestPerms = candidatePerms;
      bestLink = candidateMeetingLink;
    }
  }
  return { permissions: bestPerms, meetingLink: bestLink };
}
