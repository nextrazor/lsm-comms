import { parseGroupInvitePath } from "./chat-telegram-helpers.js";

/** Custom URL scheme registered by Desktop (Electron) and Mobile (Expo/RN) clients. */
export const LSM_CUSTOM_SCHEME = "lsmcomms";

export type AppLinkSection =
  | "chats"
  | "contacts"
  | "meetings"
  | "whiteboards"
  | "calendar"
  | "mail"
  | "settings"
  | "admin";

export type ParsedAppLink =
  | { kind: "meeting"; slug: string }
  | { kind: "whiteboard"; slug: string }
  | { kind: "group_invite"; code: string }
  | { kind: "chat_invite"; token: string }
  | { kind: "emoji_pack"; slug: string }
  | { kind: "chat"; conversationId: string; messageId?: string }
  | {
      kind: "call";
      callId: string;
      conversationId?: string;
      action?: "accept" | "decline";
    }
  | { kind: "section"; section: AppLinkSection };

const ALLOWED_SECTIONS = new Set<AppLinkSection>([
  "chats",
  "contacts",
  "meetings",
  "whiteboards",
  "calendar",
  "mail",
  "settings",
  "admin",
]);

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw.trim());
  } catch {
    return raw.trim();
  }
}

function firstQueryParam(params: URLSearchParams, key: string): string | undefined {
  const trimmed = params.get(key)?.trim();
  return trimmed || undefined;
}

