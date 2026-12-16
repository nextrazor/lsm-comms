import { randomBytes } from "node:crypto";
import type { PublicUser, UserRole } from "@lsm/shared";
import { count, eq, inArray, sql } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { recordAuditLog } from "./audit.js";
import {
  invalidateEmployeeDirectoryCache,
  invalidateUserAuthCache,
  setCachedPublicUser,
  signUserToken,
} from "./auth.js";
import {
  buildOidcClientRedirect,
  computePkceChallenge,
  extractOidcClaims,
  getAuthProvidersResponse,
  getOidcRuntimeConfig,
  mergeUserTags,
  normalizeOidcClientKind,
  type OidcClientKind,
  type OidcDiscoveryMetadata,
  type OidcNormalizedClaims,
  type OidcRuntimeConfig,
  renderMobileOidcBounceHtml,
  sanitizeNextPath,
  shouldGrantAdminRole,
} from "./oidc-helpers.js";
import { autoSubscribeUserToReleaseChannels } from "./release-channels.js";
import { toPublicUser } from "./user-profile.js";

export {
  buildOidcClientRedirect,
  computePkceChallenge,
  extractOidcClaims,
  getAuthProvidersResponse,
  getOidcRuntimeConfig,
  mergeUserTags,
  type OidcClientKind,
  type OidcDiscoveryMetadata,
  type OidcNormalizedClaims,
  type OidcRuntimeConfig,
  renderMobileOidcBounceHtml,
  sanitizeNextPath,
};

interface PendingAuthFlow {
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  client: OidcClientKind;
  nextPath: string | null;
  expiresAt: number;
}

interface PendingExchangeTicket {
  userId: string;
  role: UserRole;
  displayName: string;
  expiresAt: number;
}

type RemoteJwksFn = ReturnType<typeof createRemoteJWKSet>;

const FLOW_TTL_MS = 10 * 60_000;
const TICKET_TTL_MS = 60_000;
const DISCOVERY_TTL_MS = 60 * 60_000;
const MAX_PENDING_ENTRIES = 2_000;
const FETCH_TIMEOUT_MS = 15_000;

const pendingFlows = new Map<string, PendingAuthFlow>();
const pendingTickets = new Map<string, PendingExchangeTicket>();
let cachedDiscovery: {
  issuerUrl: string;
  metadata: OidcDiscoveryMetadata;
  jwks: RemoteJwksFn;
  expiresAt: number;
} | null = null;

