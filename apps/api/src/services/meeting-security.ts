import { and, eq, inArray } from "drizzle-orm";
import type { SpeakerPrivilegeTier } from "@lsm/shared";
import { db } from "../db/index.js";
import { conversationMembers, meetingParticipants, users } from "../db/schema.js";
import type { AnyAuthToken, UserTokenPayload } from "./auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractUserIdFromIdentity(identity?: string | null): string | null {
  if (!identity) return null;
  if (identity.startsWith("user:")) {
    const raw = identity.slice(5).trim();
    return UUID_REGEX.test(raw) ? raw : null;
  }
  return UUID_REGEX.test(identity) ? identity : null;
}

/**
 * Authoritatively computes the speaker's privilege tier for a meeting from verified JWT + DB.
 */
export async function resolveSpeakerTierForMeeting(
  auth: AnyAuthToken,
  meeting: { id: string; createdById: string | null },
): Promise<SpeakerPrivilegeTier> {
  if (auth.kind === "guest") return "external";
  if (auth.kind === "connector") return "internal";
  if (auth.role === "guest") return "external";
  if (auth.role === "admin") return "organizer";
  if (meeting.createdById && meeting.createdById === auth.sub) return "organizer";

  const [participant] = await db
    .select({ role: meetingParticipants.role })
    .from(meetingParticipants)
    .where(
      and(
        eq(meetingParticipants.callSessionId, meeting.id),
        eq(meetingParticipants.userId, auth.sub),
      ),
    )
    .limit(1);

  if (participant?.role === "organizer") {
    return "organizer";
  }

  return "internal";
}

export interface VerifiedMeetingActor {
  tier: SpeakerPrivilegeTier;
  userId: string | null;
  identity: string | null;
  displayName: string;
}

/**
 * Verifies the requester's privilege tier directly against PostgreSQL (never trusting client/LLM tier claims).
 * Fails closed to "external" if identity/user cannot be verified as an unblocked internal user.
 */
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
    };
  }

  const candidateUserId =
    (input.requesterUserId && UUID_REGEX.test(input.requesterUserId)
      ? input.requesterUserId
      : null) ?? extractUserIdFromIdentity(input.requesterIdentity);

  if (!candidateUserId) {
    return {
      tier: "external",
      userId: null,
      identity: input.requesterIdentity ?? null,
      displayName: fallbackName,
    };
  }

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
    };
  }

  const identity = input.requesterIdentity || `user:${userRow.id}`;
  const displayName = userRow.displayName || fallbackName;

  if (userRow.role === "admin" || meeting.createdById === userRow.id) {
    return {
      tier: "organizer",
      userId: userRow.id,
      identity,
      displayName,
    };
  }

  if (!meeting.id || !UUID_REGEX.test(meeting.id)) {
    return {
      tier: "internal",
      userId: userRow.id,
      identity,
      displayName,
    };
  }

  const [participant] = await db
    .select({ role: meetingParticipants.role })
    .from(meetingParticipants)
    .where(
      and(
        eq(meetingParticipants.callSessionId, meeting.id),
        eq(meetingParticipants.userId, userRow.id),
      ),
    )
    .limit(1);

  const tier: SpeakerPrivilegeTier =
    participant?.role === "organizer" ? "organizer" : "internal";

  return {
    tier,
    userId: userRow.id,
    identity,
    displayName,
  };
}

export interface CallModerationRights {
  isOrganizer: boolean;
  isModerator: boolean;
  canModerate: boolean;
  canAssignModerators: boolean;
}

/**
 * Computes moderation and role-assignment rights for an authenticated user in a meeting or direct call.
 */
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

  if (auth.role === "admin" || (Boolean(callSession.createdById) && callSession.createdById === auth.sub)) {
    return {
      isOrganizer: true,
      isModerator: false,
      canModerate: true,
      canAssignModerators: true,
    };
  }

  const [participantRow, memberRow] = await Promise.all([
    db
      .select({ role: meetingParticipants.role })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, callSession.id),
          eq(meetingParticipants.userId, auth.sub),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]),
    callSession.kind === "direct_call"
      ? db
          .select({ role: conversationMembers.role })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, callSession.conversationId),
              eq(conversationMembers.userId, auth.sub),
            ),
          )
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);

  const isOrganizer =
    participantRow?.role === "organizer" ||
    (callSession.kind === "direct_call" &&
      (memberRow?.role === "owner" || memberRow?.role === "admin"));

  const isModerator =
    !isOrganizer &&
    (participantRow?.role === "moderator" ||
      (callSession.kind === "direct_call" && memberRow?.role === "moderator"));

  return {
    isOrganizer,
    isModerator,
    canModerate: isOrganizer || isModerator,
    canAssignModerators: isOrganizer,
  };
}

