import {
  extractGroupInviteCodeFromUrl,
  type ParsedAppLink,
  parseAppLink,
} from "@lsm/shared/client";
import { emitOpenEmojiPack } from "./emojiPackEvents";

/**
 * In-app routing for links tapped inside messages, mail, and calendar.
 * Links to OUR server (`apiBaseUrl` / optional `webBaseUrl`) or our custom scheme
 * (`lsmcomms://`) open natively inside the app instead of bouncing to the external browser;
 * foreign hosts with similar paths are never intercepted. Pure (no RN imports) for `node --test`.
 */

const CUSTOM_APP_SCHEME = "lsmcomms:";

function originOf(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function resolveInAppInviteCode(
  rawUrl: string,
  serverUrl: string,
  webBaseUrl?: string | null,
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol.toLowerCase() === CUSTOM_APP_SCHEME) {
    return extractGroupInviteCodeFromUrl(trimmed);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const allowedOrigins = [originOf(serverUrl), webBaseUrl ? originOf(webBaseUrl) : null].filter(
    (o): o is string => Boolean(o),
  );
  if (!allowedOrigins.includes(parsed.origin)) return null;
  return extractGroupInviteCodeFromUrl(parsed.pathname);
}

/** Resolves any in-app LSM.Comms link (meetings, invites, chats, calls, sections) for our origin or `lsmcomms://`. */
export function resolveInAppLink(
  rawUrl: string,
  serverUrl: string,
  webBaseUrl?: string | null,
): ParsedAppLink | null {
  const allowedOrigins = [originOf(serverUrl), webBaseUrl ? originOf(webBaseUrl) : null].filter(
    (o): o is string => Boolean(o),
  );
  return parseAppLink(rawUrl, allowedOrigins);
}

interface InviteRoute {
  serverUrl: string;
  webBaseUrl?: string | null;
  onInvite: (code: string) => void;
  /** Optional handler for non-invite in-app links (meetings, chats, calls, sections). */
  onUrl?: (rawUrl: string) => void;
}

let activeRoute: InviteRoute | null = null;

/** Registers the workspace in-app link handler; returns an unregister callback for effect cleanup. */
export function registerInAppInviteRoute(route: InviteRoute): () => void {
  activeRoute = route;
  return () => {
    if (activeRoute === route) activeRoute = null;
  };
}

/** True when the link was handled in-app (caller must not open the external browser). */
export function routeInAppLink(rawUrl: string): boolean {
  const route = activeRoute;
  if (!route) return false;
  const code = resolveInAppInviteCode(rawUrl, route.serverUrl, route.webBaseUrl);
  if (code) {
    route.onInvite(code);
    return true;
  }
  const parsed = resolveInAppLink(rawUrl, route.serverUrl, route.webBaseUrl);
  if (parsed?.kind === "emoji_pack") {
    emitOpenEmojiPack({ slug: parsed.slug });
    return true;
  }
  if (parsed && route.onUrl) {
    route.onUrl(rawUrl);
    return true;
  }
  return false;
}
