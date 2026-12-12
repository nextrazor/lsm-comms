import type { SpeakerPrivilegeTier, UserRole } from "@lsm/shared";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { conversationMembers, meetingParticipants, users } from "../db/schema.js";
import { isValidUuid } from "../lib/http.js";
import type { AnyAuthToken, UserTokenPayload } from "./auth.js";

export function extractUserIdFromIdentity(identity?: string | null): string | null {
  if (!identity) return null;
  const raw = identity.startsWith("user:") ? identity.slice(5).trim() : identity;
  return isValidUuid(raw) ? raw : null;
}

async function fetchParticipantAndMemberRoles(
  meetingId: string,
  userId: string,
  options?: { conversationId?: string; kind?: "meeting" | "direct_call" },
) {
  const [partRow, memberRow] = await Promise.all([
    db
      .select({ role: meetingParticipants.role })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meetingId),
          eq(meetingParticipants.userId, userId),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]),
    options?.kind === "direct_call" && options.conversationId
      ? db
          .select({ role: conversationMembers.role })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, options.conversationId),
              eq(conversationMembers.userId, userId),
            ),
          )
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);
  return { partRole: partRow?.role, memberRole: memberRow?.role };
}

/** Authoritatively computes the speaker's privilege tier for a meeting from verified JWT + DB. */
export async function resolveSpeakerTierForMeeting(
  auth: AnyAuthToken,
  meeting: { id: string; createdById: string | null },
): Promise<SpeakerPrivilegeTier> {
  if (auth.kind === "guest") return "external";
  if (auth.kind === "connector") return "internal";
  if (auth.role === "guest") return "external";
  if (auth.role === "admin" || (meeting.createdById && meeting.createdById === auth.sub))
    return "organizer";
  const { partRole } = await fetchParticipantAndMemberRoles(meeting.id, auth.sub);
  return partRole === "organizer" ? "organizer" : "internal";
}

export interface VerifiedMeetingActor {
  tier: SpeakerPrivilegeTier;
  userId: string | null;
  identity: string | null;
  displayName: string;
  userRole?: UserRole | null;
}

/** Verifies the requester's privilege tier directly against PostgreSQL; fails closed to "external". */
export async function verifyRequesterTierFromDb(
  meeting: { id: string; createdById: string | null },
  input: {
    requesterUserId?: string | null;
    requesterIdentity?: string | null;
    requesterName?: string | null;
    requesterTier?: SpeakerPrivilegeTier;
  },
): Promise<VerifiedMeetingActor> {
  const fallbackName = input.requesterName?.trim() || "Участник";
  if (input.requesterIdentity?.startsWith("guest:")) {
    return {
      tier: "external",
      userId: null,
      identity: input.requesterIdentity,
      displayName: fallbackName,
      userRole: null,
    };
  }
  const candidateUserId =
    (input.requesterUserId && isValidUuid(input.requesterUserId) ? input.requesterUserId : null) ??
    extractUserIdFromIdentity(input.requesterIdentity);
  if (!candidateUserId)
    return {
      tier: "external",
      userId: null,
      identity: input.requesterIdentity ?? null,
      displayName: fallbackName,
      userRole: null,
    };

  const [userRow] = await db
    .select({
      id: users.id,
      role: users.role,
      displayName: users.displayName,
      isBlocked: users.isBlocked,
    })
    .from(users)
    .where(eq(users.id, candidateUserId))
    .limit(1);
  if (!userRow || userRow.isBlocked || userRow.role === "guest") {
    return {
      tier: "external",
      userId: null,
      identity: input.requesterIdentity ?? null,
      displayName: userRow?.displayName ?? fallbackName,
      userRole: userRow?.role ?? null,
    };
  }

  const identity = input.requesterIdentity || `user:${userRow.id}`;
  const displayName = userRow.displayName || fallbackName;
  if (userRow.role === "admin" || meeting.createdById === userRow.id)
    return { tier: "organizer", userId: userRow.id, identity, displayName, userRole: userRow.role };
  if (!meeting.id || !isValidUuid(meeting.id))
    return { tier: "internal", userId: userRow.id, identity, displayName, userRole: userRow.role };

  const { partRole } = await fetchParticipantAndMemberRoles(meeting.id, userRow.id);
  return {
    tier: partRole === "organizer" ? "organizer" : "internal",
    userId: userRow.id,
    identity,
    displayName,
    userRole: userRow.role,
  };
}

export interface CallModerationRights {
  isOrganizer: boolean;
  isModerator: boolean;
  canModerate: boolean;
  canAssignModerators: boolean;
}

