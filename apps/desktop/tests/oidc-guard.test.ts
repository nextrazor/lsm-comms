import assert from "node:assert/strict";
import test from "node:test";
import { createOidcNavigationGuard } from "../src/oidc-guard";

test("createOidcNavigationGuard allows IdP navigation only after OIDC login redirect and resets on return", () => {
  const guard = createOidcNavigationGuard(() => "https://comms.example.test");

  // Same-origin navigation is always allowed
  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/",
      "https://comms.example.test/api/v1/auth/oidc/login?client=desktop",
    ),
    true,
  );

  // Arbitrary external navigation is blocked before OIDC redirect
  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/",
      "https://idp.example.test/realms/CORP/protocol/openid-connect/auth",
    ),
    false,
  );

  // Redirect from /api/v1/auth/oidc/login authorizes the IdP origin for the flow
  guard.handleWillRedirect(
    "https://comms.example.test/api/v1/auth/oidc/login?client=desktop",
    "https://idp.example.test/realms/CORP/protocol/openid-connect/auth?state=123",
  );
  assert.equal(
    guard.isAllowedNavigation(
      "https://idp.example.test/realms/CORP/protocol/openid-connect/auth",
      "https://idp.example.test/realms/CORP/login-actions/authenticate",
    ),
    true,
  );

  // Unrelated external origin stays blocked even during OIDC flow
  assert.equal(
    guard.isAllowedNavigation(
      "https://idp.example.test/realms/CORP/login-actions/authenticate",
      "https://evil.example.test/phish",
    ),
    false,
  );

  // Returning to Comms clears the temporary IdP allowlist
  assert.equal(
    guard.isAllowedNavigation(
      "https://idp.example.test/realms/CORP/login-actions/authenticate",
      "https://comms.example.test/#oidc_ticket=xyz",
    ),
    true,
  );
  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/",
      "https://idp.example.test/realms/CORP/account",
    ),
    false,
  );
});

test("Electron 302 OIDC login keeps IdP inside window when currentUrl is still app root", () => {
  const guard = createOidcNavigationGuard(() => "https://comms.example.test");

  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/",
      "https://comms.example.test/api/v1/auth/oidc/login?client=desktop",
    ),
    true,
  );

  // During 302 redirect, webContents.getURL() is still the previous page ("/")
  guard.handleWillRedirect(
    "https://comms.example.test/",
    "https://kc.example.test/realms/CORP/protocol/openid-connect/auth?state=1",
  );

  assert.equal(
    guard.isAllowedNavigation(
      "https://kc.example.test/realms/CORP/protocol/openid-connect/auth",
      "https://kc.example.test/realms/CORP/login-actions/authenticate",
    ),
    true,
  );

  // Unrelated phishing origin stays blocked during active OIDC flow
  assert.equal(
    guard.isAllowedNavigation(
      "https://kc.example.test/realms/CORP/protocol/openid-connect/auth",
      "https://evil.example.test/phish",
    ),
    false,
  );
});

test("multi-hop federated IdP redirects stay allowed through callback and reset at app root", () => {
  const guard = createOidcNavigationGuard(() => "https://comms.example.test");

  guard.handleNavigationStart("https://comms.example.test/api/v1/auth/oidc/login?client=desktop");
  guard.handleWillRedirect(
    "https://comms.example.test/",
    "https://kc.example.test/realms/CORP/protocol/openid-connect/auth?state=1",
  );
  guard.handleWillRedirect(
    "https://kc.example.test/realms/CORP/protocol/openid-connect/auth?state=1",
    "https://adfs.example.test/adfs/ls/?SAMLRequest=abc",
  );

  assert.equal(
    guard.isAllowedNavigation(
      "https://adfs.example.test/adfs/ls/",
      "https://adfs.example.test/adfs/ls/idpinitiatedsignon",
    ),
    true,
  );

  guard.handleWillRedirect(
    "https://adfs.example.test/adfs/ls/",
    "https://kc.example.test/realms/CORP/broker/adfs/endpoint",
  );
  guard.handleWillRedirect(
    "https://kc.example.test/realms/CORP/broker/adfs/endpoint",
    "https://comms.example.test/api/v1/auth/oidc/callback?code=ok&state=1",
  );

  // Callback keeps the flow alive until the final redirect back to the app root
  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/api/v1/auth/oidc/callback?code=ok&state=1",
      "https://kc.example.test/realms/CORP/login-actions/required-action",
    ),
    true,
  );

  // Final redirect back to app root resets all allowed IdP origins
  guard.handleWillRedirect(
    "https://comms.example.test/api/v1/auth/oidc/callback?code=ok&state=1",
    "https://comms.example.test/#oidc_ticket=xyz",
  );

  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/#oidc_ticket=xyz",
      "https://kc.example.test/realms/CORP/account",
    ),
    false,
  );
  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/#oidc_ticket=xyz",
      "https://adfs.example.test/adfs/ls/",
    ),
    false,
  );
});

test("handleNavigationStart arms OIDC login and resets on non-OIDC same-origin navigation", () => {
  const guard = createOidcNavigationGuard(() => "https://comms.example.test");

  guard.handleNavigationStart("https://comms.example.test/api/v1/auth/oidc/login?client=desktop");
  // Non-OIDC navigation on the active origin clears the armed window
  guard.handleNavigationStart("https://comms.example.test/settings");

  guard.handleWillRedirect(
    "https://comms.example.test/settings",
    "https://kc.example.test/realms/CORP/protocol/openid-connect/auth",
  );

  assert.equal(
    guard.isAllowedNavigation(
      "https://comms.example.test/settings",
      "https://kc.example.test/realms/CORP/login-actions/authenticate",
    ),
    false,
  );

  // Re-arming via handleNavigationStart authorizes the IdP redirect again
  guard.handleNavigationStart("https://comms.example.test/api/v1/auth/oidc/login?client=desktop");
  guard.handleWillRedirect(
    "https://comms.example.test/",
    "https://kc.example.test/realms/CORP/protocol/openid-connect/auth",
  );
  assert.equal(
    guard.isAllowedNavigation(
      "https://kc.example.test/realms/CORP/protocol/openid-connect/auth",
      "https://kc.example.test/realms/CORP/login-actions/authenticate",
    ),
    true,
  );
});
