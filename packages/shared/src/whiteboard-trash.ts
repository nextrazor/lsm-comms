import {
  WHITEBOARD_TRASH_RETENTION_DAYS,
  WHITEBOARD_TRASH_RETENTION_MS,
} from "./whiteboard-types.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WhiteboardTrashRetentionInfo {
  purgeAt: string;
  daysRemaining: number;
  isExpired: boolean;
}

/** Computes automatic purge timestamp and remaining days for a trashed whiteboard. */
export function computeWhiteboardTrashRetention(
  deletedAt: Date | string,
  now: Date = new Date(),
): WhiteboardTrashRetentionInfo {
  const deletedDate = deletedAt instanceof Date ? deletedAt : new Date(deletedAt);
  const deletedMs = deletedDate.getTime();
  const purgeMs = deletedMs + WHITEBOARD_TRASH_RETENTION_MS;
  const remainingMs = purgeMs - now.getTime();
  const isExpired = remainingMs <= 0;
  const daysRemaining = isExpired
    ? 0
    : Math.min(WHITEBOARD_TRASH_RETENTION_DAYS, Math.ceil(remainingMs / DAY_MS));
  return {
    purgeAt: new Date(purgeMs).toISOString(),
    daysRemaining,
    isExpired,
  };
}

/** Formats remaining trash days in Russian ("Удаление через 30 дней", "Удаление через 1 день", "Удаление сегодня"). */
export function formatWhiteboardTrashCountdown(daysRemaining: number): string {
  const days = Math.max(0, Math.floor(daysRemaining));
  if (days <= 0) return "Удаление сегодня";
  const mod100 = days % 100;
  const mod10 = days % 10;
  let unit = "дней";
  if (mod100 < 11 || mod100 > 14) {
    if (mod10 === 1) unit = "день";
    else if (mod10 >= 2 && mod10 <= 4) unit = "дня";
  }
  return `Удаление через ${days} ${unit}`;
}
