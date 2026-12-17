import type { PublicUser } from "@lsm/shared/client";

const PARTICIPANT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function collectDepartmentTags(
  users: readonly PublicUser[],
  availableTags?: readonly string[],
): string[] {
  const set = new Set<string>(availableTags ?? []);
  for (const u of users) for (const tag of u.tags) if (tag.trim()) set.add(tag.trim());
  return Array.from(set).sort((a, b) => a.localeCompare(b, "ru"));
}

export function filterMeetingParticipants(
  users: readonly PublicUser[],
  query: string,
): PublicUser[] {
  const q = query.trim().toLowerCase();
  const list = !q
    ? users
    : users.filter((u) =>
        `${u.displayName} ${u.fullName ?? ""} ${u.email ?? ""} ${u.jobTitle ?? ""} ${u.tags.join(" ")}`
          .toLowerCase()
          .includes(q),
      );
  return list.slice(0, 24);
}

/** Toggles all users carrying `tag` in/out of `selectedIds`, returning pruned lists when removing. */
export function toggleDepartmentSelection(args: {
  tag: string;
  selectableUsers: readonly PublicUser[];
  selectedIds: readonly string[];
  optionalIds: readonly string[];
  moderatorIds: readonly string[];
}): {
  selectedIds: string[];
  optionalIds: string[];
  moderatorIds: string[];
} | null {
  const { tag, selectableUsers, selectedIds, optionalIds, moderatorIds } = args;
  const matches = selectableUsers.filter((u) => u.tags.includes(tag)).map((u) => u.id);
  if (matches.length === 0) return null;
  const selectedSet = new Set(selectedIds);
  if (matches.every((id) => selectedSet.has(id))) {
    const drop = new Set(matches);
    return {
      selectedIds: selectedIds.filter((id) => !drop.has(id)),
      optionalIds: optionalIds.filter((id) => !drop.has(id)),
      moderatorIds: moderatorIds.filter((id) => !drop.has(id)),
    };
  }
  return {
    selectedIds: Array.from(new Set([...selectedIds, ...matches])),
    optionalIds: [...optionalIds],
    moderatorIds: [...moderatorIds],
  };
}

/** Builds lowercase-email lookup map for meeting participant deduplication. */
export function buildUserEmailIndex(users: readonly PublicUser[]): Map<string, PublicUser> {
  const map = new Map<string, PublicUser>();
  for (const u of users) if (u.email) map.set(u.email.trim().toLowerCase(), u);
  return map;
}

/** Toggles a single user ID in/out of selected/optional/moderator arrays cleanly. */
export function toggleUserInParticipantList(args: {
  userId: string;
  selectedIds: readonly string[];
  optionalIds: readonly string[];
  moderatorIds: readonly string[];
}): { selectedIds: string[]; optionalIds: string[]; moderatorIds: string[] } {
  const { userId, selectedIds, optionalIds, moderatorIds } = args;
  if (!selectedIds.includes(userId)) {
    return {
      selectedIds: [...selectedIds, userId],
      optionalIds: [...optionalIds],
      moderatorIds: [...moderatorIds],
    };
  }
  return {
    selectedIds: selectedIds.filter((id) => id !== userId),
    optionalIds: optionalIds.filter((id) => id !== userId),
    moderatorIds: moderatorIds.filter((id) => id !== userId),
  };
}

/** Resolves an email or GAL selection into either an internal userId or external email list. */
export function resolveParticipantEmailInput(args: {
  raw: string;
  fromGal?: boolean;
  userEmailIndex: ReadonlyMap<string, PublicUser>;
  selectedIds: readonly string[];
  externalEmails: readonly string[];
}):
  | { error: string }
  | {
      error: null;
      nextSelectedIds?: string[];
      nextExternalEmails?: string[];
      clearInput: boolean;
    } {
  const clean = args.raw.trim().toLowerCase();
  if (!clean) return { error: null, clearInput: false };
  if (!args.fromGal && !PARTICIPANT_EMAIL_REGEX.test(clean)) {
    return { error: "Введите корректный email, например user@company.ru" };
  }
  const matched = args.userEmailIndex.get(clean);
  if (matched) {
    return {
      error: null,
      nextSelectedIds: args.selectedIds.includes(matched.id)
        ? undefined
        : [...args.selectedIds, matched.id],
      clearInput: !args.fromGal,
    };
  }
  return {
    error: null,
    nextExternalEmails: args.externalEmails.some((e) => e.toLowerCase() === clean)
      ? undefined
      : [...args.externalEmails, clean],
    clearInput: !args.fromGal,
  };
}