function normalizeOrigin(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Parses an LSM.Comms deep link (either `lsmcomms://...` or `http(s)://...`).
 * When `allowedOrigins` is provided, `http(s):` URLs from other origins are rejected
 * so foreign links are never intercepted.
 */
export function parseAppLink(
  rawUrl: string,
  allowedOrigins?: readonly string[],
): ParsedAppLink | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const proto = url.protocol.toLowerCase();
  const isCustomScheme = proto === `${LSM_CUSTOM_SCHEME}:` || proto === "lsm:";
  if (!isCustomScheme && proto !== "http:" && proto !== "https:") return null;

  if (!isCustomScheme && allowedOrigins) {
    const normalizedAllowed = allowedOrigins
      .map(normalizeOrigin)
      .filter((o): o is string => Boolean(o));
    if (!normalizedAllowed.includes(url.origin)) return null;
  }

  // Normalize host + pathname for custom scheme (e.g. `lsmcomms://m/standup` has hostname="m", pathname="/standup")
  const host = isCustomScheme ? url.hostname : "";
  const cleanPathname = url.pathname.replace(/^\/+/, "");
  const effectivePath = isCustomScheme
    ? `/${host ? `${host}${cleanPathname ? `/${cleanPathname}` : ""}` : cleanPathname}`
    : url.pathname;
  const params = url.searchParams;

  // 1. Call deep link: `/?openCall=:id` or `lsmcomms://openCall/:id`
  const openCall =
    firstQueryParam(params, "openCall") ??
    (isCustomScheme && host.toLowerCase() === "opencall" && cleanPathname
      ? safeDecode(cleanPathname.split("/")[0] ?? "")
      : undefined);
  if (openCall) {
    const rawAction = firstQueryParam(params, "callAction");
    const action = rawAction === "accept" || rawAction === "decline" ? rawAction : undefined;
    const conversationId =
      firstQueryParam(params, "conv") ?? firstQueryParam(params, "conversationId");
    return {
      kind: "call",
      callId: safeDecode(openCall),
      ...(conversationId ? { conversationId: safeDecode(conversationId) } : {}),
      ...(action ? { action } : {}),
    };
  }

  // 2. Chat deep link: `/?openChat=:id` or `lsmcomms://openChat/:id`
  const openChat =
    firstQueryParam(params, "openChat") ??
    (isCustomScheme && host.toLowerCase() === "openchat" && cleanPathname
      ? safeDecode(cleanPathname.split("/")[0] ?? "")
      : undefined);
  if (openChat) {
    const messageId = firstQueryParam(params, "messageId");
    return {
      kind: "chat",
      conversationId: safeDecode(openChat),
      ...(messageId ? { messageId: safeDecode(messageId) } : {}),
    };
  }

  // 3. Section deep link: `/?openSection=:section` or `lsmcomms://openSection/:section`
  const openSection =
    firstQueryParam(params, "openSection") ??
    (isCustomScheme && host.toLowerCase() === "opensection" && cleanPathname
      ? safeDecode(cleanPathname.split("/")[0] ?? "")
      : undefined);
  if (openSection && ALLOWED_SECTIONS.has(openSection as AppLinkSection)) {
    return { kind: "section", section: openSection as AppLinkSection };
  }

  // 4. Group / channel invite: `/join/:code` or `/group-invite/:code`
  const groupCode = parseGroupInvitePath(effectivePath);
  if (groupCode) {
    return { kind: "group_invite", code: groupCode };
  }

  // 5. Meeting link: `/m/:slug`
  const meetingMatch = effectivePath.match(/^\/m\/([^/?#]+)\/?$/i);
  if (meetingMatch?.[1]) {
    const slug = safeDecode(meetingMatch[1]);
    if (slug) return { kind: "meeting", slug };
  }

  // 5b. Whiteboard link: `/b/:slug`
  const whiteboardMatch = effectivePath.match(/^\/b\/([^/?#]+)\/?$/i);
  if (whiteboardMatch?.[1]) {
    const slug = safeDecode(whiteboardMatch[1]);
    if (slug) return { kind: "whiteboard", slug };
  }

  // 6. External chat invite: `/chat-invite/:token`
  const chatInviteMatch = effectivePath.match(/^\/chat-invite\/([^/?#]+)\/?$/i);
  if (chatInviteMatch?.[1]) {
    const token = safeDecode(chatInviteMatch[1]);
    if (token) return { kind: "chat_invite", token };
  }

  // 7. Custom emoji pack share link: `/emoji-pack/:slug`
  const emojiPackMatch = effectivePath.match(/^\/emoji-pack\/([^/?#]+)\/?$/i);
  if (emojiPackMatch?.[1]) {
    const slug = safeDecode(emojiPackMatch[1]);
    if (slug) return { kind: "emoji_pack", slug };
  }

  return null;
}

export function buildWhiteboardShareUrl(origin: string, slug: string): string {
  return `${origin.replace(/\/+$/, "")}/b/${encodeURIComponent(slug)}`;
}

/** Converts a parsed app link to canonical `lsmcomms://...` custom scheme URL. */
export function buildCustomSchemeUrl(link: ParsedAppLink): string {
  switch (link.kind) {
    case "meeting":
      return `${LSM_CUSTOM_SCHEME}://m/${encodeURIComponent(link.slug)}`;
    case "whiteboard":
      return `${LSM_CUSTOM_SCHEME}://b/${encodeURIComponent(link.slug)}`;
    case "group_invite":
      return `${LSM_CUSTOM_SCHEME}://join/${encodeURIComponent(link.code)}`;
    case "chat_invite":
      return `${LSM_CUSTOM_SCHEME}://chat-invite/${encodeURIComponent(link.token)}`;
    case "emoji_pack":
      return `${LSM_CUSTOM_SCHEME}://emoji-pack/${encodeURIComponent(link.slug)}`;
    case "chat": {
      const qs = link.messageId ? `?messageId=${encodeURIComponent(link.messageId)}` : "";
      return `${LSM_CUSTOM_SCHEME}://openChat/${encodeURIComponent(link.conversationId)}${qs}`;
    }
    case "call": {
      const params = new URLSearchParams();
      if (link.conversationId) params.set("conv", link.conversationId);
      if (link.action) params.set("callAction", link.action);
      const qs = params.toString();
      return `${LSM_CUSTOM_SCHEME}://openCall/${encodeURIComponent(link.callId)}${qs ? `?${qs}` : ""}`;
    }
    case "section":
      return `${LSM_CUSTOM_SCHEME}://openSection/${encodeURIComponent(link.section)}`;
  }
}

/** Converts a parsed app link to a canonical relative web path + query string. */
export function buildWebPathForAppLink(link: ParsedAppLink): string {
  switch (link.kind) {
    case "meeting":
      return `/m/${encodeURIComponent(link.slug)}`;
    case "whiteboard":
      return `/b/${encodeURIComponent(link.slug)}`;
    case "group_invite":
      return `/join/${encodeURIComponent(link.code)}`;
    case "chat_invite":
      return `/chat-invite/${encodeURIComponent(link.token)}`;
    case "emoji_pack":
      return `/emoji-pack/${encodeURIComponent(link.slug)}`;
    case "chat": {
      const params = new URLSearchParams({ openChat: link.conversationId });
      if (link.messageId) params.set("messageId", link.messageId);
      return `/?${params.toString()}`;
    }
    case "call": {
      const params = new URLSearchParams({ openCall: link.callId });
      if (link.conversationId) params.set("conv", link.conversationId);
      if (link.action) params.set("callAction", link.action);
      return `/?${params.toString()}`;
    }
    case "section":
      return `/?openSection=${encodeURIComponent(link.section)}`;
  }
}

/** Type guard for validating a `ParsedAppLink` payload coming across an IPC boundary. */
export function isParsedAppLink(value: unknown): value is ParsedAppLink {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  switch (v.kind) {
    case "meeting":
      return typeof v.slug === "string" && v.slug.trim().length > 0;
    case "whiteboard":
      return typeof v.slug === "string" && v.slug.trim().length > 0;
    case "group_invite":
      return typeof v.code === "string" && v.code.trim().length > 0;
    case "chat_invite":
      return typeof v.token === "string" && v.token.trim().length > 0;
    case "emoji_pack":
      return typeof v.slug === "string" && v.slug.trim().length > 0;
    case "chat":
      return (
        typeof v.conversationId === "string" &&
        v.conversationId.trim().length > 0 &&
        (v.messageId === undefined || typeof v.messageId === "string")
      );
    case "call":
      return (
        typeof v.callId === "string" &&
        v.callId.trim().length > 0 &&
        (v.conversationId === undefined || typeof v.conversationId === "string") &&
        (v.action === undefined || v.action === "accept" || v.action === "decline")
      );
    case "section":
      return typeof v.section === "string" && ALLOWED_SECTIONS.has(v.section as AppLinkSection);
    default:
      return false;
  }
}
