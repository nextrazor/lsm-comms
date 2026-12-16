import { normalizeServerUrl } from "./constants.js";

export const DEFAULT_OIDC_LABEL = "Корпоративный SSO";

export type AuthProvidersProbeStatus = "idle" | "loading" | "ok" | "error";

export interface AuthScreenViewInput {
  probeStatus: AuthProvidersProbeStatus;
  probedServerUrl: string | null;
  currentServerUrl: string | null;
  oidcEnabled: boolean;
  localAuthEnabled: boolean;
  errorMessage?: string | null;
  errorStatus?: number;
}

export interface AuthScreenViewState {
  providersMatchedCurrentServer: boolean;
  oidcOnly: boolean;
  showSsoButton: boolean;
  isFallbackSsoButton: boolean;
}

export interface AutoSsoCheckInput {
  oidcOnly: boolean;
  probedServerUrl: string | null;
  lastAutoTriggeredUrl: string | null;
  ssoBusy: boolean;
  hasError: boolean;
  serverExpanded: boolean;
  suppressAutoSso: boolean;
  hasStoredToken?: boolean;
}

export type AuthSessionGate = "authenticated" | "verifying" | "offline_retry" | "unauthenticated";

export interface AuthSessionGateInput {
  token: string | null;
  user: unknown;
  offlinePending?: boolean;
}

/**
 * Resolves the top-level authentication gate across Web, Desktop, and Mobile so a client with
 * a persisted token never mounts the login screen (or triggers auto-SSO) while `/auth/me` is
 * still in flight or transiently unreachable.
 */
export function resolveAuthSessionGate(input: AuthSessionGateInput): AuthSessionGate {
  const hasToken = Boolean(input.token && input.token.trim().length > 0);
  if (hasToken && input.user) return "authenticated";
  if (hasToken) return input.offlinePending ? "offline_retry" : "verifying";
  return "unauthenticated";
}

/** Only HTTP 401 confirms an invalid/expired bearer token; 403/5xx must not wipe a stored session. */
export function isSessionExpiredHttpStatus(status: number | undefined): boolean {
  return status === 401;
}

const EXPLICIT_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const IPV4_HOST_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const SSO_REQUIRED_MSG_RE =
  /(используйте\s+вход\s+через[\s\S]*sso|локальн(?:ый вход|ая регистрация)[\s\S]*отключ)/i;
const SSO_HINT_RE = /(sso|oidc|локальн[\s\S]*отключ)/i;

/** Normalize a server URL without throwing on partial/invalid user input. */
export function tryNormalizeServerUrl(raw: string, fallbackOnEmpty?: string): string | null {
  const trimmed = raw.trim();
  if (EXPLICIT_SCHEME_RE.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  try {
    return normalizeServerUrl(trimmed, fallbackOnEmpty);
  } catch {
    return null;
  }
}

/**
 * Returns a normalized server origin when `raw` looks like a complete host suitable for
 * automatic background `/api/v1/auth/providers` probing (avoids spamming on partial typing).
 */
export function shouldAutoProbeServerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = tryNormalizeServerUrl(trimmed);
  if (!normalized) return null;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    if (!host) return null;
    if (host === "localhost" || IPV4_HOST_RE.test(host) || host.startsWith("[")) {
      return normalized;
    }
    const dotIdx = host.lastIndexOf(".");
    if (dotIdx <= 0) return null;
    const tld = host.slice(dotIdx + 1);
    if (tld.length < 2 || !/^[a-z0-9-]+$/i.test(tld)) return null;
    return normalized;
  } catch {
    return null;
  }
}

/** Detects server errors indicating local login/registration is disabled in favor of SSO. */
export function isSsoRequiredError(input: { status?: number; message?: string | null }): boolean {
  const msg = (input.message ?? "").trim();
  if (!msg) return false;
  if (input.status === 403 && SSO_HINT_RE.test(msg)) return true;
  return SSO_REQUIRED_MSG_RE.test(msg);
}

/**
 * Computes consistent auth-screen presentation across Web, Desktop, and Mobile:
 * - Switches to SSO-only mode once the active server confirms `{ oidc: true, local: false }`.
 * - Keeps a fallback SSO button visible whenever provider detection failed, the URL changed
 *   without a confirmed probe yet, or the server returned an SSO-required error.
 */
export function deriveAuthScreenViewState(input: AuthScreenViewInput): AuthScreenViewState {
  const providersMatchedCurrentServer =
    input.probeStatus === "ok" &&
    input.probedServerUrl !== null &&
    input.currentServerUrl !== null &&
    input.probedServerUrl === input.currentServerUrl;

  const oidcOnly = providersMatchedCurrentServer && input.oidcEnabled && !input.localAuthEnabled;
  const ssoError = isSsoRequiredError({
    status: input.errorStatus,
    message: input.errorMessage,
  });

  if (oidcOnly) {
    return {
      providersMatchedCurrentServer,
      oidcOnly: true,
      showSsoButton: true,
      isFallbackSsoButton: false,
    };
  }

  if (providersMatchedCurrentServer && input.oidcEnabled) {
    return {
      providersMatchedCurrentServer,
      oidcOnly: false,
      showSsoButton: true,
      isFallbackSsoButton: false,
    };
  }

  const urlChangedSinceLastProbe =
    input.probedServerUrl !== null &&
    input.currentServerUrl !== null &&
    input.probedServerUrl !== input.currentServerUrl;

  const showFallback =
    ssoError ||
    input.probeStatus === "error" ||
    input.probeStatus === "idle" ||
    urlChangedSinceLastProbe;

  return {
    providersMatchedCurrentServer,
    oidcOnly: false,
    showSsoButton: showFallback,
    isFallbackSsoButton: showFallback,
  };
}

/** Guards automatic SSO launch so it runs once per SSO-only server without trapping the user. */
export function shouldAutoStartSso(input: AutoSsoCheckInput): boolean {
  if (!input.oidcOnly || !input.probedServerUrl) return false;
  if (input.hasStoredToken) return false;
  if (input.lastAutoTriggeredUrl === input.probedServerUrl) return false;
  if (input.ssoBusy || input.hasError || input.serverExpanded || input.suppressAutoSso) {
    return false;
  }
  return true;
}

export interface AuthProvidersDTO {
  local: boolean;
  oidc: boolean;
  oidcLabel?: string;
  oidcDirectorySync?: boolean;
}

export interface OidcDirectorySyncResultDTO {
  ok: boolean;
  synced: number;
  created: number;
  updated: number;
  deactivated: number;
  skipped: number;
  message?: string;
}
