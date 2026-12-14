import type { OidcDirectorySyncResultDTO } from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";
import { invalidateEmployeeDirectoryCache, invalidateUserAuthCache } from "./auth.js";
import { getOidcDiscovery, getOidcRuntimeConfig, mergeUserTags } from "./oidc.js";
import { autoSubscribeUserToReleaseChannels } from "./release-channels.js";

const OIDC_DIRECTORY_DISABLED_REASON = "Отключён в корпоративном каталоге SSO";

export interface KeycloakAdminUser {
  id: string;
  username?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  attributes?: Record<string, string[] | string>;
}

export interface NormalizedDirectoryUser {
  oidcSubject: string;
  email: string | null;
  displayName: string;
  fullName: string | null;
  phone: string | null;
  jobTitle: string | null;
  tags: string[];
  enabled: boolean;
}

const PAGE_SIZE = 100;
const MAX_SYNC_USERS = 10_000;
const FETCH_TIMEOUT_MS = 20_000;

let syncTimer: ReturnType<typeof setInterval> | null = null;
let syncInFlight = false;

export function deriveKeycloakAdminRealmUrl(
  issuerUrl: string,
  explicitAdminUrl?: string,
): string | null {
  const custom = explicitAdminUrl?.trim().replace(/\/+$/, "");
  if (custom) return custom;
  const clean = issuerUrl.trim().replace(/\/+$/, "");
  if (!clean) return null;
  const match = clean.match(/^(https?:\/\/.+?)\/realms\/([^/]+)$/i);
  if (!match?.[1] || !match[2]) return null;
  return `${match[1]}/admin/realms/${match[2]}`;
}

function readAttr(
  attrs: Record<string, string[] | string> | undefined,
  keys: string[],
): string | null {
  if (!attrs) return null;
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (Array.isArray(val)) {
      const first = val.find((v) => typeof v === "string" && v.trim() !== "");
      if (first) return first.trim();
    }
  }
  return null;
}

export function normalizeKeycloakDirectoryUser(
  kc: KeycloakAdminUser,
): NormalizedDirectoryUser | null {
  const username = kc.username?.trim() ?? "";
  if (!kc.id || username.startsWith("service-account-")) return null;
  const email = kc.email?.trim().toLowerCase() || null;
  const firstName = kc.firstName?.trim() || null;
  const lastName = kc.lastName?.trim() || null;
  const middleName = readAttr(kc.attributes, ["middleName", "middle_name", "patronymic"]);
  const shortName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const fullName = [lastName, firstName, middleName].filter(Boolean).join(" ").trim();
  const emailLocal = email ? (email.split("@")[0] ?? null) : null;
  const displayName = (shortName || username || emailLocal || `user-${kc.id.slice(0, 8)}`).slice(
    0,
    120,
  );
  const phone = readAttr(kc.attributes, ["phone", "phoneNumber", "telephoneNumber", "mobile"]);
  const jobTitle = readAttr(kc.attributes, ["jobTitle", "job_title", "title", "position"]);
  const dept = readAttr(kc.attributes, ["department", "ou", "division"]);
  return {
    oidcSubject: kc.id,
    email,
    displayName,
    fullName: (fullName || displayName).slice(0, 160),
    phone: phone ? phone.slice(0, 64) : null,
    jobTitle: jobTitle ? jobTitle.slice(0, 120) : null,
    tags: dept ? [dept.slice(0, 32)] : [],
    enabled: kc.enabled !== false,
  };
}

export interface SyncDirectoryDeps {
  fetchImpl?: typeof fetch;
  issuerUrl?: string;
  adminRealmUrl?: string;
  clientId?: string;
  clientSecret?: string;
  adminEmails?: Set<string>;
}

