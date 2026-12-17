import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, afterEach } from "node:test";
import type { PublicUser } from "@lsm/shared";
import { eq, inArray } from "drizzle-orm";
import Fastify from "fastify";
import { ensureMeetingReminderTables } from "../src/db/ensure-meeting-reminders.js";
import { ensureMessageFormattingAndQuoteColumns } from "../src/db/ensure-message-columns.js";
import { db, pool } from "../src/db/index.js";
import { deviceTokens, systemSettings, users } from "../src/db/schema.js";
import { HttpError } from "../src/lib/http.js";
import {
  clearAllClientFocusState,
  clearSocketPresenceState,
  hasActiveDesktopSocket,
  hasActiveMobileSocket,
  setSocketPresenceState,
} from "../src/realtime/client-focus.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerMessengerRoutes } from "../src/routes/messenger.js";
import { signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";
import { clearUserActivityCache } from "../src/services/user-activity.js";
import { toPublicUser } from "../src/services/user-profile.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds: string[] = [];
let originalQuickTags: string[] | null = null;
let hadSettingsRow = false;

afterEach(() => {
  clearAllClientFocusState();
  clearUserActivityCache();
});

after(async () => {
  try {
    if (!pgUnavailable) {
      if (createdUserIds.length > 0) {
        await db
          .delete(users)
          .where(inArray(users.id, createdUserIds))
          .catch(() => undefined);
      }
      if (hadSettingsRow && originalQuickTags !== null) {
        await db
          .update(systemSettings)
          .set({ contactQuickTags: originalQuickTags })
          .where(eq(systemSettings.id, "default"))
          .catch(() => undefined);
      }
    }
  } finally {
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

test("client-focus tracks desktop and mobile sockets independently per user", () => {
  setSocketPresenceState("sock-web", "user-1", { focused: true, clientType: "web" });
  assert.equal(hasActiveDesktopSocket("user-1"), false);
  assert.equal(hasActiveMobileSocket("user-1"), false);

  setSocketPresenceState("sock-desk", "user-1", { focused: false, clientType: "desktop" });
  assert.equal(hasActiveDesktopSocket("user-1"), true);
  assert.equal(hasActiveMobileSocket("user-1"), false);

  setSocketPresenceState("sock-mob", "user-1", { focused: true, clientType: "mobile" });
  assert.equal(hasActiveDesktopSocket("user-1"), true);
  assert.equal(hasActiveMobileSocket("user-1"), true);

  clearSocketPresenceState("sock-desk");
  assert.equal(hasActiveDesktopSocket("user-1"), false);
  assert.equal(hasActiveMobileSocket("user-1"), true);

  clearSocketPresenceState("sock-mob");
  assert.equal(hasActiveMobileSocket("user-1"), false);
});

test("toPublicUser maps activation and desktop/mobile app flags accurately", () => {
  const unactivated = toPublicUser({
    id: "u-1",
    email: "new@example.test",
    displayName: "Новый сотрудник",
    avatarUrl: null,
    role: "employee",
    authProvider: "oidc",
    tags: ["Backend"],
    firstLoginAt: null,
    hasDesktopApp: false,
    hasMobileApp: false,
  });
  assert.equal(unactivated.hasLoggedIn, false);
  assert.equal(unactivated.hasDesktopApp, false);
  assert.equal(unactivated.hasMobileApp, false);

  const activatedWithApps = toPublicUser({
    id: "u-2",
    email: "active@example.test",
    displayName: "Активный сотрудник",
    avatarUrl: null,
    role: "admin",
    authProvider: "local",
    tags: ["DevOps"],
    firstLoginAt: new Date("2026-01-10T10:00:00.000Z"),
    hasDesktopApp: true,
    hasMobileApp: true,
  });
  assert.equal(activatedWithApps.hasLoggedIn, true);
  assert.equal(activatedWithApps.hasDesktopApp, true);
  assert.equal(activatedWithApps.hasMobileApp, true);

  const minimal = toPublicUser({
    id: "u-3",
    email: null,
    displayName: "Минимальный",
    avatarUrl: null,
    role: "guest",
    authProvider: "local",
  });
  assert.equal("hasLoggedIn" in minimal, false);
  assert.equal("hasDesktopApp" in minimal, false);
  assert.equal("hasMobileApp" in minimal, false);
});

if (!pgUnavailable) {
  test("PostgreSQL + Fastify integration: contacts activity/app filters, desktop-phone badges and dynamic quick tag pool", async () => {
    await ensureMessageFormattingAndQuoteColumns();
    await ensureMeetingReminderTables();
    const [settingsBefore] = await db
      .select({ contactQuickTags: systemSettings.contactQuickTags })
      .from(systemSettings)
      .where(eq(systemSettings.id, "default"))
      .limit(1);
    hadSettingsRow = Boolean(settingsBefore);
    originalQuickTags = settingsBefore ? [...settingsBefore.contactQuickTags] : [];

    const app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    });
    await registerMessengerRoutes(app);

    const suffix = randomUUID().slice(0, 8);
    const customTag = `Финансы-${suffix}`;
    const now = new Date();

    const inserted = await db
      .insert(users)
      .values([
        {
          email: `admin-${suffix}@example.local`,
          displayName: `Admin ${suffix}`,
          role: "admin",
          firstLoginAt: now,
          lastLoginAt: now,
          tags: ["Backend"],
        },
        {
          email: `desk-${suffix}@example.local`,
          displayName: `Desk ${suffix}`,
          role: "employee",
          firstLoginAt: now,
          lastLoginAt: now,
          tags: ["Backend"],
        },
        {
          email: `mob-${suffix}@example.local`,
          displayName: `Mob ${suffix}`,
          role: "employee",
          firstLoginAt: now,
          lastLoginAt: now,
          tags: ["Продажи"],
        },
        {
          email: `never-${suffix}@example.local`,
          displayName: `Never ${suffix}`,
          role: "employee",
          authProvider: "oidc",
          firstLoginAt: null,
          lastLoginAt: null,
          tags: ["Backend"],
        },
      ])
      .returning();

    for (const row of inserted) createdUserIds.push(row.id);
    const [adminUser, deskUser, mobUser, neverUser] = inserted;
    assert.ok(adminUser && deskUser && mobUser && neverUser);

    await db.insert(deviceTokens).values([
      {
        userId: deskUser.id,
        platform: "desktop_electron",
        token: `desktop-test-${suffix}`,
        deviceLabel: "macOS Desktop",
      },
      {
        userId: mobUser.id,
        platform: "android_realtime",
        token: `mobile-test-${suffix}`,
        deviceLabel: "Android Phone",
      },
    ]);

    const adminToken = await signUserToken({
      id: adminUser.id,
      role: "admin",
      displayName: adminUser.displayName,
    });
    const headers = { authorization: `Bearer ${adminToken}` };

    const allRes = await app.inject({
      method: "GET",
      url: `/api/v1/users?q=${encodeURIComponent(suffix)}`,
      headers,
    });
    assert.equal(allRes.statusCode, 200);
    const allBody = allRes.json<{
      users: PublicUser[];
      availableTags: string[];
      quickTagPool: string[];
    }>();
    assert.equal(allBody.users.length, 4);

    const byId = new Map(allBody.users.map((u) => [u.id, u]));
    assert.equal(byId.get(adminUser.id)?.hasLoggedIn, true);
    assert.equal(byId.get(adminUser.id)?.hasDesktopApp, false);
    assert.equal(byId.get(adminUser.id)?.hasMobileApp, false);

    assert.equal(byId.get(deskUser.id)?.hasLoggedIn, true);
    assert.equal(byId.get(deskUser.id)?.hasDesktopApp, true);
    assert.equal(byId.get(deskUser.id)?.hasMobileApp, false);

    assert.equal(byId.get(mobUser.id)?.hasLoggedIn, true);
    assert.equal(byId.get(mobUser.id)?.hasDesktopApp, false);
    assert.equal(byId.get(mobUser.id)?.hasMobileApp, true);

    assert.equal(byId.get(neverUser.id)?.hasLoggedIn, false);
    assert.equal(byId.get(neverUser.id)?.hasDesktopApp, false);
    assert.equal(byId.get(neverUser.id)?.hasMobileApp, false);

    const activatedRes = await app.inject({
      method: "GET",
      url: `/api/v1/users?q=${encodeURIComponent(suffix)}&activity=activated`,
      headers,
    });
    assert.equal(activatedRes.statusCode, 200);
    assert.deepEqual(
      activatedRes
        .json<{ users: PublicUser[] }>()
        .users.map((u) => u.id)
        .sort(),
      [adminUser.id, deskUser.id, mobUser.id].sort(),
    );

    const appRes = await app.inject({
      method: "GET",
      url: `/api/v1/users?q=${encodeURIComponent(suffix)}&activity=has_app`,
      headers,
    });
    assert.equal(appRes.statusCode, 200);
    assert.deepEqual(
      appRes
        .json<{ users: PublicUser[] }>()
        .users.map((u) => u.id)
        .sort(),
      [deskUser.id, mobUser.id].sort(),
    );

    const deskRes = await app.inject({
      method: "GET",
      url: `/api/v1/users?q=${encodeURIComponent(suffix)}&activity=desktop_app`,
      headers,
    });
    assert.deepEqual(
      deskRes.json<{ users: PublicUser[] }>().users.map((u) => u.id),
      [deskUser.id],
    );

    const mobRes = await app.inject({
      method: "GET",
      url: `/api/v1/users?q=${encodeURIComponent(suffix)}&activity=mobile_app`,
      headers,
    });
    assert.deepEqual(
      mobRes.json<{ users: PublicUser[] }>().users.map((u) => u.id),
      [mobUser.id],
    );

    // Adding a brand new custom tag adds it to the persisted quick tag pool
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${deskUser.id}/tags`,
      headers,
      payload: { tags: ["Backend", customTag] },
    });
    assert.equal(patchRes.statusCode, 200);
    const patchBody = patchRes.json<{ user: PublicUser; quickTagPool: string[] }>();
    assert.equal(patchBody.user.tags.includes(customTag), true);
    assert.equal(patchBody.quickTagPool.includes(customTag), true);

    // Even after removing customTag from the user, it remains in quickTagPool
    const removeRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${deskUser.id}/tags`,
      headers,
      payload: { tags: ["Backend"] },
    });
    assert.equal(removeRes.statusCode, 200);
    assert.equal(
      removeRes.json<{ quickTagPool: string[] }>().quickTagPool.includes(customTag),
      true,
    );

    // Filtering by tag + activity works together
    const tagRes = await app.inject({
      method: "GET",
      url: `/api/v1/users?q=${encodeURIComponent(suffix)}&tag=Backend&activity=has_app`,
      headers,
    });
    assert.deepEqual(
      tagRes.json<{ users: PublicUser[] }>().users.map((u) => u.id),
      [deskUser.id],
    );

    await app.close();
  });
}
