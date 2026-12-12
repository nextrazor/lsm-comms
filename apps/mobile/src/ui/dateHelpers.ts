import { formatShortDateTime } from "../theme";

const pad2 = (n: number) => String(n).padStart(2, "0");
export const formatDateInput = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const formatTimeInput = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
export const formatLocalDateParts = (d: Date) => ({ dateStr: formatDateInput(d), timeStr: formatTimeInput(d) });
export const getLocalDateKey = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

export function formatMessageDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const key = (dt: Date) => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
  const target = key(d);
  if (target === key(now)) return "Сегодня";
  if (target === key(y)) return "Вчера";
  try {
    return d.toLocaleDateString("ru-RU", d.getFullYear() === now.getFullYear() ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" });
  } catch { return target; }
}

export function formatDurationLabel(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s % 60)}` : `${m}:${pad2(s % 60)}`;
}

export function formatCommentCountLabel(count: number): string {
  if (count <= 0) return "Прокомментировать";
  const m100 = count % 100;
  const m10 = count % 10;
  if (m100 >= 11 && m100 <= 14) return `${count} комментариев`;
  if (m10 === 1) return `${count} комментарий`;
  if (m10 >= 2 && m10 <= 4) return `${count} комментария`;
  return `${count} комментариев`;
}

export function isMuteActive(mutedUntil?: string | null): boolean {
  const ts = mutedUntil ? Date.parse(mutedUntil) : NaN;
  return Number.isFinite(ts) && ts > Date.now();
}

export function isPermanentMute(mutedUntil: string): boolean {
  const dt = new Date(mutedUntil);
  return dt.getUTCFullYear() >= 2090 || dt.getTime() - Date.now() > 10 * 365 * 86400_000;
}

export const formatChatMuteBanner = (mutedUntil?: string | null): string | null =>
  !isMuteActive(mutedUntil) || !mutedUntil ? null : isPermanentMute(mutedUntil)
    ? "Вы не можете отправлять сообщения в этом чате (мут навсегда)"
    : `Вы не можете отправлять сообщения до ${formatShortDateTime(mutedUntil)}`;

export const formatChatMuteShort = (mutedUntil?: string | null): string | null =>
  !isMuteActive(mutedUntil) || !mutedUntil ? null : isPermanentMute(mutedUntil) ? "Мут навсегда" : `Мут до ${formatShortDateTime(mutedUntil)}`;
