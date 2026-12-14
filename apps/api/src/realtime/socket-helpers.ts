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
