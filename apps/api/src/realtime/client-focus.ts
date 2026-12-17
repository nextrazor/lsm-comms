import { clientPresenceStateSchema } from "@lsm/shared";

interface SocketFocusEntry {
  userId: string;
  focused: boolean;
  pushEndpoint: string | null;
  deviceToken: string | null;
  clientType: "web" | "pwa" | "desktop" | "mobile";
  activeConversationId: string | null;
}

const socketFocusMap = new Map<string, SocketFocusEntry>();
const userSocketsMap = new Map<string, Set<string>>();

export function setSocketPresenceState(
  socketId: string,
  userId: string,
  rawPayload: unknown,
): void {
  const parsed = clientPresenceStateSchema.safeParse(rawPayload);
  if (!parsed.success) return;
  const { focused, pushEndpoint, deviceToken, clientType, activeConversationId } = parsed.data;
  socketFocusMap.set(socketId, {
    userId,
    focused,
    pushEndpoint: pushEndpoint?.trim() || null,
    deviceToken: deviceToken?.trim() || null,
    clientType: clientType ?? "web",
    activeConversationId: activeConversationId?.trim() || null,
  });
  let set = userSocketsMap.get(userId);
  if (!set) {
    set = new Set();
    userSocketsMap.set(userId, set);
  }
  set.add(socketId);
}

export function clearSocketPresenceState(socketId: string): void {
  const entry = socketFocusMap.get(socketId);
  if (!entry) return;
  socketFocusMap.delete(socketId);
  const set = userSocketsMap.get(entry.userId);
  if (set) {
    set.delete(socketId);
    if (set.size === 0) userSocketsMap.delete(entry.userId);
  }
}

export function getFocusedPushEndpointsForUser(userId: string): Set<string> {
  const result = new Set<string>();
  const sids = userSocketsMap.get(userId);
  if (!sids) return result;
  for (const sid of sids) {
    const entry = socketFocusMap.get(sid);
    if (entry?.focused && entry.pushEndpoint) result.add(entry.pushEndpoint);
  }
  return result;
}

export function getFocusedDeviceTokensForUser(userId: string): Set<string> {
  const result = new Set<string>();
  const sids = userSocketsMap.get(userId);
  if (!sids) return result;
  for (const sid of sids) {
    const entry = socketFocusMap.get(sid);
    if (entry?.focused && entry.deviceToken) result.add(entry.deviceToken);
  }
  return result;
}

export function hasActiveDesktopSocket(userId: string): boolean {
  const sids = userSocketsMap.get(userId);
  if (!sids) return false;
  for (const sid of sids) {
    if (socketFocusMap.get(sid)?.clientType === "desktop") return true;
  }
  return false;
}

export function hasActiveMobileSocket(userId: string): boolean {
  const sids = userSocketsMap.get(userId);
  if (!sids) return false;
  for (const sid of sids) {
    if (socketFocusMap.get(sid)?.clientType === "mobile") return true;
  }
  return false;
}

export function hasFocusedSocketViewingConversation(
  userId: string,
  conversationId: string,
): boolean {
  if (!userId || !conversationId) return false;
  const sids = userSocketsMap.get(userId);
  if (!sids) return false;
  for (const sid of sids) {
    const entry = socketFocusMap.get(sid);
    if (entry?.focused && entry.activeConversationId === conversationId) return true;
  }
  return false;
}

export function clearAllClientFocusState(): void {
  socketFocusMap.clear();
  userSocketsMap.clear();
}
