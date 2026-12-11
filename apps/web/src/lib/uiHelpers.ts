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

const TAG_BADGE_CLASSES = [
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
  "border-white/[0.1] bg-white/[0.04] text-slate-300",
] as const;

function hashString(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getInitials(name: string): string {
  const cleanedWords = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);

  if (cleanedWords.length === 0) {
    return "?";
  }
  if (cleanedWords.length >= 2) {
    const first = Array.from(cleanedWords[0] ?? "")[0] ?? "";
    const second = Array.from(cleanedWords[1] ?? "")[0] ?? "";
    const pair = `${first}${second}`.toUpperCase();
    return pair || "?";
  }
  const chars = Array.from(cleanedWords[0] ?? "").slice(0, 2).join("").toUpperCase();
  return chars || "?";
}

export function getAvatarGradient(seed: string): string {
  const index = hashString(seed || "default") % AVATAR_GRADIENTS.length;
  return AVATAR_GRADIENTS[index] ?? AVATAR_GRADIENTS[0];
}

export function getSenderNameColor(seed: string): string {
  const index = hashString(seed || "default") % SENDER_NAME_COLORS.length;
  return SENDER_NAME_COLORS[index] ?? SENDER_NAME_COLORS[0];
}

export function getTagBadgeClass(tag: string): string {
  const normalized = tag.trim().toLowerCase();
  const index = hashString(normalized || "tag") % TAG_BADGE_CLASSES.length;
  return TAG_BADGE_CLASSES[index] ?? TAG_BADGE_CLASSES[0];
}

function isSameLocalDate(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function isSameCalendarDay(aIso: string, bIso: string): boolean {
  const a = new Date(aIso);
  const b = new Date(bIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) {
    return false;
  }
  return isSameLocalDate(a, b);
}

export function formatDateSeparator(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const now = new Date();
  if (isSameLocalDate(date, now)) {
    return "Сегодня";
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDate(date, yesterday)) {
    return "Вчера";
  }
  const diffYear = date.getFullYear() !== now.getFullYear();
  return date.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    ...(diffYear ? { year: "numeric" } : {}),
  });
}

export function formatConversationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const now = new Date();
  if (isSameLocalDate(date, now)) {
    return date.toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDate(date, yesterday)) {
    return "Вчера";
  }
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}.${month}`;
}

export function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
