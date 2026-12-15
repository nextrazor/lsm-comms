import type { AuthProvidersDTO } from "@lsm/shared/client";

export const OIDC_MOBILE_REDIRECT_URL = "lsmcomms://oidc-callback";
const AUTH_PROVIDERS_PROBE_TIMEOUT_MS = 8_000;

export type MobileSsoSessionOutcome =
  | { kind: "callback"; url: string }
  | { kind: "opened_external" }
  | { kind: "dismissed" };

export interface OpenMobileSsoSessionDeps {
  normalizedServerUrl: string;
  authUrl: string;
  platformOs: string;
  saveServerUrl: (url: string) => Promise<unknown>;
  openAuthSession: (
    authUrl: string,
    redirectUrl: string,
  ) => Promise<{ type: string; url?: string }>;
  openExternalUrl: (authUrl: string) => Promise<unknown>;
}

/**
 * Launches mobile OIDC login in Chrome Custom Tabs / ASWebAuthenticationSession with an
 * automatic fallback to the system browser whenever Android fails to open Custom Tabs
 * (throws or resolves with `type === "cancel"` without opening a browser).
 */
export async function openMobileSsoSession(
  deps: OpenMobileSsoSessionDeps,
): Promise<MobileSsoSessionOutcome> {
  await deps.saveServerUrl(deps.normalizedServerUrl);
  try {
    const result = await deps.openAuthSession(deps.authUrl, OIDC_MOBILE_REDIRECT_URL);
    if (result.type === "success" && result.url) {
      return { kind: "callback", url: result.url };
    }
    if (deps.platformOs === "android" && result.type === "cancel") {
      await deps.openExternalUrl(deps.authUrl);
      return { kind: "opened_external" };
    }
    return { kind: "dismissed" };
  } catch {
    await deps.openExternalUrl(deps.authUrl);
    return { kind: "opened_external" };
  }
}

export interface AuthProvidersProberDeps {
  fetchProviders: (
    normalizedUrl: string,
    opts: { signal: AbortSignal; timeoutMs: number },
  ) => Promise<AuthProvidersDTO>;
  isMounted?: () => boolean;
}

type AuthProvidersProbeResult =
  | { kind: "ok"; serverUrl: string; providers: AuthProvidersDTO }
  | { kind: "error"; serverUrl: string; error: unknown }
  | { kind: "stale" };

export interface AuthProvidersProber {
  probe: (normalizedUrl: string) => Promise<AuthProvidersProbeResult>;
  abort: () => void;
}

/**
 * Serializes `/api/v1/auth/providers` probes so slow responses from a previous server URL
 * are aborted and can never overwrite provider flags for the currently typed server URL.
 */
export function createAuthProvidersProber(deps: AuthProvidersProberDeps): AuthProvidersProber {
  let seq = 0;
  let activeController: AbortController | null = null;
  const isMounted = deps.isMounted ?? (() => true);

  const abort = () => {
    seq += 1;
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  };

  return {
    abort,
    async probe(normalizedUrl: string): Promise<AuthProvidersProbeResult> {
      if (activeController) {
        activeController.abort();
      }
      const controller = new AbortController();
      activeController = controller;
      const currentSeq = ++seq;

      try {
        const providers = await deps.fetchProviders(normalizedUrl, {
          signal: controller.signal,
          timeoutMs: AUTH_PROVIDERS_PROBE_TIMEOUT_MS,
        });
        if (currentSeq !== seq || controller.signal.aborted || !isMounted()) {
          return { kind: "stale" };
        }
        return { kind: "ok", serverUrl: normalizedUrl, providers };
      } catch (error) {
        if (currentSeq !== seq || controller.signal.aborted || !isMounted()) {
          return { kind: "stale" };
        }
        return { kind: "error", serverUrl: normalizedUrl, error };
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
      }
    },
  };
}