/** Computes moderation and role-assignment rights for an authenticated user in a meeting or direct call. */
export async function getCallModerationRights(
  auth: UserTokenPayload,
  callSession: {
    id: string;
    conversationId: string;
    kind: "meeting" | "direct_call";
    createdById: string | null;
  },
): Promise<CallModerationRights> {
  if (auth.role === "guest" || auth.role === "ai_agent") {
    return {
      isOrganizer: false,
      isModerator: false,
      canModerate: false,
      canAssignModerators: false,
    };
  }
  if (
    auth.role === "admin" ||
    (Boolean(callSession.createdById) && callSession.createdById === auth.sub)
  ) {
    return { isOrganizer: true, isModerator: false, canModerate: true, canAssignModerators: true };
  }
  const { partRole, memberRole } = await fetchParticipantAndMemberRoles(
    callSession.id,
    auth.sub,
    callSession,
  );
  const isDirect = callSession.kind === "direct_call";
  const isOrganizer =
    partRole === "organizer" || (isDirect && (memberRole === "owner" || memberRole === "admin"));
  const isModerator =
    !isOrganizer && (partRole === "moderator" || (isDirect && memberRole === "moderator"));
  return {
    isOrganizer,
    isModerator,
    canModerate: isOrganizer || isModerator,
    canAssignModerators: isOrganizer,
  };
}

/** Checks whether targetIdentity belongs to a call/meeting moderator. */
export async function isModeratorTarget(
  meetingId: string,
  targetIdentity: string,
  options?: { conversationId?: string; kind?: "meeting" | "direct_call" },
): Promise<boolean> {
  const targetUserId = extractUserIdFromIdentity(targetIdentity);
  if (!targetUserId) return false;
  const { partRole, memberRole } = await fetchParticipantAndMemberRoles(
    meetingId,
    targetUserId,
    options,
  );
  return (
    partRole === "moderator" || (options?.kind === "direct_call" && memberRole === "moderator")
  );
}

/** Checks whether targetIdentity belongs to a meeting organizer, admin, or AI agent. */
export async function isProtectedMeetingTarget(
  meeting: {
    id: string;
    createdById: string | null;
    conversationId?: string;
    kind?: "meeting" | "direct_call";
  },
  targetIdentity: string,
): Promise<{ isProtected: boolean; isAgent: boolean }> {
  if (targetIdentity.startsWith("agent:")) return { isProtected: true, isAgent: true };
  const targetUserId = extractUserIdFromIdentity(targetIdentity);
  if (!targetUserId) return { isProtected: false, isAgent: false };
  if (meeting.createdById === targetUserId) return { isProtected: true, isAgent: false };

  const [[userRow], roles] = await Promise.all([
    db.select({ role: users.role }).from(users).where(eq(users.id, targetUserId)).limit(1),
    fetchParticipantAndMemberRoles(meeting.id, targetUserId, meeting),
  ]);
  const isProtected =
    userRow?.role === "admin" ||
    roles.partRole === "organizer" ||
    (meeting.kind === "direct_call" &&
      (roles.memberRole === "owner" || roles.memberRole === "admin"));
  return { isProtected, isAgent: false };
}

/** Returns LiveKit identities of organizer/admin users for mute-all protection. */
export async function getOrganizerIdentitiesForMeeting(
  meeting: {
    id: string;
    createdById: string | null;
    conversationId?: string;
    kind?: "meeting" | "direct_call";
  },
  participantIdentities: string[],
): Promise<string[]> {
  const candidateUserIds = Array.from(
    new Set(
      participantIdentities
        .map(extractUserIdFromIdentity)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  if (candidateUserIds.length === 0) return [];
  const protectedIds = new Set<string>(meeting.createdById ? [`user:${meeting.createdById}`] : []);
  const [orgRows, adminRows, convOrgRows] = await Promise.all([
    db
      .select({ userId: meetingParticipants.userId })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meeting.id),
          eq(meetingParticipants.role, "organizer"),
          inArray(meetingParticipants.userId, candidateUserIds),
        ),
      ),
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), inArray(users.id, candidateUserIds))),
    meeting.kind === "direct_call" && meeting.conversationId
      ? db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, meeting.conversationId),
              inArray(conversationMembers.role, ["owner", "admin"]),
              inArray(conversationMembers.userId, candidateUserIds),
            ),
          )
      : Promise.resolve([]),
  ]);
  for (const r of orgRows) protectedIds.add(`user:${r.userId}`);
  for (const a of adminRows) protectedIds.add(`user:${a.id}`);
  for (const m of convOrgRows) protectedIds.add(`user:${m.userId}`);
  return participantIdentities.filter((id) => protectedIds.has(id));
}
