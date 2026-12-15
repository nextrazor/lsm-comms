import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveAuthScreenViewState,
  isSessionExpiredHttpStatus,
  isSsoRequiredError,
  resolveAuthSessionGate,
  shouldAutoProbeServerUrl,
  shouldAutoStartSso,
  tryNormalizeServerUrl,
} from "../src/auth-providers.js";

test("tryNormalizeServerUrl normalizes valid URLs and returns null on invalid input", () => {
  assert.equal(tryNormalizeServerUrl("comms.example.com/"), "https://comms.example.com");
  assert.equal(tryNormalizeServerUrl("http://10.0.2.2:4000/api"), "http://10.0.2.2:4000");
  assert.equal(
    tryNormalizeServerUrl("", "https://fallback.example.com"),
    "https://fallback.example.com",
  );
  assert.equal(tryNormalizeServerUrl("ftp://comms.example.com"), null);
  assert.equal(tryNormalizeServerUrl("not a url :::"), null);
});

test("shouldAutoProbeServerUrl accepts complete hosts and skips partial typing fragments", () => {
  assert.equal(shouldAutoProbeServerUrl("https://comms.example.com"), "https://comms.example.com");
  assert.equal(shouldAutoProbeServerUrl("comms.example.org"), "https://comms.example.org");
  assert.equal(shouldAutoProbeServerUrl("http://10.0.2.2:4000"), "http://10.0.2.2:4000");
  assert.equal(shouldAutoProbeServerUrl("http://localhost:4000"), "http://localhost:4000");

  assert.equal(shouldAutoProbeServerUrl(""), null);
  assert.equal(shouldAutoProbeServerUrl("https://"), null);
  assert.equal(shouldAutoProbeServerUrl("comms"), null);
  assert.equal(shouldAutoProbeServerUrl("comms.r"), null);
  assert.equal(shouldAutoProbeServerUrl("ftp://comms.example.com"), null);
});

test("isSsoRequiredError detects local-auth-disabled errors without flagging normal login failures", () => {
  assert.equal(
    isSsoRequiredError({
      status: 403,
      message: "Локальный вход по паролю отключён. Используйте вход через корпоративный SSO.",
    }),
    true,
  );
  assert.equal(
    isSsoRequiredError({
      message: "Локальная регистрация отключена. Используйте вход через корпоративный SSO.",
    }),
    true,
  );
  assert.equal(isSsoRequiredError({ status: 403, message: "OIDC required" }), true);
  assert.equal(isSsoRequiredError({ status: 401, message: "Неверный email или пароль" }), false);
  assert.equal(
    isSsoRequiredError({ status: 403, message: "Учетная запись заблокирована администратором" }),
    false,
  );
  assert.equal(isSsoRequiredError({ message: null }), false);
});

test("deriveAuthScreenViewState handles SSO-only, hybrid, local-only, and fallback recovery states", () => {
  const ssoOnly = deriveAuthScreenViewState({
    probeStatus: "ok",
    probedServerUrl: "https://sso.example.com",
    currentServerUrl: "https://sso.example.com",
    oidcEnabled: true,
    localAuthEnabled: false,
  });
  assert.deepEqual(ssoOnly, {
    providersMatchedCurrentServer: true,
    oidcOnly: true,
    showSsoButton: true,
    isFallbackSsoButton: false,
  });

  const hybrid = deriveAuthScreenViewState({
    probeStatus: "ok",
    probedServerUrl: "https://hybrid.example.com",
    currentServerUrl: "https://hybrid.example.com",
    oidcEnabled: true,
    localAuthEnabled: true,
  });
  assert.deepEqual(hybrid, {
    providersMatchedCurrentServer: true,
    oidcOnly: false,
    showSsoButton: true,
    isFallbackSsoButton: false,
  });

  const localOnly = deriveAuthScreenViewState({
    probeStatus: "ok",
    probedServerUrl: "https://local.example.com",
    currentServerUrl: "https://local.example.com",
    oidcEnabled: false,
    localAuthEnabled: true,
  });
  assert.deepEqual(localOnly, {
    providersMatchedCurrentServer: true,
    oidcOnly: false,
    showSsoButton: false,
    isFallbackSsoButton: false,
  });

  // When user edits server URL away from last probed local-only server, fallback SSO button shows immediately
  const urlChanged = deriveAuthScreenViewState({
    probeStatus: "ok",
    probedServerUrl: "https://local.example.com",
    currentServerUrl: "https://sso.example.com",
    oidcEnabled: false,
    localAuthEnabled: true,
  });
  assert.deepEqual(urlChanged, {
    providersMatchedCurrentServer: false,
    oidcOnly: false,
    showSsoButton: true,
    isFallbackSsoButton: true,
  });

  // When probe fails (e.g. VPN off on launch), fallback SSO button remains accessible
  const probeFailed = deriveAuthScreenViewState({
    probeStatus: "error",
    probedServerUrl: null,
    currentServerUrl: "https://sso.example.com",
    oidcEnabled: false,
    localAuthEnabled: true,
  });
  assert.deepEqual(probeFailed, {
    providersMatchedCurrentServer: false,
    oidcOnly: false,
    showSsoButton: true,
    isFallbackSsoButton: true,
  });

  // Even if stale probe reported local-only, 403 SSO-required error forces fallback SSO button visible
  const forcedByError = deriveAuthScreenViewState({
    probeStatus: "ok",
    probedServerUrl: "https://sso.example.com",
    currentServerUrl: "https://sso.example.com",
    oidcEnabled: false,
    localAuthEnabled: true,
    errorStatus: 403,
    errorMessage: "Локальный вход по паролю отключён. Используйте вход через корпоративный SSO.",
  });
  assert.deepEqual(forcedByError, {
    providersMatchedCurrentServer: true,
    oidcOnly: false,
    showSsoButton: true,
    isFallbackSsoButton: true,
  });

  // Initial mount loading should not flash fallback SSO button before first probe completes
  const initialLoading = deriveAuthScreenViewState({
    probeStatus: "loading",
    probedServerUrl: null,
    currentServerUrl: "https://local.example.com",
    oidcEnabled: false,
    localAuthEnabled: true,
  });
  assert.deepEqual(initialLoading, {
    providersMatchedCurrentServer: false,
    oidcOnly: false,
    showSsoButton: false,
    isFallbackSsoButton: false,
  });
});

