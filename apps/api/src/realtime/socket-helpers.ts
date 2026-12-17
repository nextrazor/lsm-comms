import { createHash, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { lobbyRequests } from "../db/schema.js";
import { isValidUuid } from "../lib/http.js";

export function setBoundedMap<K, V>(map: Map<K, V>, key: K, val: V, max = 5_000): void {
  map.delete(key);
  map.set(key, val);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function extractConversationIdPayload(payload: unknown): string | null {
  const raw =
    typeof payload === "string"
      ? payload
      : payload &&
          typeof payload === "object" &&
          typeof (payload as { conversationId?: unknown }).conversationId === "string"
        ? (payload as { conversationId: string }).conversationId
        : null;
  return raw && isValidUuid(raw) ? raw : null;
}

export function addNestedCallEntry(
  map: Map<string, Map<string, Set<string>>>,
  k1: string,
  k2: string,
  val: string,
): void {
  let inner = map.get(k1);
  if (!inner) {
    inner = new Map();
    map.set(k1, inner);
  }
  let set = inner.get(k2);
  if (!set) {
    set = new Set();
    inner.set(k2, set);
  }
  set.add(val);
}

export function removeNestedCallEntry(
  map: Map<string, Map<string, Set<string>>>,
  k1: string,
  k2: string,
  val: string,
): void {
  const inner = map.get(k1);
  const set = inner?.get(k2);
  if (!inner || !set) return;
  set.delete(val);
  if (set.size === 0) inner.delete(k2);
  if (inner.size === 0) map.delete(k1);
}

export async function verifyLobbyWaitingToken(
  requestId: string,
  waitingToken: string,
): Promise<boolean> {
  try {
    const [row] = await db
      .select({ waitingTokenHash: lobbyRequests.waitingTokenHash })
      .from(lobbyRequests)
      .where(eq(lobbyRequests.id, requestId))
      .limit(1);
    if (!row) return false;
    const a = Buffer.from(createHash("sha256").update(waitingToken).digest("hex"), "utf8");
    const b = Buffer.from(row.waitingTokenHash, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
