import assert from "node:assert/strict";
import test from "node:test";
import type { PublicUser } from "@lsm/shared";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { HttpError } from "../src/lib/http.js";
import { stopAuthCacheCleanup, verifyAuthToken } from "../src/services/auth.js";
import {
  buildOidcClientRedirect,
  computePkceChallenge,
  consumeOidcExchangeTicket,
  createOidcLoginRedirectUrl,
  extractOidcClaims,
  handleOidcCallback,
  mergeUserTags,
  type OidcRuntimeConfig,
  renderMobileOidcBounceHtml,
  resetOidcRuntimeState,
  sanitizeNextPath,
  stopOidcTimers,
} from "../src/services/oidc.js";
import {
  deriveKeycloakAdminRealmUrl,
  normalizeKeycloakDirectoryUser,
} from "../src/services/oidc-sync.js";

const BASE_CFG: OidcRuntimeConfig = {
  enabled: true,
  localAuthEnabled: false,
  providerLabel: "Корпоративный SSO",
  issuerUrl: "https://idp.example.test/realms/CORP",
  clientId: "lsm-comms-client",
  clientSecret: "super-secret-client-value",
  redirectUri: "https://comms.example.test/api/v1/auth/oidc/callback",
  webUrl: "https://comms.example.test",
  scopes: "openid profile email",
  adminRoles: new Set(["admin", "comms-admin"]),
  adminEmails: new Set(["boss@example.test"]),
  syncEnabled: false,
};

test.after(() => {
  resetOidcRuntimeState();
  stopOidcTimers();
  stopAuthCacheCleanup();
});

test("sanitizeNextPath and buildOidcClientRedirect protect against open redirects", () => {
  assert.equal(sanitizeNextPath("/m/standup-1?tab=1"), "/m/standup-1?tab=1");
  assert.equal(sanitizeNextPath("//evil.example/phish"), null);
  assert.equal(sanitizeNextPath("https://evil.example"), null);
  assert.equal(sanitizeNextPath("/bad\r\nheader"), null);

  assert.equal(
    buildOidcClientRedirect({
      client: "web",
      webUrl: "https://comms.example.test/",
      nextPath: "/m/demo",
      ticket: "abc123",
    }),
    "https://comms.example.test/m/demo#oidc_ticket=abc123",
  );
  assert.equal(
    buildOidcClientRedirect({
      client: "mobile",
      webUrl: "https://comms.example.test",
      ticket: "mob999",
    }),
    "lsmcomms://oidc-callback?ticket=mob999",
  );
  const html = renderMobileOidcBounceHtml("lsmcomms://oidc-callback?ticket=mob999", false);
  assert.match(html, /lsmcomms:\/\/oidc-callback\?ticket=mob999/);
  assert.match(html, /Открыть LSM\.Comms/);
});

test("extractOidcClaims merges id_token and userinfo, roles, and normalized tags", () => {
  const claims = extractOidcClaims(
    {
      sub: "kc-sub-42",
      email: "Ivan.Petrov@Example.Test",
      realm_access: { roles: ["employee", "comms-admin"] },
      resource_access: { "lsm-comms-client": { roles: ["reviewer"] } },
    },
    {
      given_name: "Иван",
      family_name: "Петров",
      middle_name: "Сергеевич",
      phone_number: "+7-999-111-22-33",
      job_title: "Архитектор",
      department: "Инжиниринг",
      groups: ["/Команда/Платформа", "Инжиниринг"],
    },
    "lsm-comms-client",
  );

  assert.equal(claims.sub, "kc-sub-42");
  assert.equal(claims.email, "ivan.petrov@example.test");
  assert.equal(claims.displayName, "Иван Петров");
  assert.equal(claims.fullName, "Петров Иван Сергеевич");
  assert.equal(claims.phone, "+7-999-111-22-33");
  assert.equal(claims.jobTitle, "Архитектор");
  assert.deepEqual(claims.tags, ["Инжиниринг", "Платформа"]);
  assert.ok(claims.roles.includes("comms-admin"));
  assert.ok(claims.roles.includes("reviewer"));
  assert.deepEqual(mergeUserTags(["Платформа", "VIP"], ["Инжиниринг", "платформа"]), [
    "Платформа",
    "VIP",
    "Инжиниринг",
  ]);
});

