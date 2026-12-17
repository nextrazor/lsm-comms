export const CONTACT_MAX_TAGS = 20;
export const CONTACT_MAX_TAG_LENGTH = 32;

export const DEFAULT_CONTACT_QUICK_TAGS = [
  "DevOps",
  "Backend",
  "Frontend",
  "QA",
  "Дизайн",
  "Менеджмент",
  "Продажи",
  "HR",
  "Поддержка",
] as const;

export const CONTACT_ACTIVITY_FILTERS = [
  "all",
  "activated",
  "not_activated",
  "has_app",
  "desktop_app",
  "mobile_app",
] as const;

export type ContactActivityFilter = (typeof CONTACT_ACTIVITY_FILTERS)[number];

export interface UserContactActivityFlags {
  /** Whether the user has entered Comms at least once (activated their account). */
  hasLoggedIn?: boolean;
  /** Whether the user has a registered/active Desktop (Electron) app. */
  hasDesktopApp?: boolean;
  /** Whether the user has a registered/active Mobile (Android/iOS) app. */
  hasMobileApp?: boolean;
}

export interface ContactFilterableUser extends UserContactActivityFlags {
  role?: string;
  displayName: string;
  fullName?: string | null;
  email?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
  tags?: readonly string[];
}

export function isContactActivityFilter(value: unknown): value is ContactActivityFilter {
  return (
    typeof value === "string" && (CONTACT_ACTIVITY_FILTERS as readonly string[]).includes(value)
  );
}

export function normalizeContactTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").trim().slice(0, CONTACT_MAX_TAG_LENGTH);
}

export function appendContactTagUnique(list: readonly string[], raw: string): string[] {
  const cleaned = normalizeContactTag(raw);
  if (!cleaned || list.length >= CONTACT_MAX_TAGS) return [...list];
  const lower = cleaned.toLowerCase();
  return list.some((item) => item.toLowerCase() === lower) ? [...list] : [...list, cleaned];
}

export function mergeContactTagLists(
  ...lists: ReadonlyArray<readonly string[] | null | undefined>
): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) {
    if (!list) continue;
    for (const raw of list) {
      const cleaned = normalizeContactTag(raw);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) seen.set(key, cleaned);
    }
  }
  return Array.from(seen.values());
}

export function buildQuickTagPool(opts?: {
  availableTags?: readonly string[];
  customPoolTags?: readonly string[];
  draftTags?: readonly string[];
}): string[] {
  const presetKeys = new Set<string>();
  const presets: string[] = [];
  for (const tag of DEFAULT_CONTACT_QUICK_TAGS) {
    presetKeys.add(tag.toLowerCase());
    presets.push(tag);
  }
  const extraMap = new Map<string, string>();
  for (const list of [opts?.customPoolTags, opts?.availableTags, opts?.draftTags]) {
    if (!list) continue;
    for (const raw of list) {
      const cleaned = normalizeContactTag(raw);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (presetKeys.has(key) || extraMap.has(key)) continue;
      extraMap.set(key, cleaned);
    }
  }
  const extras = Array.from(extraMap.values()).sort((a, b) => a.localeCompare(b, "ru"));
  return [...presets, ...extras];
}

export function isContactActivated(user: UserContactActivityFlags): boolean {
  return Boolean(user.hasLoggedIn || user.hasDesktopApp || user.hasMobileApp);
}

export function hasContactApp(user: UserContactActivityFlags): boolean {
  return Boolean(user.hasDesktopApp || user.hasMobileApp);
}

export function matchesContactActivityFilter(
  user: UserContactActivityFlags,
  filter: ContactActivityFilter,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "activated":
      return isContactActivated(user);
    case "not_activated":
      return !isContactActivated(user);
    case "has_app":
      return hasContactApp(user);
    case "desktop_app":
      return Boolean(user.hasDesktopApp);
    case "mobile_app":
      return Boolean(user.hasMobileApp);
  }
}

export function matchesContactTag(
  user: Pick<ContactFilterableUser, "tags">,
  tag: string | null | undefined,
): boolean {
  const target = tag?.trim().toLowerCase();
  if (!target) return true;
  return (user.tags ?? []).some((t) => t.trim().toLowerCase() === target);
}

export function matchesContactSearch(
  user: ContactFilterableUser,
  query: string | null | undefined,
): boolean {
  const needle = query?.trim().toLowerCase();
  if (!needle) return true;
  const fields = [
    user.displayName,
    user.fullName ?? "",
    user.email ?? "",
    user.jobTitle ?? "",
    user.phone ?? "",
    ...(user.tags ?? []),
  ].map((field) => field.toLowerCase());
  if (fields.some((field) => field.includes(needle))) return true;
  const tokens = needle.split(/\s+/).filter(Boolean);
  return (
    tokens.length > 1 && tokens.every((token) => fields.some((field) => field.includes(token)))
  );
}

export interface QuickSearchContactCandidate extends ContactFilterableUser {
  id: string;
}

export interface QuickSearchConversationPeer {
  type: string;
  peerUserId?: string | null;
  peerUser?: { id: string } | null;
}

