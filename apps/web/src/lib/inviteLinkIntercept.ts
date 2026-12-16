import { type ParsedAppLink, parseAppLink, parseGroupInvitePath } from "@lsm/shared/client";
import type { MouseEvent } from "react";
import { dispatchOpenEmojiPack } from "../components/EmojiRenderer";

/** Window event asking the workspace to open `InviteJoinModal` for a `/join/:code` link. */
export const OPEN_GROUP_INVITE_EVENT = "lsm:open-group-invite";

/** Window event asking the app to handle any in-app LSM.Comms link without opening a browser tab. */
export const OPEN_APP_LINK_EVENT = "lsm:open-app-link";

/** Invite code for a same-origin `/join/:code` (or legacy `/group-invite/:code`) link, else null. */
export function resolveInAppInviteCode(href: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch (err) {
    console.warn("[invites] unparsable link href", err);
    return null;
  }
  return url.origin === origin ? parseGroupInvitePath(url.pathname) : null;
}

/** Resolves any same-origin or `lsmcomms://` LSM.Comms link for in-place handling. */
export function resolveInAppLink(href: string, origin: string): ParsedAppLink | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (/^(?:lsmcomms|lsm):\/\//i.test(trimmed)) return parseAppLink(trimmed);
  let url: URL;
  try {
    url = new URL(trimmed, origin);
  } catch {
    return null;
  }
  return parseAppLink(url.href, [origin]);
}

function isPlainLeftClick(e: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
  );
}

/**
 * Plain left-click on ANY in-app LSM.Comms link (meetings `/m/:slug`, invites `/join/:code`,
 * external invites `/chat-invite/:token`, chats/calls/sections `/?openChat=...`, `lsmcomms://...`)
 * routes in-place instead of opening a new browser tab or second Electron window.
 */
export function interceptAppLinkClick(e: MouseEvent<HTMLAnchorElement>, href: string): boolean {
  if (!isPlainLeftClick(e)) return false;
  const link = resolveInAppLink(href, window.location.origin);
  if (!link) return false;
  e.preventDefault();
  if (link.kind === "group_invite") {
    window.dispatchEvent(new CustomEvent(OPEN_GROUP_INVITE_EVENT, { detail: { code: link.code } }));
  } else if (link.kind === "emoji_pack") {
    dispatchOpenEmojiPack({ slug: link.slug });
  }
  window.dispatchEvent(
    new CustomEvent<{ link: ParsedAppLink }>(OPEN_APP_LINK_EVENT, { detail: { link } }),
  );
  return true;
}

/**
 * Document-level fallback interceptor for plain left-clicks on `<a href>` elements anywhere
 * in the SPA (Calendar, SharedMedia, Plushkin, Mail, etc.) pointing to an in-app LSM.Comms link.
 * Skips already-handled events, modifier clicks, and `download` anchors.
 */
export function attachGlobalAppLinkInterceptor(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  const onClick = (e: globalThis.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const target = e.target as Element | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor || anchor.hasAttribute("download")) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const link = resolveInAppLink(href, window.location.origin);
    if (!link) return;
    e.preventDefault();
    if (link.kind === "group_invite") {
      window.dispatchEvent(
        new CustomEvent(OPEN_GROUP_INVITE_EVENT, { detail: { code: link.code } }),
      );
    } else if (link.kind === "emoji_pack") {
      dispatchOpenEmojiPack({ slug: link.slug });
    }
    window.dispatchEvent(
      new CustomEvent<{ link: ParsedAppLink }>(OPEN_APP_LINK_EVENT, { detail: { link } }),
    );
  };
  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}
