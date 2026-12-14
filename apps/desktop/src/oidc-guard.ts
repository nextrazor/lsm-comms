import type { WebContents } from "electron";

const OIDC_FLOW_TTL_MS = 10 * 60_000;

export interface OidcNavigationGuard {
  handleNavigationStart: (targetUrl: string) => void;
  handleWillRedirect: (currentUrl: string, targetUrl: string) => void;
  isAllowedNavigation: (currentUrl: string, targetUrl: string) => boolean;
}

function parseUrl(raw: string): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function createOidcNavigationGuard(getActiveOrigin: () => string): OidcNavigationGuard {
  let oidcFlowExpiresAt = 0;
  const allowedIdpOrigins = new Map<string, number>();

  const isOidcPath = (url: URL, activeOrigin: string): boolean =>
    url.origin === activeOrigin && url.pathname.startsWith("/api/v1/auth/oidc/");

  const resetFlow = (): void => {
    oidcFlowExpiresAt = 0;
    allowedIdpOrigins.clear();
  };

  const pruneAndCheckIdpOrigin = (origin: string): boolean => {
    const now = Date.now();
    for (const [key, exp] of allowedIdpOrigins) {
      if (exp <= now) allowedIdpOrigins.delete(key);
    }
    return allowedIdpOrigins.has(origin);
  };

  const armFlow = (clearPreviousOrigins: boolean): void => {
    if (clearPreviousOrigins) allowedIdpOrigins.clear();
    oidcFlowExpiresAt = Date.now() + OIDC_FLOW_TTL_MS;
  };

  return {
    handleNavigationStart(targetUrl: string) {
      const target = parseUrl(targetUrl);
      if (!target) return;
      const activeOrigin = getActiveOrigin();
      if (isOidcPath(target, activeOrigin)) {
        armFlow(target.pathname === "/api/v1/auth/oidc/login");
      } else if (target.origin === activeOrigin) {
        resetFlow();
      }
    },

    handleWillRedirect(currentUrl: string, targetUrl: string) {
      const target = parseUrl(targetUrl);
      if (!target) return;
      const activeOrigin = getActiveOrigin();
      if (target.origin === activeOrigin) {
        if (isOidcPath(target, activeOrigin)) {
          armFlow(false);
        } else {
          resetFlow();
        }
        return;
      }
      const current = parseUrl(currentUrl);
      const flowArmed = oidcFlowExpiresAt > Date.now();
      const fromOidcPath = current !== null && isOidcPath(current, activeOrigin);
      const fromAllowedIdp = current !== null && pruneAndCheckIdpOrigin(current.origin);
      if ((flowArmed || fromOidcPath || fromAllowedIdp) && /^https?:$/i.test(target.protocol)) {
        const exp = Date.now() + OIDC_FLOW_TTL_MS;
        allowedIdpOrigins.set(target.origin, exp);
        oidcFlowExpiresAt = exp;
      }
    },

    isAllowedNavigation(currentUrl: string, targetUrl: string): boolean {
      const target = parseUrl(targetUrl);
      if (!target) return false;
      const activeOrigin = getActiveOrigin();
      if (target.origin === activeOrigin) {
        if (isOidcPath(target, activeOrigin)) {
          armFlow(target.pathname === "/api/v1/auth/oidc/login");
        } else {
          resetFlow();
        }
        return true;
      }
      if (target.protocol === "file:" && currentUrl.startsWith("file://")) {
        return true;
      }
      if (pruneAndCheckIdpOrigin(target.origin) && /^https?:$/i.test(target.protocol)) {
        return true;
      }
      return false;
    },
  };
}

/** Attach main-frame OIDC IdP navigation and redirect guards to an Electron WebContents instance. */
export function attachOidcNavigationGuard(
  webContents: Pick<WebContents, "getURL" | "on">,
  getActiveOrigin: () => string,
  openExternal: (url: string) => void,
): OidcNavigationGuard {
  const guard = createOidcNavigationGuard(getActiveOrigin);
  webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) guard.handleNavigationStart(details.url);
  });
  webContents.on("will-redirect", (details) => {
    if (!details.isMainFrame) return;
    guard.handleWillRedirect(webContents.getURL() || "", details.url);
  });
  webContents.on("will-navigate", (details) => {
    if (!details.isMainFrame) return;
    if (guard.isAllowedNavigation(webContents.getURL() || "", details.url)) return;
    details.preventDefault();
    if (/^https?:\/\//i.test(details.url)) openExternal(details.url);
  });
  return guard;
}