function pruneExpired<T extends { expiresAt: number }>(
  map: Map<string, T>,
  now = Date.now(),
): void {
  for (const [key, item] of map) {
    if (item.expiresAt <= now) map.delete(key);
  }
  while (map.size > MAX_PENDING_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

const oidcCleanupTimer = setInterval(() => {
  const now = Date.now();
  pruneExpired(pendingFlows, now);
  pruneExpired(pendingTickets, now);
}, 60_000);
oidcCleanupTimer.unref?.();

export function stopOidcTimers(): void {
  clearInterval(oidcCleanupTimer);
}

export function resetOidcRuntimeState(): void {
  pendingFlows.clear();
  pendingTickets.clear();
  cachedDiscovery = null;
}

export async function getOidcDiscovery(
  issuerUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ metadata: OidcDiscoveryMetadata; jwks: RemoteJwksFn }> {
  const normalizedIssuer = issuerUrl.trim().replace(/\/+$/, "");
  const now = Date.now();
  if (
    cachedDiscovery &&
    cachedDiscovery.issuerUrl === normalizedIssuer &&
    cachedDiscovery.expiresAt > now
  ) {
    return { metadata: cachedDiscovery.metadata, jwks: cachedDiscovery.jwks };
  }
  const wellKnownUrl = `${normalizedIssuer}/.well-known/openid-configuration`;
  const res = await fetchImpl(wellKnownUrl, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new HttpError(502, `Не удалось загрузить OIDC-конфигурацию IdP (HTTP ${res.status})`);
  }
  const raw = (await res.json()) as Partial<OidcDiscoveryMetadata>;
  if (!raw.issuer || !raw.authorization_endpoint || !raw.token_endpoint || !raw.jwks_uri) {
    throw new HttpError(502, "Некорректный документ OIDC Discovery от корпоративного IdP");
  }
  const metadata: OidcDiscoveryMetadata = {
    issuer: raw.issuer,
    authorization_endpoint: raw.authorization_endpoint,
    token_endpoint: raw.token_endpoint,
    jwks_uri: raw.jwks_uri,
    ...(raw.userinfo_endpoint ? { userinfo_endpoint: raw.userinfo_endpoint } : {}),
    ...(raw.end_session_endpoint ? { end_session_endpoint: raw.end_session_endpoint } : {}),
  };
  const jwks = createRemoteJWKSet(new URL(metadata.jwks_uri));
  cachedDiscovery = {
    issuerUrl: normalizedIssuer,
    metadata,
    jwks,
    expiresAt: now + DISCOVERY_TTL_MS,
  };
  return { metadata, jwks };
}

export async function createOidcLoginRedirectUrl(input: {
  client?: string;
  next?: string;
  config?: OidcRuntimeConfig;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const cfg = input.config ?? getOidcRuntimeConfig();
  if (!cfg.enabled) {
    throw new HttpError(
      503,
      "Корпоративный OIDC SSO не настроен. Задайте OIDC_ENABLED=true, OIDC_ISSUER_URL и OIDC_CLIENT_ID.",
    );
  }
  const { metadata } = await getOidcDiscovery(cfg.issuerUrl, input.fetchImpl);
  const state = randomBytes(24).toString("hex");
  const nonce = randomBytes(24).toString("hex");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = computePkceChallenge(codeVerifier);

  pruneExpired(pendingFlows);
  pendingFlows.set(state, {
    nonce,
    codeVerifier,
    redirectUri: cfg.redirectUri,
    client: normalizeOidcClientKind(input.client),
    nextPath: sanitizeNextPath(input.next),
    expiresAt: Date.now() + FLOW_TTL_MS,
  });

  const url = new URL(metadata.authorization_endpoint);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", cfg.scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

async function provisionOidcUser(
  claims: OidcNormalizedClaims,
  cfg: OidcRuntimeConfig,
): Promise<typeof users.$inferSelect> {
  const provisioned = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(742091823)`);
    const [bySub] = await tx.select().from(users).where(eq(users.oidcSubject, claims.sub)).limit(1);
    const existing =
      bySub ??
      (claims.email
        ? (await tx.select().from(users).where(eq(users.email, claims.email)).limit(1))[0]
        : undefined);

    if (existing) {
      if (existing.isBlocked) {
        throw new HttpError(
          403,
          existing.blockedReason
            ? `Учетная запись заблокирована администратором: ${existing.blockedReason}`
            : "Учетная запись заблокирована администратором",
        );
      }
      const nextRole = shouldGrantAdminRole(claims, cfg, existing.role, false);
      const nextTags =
        claims.tags.length > 0 ? mergeUserTags(existing.tags, claims.tags) : existing.tags;
      const now = new Date();
      const [updated] = await tx
        .update(users)
        .set({
          oidcSubject: claims.sub,
          authProvider: "oidc",
          email: claims.email ?? existing.email,
          displayName: claims.displayName || existing.displayName,
          fullName: claims.fullName ?? existing.fullName,
          phone: claims.phone ?? existing.phone,
          jobTitle: claims.jobTitle ?? existing.jobTitle,
          avatarUrl: existing.avatarS3Key
            ? existing.avatarUrl
            : (claims.avatarUrl ?? existing.avatarUrl),
          tags: nextTags,
          role: nextRole,
          firstLoginAt: existing.firstLoginAt ?? now,
          lastLoginAt: now,
        })
        .where(eq(users.id, existing.id))
        .returning();
      return updated ?? existing;
    }

    const [empCount] = await tx
      .select({ total: count() })
      .from(users)
      .where(inArray(users.role, ["admin", "employee"]));
    const isFirst = Number(empCount?.total ?? 0) === 0;
    const role = shouldGrantAdminRole(claims, cfg, undefined, isFirst);
    const now = new Date();
    const [created] = await tx
      .insert(users)
      .values({
        email: claims.email,
        displayName: claims.displayName,
        fullName: claims.fullName,
        phone: claims.phone,
        jobTitle: claims.jobTitle,
        avatarUrl: claims.avatarUrl,
        tags: claims.tags,
        role,
        authProvider: "oidc",
        oidcSubject: claims.sub,
        firstLoginAt: now,
        lastLoginAt: now,
      })
      .returning();
    if (!created) throw new HttpError(500, "Не удалось создать профиль пользователя OIDC");
    return created;
  });

  invalidateUserAuthCache(provisioned.id);
  invalidateEmployeeDirectoryCache();
  if (provisioned.role === "admin" || provisioned.role === "employee") {
    void autoSubscribeUserToReleaseChannels(provisioned.id);
  }
  return provisioned;
}

export async function handleOidcCallback(input: {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  ipAddress?: string;
  config?: OidcRuntimeConfig;
  fetchImpl?: typeof fetch;
  jwksOverride?: Parameters<typeof jwtVerify>[1];
  provisionUser?: (
    claims: OidcNormalizedClaims,
    cfg: OidcRuntimeConfig,
  ) => Promise<typeof users.$inferSelect>;
}): Promise<{ client: OidcClientKind; redirectUrl: string; error?: string }> {
  const cfg = input.config ?? getOidcRuntimeConfig();
  const fetchImpl = input.fetchImpl ?? fetch;

  const flow = input.state ? pendingFlows.get(input.state) : undefined;
  if (input.state) pendingFlows.delete(input.state);

  const client: OidcClientKind = flow?.client ?? "web";
  const fail = (message: string) => ({
    client,
    error: message,
    redirectUrl: buildOidcClientRedirect({
      client,
      webUrl: cfg.webUrl,
      nextPath: flow?.nextPath,
      error: message,
    }),
  });

  if (!cfg.enabled) return fail("Корпоративный SSO не настроен на сервере");
  if (!flow || flow.expiresAt <= Date.now()) {
    return fail("Сессия входа через SSO истекла. Попробуйте войти снова.");
  }
  if (input.error) {
    return fail(input.errorDescription?.trim() || `Ошибка корпоративного SSO: ${input.error}`);
  }
  if (!input.code) {
    return fail("Корпоративный IdP не вернул код авторизации.");
  }

  try {
    const { metadata, jwks } = await getOidcDiscovery(cfg.issuerUrl, fetchImpl);
    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: flow.redirectUri,
      client_id: cfg.clientId,
      code_verifier: flow.codeVerifier,
    });
    if (cfg.clientSecret) tokenForm.set("client_secret", cfg.clientSecret);

    const tokenRes = await fetchImpl(metadata.token_endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: tokenForm.toString(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!tokenRes.ok) {
      return fail(`Не удалось обменять код авторизации SSO (HTTP ${tokenRes.status})`);
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      id_token?: string;
    };
    if (!tokenJson.id_token) {
      return fail("Корпоративный IdP не вернул id_token (проверьте scope openid)");
    }

    const { payload } = await jwtVerify(tokenJson.id_token, input.jwksOverride ?? jwks, {
      issuer: metadata.issuer,
      audience: cfg.clientId,
    });
    if (typeof payload.nonce !== "string" || payload.nonce !== flow.nonce) {
      return fail("Ошибка проверки nonce OIDC-токена");
    }

    let userinfo: Record<string, unknown> | null = null;
    if (metadata.userinfo_endpoint && tokenJson.access_token) {
      try {
        const uiRes = await fetchImpl(metadata.userinfo_endpoint, {
          headers: {
            authorization: `Bearer ${tokenJson.access_token}`,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (uiRes.ok) {
          userinfo = (await uiRes.json()) as Record<string, unknown>;
        }
      } catch {
        // Fallback to verified id_token claims if userinfo endpoint is unreachable
      }
    }

    const claims = extractOidcClaims(payload, userinfo, cfg.clientId);
    const userRow = await (input.provisionUser ?? provisionOidcUser)(claims, cfg);
    const ticket = randomBytes(24).toString("hex");
    pruneExpired(pendingTickets);
    pendingTickets.set(ticket, {
      userId: userRow.id,
      role: userRow.role,
      displayName: userRow.displayName,
      expiresAt: Date.now() + TICKET_TTL_MS,
    });

    void recordAuditLog({
      actorId: userRow.id,
      actorName: userRow.displayName,
      actorRole: userRow.role,
      action: "auth.login_success",
      targetType: "user",
      targetId: userRow.id,
      summary: `Успешный SSO/OIDC вход пользователя ${userRow.displayName}`,
      metadata: { provider: "oidc", client },
      ipAddress: input.ipAddress,
    });

    return {
      client,
      redirectUrl: buildOidcClientRedirect({
        client,
        webUrl: cfg.webUrl,
        nextPath: flow.nextPath,
        ticket,
      }),
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Ошибка авторизации через корпоративный SSO";
    return fail(message);
  }
}

export async function consumeOidcExchangeTicket(
  ticket: string,
  loadUserById?: (userId: string) => Promise<PublicUser | null>,
): Promise<{ token: string; user: PublicUser }> {
  const clean = ticket.trim();
  const entry = clean ? pendingTickets.get(clean) : undefined;
  if (clean) pendingTickets.delete(clean);
  if (!entry || entry.expiresAt <= Date.now()) {
    throw new HttpError(401, "Одноразовый код входа SSO недействителен или истёк");
  }

  let pub: PublicUser | null = null;
  if (loadUserById) {
    pub = await loadUserById(entry.userId);
  } else {
    const [row] = await db.select().from(users).where(eq(users.id, entry.userId)).limit(1);
    if (!row) throw new HttpError(404, "Пользователь не найден");
    if (row.isBlocked) {
      throw new HttpError(
        403,
        row.blockedReason
          ? `Учетная запись заблокирована администратором: ${row.blockedReason}`
          : "Учетная запись заблокирована администратором",
      );
    }
    pub = toPublicUser(row);
    setCachedPublicUser(row.id, pub);
  }
  if (!pub) throw new HttpError(404, "Пользователь не найден");

  const token = await signUserToken({
    id: pub.id,
    role: pub.role,
    displayName: pub.displayName,
  });
  return { token, user: pub };
}