/**
 * Checks whether targetIdentity belongs to a call/meeting moderator.
 */
export async function isModeratorTarget(
  meetingId: string,
  targetIdentity: string,
  options?: { conversationId?: string; kind?: "meeting" | "direct_call" },
): Promise<boolean> {
  const targetUserId = extractUserIdFromIdentity(targetIdentity);
  if (!targetUserId) {
    return false;
  }

  const [participantRow, memberRow] = await Promise.all([
    db
      .select({ role: meetingParticipants.role })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meetingId),
          eq(meetingParticipants.userId, targetUserId),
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
              eq(conversationMembers.userId, targetUserId),
            ),
          )
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);

  return (
    participantRow?.role === "moderator" ||
    (options?.kind === "direct_call" && memberRow?.role === "moderator")
  );
}

/**
 * Checks whether targetIdentity belongs to a meeting organizer, admin, or AI agent
 * (cannot be muted/kicked/restricted by non-organizer internal employees).
 */
export async function isProtectedMeetingTarget(
  meeting: {
    id: string;
    createdById: string | null;
    conversationId?: string;
    kind?: "meeting" | "direct_call";
  },
  targetIdentity: string,
): Promise<{ isProtected: boolean; isAgent: boolean }> {
  if (targetIdentity.startsWith("agent:")) {
    return { isProtected: true, isAgent: true };
  }

  const targetUserId = extractUserIdFromIdentity(targetIdentity);
  if (!targetUserId) {
    return { isProtected: false, isAgent: false };
  }

  if (meeting.createdById === targetUserId) {
    return { isProtected: true, isAgent: false };
  }

  const [[userRow], [participantRow], [memberRow]] = await Promise.all([
    db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1),
    db
      .select({ role: meetingParticipants.role })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meeting.id),
          eq(meetingParticipants.userId, targetUserId),
        ),
      )
      .limit(1),
    meeting.kind === "direct_call" && meeting.conversationId
      ? db
          .select({ role: conversationMembers.role })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, meeting.conversationId),
              eq(conversationMembers.userId, targetUserId),
            ),
          )
          .limit(1)
      : Promise.resolve([]),
  ]);

  const isProtected =
    userRow?.role === "admin" ||
    participantRow?.role === "organizer" ||
    (meeting.kind === "direct_call" &&
      (memberRow?.role === "owner" || memberRow?.role === "admin"));
  return { isProtected, isAgent: false };
}

/**
 * Returns LiveKit identities of organizer/admin users for mute-all protection.
 */
export async function getOrganizerIdentitiesForMeeting(
  meeting: {
    id: string;
    createdById: string | null;
    conversationId?: string;
    kind?: "meeting" | "direct_call";
  },
  participantIdentities: string[],
): Promise<string[]> {
  const protectedIds = new Set<string>();
  if (meeting.createdById) {
    protectedIds.add(`user:${meeting.createdById}`);
  }

  const [orgRows, adminRows, convOrgRows] = await Promise.all([
    db
      .select({ userId: meetingParticipants.userId })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meeting.id),
          eq(meetingParticipants.role, "organizer"),
        ),
      ),
    db.select({ id: users.id }).from(users).where(eq(users.role, "admin")),
    meeting.kind === "direct_call" && meeting.conversationId
      ? db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, meeting.conversationId),
              inArray(conversationMembers.role, ["owner", "admin"]),
            ),
          )
      : Promise.resolve([]),
  ]);

  for (const r of orgRows) protectedIds.add(`user:${r.userId}`);
  for (const a of adminRows) protectedIds.add(`user:${a.id}`);
  for (const m of convOrgRows) protectedIds.add(`user:${m.userId}`);

  return participantIdentities.filter((id) => protectedIds.has(id));
}