export async function syncKeycloakDirectory(
  deps: SyncDirectoryDeps = {},
): Promise<OidcDirectorySyncResultDTO> {
  const cfg = getOidcRuntimeConfig();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const issuerUrl = (deps.issuerUrl ?? cfg.issuerUrl).trim().replace(/\/+$/, "");
  const clientId = (deps.clientId ?? env.OIDC_SYNC_CLIENT_ID ?? cfg.clientId).trim();
  const clientSecret = (
    deps.clientSecret ??
    env.OIDC_SYNC_CLIENT_SECRET ??
    cfg.clientSecret
  ).trim();
  const adminEmails = deps.adminEmails ?? cfg.adminEmails;

  if (!issuerUrl || !clientId || !clientSecret) {
    throw new HttpError(
      400,
      "Для синхронизации адресной книги задайте OIDC_ISSUER_URL, OIDC_CLIENT_ID и OIDC_CLIENT_SECRET",
    );
  }
  const adminRealmUrl = deriveKeycloakAdminRealmUrl(
    issuerUrl,
    deps.adminRealmUrl ?? env.OIDC_SYNC_ADMIN_URL,
  );
  if (!adminRealmUrl) {
    throw new HttpError(
      400,
      "Не удалось вычислить URL Keycloak Admin API из OIDC_ISSUER_URL. Задайте OIDC_SYNC_ADMIN_URL.",
    );
  }

  const { metadata } = await getOidcDiscovery(issuerUrl, fetchImpl);
  const tokenRes = await fetchImpl(metadata.token_endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => "");
    if (errText.includes("service account") || tokenRes.status === 401 || tokenRes.status === 400) {
      throw new HttpError(
        422,
        "В Keycloak у OIDC-клиента не включён Service Account (Client authentication + Service accounts roles + роль realm-management: view-users). Пока включите его для массового импорта либо пользователи добавятся в книгу контактов автоматически при первом входе через SSO.",
      );
    }
    throw new HttpError(
      502,
      `Не удалось получить сервисный токен Keycloak (HTTP ${tokenRes.status})`,
    );
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new HttpError(502, "Keycloak не вернул access_token для синхронизации каталога");
  }

  const fetchedUsers: KeycloakAdminUser[] = [];
  for (let first = 0; first < MAX_SYNC_USERS; first += PAGE_SIZE) {
    const pageUrl = `${adminRealmUrl}/users?first=${first}&max=${PAGE_SIZE}&briefRepresentation=false`;
    const res = await fetchImpl(pageUrl, {
      headers: {
        authorization: `Bearer ${tokenJson.access_token}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status === 403) {
      throw new HttpError(
        403,
        "Сервисному аккаунту Keycloak не хватает прав на чтение пользователей (назначьте роль realm-management → view-users).",
      );
    }
    if (!res.ok) {
      throw new HttpError(502, `Ошибка чтения каталога Keycloak Admin API (HTTP ${res.status})`);
    }
    const batch = (await res.json()) as KeycloakAdminUser[];
    if (!Array.isArray(batch) || batch.length === 0) break;
    fetchedUsers.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  let created = 0;
  let updated = 0;
  let deactivated = 0;
  let skipped = 0;
  const seenSubjects = new Set<string>();

  for (const raw of fetchedUsers) {
    const item = normalizeKeycloakDirectoryUser(raw);
    if (!item) {
      skipped += 1;
      continue;
    }
    seenSubjects.add(item.oidcSubject);

    const [bySub] = await db
      .select()
      .from(users)
      .where(eq(users.oidcSubject, item.oidcSubject))
      .limit(1);
    const existing =
      bySub ??
      (item.email
        ? (await db.select().from(users).where(eq(users.email, item.email)).limit(1))[0]
        : undefined);

    if (!item.enabled) {
      if (existing && existing.authProvider === "oidc" && !existing.isBlocked) {
        await db
          .update(users)
          .set({
            isBlocked: true,
            blockedAt: new Date(),
            blockedReason: OIDC_DIRECTORY_DISABLED_REASON,
          })
          .where(eq(users.id, existing.id));
        invalidateUserAuthCache(existing.id);
        deactivated += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    const isAdminEmail = Boolean(item.email && adminEmails.has(item.email));
    if (existing) {
      const unblockBySync =
        existing.isBlocked && existing.blockedReason === OIDC_DIRECTORY_DISABLED_REASON;
      await db
        .update(users)
        .set({
          oidcSubject: item.oidcSubject,
          authProvider: "oidc",
          email: item.email ?? existing.email,
          displayName: item.displayName,
          fullName: item.fullName ?? existing.fullName,
          phone: item.phone ?? existing.phone,
          jobTitle: item.jobTitle ?? existing.jobTitle,
          tags: item.tags.length > 0 ? mergeUserTags(existing.tags, item.tags) : existing.tags,
          role: existing.role === "admin" || isAdminEmail ? "admin" : existing.role,
          ...(unblockBySync ? { isBlocked: false, blockedAt: null, blockedReason: null } : {}),
        })
        .where(eq(users.id, existing.id));
      invalidateUserAuthCache(existing.id);
      updated += 1;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          email: item.email,
          displayName: item.displayName,
          fullName: item.fullName,
          phone: item.phone,
          jobTitle: item.jobTitle,
          tags: item.tags,
          role: isAdminEmail ? "admin" : "employee",
          authProvider: "oidc",
          oidcSubject: item.oidcSubject,
        })
        .returning({ id: users.id });
      if (inserted) {
        void autoSubscribeUserToReleaseChannels(inserted.id);
      }
      created += 1;
    }
  }

  // Deactivate previously synced OIDC employees that were removed from Keycloak
  if (seenSubjects.size > 0) {
    const activeOidcUsers = await db
      .select({ id: users.id, oidcSubject: users.oidcSubject })
      .from(users)
      .where(and(eq(users.authProvider, "oidc"), eq(users.isBlocked, false)));
    for (const row of activeOidcUsers) {
      if (row.oidcSubject && !seenSubjects.has(row.oidcSubject)) {
        await db
          .update(users)
          .set({
            isBlocked: true,
            blockedAt: new Date(),
            blockedReason: OIDC_DIRECTORY_DISABLED_REASON,
          })
          .where(eq(users.id, row.id));
        invalidateUserAuthCache(row.id);
        deactivated += 1;
      }
    }
  }

  invalidateEmployeeDirectoryCache();
  return {
    ok: true,
    synced: created + updated,
    created,
    updated,
    deactivated,
    skipped,
  };
}

export function startOidcDirectorySync(): void {
  const cfg = getOidcRuntimeConfig();
  if (!cfg.syncEnabled || syncTimer) return;
  const run = async () => {
    if (syncInFlight) return;
    syncInFlight = true;
    try {
      const res = await syncKeycloakDirectory();
      console.info(
        `[oidc-sync] synced=${res.synced} created=${res.created} updated=${res.updated} deactivated=${res.deactivated}`,
      );
    } catch (err) {
      console.warn(
        "[oidc-sync] directory sync skipped/failed:",
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      syncInFlight = false;
    }
  };
  const initialDelay = setTimeout(() => void run(), 10_000);
  initialDelay.unref?.();
  syncTimer = setInterval(() => void run(), env.OIDC_SYNC_INTERVAL_MIN * 60_000);
  syncTimer.unref?.();
}

export function stopOidcDirectorySync(): void {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
}
