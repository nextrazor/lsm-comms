import * as Linking from "expo-linking";

export interface OidcCallbackLink {
  ticket?: string;
  error?: string;
}

type WorkspaceDeepLinkSection =
  | "chats"
  | "contacts"
  | "meetings"
  | "calendar"
  | "mail"
  | "whiteboards"
  | "settings"
  | "admin";

export type WorkspaceDeepLink =
  | { kind: "chat"; conversationId: string; messageId?: string }
  | { kind: "section"; section: WorkspaceDeepLinkSection }
  | { kind: "whiteboard"; slug: string }
  | {
      kind: "call";
      callId: string;
      conversationId?: string;
      action?: "accept" | "decline";
    };

const ALLOWED_SECTIONS = new Set<WorkspaceDeepLinkSection>([
  "chats",
  "contacts",
  "meetings",
  "calendar",
  "mail",
  "whiteboards",
  "settings",
  "admin",
]);

function firstParam(
  params: Record<string, string | string[] | undefined> | null | undefined,
  key: string,
): string | undefined {
  if (!params) return undefined;
  const raw = params[key];
  const val = Array.isArray(raw) ? raw[0] : raw;
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw.trim());
  } catch {
    return raw.trim();
  }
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
    const ticket = firstParam(parsed.queryParams, "ticket");
    const error = firstParam(parsed.queryParams, "error");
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
      return slug ? safeDecode(slug) : null;
    }
    const m = cleanPath.match(/(?:^|\/)m\/([^/?#]+)/i);
    if (m?.[1]) return safeDecode(m[1]);
  } catch {
    const fb = rawUrl.match(/(?:^|\/|:\/\/)m\/([^/?#]+)/i);
    if (fb?.[1]) return safeDecode(fb[1]);
  }
  return null;
}

export function extractWhiteboardSlugFromUrl(rawUrl: string): string | null {
  try {
    const parsed = Linking.parse(rawUrl);
    const cleanPath = (parsed.path ?? "").replace(/^\/+/, "");
    if (parsed.hostname === "b" && cleanPath) {
      const slug = cleanPath.split("/")[0]?.trim();
      return slug ? safeDecode(slug) : null;
    }
    const m = cleanPath.match(/(?:^|\/)b\/([^/?#]+)/i);
    if (m?.[1]) return safeDecode(m[1]);
  } catch {
    const fb = rawUrl.match(/(?:^|\/|:\/\/)b\/([^/?#]+)/i);
    if (fb?.[1]) return safeDecode(fb[1]);
  }
  return null;
}

export function extractChatInviteTokenFromUrl(rawUrl: string): string | null {
  try {
    const parsed = Linking.parse(rawUrl);
    const cleanPath = (parsed.path ?? "").replace(/^\/+/, "");
    if (parsed.hostname === "chat-invite" && cleanPath) {
      const token = cleanPath.split("/")[0]?.trim();
      return token ? safeDecode(token) : null;
    }
    const m = cleanPath.match(/(?:^|\/)chat-invite\/([^/?#]+)/i);
    if (m?.[1]) return safeDecode(m[1]);
  } catch {
    const fb = rawUrl.match(/(?:^|\/|:\/\/)chat-invite\/([^/?#]+)/i);
    if (fb?.[1]) return safeDecode(fb[1]);
  }
  return null;
}

/**
 * Group/channel invite codes: `/join/:code` (share links), `/group-invite/:code` (server path) and
 * custom scheme `lsm://join/:code`. Single SSOT regex lives in `@lsm/shared/client`. Guest
 * `chat-invite` tokens stay in `extractChatInviteTokenFromUrl` (external-guest registration flow).
 */
export { extractGroupInviteCodeFromUrl } from "@lsm/shared/client";

export function extractWorkspaceDeepLink(rawUrl: string): WorkspaceDeepLink | null {
  if (!rawUrl.trim()) return null;
  try {
    const parsed = Linking.parse(rawUrl);
    const params = parsed.queryParams;
    const cleanPath = (parsed.path ?? "").replace(/^\/+/, "");

    const openCall =
      firstParam(params, "openCall") ??
      (parsed.hostname === "openCall" && cleanPath
        ? safeDecode(cleanPath.split("/")[0] ?? "")
        : undefined);
    if (openCall) {
      const rawAction = firstParam(params, "callAction");
      const action = rawAction === "accept" || rawAction === "decline" ? rawAction : undefined;
      const conversationId = firstParam(params, "conv") ?? firstParam(params, "conversationId");
      return {
        kind: "call",
        callId: safeDecode(openCall),
        ...(conversationId ? { conversationId: safeDecode(conversationId) } : {}),
        ...(action ? { action } : {}),
      };
    }

    const openChat =
      firstParam(params, "openChat") ??
      (parsed.hostname === "openChat" && cleanPath
        ? safeDecode(cleanPath.split("/")[0] ?? "")
        : undefined);
    if (openChat) {
      const messageId = firstParam(params, "messageId");
      return {
        kind: "chat",
        conversationId: safeDecode(openChat),
        ...(messageId ? { messageId: safeDecode(messageId) } : {}),
      };
    }

    const openSection =
      firstParam(params, "openSection") ??
      (parsed.hostname === "openSection" && cleanPath
        ? safeDecode(cleanPath.split("/")[0] ?? "")
        : undefined);
    if (openSection && ALLOWED_SECTIONS.has(openSection as WorkspaceDeepLinkSection)) {
      return { kind: "section", section: openSection as WorkspaceDeepLinkSection };
    }
    if (parsed.hostname === "b" && cleanPath) {
      const slug = cleanPath.split("/")[0]?.trim();
      if (slug) return { kind: "whiteboard", slug: safeDecode(slug) };
    }
    const wb = cleanPath.match(/(?:^|\/)b\/([^/?#]+)/i);
    if (wb?.[1]) return { kind: "whiteboard", slug: safeDecode(wb[1]) };
  } catch {
    return null;
  }
  return null;
}

export function dispatchWorkspaceDeepLink(
  rawUrl: string,
  actions: {
    openConversation: (conversationId: string, messageId?: string) => void;
    openSettings: () => void;
    navigateTab: (section: Exclude<WorkspaceDeepLinkSection, "settings">) => void;
    openWhiteboard: (slug: string) => void;
    openCall: (call: { callId: string; action?: "accept" | "decline" }) => void;
  },
): boolean {
  const wsLink = extractWorkspaceDeepLink(rawUrl);
  if (!wsLink) return false;
  if (wsLink.kind === "chat") {
    actions.openConversation(wsLink.conversationId, wsLink.messageId);
  } else if (wsLink.kind === "section") {
    if (wsLink.section === "settings") actions.openSettings();
    else actions.navigateTab(wsLink.section);
  } else if (wsLink.kind === "whiteboard") {
    actions.openWhiteboard(wsLink.slug);
  } else if (wsLink.kind === "call") {
    actions.openCall({ callId: wsLink.callId, action: wsLink.action });
  }
  return true;
}