test("shouldAutoStartSso triggers once per SSO-only server and respects safety guards", () => {
  const base = {
    oidcOnly: true,
    probedServerUrl: "https://sso.example.com",
    lastAutoTriggeredUrl: null,
    ssoBusy: false,
    hasError: false,
    serverExpanded: false,
    suppressAutoSso: false,
  };

  assert.equal(shouldAutoStartSso(base), true);
  assert.equal(
    shouldAutoStartSso({ ...base, lastAutoTriggeredUrl: "https://sso.example.com" }),
    false,
  );
  assert.equal(
    shouldAutoStartSso({ ...base, lastAutoTriggeredUrl: "https://other.example.com" }),
    true,
  );
  assert.equal(shouldAutoStartSso({ ...base, oidcOnly: false }), false);
  assert.equal(shouldAutoStartSso({ ...base, probedServerUrl: null }), false);
  assert.equal(shouldAutoStartSso({ ...base, ssoBusy: true }), false);
  assert.equal(shouldAutoStartSso({ ...base, hasError: true }), false);
  assert.equal(shouldAutoStartSso({ ...base, serverExpanded: true }), false);
  assert.equal(shouldAutoStartSso({ ...base, suppressAutoSso: true }), false);
  assert.equal(shouldAutoStartSso({ ...base, hasStoredToken: true }), false);
});

test("resolveAuthSessionGate never exposes login screen while a persisted token exists", () => {
  assert.equal(
    resolveAuthSessionGate({ token: "jwt-token", user: { id: "u1" }, offlinePending: false }),
    "authenticated",
  );
  assert.equal(
    resolveAuthSessionGate({ token: "jwt-token", user: { id: "u1" }, offlinePending: true }),
    "authenticated",
  );
  // Post-meeting auto-update reload: token is in storage, /auth/me still in flight
  assert.equal(
    resolveAuthSessionGate({ token: "jwt-token", user: null, offlinePending: false }),
    "verifying",
  );
  // Transient network/503 failure while verifying stored token: keep token, show retry
  assert.equal(
    resolveAuthSessionGate({ token: "jwt-token", user: null, offlinePending: true }),
    "offline_retry",
  );
  assert.equal(
    resolveAuthSessionGate({ token: null, user: null, offlinePending: false }),
    "unauthenticated",
  );
  assert.equal(
    resolveAuthSessionGate({ token: "   ", user: null, offlinePending: true }),
    "unauthenticated",
  );
});

test("isSessionExpiredHttpStatus treats only HTTP 401 as expired session", () => {
  assert.equal(isSessionExpiredHttpStatus(401), true);
  assert.equal(isSessionExpiredHttpStatus(403), false);
  assert.equal(isSessionExpiredHttpStatus(500), false);
  assert.equal(isSessionExpiredHttpStatus(502), false);
  assert.equal(isSessionExpiredHttpStatus(503), false);
  assert.equal(isSessionExpiredHttpStatus(undefined), false);
});