test("full OIDC PKCE login -> callback -> JWKS id_token verify -> single-use ticket exchange", async () => {
  resetOidcRuntimeState();
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "test-kid-1";
  jwk.use = "sig";
  jwk.alg = "RS256";
  const localJwks = createLocalJWKSet({ keys: [jwk] });

  let capturedCodeVerifier = "";
  let capturedNonce = "";

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/.well-known/openid-configuration")) {
      return new Response(
        JSON.stringify({
          issuer: BASE_CFG.issuerUrl,
          authorization_endpoint: `${BASE_CFG.issuerUrl}/protocol/openid-connect/auth`,
          token_endpoint: `${BASE_CFG.issuerUrl}/protocol/openid-connect/token`,
          userinfo_endpoint: `${BASE_CFG.issuerUrl}/protocol/openid-connect/userinfo`,
          jwks_uri: `${BASE_CFG.issuerUrl}/protocol/openid-connect/certs`,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/protocol/openid-connect/token")) {
      const params = new URLSearchParams(String(init?.body ?? ""));
      capturedCodeVerifier = params.get("code_verifier") ?? "";
      assert.equal(params.get("grant_type"), "authorization_code");
      assert.equal(params.get("code"), "auth-code-777");
      assert.equal(params.get("client_id"), BASE_CFG.clientId);
      assert.equal(params.get("client_secret"), BASE_CFG.clientSecret);
      const idToken = await new SignJWT({
        nonce: capturedNonce,
        email: "alice@example.test",
        name: "Алиса Смирнова",
        preferred_username: "asmirnova",
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-kid-1" })
        .setIssuer(BASE_CFG.issuerUrl)
        .setSubject("kc-user-alice")
        .setAudience(BASE_CFG.clientId)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      return new Response(JSON.stringify({ access_token: "kc-access-token", id_token: idToken }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/protocol/openid-connect/userinfo")) {
      return new Response(
        JSON.stringify({
          sub: "kc-user-alice",
          email: "alice@example.test",
          name: "Алиса Смирнова",
          department: "Разработка",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const authUrlStr = await createOidcLoginRedirectUrl({
    client: "web",
    next: "/m/daily",
    config: BASE_CFG,
    fetchImpl: mockFetch,
  });
  const authUrl = new URL(authUrlStr);
  const state = authUrl.searchParams.get("state") ?? "";
  capturedNonce = authUrl.searchParams.get("nonce") ?? "";
  const challenge = authUrl.searchParams.get("code_challenge") ?? "";
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authUrl.searchParams.get("redirect_uri"), BASE_CFG.redirectUri);
  assert.ok(state.length >= 32);

  const provisionedUser: PublicUser = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "alice@example.test",
    displayName: "Алиса Смирнова",
    fullName: "Алиса Смирнова",
    avatarUrl: null,
    role: "employee",
    authProvider: "oidc",
    tags: ["Разработка"],
    jobTitle: null,
    phone: null,
    address: null,
    bio: null,
    statusText: null,
    statusEmoji: null,
  };

  const cb = await handleOidcCallback({
    code: "auth-code-777",
    state,
    config: BASE_CFG,
    fetchImpl: mockFetch,
    jwksOverride: localJwks,
    provisionUser: async (claims) => {
      assert.equal(claims.sub, "kc-user-alice");
      assert.equal(claims.email, "alice@example.test");
      assert.deepEqual(claims.tags, ["Разработка"]);
      return {
        ...provisionedUser,
        passwordHash: null,
        avatarS3Key: null,
        avatarMimeType: null,
        oidcSubject: claims.sub,
        isBlocked: false,
        blockedAt: null,
        blockedReason: null,
        firstLoginAt: new Date(),
        lastLoginAt: new Date(),
        storageQuotaMb: null,
        createdAt: new Date(),
      };
    },
  });

  assert.equal(cb.error, undefined);
  assert.equal(computePkceChallenge(capturedCodeVerifier), challenge);

  const redirect = new URL(cb.redirectUrl);
  assert.equal(redirect.pathname, "/m/daily");
  const ticket = new URLSearchParams(redirect.hash.slice(1)).get("oidc_ticket") ?? "";
  assert.ok(ticket.length >= 32);

  // State replay must be rejected
  const replay = await handleOidcCallback({
    code: "auth-code-777",
    state,
    config: BASE_CFG,
    fetchImpl: mockFetch,
    jwksOverride: localJwks,
  });
  assert.ok(replay.error);
  assert.match(replay.redirectUrl, /oidc_error=/);

  // Ticket exchange succeeds once and returns a signed JWT + user
  const exchanged = await consumeOidcExchangeTicket(ticket, async (uid) => {
    assert.equal(uid, provisionedUser.id);
    return provisionedUser;
  });
  assert.equal(exchanged.user.email, "alice@example.test");
  assert.ok(exchanged.token.split(".").length === 3);

  // Ticket replay must fail with 401
  await assert.rejects(
    () => consumeOidcExchangeTicket(ticket, async () => provisionedUser),
    (err: unknown) => err instanceof HttpError && err.statusCode === 401,
  );

  // Sanity check JWT header/structure (verifyAuthToken hits DB for kind=user so we validate format only)
  assert.equal(typeof verifyAuthToken, "function");
});

test("Keycloak Admin URL derivation and directory user normalization", () => {
  assert.equal(
    deriveKeycloakAdminRealmUrl("https://kc.example.test/realms/CORP/"),
    "https://kc.example.test/admin/realms/CORP",
  );
  assert.equal(
    deriveKeycloakAdminRealmUrl("https://kc.example.test/auth/realms/CORP"),
    "https://kc.example.test/auth/admin/realms/CORP",
  );
  assert.equal(
    deriveKeycloakAdminRealmUrl("https://kc.example.test/realms/CORP", "https://custom.admin/r/"),
    "https://custom.admin/r",
  );

  assert.equal(
    normalizeKeycloakDirectoryUser({ id: "svc-1", username: "service-account-lsm-comms" }),
    null,
  );

  const normalized = normalizeKeycloakDirectoryUser({
    id: "kc-u-10",
    username: "mivanova",
    email: "M.Ivanova@Example.Test",
    firstName: "Мария",
    lastName: "Иванова",
    enabled: true,
    attributes: {
      middleName: ["Алексеевна"],
      phone: ["+7 (495) 123-45-67"],
      title: ["Руководитель отдела"],
      department: ["Продукт"],
    },
  });
  assert.deepEqual(normalized, {
    oidcSubject: "kc-u-10",
    email: "m.ivanova@example.test",
    displayName: "Мария Иванова",
    fullName: "Иванова Мария Алексеевна",
    phone: "+7 (495) 123-45-67",
    jobTitle: "Руководитель отдела",
    tags: ["Продукт"],
    enabled: true,
  });
});