function scoreQuickSearchContact(user: ContactFilterableUser, needle: string): number {
  const names = [user.displayName, user.fullName ?? ""]
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  if (names.some((name) => name === needle)) return 4;
  if (names.some((name) => name.startsWith(needle))) return 3;
  if (names.some((name) => name.split(/\s+/).some((word) => word.startsWith(needle)))) return 2.5;
  if (names.some((name) => name.includes(needle))) return 2;
  return 1;
}

/**
 * Finds directory contacts matching a chat quick-search query to offer starting a 1-on-1 DM.
 * Excludes self, guests, AI agents, and contacts whose DM is already shown in matchedConversations.
 */
export function findQuickSearchContacts<T extends QuickSearchContactCandidate>(opts: {
  users: readonly T[];
  query: string;
  currentUserId: string;
  matchedConversations: readonly QuickSearchConversationPeer[];
  disabled?: boolean;
  limit?: number;
}): T[] {
  if (opts.disabled) return [];
  const needle = opts.query.trim().toLowerCase();
  if (!needle) return [];
  if (opts.limit !== undefined && opts.limit <= 0) return [];

  const shownDmPeerIds = new Set<string>();
  for (const conv of opts.matchedConversations) {
    if (conv.type !== "dm") continue;
    const peerId = conv.peerUserId ?? conv.peerUser?.id;
    if (peerId) shownDmPeerIds.add(peerId);
  }

  const matched = opts.users
    .filter(
      (u) =>
        u.id !== opts.currentUserId &&
        u.role !== "ai_agent" &&
        u.role !== "guest" &&
        !shownDmPeerIds.has(u.id) &&
        matchesContactSearch(u, needle),
    )
    .map((user) => ({ user, score: scoreQuickSearchContact(user, needle) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.user.displayName.localeCompare(b.user.displayName, "ru");
    })
    .map((entry) => entry.user);

  return opts.limit !== undefined ? matched.slice(0, opts.limit) : matched;
}

/** Formats concise secondary metadata (job title / email / phone / tags) for a quick-search contact row. */
export function formatQuickSearchContactSubtitle(user: ContactFilterableUser): string {
  const primary = [user.jobTitle?.trim(), user.email?.trim()].filter(Boolean).join(" · ");
  if (primary) return primary;
  const phone = user.phone?.trim();
  if (phone) return phone;
  const tags = (user.tags ?? [])
    .map((t) => normalizeContactTag(t))
    .filter(Boolean)
    .slice(0, 2)
    .map((t) => `#${t}`)
    .join(" ");
  return tags || "Контакт";
}

export function filterContacts<T extends ContactFilterableUser>(
  users: readonly T[],
  opts: {
    query?: string | null;
    tag?: string | null;
    activity?: ContactActivityFilter;
  },
): T[] {
  const activity = opts.activity ?? "all";
  return users.filter(
    (u) =>
      u.role !== "ai_agent" &&
      matchesContactActivityFilter(u, activity) &&
      matchesContactTag(u, opts.tag) &&
      matchesContactSearch(u, opts.query),
  );
}

export function countContactActivityFilters(
  users: readonly ContactFilterableUser[],
  opts?: {
    query?: string | null;
    tag?: string | null;
  },
): Record<ContactActivityFilter, number> {
  const counts: Record<ContactActivityFilter, number> = {
    all: 0,
    activated: 0,
    not_activated: 0,
    has_app: 0,
    desktop_app: 0,
    mobile_app: 0,
  };
  for (const u of users) {
    if (u.role === "ai_agent") continue;
    if (!matchesContactTag(u, opts?.tag) || !matchesContactSearch(u, opts?.query)) continue;
    counts.all += 1;
    if (isContactActivated(u)) counts.activated += 1;
    else counts.not_activated += 1;
    if (hasContactApp(u)) counts.has_app += 1;
    if (u.hasDesktopApp) counts.desktop_app += 1;
    if (u.hasMobileApp) counts.mobile_app += 1;
  }
  return counts;
}

export function countContactTags(
  users: readonly ContactFilterableUser[],
  availableTags: readonly string[],
  opts?: {
    query?: string | null;
    activity?: ContactActivityFilter;
  },
): Map<string, number> {
  const activity = opts?.activity ?? "all";
  const canonicalByKey = new Map<string, string>();
  const counts = new Map<string, number>();
  const ensureTag = (raw: string): string | null => {
    const cleaned = normalizeContactTag(raw);
    if (!cleaned) return null;
    const key = cleaned.toLowerCase();
    const existing = canonicalByKey.get(key);
    if (existing) return existing;
    canonicalByKey.set(key, cleaned);
    counts.set(cleaned, 0);
    return cleaned;
  };
  for (const tag of availableTags) ensureTag(tag);
  for (const u of users) {
    if (u.role === "ai_agent") continue;
    const matches =
      matchesContactActivityFilter(u, activity) && matchesContactSearch(u, opts?.query);
    const seenForUser = new Set<string>();
    for (const rawTag of u.tags ?? []) {
      const canonical = ensureTag(rawTag);
      if (!canonical || !matches || seenForUser.has(canonical)) continue;
      seenForUser.add(canonical);
      counts.set(canonical, (counts.get(canonical) ?? 0) + 1);
    }
  }
  return counts;
}
