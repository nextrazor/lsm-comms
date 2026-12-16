import {
  type ChatFolderDTO,
  type ConversationSummaryDTO,
  formatConversationTime,
  formatDateSeparator,
  getAvatarPalette,
  getInitials,
  getSenderNameColor,
  isSameCalendarDay,
  getAvatarGradient as sharedGetAvatarGradient,
} from "@lsm/shared/client";

export {
  formatConversationTime,
  formatDateSeparator,
  getInitials,
  getSenderNameColor,
  isSameCalendarDay,
};

// Keep literal gradient classes in apps/web so Tailwind v4 JIT emits them reliably.
const TAILWIND_AVATAR_GRADIENTS: Record<string, string> = {
  "#335C85": "from-[#335C85] to-[#284B6E]",
  "#2D6A65": "from-[#2D6A65] to-[#235450]",
  "#4C568B": "from-[#4C568B] to-[#3B4473]",
  "#8B524A": "from-[#8B524A] to-[#714039]",
  "#826438": "from-[#826438] to-[#6B512C]",
  "#684E79": "from-[#684E79] to-[#533D62]",
  "#3D6B53": "from-[#3D6B53] to-[#2E5440]",
};

const TAG_BADGE_CLASS = "border-white/[0.1] bg-white/[0.04] text-slate-300";

export const getAvatarGradient = (seed: string): string =>
  TAILWIND_AVATAR_GRADIENTS[getAvatarPalette(seed)[0]] ?? sharedGetAvatarGradient(seed);

export const getTagBadgeClass = (_tag: string): string => TAG_BADGE_CLASS;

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

/** Folder tab badges count unread CHATS (Telegram-style), not messages or total chats. */
export const countUnreadChats = (convs: readonly ConversationSummaryDTO[]): number =>
  convs.filter((c) => !c.isArchived && ((c.unreadCount || 0) > 0 || Boolean(c.markedUnread)))
    .length;
