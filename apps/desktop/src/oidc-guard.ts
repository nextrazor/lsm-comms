const OIDC_FLOW_TTL_MS = 10 * 60_000;

export interface OidcNavigationGuard {
  handleWillRedirect: (currentUrl: string, targetUrl: string) => void;
  isAllowedNavigation: (currentUrl: string, targetUrl: string) => boolean;
}

export function createOidcNavigationGuard(getActiveOrigin: () => string): OidcNavigationGuard {
  let activeIdpOrigin: { origin: string; expiresAt: number } | null = null;

  const getValidIdpOrigin = (): string | null => {
    if (!activeIdpOrigin) return null;
    if (activeIdpOrigin.expiresAt <= Date.now()) {
      activeIdpOrigin = null;
      return null;
    }
    return activeIdpOrigin.origin;
  };

  return {
    handleWillRedirect(currentUrl: string, targetUrl: string) {
      try {
        const activeOrigin = getActiveOrigin();
        const target = new URL(targetUrl);
        if (target.origin === activeOrigin) {
          activeIdpOrigin = null;
          return;
        }
        const current = currentUrl ? new URL(currentUrl) : null;
        const fromOidcLogin =
          current?.origin === activeOrigin && current.pathname.startsWith("/api/v1/auth/oidc/");
        const fromActiveIdp = current !== null && current.origin === getValidIdpOrigin();
        if ((fromOidcLogin || fromActiveIdp) && /^https?:$/i.test(target.protocol)) {
          activeIdpOrigin = {
            origin: target.origin,
            expiresAt: Date.now() + OIDC_FLOW_TTL_MS,
          };
        }
      } catch {
        /* ignore malformed redirect URL */
      }
    },

    isAllowedNavigation(currentUrl: string, targetUrl: string): boolean {
      try {
        const activeOrigin = getActiveOrigin();
        const target = new URL(targetUrl);
        if (target.origin === activeOrigin) {
          activeIdpOrigin = null;
          return true;
        }
        if (target.protocol === "file:" && currentUrl.startsWith("file://")) {
          return true;
        }
        const idpOrigin = getValidIdpOrigin();
        if (idpOrigin && target.origin === idpOrigin && /^https?:$/i.test(target.protocol)) {
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
  };
}
