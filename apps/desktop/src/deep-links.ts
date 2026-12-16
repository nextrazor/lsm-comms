import { buildWebPathForAppLink, type ParsedAppLink, parseAppLink } from "@lsm/shared/client";

/**
 * Resolves a `lsmcomms://...` or same-origin `http(s)://...` URL into a canonical
 * `ParsedAppLink` for in-place routing inside the Desktop main window.
 */
export function resolveInAppDesktopLink(
  rawUrl: string,
  activeOrigin: string,
): ParsedAppLink | null {
  return parseAppLink(rawUrl, [activeOrigin]);
}

/**
 * Maps an incoming `lsmcomms://...` deep link to the full server URL on `activeOrigin`.
 * Uses `@lsm/shared/client` canonical paths for known app links (`openChat`, `openCall`,
 * `openSection`, `m`, `join`, `chat-invite`) and falls back to raw path mapping for
 * auxiliary routes like `lsmcomms://oidc-callback?...`.
 */
export function mapDeepLinkToServerPath(deepLinkUrl: string, activeOrigin: string): string | null {
  const cleanOrigin = activeOrigin.replace(/\/+$/, "");
  const parsed = parseAppLink(deepLinkUrl);
  if (parsed) {
    return `${cleanOrigin}${buildWebPathForAppLink(parsed)}`;
  }
  try {
    const p = new URL(deepLinkUrl);
    if (p.protocol !== "lsmcomms:") return null;
    const target =
      `${p.hostname ? `/${p.hostname}` : ""}${p.pathname === "/" ? "" : p.pathname}${p.search}${p.hash}` ||
      "/";
    return `${cleanOrigin}${target.startsWith("/") ? target : `/${target}`}`;
  } catch {
    return null;
  }
}
