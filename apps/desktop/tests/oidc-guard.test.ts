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
