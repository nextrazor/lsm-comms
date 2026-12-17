import type { MeetingParticipantDTO, MeetingParticipantRole } from "@lsm/shared";
import { ensureSignedAvatarUrl } from "./user-profile.js";

export interface ExistingMeetingParticipantRow {
  id: string;
  userId: string;
  role: "organizer" | "moderator" | "participant";
  isOptional: boolean;
}

export const toParticipantDto = (p: {
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  role: MeetingParticipantRole;
  rsvpStatus: MeetingParticipantDTO["rsvpStatus"];
  isOptional?: boolean;
  tags: string[] | null;
}): MeetingParticipantDTO => ({
  userId: p.userId,
  displayName: p.displayName,
  email: p.email,
  avatarUrl: ensureSignedAvatarUrl("user", p.userId, p.avatarUrl),
  role: p.role,
  rsvpStatus: p.rsvpStatus,
  isOptional: Boolean(p.isOptional),
  tags: Array.isArray(p.tags) ? p.tags : [],
});

export function haveEmailListsChanged(prev: string[] | null | undefined, next: string[]): boolean {
  const norm = (list: string[] | null | undefined) =>
    [...(list ?? [])].map((e) => e.trim().toLowerCase()).sort();
  return JSON.stringify(norm(prev)) !== JSON.stringify(norm(next));
}

export function deduplicateOptionalExternalEmails(
  requiredEmails: string[],
  optionalEmails: string[],
): string[] {
  const reqSet = new Set(requiredEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of optionalEmails) {
    const clean = raw.trim().toLowerCase();
    if (!clean || reqSet.has(clean) || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

export function resolveCreateMeetingParticipants(input: {
  organizerId: string;
  participantIds: string[];
  optionalParticipantIds: string[];
  moderatorUserIds: string[];
  matchedRequiredIds: string[];
  matchedOptionalIds: string[];
}): {
  invitedIds: string[];
  modSet: Set<string>;
  optSet: Set<string>;
} {
  const { organizerId } = input;
  const modSet = new Set(input.moderatorUserIds.filter((u) => u !== organizerId));
  const explicitOpt = new Set(input.optionalParticipantIds.filter((u) => u !== organizerId));
  const explicitReq = new Set(
    [...input.participantIds, ...input.matchedRequiredIds].filter(
      (u) => u !== organizerId && !explicitOpt.has(u),
    ),
  );
  const optSet = new Set<string>(explicitOpt);
  for (const u of input.matchedOptionalIds) {
    if (u !== organizerId && !explicitReq.has(u)) optSet.add(u);
  }
  const invitedIds = Array.from(
    new Set([
      ...input.participantIds,
      ...input.optionalParticipantIds,
      ...input.moderatorUserIds,
      ...input.matchedRequiredIds,
      ...input.matchedOptionalIds,
    ]),
  ).filter((u) => u !== organizerId);
  return { invitedIds, modSet, optSet };
}

export function computeMeetingParticipantPatch(input: {
  organizerId: string | null;
  existingParts: ExistingMeetingParticipantRow[];
  validBaseIds: string[] | null;
  validOptIds: string[] | null;
  validModIds: string[] | null;
  extraMatchedIds: string[];
  extraOptMatchedIds: string[];
  hasModUpdate: boolean;
  hasOptUpdate: boolean;
}): {
  removedUserIds: string[];
  newlyAdded: Array<{ userId: string; role: "moderator" | "participant"; isOptional: boolean }>;
  toModeratorIds: string[];
  toParticipantIds: string[];
  toOptionalIds: string[];
  toRequiredIds: string[];
  changed: boolean;
} {
  const { organizerId, existingParts } = input;
  const desiredMods = new Set(
    (
      input.validModIds ?? existingParts.filter((p) => p.role === "moderator").map((p) => p.userId)
    ).filter((u) => u !== organizerId),
  );
  const baseIds =
    input.validBaseIds ?? existingParts.filter((p) => p.role !== "organizer").map((p) => p.userId);
  const desiredNonOrg = new Set(
    Array.from(
      new Set([
        ...baseIds,
        ...(input.validOptIds ?? []),
        ...input.extraMatchedIds,
        ...input.extraOptMatchedIds,
        ...(input.validModIds ?? []),
      ]),
    ).filter((u) => u !== organizerId),
  );

  const explicitOpt = new Set(
    (
      input.validOptIds ??
      existingParts.filter((p) => p.role !== "organizer" && p.isOptional).map((p) => p.userId)
    ).filter((u) => u !== organizerId),
  );
  const explicitReq = new Set(
    [...(input.validBaseIds ?? []), ...input.extraMatchedIds].filter(
      (u) => u !== organizerId && !explicitOpt.has(u),
    ),
  );
  const desiredOpt = new Set<string>(explicitOpt);
  for (const u of input.extraOptMatchedIds) {
    if (u !== organizerId && !explicitReq.has(u)) desiredOpt.add(u);
  }

  const byUid = new Map(existingParts.map((p) => [p.userId, p]));
  const removedUserIds = existingParts
    .filter((p) => p.role !== "organizer" && !desiredNonOrg.has(p.userId))
    .map((p) => p.userId);
  const newlyAdded = Array.from(desiredNonOrg)
    .filter((u) => !byUid.has(u))
    .map((u) => ({
      userId: u,
      role: (desiredMods.has(u) ? "moderator" : "participant") as "moderator" | "participant",
      isOptional: desiredOpt.has(u),
    }));

  const toModeratorIds: string[] = [];
  const toParticipantIds: string[] = [];
  const toOptionalIds: string[] = [];
  const toRequiredIds: string[] = [];
  for (const ex of existingParts) {
    if (ex.role === "organizer" || !desiredNonOrg.has(ex.userId)) continue;
    if (input.hasModUpdate) {
      const nextRole = desiredMods.has(ex.userId) ? "moderator" : "participant";
      if (ex.role !== nextRole) {
        (nextRole === "moderator" ? toModeratorIds : toParticipantIds).push(ex.id);
      }
    }
    if (input.hasOptUpdate || input.extraOptMatchedIds.length > 0) {
      const nextOpt = desiredOpt.has(ex.userId);
      if (ex.isOptional !== nextOpt) {
        (nextOpt ? toOptionalIds : toRequiredIds).push(ex.id);
      }
    }
  }
  const changed =
    removedUserIds.length > 0 ||
    newlyAdded.length > 0 ||
    toModeratorIds.length > 0 ||
    toParticipantIds.length > 0 ||
    toOptionalIds.length > 0 ||
    toRequiredIds.length > 0;
  return {
    removedUserIds,
    newlyAdded,
    toModeratorIds,
    toParticipantIds,
    toOptionalIds,
    toRequiredIds,
    changed,
  };
}
