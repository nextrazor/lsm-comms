import { createHash } from "node:crypto";
import type { AuthProvidersDTO, UserRole } from "@lsm/shared";
import type { JWTPayload } from "jose";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";

export type OidcClientKind = "web" | "desktop" | "mobile";

export interface OidcDiscoveryMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

export interface OidcRuntimeConfig {
  enabled: boolean;
  localAuthEnabled: boolean;
  providerLabel: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webUrl: string;
  scopes: string;
  adminRoles: Set<string>;
  adminEmails: Set<string>;
  syncEnabled: boolean;
}

export interface OidcNormalizedClaims {
  sub: string;
  email: string | null;
  displayName: string;
  fullName: string | null;
  phone: string | null;
  jobTitle: string | null;
  avatarUrl: string | null;
  tags: string[];
  roles: string[];
}

function parseCsvLowerSet(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function getOidcRuntimeConfig(): OidcRuntimeConfig {
  const issuerUrl = (env.OIDC_ISSUER_URL ?? "").trim().replace(/\/+$/, "");
  const clientId = (env.OIDC_CLIENT_ID ?? "").trim();
  const clientSecret = (env.OIDC_CLIENT_SECRET ?? "").trim();
  const apiBase = env.API_PUBLIC_URL.trim().replace(/\/+$/, "");
  const redirectUri =
    (env.OIDC_REDIRECT_URI ?? "").trim() || `${apiBase}/api/v1/auth/oidc/callback`;
  const enabled = Boolean(env.OIDC_ENABLED && issuerUrl && clientId);
  return {
    enabled,
    localAuthEnabled: !enabled || env.OIDC_LOCAL_AUTH_ENABLED,
    providerLabel: env.OIDC_PROVIDER_LABEL.trim() || "Корпоративный SSO",
    issuerUrl,
    clientId,
    clientSecret,
    redirectUri,
    webUrl: env.WEB_URL.trim().replace(/\/+$/, ""),
    scopes: env.OIDC_SCOPES.trim() || "openid profile email",
    adminRoles: parseCsvLowerSet(env.OIDC_ADMIN_ROLES),
    adminEmails: parseCsvLowerSet(env.OIDC_ADMIN_EMAILS),
    syncEnabled: Boolean(enabled && env.OIDC_SYNC_ENABLED),
  };
}

export function getAuthProvidersResponse(cfg = getOidcRuntimeConfig()): AuthProvidersDTO {
  return {
    local: cfg.localAuthEnabled,
    oidc: cfg.enabled,
    oidcLabel: cfg.providerLabel,
    oidcDirectorySync: cfg.syncEnabled,
  };
}

export function computePkceChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

export function sanitizeNextPath(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  return trimmed.slice(0, 512);
}

export function normalizeOidcClientKind(raw: string | undefined): OidcClientKind {
  if (raw === "mobile" || raw === "desktop") return raw;
  return "web";
}

function readStringClaim(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = source[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (Array.isArray(val)) {
      const first = val.find(
        (item): item is string => typeof item === "string" && item.trim() !== "",
      );
      if (first) return first.trim();
    }
  }
  return null;
}

function normalizeTagList(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw
      .replace(/^\/+/, "")
      .split("/")
      .pop()
      ?.trim()
      .replace(/^#+/, "")
      .trim()
      .slice(0, 32)
      .trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

function extractRoles(claims: Record<string, unknown>, clientId: string): string[] {
  const collected = new Set<string>();
  const addRoleList = (val: unknown) => {
    if (!Array.isArray(val)) return;
    for (const item of val) {
      if (typeof item === "string" && item.trim()) collected.add(item.trim().toLowerCase());
    }
  };
  addRoleList(claims.roles);
  const realmAccess = claims.realm_access;
  if (realmAccess && typeof realmAccess === "object") {
    addRoleList((realmAccess as { roles?: unknown }).roles);
  }
  const resourceAccess = claims.resource_access;
  if (resourceAccess && typeof resourceAccess === "object") {
    const clientAccess = (resourceAccess as Record<string, unknown>)[clientId];
    if (clientAccess && typeof clientAccess === "object") {
      addRoleList((clientAccess as { roles?: unknown }).roles);
    }
  }
  return Array.from(collected);
}

export function extractOidcClaims(
  idTokenPayload: JWTPayload,
  userinfo: Record<string, unknown> | null,
  clientId: string,
): OidcNormalizedClaims {
  const merged: Record<string, unknown> = {
    ...(userinfo ?? {}),
    ...idTokenPayload,
  };
  if (userinfo) {
    for (const key of [
      "name",
      "given_name",
      "family_name",
      "middle_name",
      "preferred_username",
      "email",
      "phone_number",
      "phone",
      "picture",
      "title",
      "job_title",
      "jobTitle",
      "position",
      "department",
      "groups",
    ]) {
      if (merged[key] === undefined && userinfo[key] !== undefined) {
        merged[key] = userinfo[key];
      }
    }
  }

  const sub = readStringClaim(merged, ["sub"]);
  if (!sub) throw new HttpError(401, "OIDC токен не содержит обязательный идентификатор sub");

  const rawEmail = readStringClaim(merged, ["email"]);
  const email = rawEmail ? rawEmail.toLowerCase() : null;
  const givenName = readStringClaim(merged, ["given_name"]);
  const familyName = readStringClaim(merged, ["family_name"]);
  const middleName = readStringClaim(merged, ["middle_name", "patronymic"]);
  const preferredUsername = readStringClaim(merged, ["preferred_username", "username"]);
  const fullNameFromParts = [familyName, givenName, middleName].filter(Boolean).join(" ").trim();
  const shortNameFromParts = [givenName, familyName].filter(Boolean).join(" ").trim();
  const nameClaim = readStringClaim(merged, ["name"]);
  const emailLocal = email ? (email.split("@")[0] ?? null) : null;
  const displayName = (
    nameClaim ||
    shortNameFromParts ||
    preferredUsername ||
    emailLocal ||
    `user-${sub.slice(0, 8)}`
  ).slice(0, 120);
  const fullName = (fullNameFromParts || nameClaim || displayName).slice(0, 160);
  const phone = readStringClaim(merged, ["phone_number", "phone", "telephoneNumber", "mobile"]);
  const jobTitle = readStringClaim(merged, ["job_title", "jobTitle", "title", "position"]);
  const avatarRaw = readStringClaim(merged, ["picture"]);
  const avatarUrl = avatarRaw && /^https?:\/\//i.test(avatarRaw) ? avatarRaw.slice(0, 500) : null;

  const rawTags: string[] = [];
  const dept = readStringClaim(merged, ["department", "ou", "division"]);
  if (dept) rawTags.push(dept);
  if (Array.isArray(merged.groups)) {
    for (const grp of merged.groups) {
      if (typeof grp === "string" && grp.trim()) rawTags.push(grp);
    }
  }

  return {
    sub,
    email,
    displayName,
    fullName,
    phone: phone ? phone.slice(0, 64) : null,
    jobTitle: jobTitle ? jobTitle.slice(0, 120) : null,
    avatarUrl,
    tags: normalizeTagList(rawTags),
    roles: extractRoles(merged, clientId),
  };
}

export function mergeUserTags(existing: string[] | null | undefined, incoming: string[]): string[] {
  const base = Array.isArray(existing) ? existing : [];
  return normalizeTagList([...base, ...incoming]);
}

export function shouldGrantAdminRole(
  claims: OidcNormalizedClaims,
  cfg: OidcRuntimeConfig,
  existingRole?: UserRole,
  isFirstEmployee = false,
): UserRole {
  if (existingRole === "admin" || isFirstEmployee) return "admin";
  if (claims.email && cfg.adminEmails.has(claims.email.toLowerCase())) return "admin";
  if (claims.roles.some((r) => cfg.adminRoles.has(r.toLowerCase()))) return "admin";
  return "employee";
}

export function buildOidcClientRedirect(input: {
  client: OidcClientKind;
  webUrl: string;
  nextPath?: string | null;
  ticket?: string;
  error?: string;
}): string {
  if (input.client === "mobile") {
    const params = new URLSearchParams();
    if (input.ticket) params.set("ticket", input.ticket);
    if (input.error) params.set("error", input.error);
    return `lsmcomms://oidc-callback?${params.toString()}`;
  }
  const basePath = input.nextPath?.startsWith("/") ? input.nextPath : "/";
  const hashParams = new URLSearchParams();
  if (input.ticket) hashParams.set("oidc_ticket", input.ticket);
  if (input.error) hashParams.set("oidc_error", input.error);
  return `${input.webUrl.replace(/\/+$/, "")}${basePath}#${hashParams.toString()}`;
}

export function renderMobileOidcBounceHtml(deepLinkUrl: string, isError: boolean): string {
  const safeHref = deepLinkUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const safeJsUrl = JSON.stringify(deepLinkUrl);
  const title = isError ? "Ошибка входа через SSO" : "Вход выполнен";
  const subtitle = isError
    ? "Вернитесь в мобильное приложение LSM.Comms для просмотра деталей."
    : "Перенаправление обратно в приложение LSM.Comms…";
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} — LSM.Comms</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0e1621;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px;text-align:center}
    .card{max-width:360px;background:#17212b;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:24px}
    h1{margin:0 0 8px;font-size:18px}
    p{margin:0 0 20px;font-size:13px;color:#94a3b8}
    a{display:inline-block;padding:10px 18px;border-radius:10px;background:#3b82f6;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${subtitle}</p>
    <a href="${safeHref}">Открыть LSM.Comms</a>
  </div>
  <script>window.location.replace(${safeJsUrl});</script>
</body>
</html>`;
}
