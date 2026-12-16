import { parseGroupInvitePath } from "@lsm/shared/client";
import type { MouseEvent } from "react";

/** Window event asking the workspace to open `InviteJoinModal` for a `/join/:code` link. */
export const OPEN_GROUP_INVITE_EVENT = "lsm:open-group-invite";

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

/**
 * Plain left-click on an in-app invite link opens the join modal in place instead of a new
 * browser tab / second Electron window. Modifier clicks keep the native "open in new tab".
 */
export function interceptInviteLinkClick(e: MouseEvent<HTMLAnchorElement>, href: string): boolean {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return false;
  }
  const code = resolveInAppInviteCode(href, window.location.origin);
  if (!code) return false;
  e.preventDefault();
  window.dispatchEvent(new CustomEvent(OPEN_GROUP_INVITE_EVENT, { detail: { code } }));
  return true;
}
