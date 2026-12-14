import * as Linking from "expo-linking";

export interface OidcCallbackLink {
  ticket?: string;
  error?: string;
}

export function buildMobileOidcLoginUrl(serverUrl: string): string {
  return `${serverUrl.replace(/\/+$/, "")}/api/v1/auth/oidc/login?client=mobile`;
}

export function extractOidcCallbackFromUrl(rawUrl: string): OidcCallbackLink | null {
  try {
    const parsed = Linking.parse(rawUrl);
    const cleanPath = (parsed.path ?? "").replace(/^\/+/, "");
    const isCallback =
      parsed.hostname === "oidc-callback" ||
      cleanPath === "oidc-callback" ||
      cleanPath.endsWith("/oidc-callback");
    if (!isCallback) return null;
    const params = parsed.queryParams ?? {};
    const rawTicket = Array.isArray(params.ticket) ? params.ticket[0] : params.ticket;
    const rawError = Array.isArray(params.error) ? params.error[0] : params.error;
    const ticket = typeof rawTicket === "string" && rawTicket.trim() ? rawTicket.trim() : undefined;
    const error = typeof rawError === "string" && rawError.trim() ? rawError.trim() : undefined;
    return ticket || error ? { ticket, error } : null;
  } catch {
    return null;
  }
}

export function extractMeetingSlugFromUrl(rawUrl: string): string | null {
  try {
    const parsed = Linking.parse(rawUrl);
    const cleanPath = (parsed.path ?? "").replace(/^\/+/, "");
    if (parsed.hostname === "m" && cleanPath) {
      const slug = cleanPath.split("/")[0]?.trim();
      return slug ? decodeURIComponent(slug) : null;
    }
    const m = cleanPath.match(/(?:^|\/)m\/([^/?#]+)/i);
    if (m?.[1]) return decodeURIComponent(m[1].trim());
  } catch {
    const fb = rawUrl.match(/(?:^|\/|:\/\/)m\/([^/?#]+)/i);
    if (fb?.[1]) {
      try {
        return decodeURIComponent(fb[1].trim());
      } catch {
        return fb[1].trim();
      }
    }
  }
  return null;
}
