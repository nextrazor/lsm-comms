const RECENT_EMOJIS_KEY = "lsm.recentEmojis.v1";
const MAX_RECENT_EMOJIS = 24;

export function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === "string" && x.length > 0)
      .slice(0, MAX_RECENT_EMOJIS);
  } catch {
    return [];
  }
}

export function recordRecentEmoji(emoji: string): string[] {
  const prev = loadRecentEmojis();
  const next = [emoji, ...prev.filter((e) => e !== emoji)].slice(0, MAX_RECENT_EMOJIS);
  try {
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}
