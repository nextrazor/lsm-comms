import type { ChatFolderDTO, ConversationSummaryDTO } from "@lsm/shared/client";

const AVATAR_GRADIENTS = [
  "from-[#335C85] to-[#284B6E]",
  "from-[#2D6A65] to-[#235450]",
  "from-[#4C568B] to-[#3B4473]",
  "from-[#8B524A] to-[#714039]",
  "from-[#826438] to-[#6B512C]",
  "from-[#684E79] to-[#533D62]",
  "from-[#3D6B53] to-[#2E5440]",
] as const;

const SENDER_NAME_COLORS = [
  "text-sky-400",
  "text-emerald-400",
  "text-indigo-300",
  "text-rose-300",
  "text-amber-300",
  "text-cyan-300",
  "text-teal-300",
] as const;
const TAG_BADGE_CLASS = "border-white/[0.1] bg-white/[0.04] text-slate-300";

function hashString(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return hash >>> 0;
}

export function getInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length >= 2) {
    const pair =
      `${Array.from(words[0] ?? "")[0] ?? ""}${Array.from(words[1] ?? "")[0] ?? ""}`.toUpperCase();
    return pair || "?";
  }
  return (
    Array.from(words[0] ?? "")
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

export const getAvatarGradient = (seed: string): string =>
  AVATAR_GRADIENTS[hashString(seed || "default") % AVATAR_GRADIENTS.length] ?? AVATAR_GRADIENTS[0];
export const getSenderNameColor = (seed: string): string =>
  SENDER_NAME_COLORS[hashString(seed || "default") % SENDER_NAME_COLORS.length] ??
  SENDER_NAME_COLORS[0];
export const getTagBadgeClass = (_tag: string): string => TAG_BADGE_CLASS;

const isSameLocalDate = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export function isSameCalendarDay(aIso: string, bIso: string): boolean {
  const a = new Date(aIso);
  const b = new Date(bIso);
  return !Number.isNaN(a.getTime()) && !Number.isNaN(b.getTime()) && isSameLocalDate(a, b);
}

function formatDayRel(
  iso: string,
  onToday: (d: Date) => string,
  onOlder: (d: Date, now: Date) => string,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (isSameLocalDate(date, now)) return onToday(date);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return isSameLocalDate(date, yesterday) ? "Вчера" : onOlder(date, now);
}

export const formatDateSeparator = (iso: string): string =>
  formatDayRel(
    iso,
    () => "Сегодня",
    (date, now) =>
      date.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
        ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
      }),
  );

export const formatConversationTime = (iso: string): string =>
  formatDayRel(
    iso,
    (date) => date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
    (date) =>
      `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}`,
  );

export function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(
      url,
      typeof window !== "undefined" ? window.location.origin : "http://localhost",
    );
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const doesConversationMatchFolder = (
  conv: ConversationSummaryDTO,
  folder: ChatFolderDTO,
): boolean =>
  conv.type !== "meeting" &&
  (folder.includeTypes.includes(conv.type) || folder.conversationIds.includes(conv.id));

export function addBoundedSetEntry<T>(set: Set<T>, value: T, maxSize = 500): boolean {
  if (set.has(value)) return false;
  set.add(value);
  while (set.size > maxSize) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
  return true;
}
