import { mergeContactTagLists } from "@lsm/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { deviceTokens, systemSettings, users } from "../db/schema.js";
import { hasActiveDesktopSocket, hasActiveMobileSocket } from "../realtime/client-focus.js";

const SETTINGS_ID = "default";
const MAX_KNOWN_ACTIVATED_CACHE = 5_000;
const knownActivatedUserIds = new Set<string>();

function rememberActivatedUser(userId: string): void {
  if (knownActivatedUserIds.size >= MAX_KNOWN_ACTIVATED_CACHE) {
    const oldest = knownActivatedUserIds.values().next().value;
    if (oldest !== undefined) knownActivatedUserIds.delete(oldest);
  }
  knownActivatedUserIds.add(userId);
}

export function clearUserActivityCache(): void {
  knownActivatedUserIds.clear();
}

export async function recordUserLogin(userId: string, at = new Date()): Promise<void> {
  rememberActivatedUser(userId);
  try {
    await db
      .update(users)
      .set({
        firstLoginAt: sql`COALESCE(${users.firstLoginAt}, ${at})`,
        lastLoginAt: at,
      })
      .where(eq(users.id, userId));
  } catch {
    /* non-fatal if transient DB error */
  }
}

export async function markUserActivatedIfNeeded(userId: string): Promise<void> {
  if (knownActivatedUserIds.has(userId)) return;
  rememberActivatedUser(userId);
  const now = new Date();
  try {
    await db
      .update(users)
      .set({
        firstLoginAt: now,
        lastLoginAt: sql`COALESCE(${users.lastLoginAt}, ${now})`,
      })
      .where(and(eq(users.id, userId), isNull(users.firstLoginAt)));
  } catch {
    knownActivatedUserIds.delete(userId);
  }
}

export interface UserAppPresence {
  hasDesktopApp: boolean;
  hasMobileApp: boolean;
}

export async function getUsersAppPresenceMap(
  userIds?: readonly string[],
): Promise<Map<string, UserAppPresence>> {
  const map = new Map<string, UserAppPresence>();
  if (userIds && userIds.length === 0) return map;

  const baseQuery = db
    .select({
      userId: deviceTokens.userId,
      hasDesktop: sql<boolean>`bool_or(${deviceTokens.platform} = 'desktop_electron')`,
      hasMobile: sql<boolean>`bool_or(${deviceTokens.platform} IN ('android_fcm', 'android_realtime', 'ios_apns', 'ios_voip', 'ios_realtime'))`,
    })
    .from(deviceTokens);

  const rows = await (userIds
    ? baseQuery.where(inArray(deviceTokens.userId, [...userIds]))
    : baseQuery
  ).groupBy(deviceTokens.userId);

  for (const row of rows) {
    map.set(row.userId, {
      hasDesktopApp: Boolean(row.hasDesktop) || hasActiveDesktopSocket(row.userId),
      hasMobileApp: Boolean(row.hasMobile) || hasActiveMobileSocket(row.userId),
    });
  }

  if (userIds) {
    for (const uid of userIds) {
      if (map.has(uid)) continue;
      const desktop = hasActiveDesktopSocket(uid);
      const mobile = hasActiveMobileSocket(uid);
      if (desktop || mobile) {
        map.set(uid, { hasDesktopApp: desktop, hasMobileApp: mobile });
      }
    }
  }

  return map;
}

export async function getPersistedQuickTags(): Promise<string[]> {
  try {
    const [row] = await db
      .select({ contactQuickTags: systemSettings.contactQuickTags })
      .from(systemSettings)
      .where(eq(systemSettings.id, SETTINGS_ID))
      .limit(1);
    return Array.isArray(row?.contactQuickTags) ? mergeContactTagLists(row.contactQuickTags) : [];
  } catch {
    return [];
  }
}

export async function mergePersistedQuickTags(newTags: readonly string[]): Promise<string[]> {
  const cleanedNew = mergeContactTagLists(newTags);
  const existing = await getPersistedQuickTags();
  if (cleanedNew.length === 0) return existing;
  const merged = mergeContactTagLists(existing, cleanedNew);
  if (merged.length === existing.length) return existing;
  try {
    await db.insert(systemSettings).values({ id: SETTINGS_ID }).onConflictDoNothing();
    await db
      .update(systemSettings)
      .set({ contactQuickTags: merged, updatedAt: new Date() })
      .where(eq(systemSettings.id, SETTINGS_ID));
  } catch {
    /* non-fatal */
  }
  return merged;
}
