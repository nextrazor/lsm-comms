import { extractGroupInviteCodeFromUrl } from "@lsm/shared/client";

/**
 * In-app routing for links tapped inside messages. Invite links to OUR server (`apiBaseUrl` /
 * optional `webBaseUrl`) or our custom scheme (`lsmcomms://`) open the native join sheet instead
 * of the external browser; foreign hosts with similar paths are never intercepted. Pure (no RN
 * imports) for `node --test`.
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

interface InviteRoute {
  serverUrl: string;
  webBaseUrl?: string | null;
  onInvite: (code: string) => void;
}

let activeRoute: InviteRoute | null = null;

/** Registers the workspace invite handler; returns an unregister callback for effect cleanup. */
export function registerInAppInviteRoute(route: InviteRoute): () => void {
  activeRoute = route;
  return () => {
    if (activeRoute === route) activeRoute = null;
  };
}

/** True when the link was handled in-app (caller must not open the browser). */
export function routeInAppLink(rawUrl: string): boolean {
  const route = activeRoute;
  if (!route) return false;
  const code = resolveInAppInviteCode(rawUrl, route.serverUrl, route.webBaseUrl);
  if (!code) return false;
  route.onInvite(code);
  return true;
}
