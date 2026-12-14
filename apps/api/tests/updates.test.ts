import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before, mock } from "node:test";
import multipart from "@fastify/multipart";
import type { ClientReleaseDTO, ClientReleasePlatform } from "@lsm/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { SignJWT } from "jose";
import { db, pool } from "../src/db/index.js";
import { auditLogs, type clientReleases, users } from "../src/db/schema.js";
import { env } from "../src/env.js";
import { registerApiErrorHandler } from "../src/index.js";
import {
  resolveUpdateCheckPlatforms,
  sanitizeReleaseFileName,
  signDeployReleaseToken,
  sortReleasesDesc,
  toClientReleaseDto,
  verifyDeployReleaseToken,
} from "../src/lib/releases.js";
import { attachSocketServer, stopSocketTimers } from "../src/realtime/socket.js";
import { registerUpdateRoutes } from "../src/routes/updates.js";
import {
  detectLocalReleasePlatform,
  extractReleaseVersion,
  parsePublishArgs,
  publishLocalReleases,
} from "../src/scripts/publish-local-releases.js";
import {
  invalidateUserAuthCache,
  signUserToken,
  stopAuthCacheCleanup,
} from "../src/services/auth.js";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const EMP_ID = "22222222-2222-4222-8222-222222222222";
const RELEASE_ID = "33333333-3333-4333-8333-333333333333";

let app: FastifyInstance;

function makeReleaseRow(
  overrides: Partial<typeof clientReleases.$inferSelect> = {},
): typeof clientReleases.$inferSelect {
  return {
    id: RELEASE_ID,
    platform: "desktop_win_x64",
    channel: "stable",
    version: "0.2.0",
    versionCode: 2,
    minSupportedVersion: null,
    mandatory: false,
    releaseNotes: "Release notes",
    fileName: "LSM.Comms-Setup-0.2.0.exe",
    s3Key: "releases/stable/desktop_win_x64/0.2.0/LSM.Comms-Setup-0.2.0.exe",
    sizeBytes: 1024,
    sha256: "a".repeat(64),
    sha512Base64: "bbbb==",
    contentType: "application/vnd.microsoft.portable-executable",
    isActive: true,
    publishedById: ADMIN_ID,
    createdAt: new Date("2026-06-15T12:00:00.000Z"),
    ...overrides,
  };
}

function mockDbSelectSequence(t: test.TestContext, resolver: (table: unknown) => unknown[]) {
  const m = mock.method(db, "select", () => {
    const api = {
      from(table: unknown) {
        let rows = resolver(table);
        const chain: Record<string, unknown> = {
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit(n: number) {
            rows = rows.slice(0, n);
            return chain;
          },
          then: (onF: (v: unknown[]) => unknown, onR?: (e: unknown) => unknown) =>
            Promise.resolve(rows).then(onF, onR),
        };
        return chain;
      },
    };
    return api as unknown as ReturnType<typeof db.select>;
  });
  t.after(() => {
    m.mock.restore();
    invalidateUserAuthCache();
  });
  return m;
}

before(async () => {
  app = Fastify({ logger: false });
  await app.register(multipart);
  registerApiErrorHandler(app);
  await registerUpdateRoutes(app);
  await app.ready();
});

after(async () => {
  await app.close();
  stopSocketTimers();
  stopAuthCacheCleanup();
  await pool.end();
});

test("deploy-worker JWT: signDeployReleaseToken & verifyDeployReleaseToken enforce HS256, claims, Bearer & expiry", async () => {
  const secret = "test-deploy-secret-at-least-32-chars";
  const token = await signDeployReleaseToken(secret, 300);

  assert.equal(await verifyDeployReleaseToken(`Bearer ${token}`, secret), true);
  assert.equal(await verifyDeployReleaseToken(`bearer ${token}`, secret), true);
  assert.equal(await verifyDeployReleaseToken(`Bearer ${token}`, `${secret}-tampered`), false);
  assert.equal(await verifyDeployReleaseToken(token, secret), false);
  assert.equal(await verifyDeployReleaseToken(`Basic ${token}`, secret), false);
  assert.equal(await verifyDeployReleaseToken("Bearer ", secret), false);
  assert.equal(await verifyDeployReleaseToken(undefined, secret), false);

  const expiredToken = await signDeployReleaseToken(secret, -10);
  assert.equal(await verifyDeployReleaseToken(`Bearer ${expiredToken}`, secret), false);

  const userToken = await signUserToken({ id: ADMIN_ID, role: "admin", displayName: "Admin" });
  assert.equal(await verifyDeployReleaseToken(`Bearer ${userToken}`, env.JWT_SECRET), false);

  const wrongScopeJwt = await new SignJWT({ kind: "deploy_worker", scope: "other:read" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(secret));
  assert.equal(await verifyDeployReleaseToken(`Bearer ${wrongScopeJwt}`, secret), false);
});

test("release helpers: resolveUpdateCheckPlatforms, sanitizeReleaseFileName & sortReleasesDesc", () => {
  assert.deepEqual(resolveUpdateCheckPlatforms("android_arm64"), [
    "android_arm64",
    "android_universal",
  ]);
  assert.deepEqual(resolveUpdateCheckPlatforms("android_universal"), ["android_universal"]);
  assert.deepEqual(resolveUpdateCheckPlatforms("desktop_win_x64"), ["desktop_win_x64"]);

  assert.equal(sanitizeReleaseFileName("../../evil\x00/app..dmg"), "app.dmg");
  assert.equal(sanitizeReleaseFileName(""), "release.bin");

  const r1 = toClientReleaseDto(
    makeReleaseRow({ id: "id-1", version: "0.2.0", versionCode: 1 }),
    "A",
  );
  const r2 = toClientReleaseDto(
    makeReleaseRow({ id: "id-2", version: "0.2.0", versionCode: 3 }),
    "B",
  );
  const r3 = toClientReleaseDto(
    makeReleaseRow({ id: "id-3", version: "0.3.0-beta.1", versionCode: 1 }),
    "C",
  );
  const r4 = toClientReleaseDto(
    makeReleaseRow({ id: "id-4", version: "0.3.0", versionCode: 1 }),
    "D",
  );
  assert.deepEqual(
    sortReleasesDesc([r1, r2, r3, r4]).map((r) => r.id),
    ["id-4", "id-3", "id-2", "id-1"],
  );
});

test("GET /api/v1/updates/check compares versionCode > build and falls back from android_arm64 to android_universal", async (t) => {
  const winRow = makeReleaseRow({
    platform: "desktop_win_x64",
    version: "0.2.0",
    versionCode: 5,
  });
  const arm64Row = makeReleaseRow({
    id: "44444444-4444-4444-8444-444444444444",
    platform: "android_arm64",
    version: "0.2.0",
    versionCode: 3,
    fileName: "LSM.Comms-0.2.0-arm64.apk",
  });
  const univRow = makeReleaseRow({
    id: "55555555-5555-4555-8555-555555555555",
    platform: "android_universal",
    version: "0.2.0",
    versionCode: 4,
    fileName: "LSM.Comms-0.2.0-universal.apk",
  });

  let mode: "win" | "arm64_fallback" | "arm64_direct" = "win";
  let fallbackCall = 0;
  const selectMock = mockDbSelectSequence(t, () => {
    if (mode === "win") return [{ release: winRow, publishedByName: "Admin" }];
    if (mode === "arm64_fallback") {
      fallbackCall += 1;
      return fallbackCall === 1 ? [] : [{ release: univRow, publishedByName: "Worker" }];
    }
    return [{ release: arm64Row, publishedByName: "Admin" }];
  });

  const buildUpgrade = await app.inject({
    method: "GET",
    url: "/api/v1/updates/check?platform=desktop_win_x64&channel=stable&version=0.2.0&build=4",
  });
  assert.equal(buildUpgrade.statusCode, 200);
  const upgradeBody = buildUpgrade.json() as {
    updateAvailable: boolean;
    currentBuild: number;
    latest: ClientReleaseDTO;
  };
  assert.equal(upgradeBody.updateAvailable, true);
  assert.equal(upgradeBody.currentBuild, 4);
  assert.equal(upgradeBody.latest.versionCode, 5);

  const sameBuild = await app.inject({
    method: "GET",
    url: "/api/v1/updates/check?platform=desktop_win_x64&channel=stable&version=0.2.0&build=5",
  });
  assert.equal(sameBuild.statusCode, 200);
  assert.equal((sameBuild.json() as { updateAvailable: boolean }).updateAvailable, false);

  mode = "arm64_fallback";
  const beforeFallbackCalls = selectMock.mock.callCount();
  const fallbackRes = await app.inject({
    method: "GET",
    url: "/api/v1/updates/check?platform=android_arm64&channel=stable&version=0.1.0&build=1",
  });
  assert.equal(fallbackRes.statusCode, 200);
  const fallbackBody = fallbackRes.json() as {
    updateAvailable: boolean;
    latest: ClientReleaseDTO;
  };
  assert.equal(fallbackBody.updateAvailable, true);
  assert.equal(fallbackBody.latest.platform, "android_universal");
  assert.equal(selectMock.mock.callCount() - beforeFallbackCalls, 2);

  mode = "arm64_direct";
  const beforeDirectCalls = selectMock.mock.callCount();
  const directRes = await app.inject({
    method: "GET",
    url: "/api/v1/updates/check?platform=android_arm64&channel=stable&version=0.1.0&build=1",
  });
  assert.equal(directRes.statusCode, 200);
  assert.equal((directRes.json() as { latest: ClientReleaseDTO }).latest.platform, "android_arm64");
  assert.equal(selectMock.mock.callCount() - beforeDirectCalls, 1);
});

test("POST /api/v1/admin/releases accepts deploy-worker token & rejects invalid/non-admin tokens", async (t) => {
  const selectMock = mockDbSelectSequence(t, (table) =>
    table === users ? [{ role: "employee", displayName: "Emp", isBlocked: false }] : [],
  );

  const noAuthRes = await app.inject({ method: "POST", url: "/api/v1/admin/releases" });
  assert.equal(noAuthRes.statusCode, 401);

  const badAuthRes = await app.inject({
    method: "POST",
    url: "/api/v1/admin/releases",
    headers: { authorization: "Bearer invalid.deploy.token" },
  });
  assert.equal(badAuthRes.statusCode, 401);

  const empToken = await signUserToken({ id: EMP_ID, role: "employee", displayName: "Emp" });
  const empRes = await app.inject({
    method: "POST",
    url: "/api/v1/admin/releases",
    headers: { authorization: `Bearer ${empToken}` },
  });
  assert.equal(empRes.statusCode, 403);

  const deployToken = await signDeployReleaseToken(env.JWT_SECRET, 300);
  const callsBeforeDeploy = selectMock.mock.callCount();
  const nonMultipartRes = await app.inject({
    method: "POST",
    url: "/api/v1/admin/releases",
    headers: { authorization: `Bearer ${deployToken}` },
  });
  assert.equal(nonMultipartRes.statusCode, 400);
  assert.match(nonMultipartRes.json<{ error: string }>().error, /multipart\/form-data/);

  const form = new FormData();
  form.append("platform", "android_arm64");
  form.append("channel", "stable");
  form.append("version", "0.2.0");
  form.append("versionCode", "2");
  form.append("file", new Blob([Buffer.from("apk-bytes")]), "bad-ext.txt");
  const encoded = new Response(form);
  const multipartBody = Buffer.from(await encoded.arrayBuffer());

  const multipartRes = await app.inject({
    method: "POST",
    url: "/api/v1/admin/releases",
    headers: {
      authorization: `Bearer ${deployToken}`,
      "content-type": encoded.headers.get("content-type")!,
    },
    payload: multipartBody,
  });
  assert.equal(multipartRes.statusCode, 400);
  assert.match(multipartRes.json<{ error: string }>().error, /Неподходящее расширение файла/);
  assert.equal(selectMock.mock.callCount(), callsBeforeDeploy);
});

test("PATCH /api/v1/admin/releases/:id emits app:release_published to employees only when active", async (t) => {
  mockDbSelectSequence(t, (table) => {
    if (table === users) {
      return [{ role: "admin", displayName: "Admin", isBlocked: false }];
    }
    return [];
  });

  let nextIsActive = true;
  const updateMock = mock.method(db, "update", () => ({
    set: () => ({
      where: () => ({
        returning: async () => [makeReleaseRow({ isActive: nextIsActive, publishedById: null })],
      }),
    }),
  }));
  const insertMock = mock.method(db, "insert", (table: unknown) => ({
    values: () => {
      assert.equal(table, auditLogs);
      return Promise.resolve([]);
    },
  }));
  t.after(() => {
    updateMock.mock.restore();
    insertMock.mock.restore();
  });

  const io = attachSocketServer(http.createServer());
  t.after(() => io.close());

  const emitted: Array<{ room: string; event: string; payload: { release: ClientReleaseDTO } }> =
    [];
  const toMock = mock.method(io, "to", (room: string | string[]) => ({
    emit: (event: string, payload: { release: ClientReleaseDTO }) => {
      emitted.push({ room: String(room), event, payload });
      return true;
    },
  }));
  t.after(() => toMock.mock.restore());

  const adminToken = await signUserToken({ id: ADMIN_ID, role: "admin", displayName: "Admin" });
  const activeRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/admin/releases/${RELEASE_ID}`,
    headers: { authorization: `Bearer ${adminToken}` },
    payload: { isActive: true },
  });
  assert.equal(activeRes.statusCode, 200);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]?.room, "employees");
  assert.equal(emitted[0]?.event, "app:release_published");
  assert.equal(emitted[0]?.payload.release.id, RELEASE_ID);
  assert.equal(emitted[0]?.payload.release.isActive, true);

  nextIsActive = false;
  const inactiveRes = await app.inject({
    method: "PATCH",
    url: `/api/v1/admin/releases/${RELEASE_ID}`,
    headers: { authorization: `Bearer ${adminToken}` },
    payload: { isActive: false },
  });
  assert.equal(inactiveRes.statusCode, 200);
  assert.equal((inactiveRes.json() as { release: ClientReleaseDTO }).release.isActive, false);
  assert.equal(emitted.length, 1);
});

test("publish-local-releases CLI: platform/version parsing, SHA-256 deduplication & deploy-worker upload", async (t) => {
  const cases: Array<[string, ClientReleasePlatform | null, string]> = [
    ["LSM.Comms-0.2.0-arm64.dmg", "desktop_mac_arm64", "0.2.0"],
    ["LSM.Comms-0.2.0-x64.dmg", "desktop_mac_x64", "0.2.0"],
    ["LSM.Comms-Setup-0.2.0.exe", "desktop_win_x64", "0.2.0"],
    ["LSM.Comms-Portable-0.2.0.exe", "desktop_win_portable", "0.2.0"],
    ["LSM.Comms-0.2.0-beta.1-android-arm64.apk", "android_arm64", "0.2.0-beta.1"],
    ["LSM.Comms-0.2.0-android-universal.apk", "android_universal", "0.2.0"],
    ["LSM.Comms-0.2.0-mac.zip", null, "0.2.0"],
    ["LSM.Comms-0.2.0.apk.part", null, "0.2.0"],
  ];
  for (const [fileName, expPlatform, expVersion] of cases) {
    assert.equal(detectLocalReleasePlatform(fileName), expPlatform);
    assert.equal(extractReleaseVersion(fileName, "0.1.0"), expVersion);
  }
  assert.equal(extractReleaseVersion("app-release.apk", "0.9.0"), "0.9.0");

  const parsed = parsePublishArgs([
    "--api-url",
    "http://127.0.0.1:4100/",
    "--dir",
    "./releases",
    "--channel",
    "beta",
    "--version",
    "0.4.0",
    "--build",
    "7",
    "--notes",
    "Auto deploy",
    "--mandatory",
  ]);
  assert.equal(parsed.help, false);
  assert.equal(parsed.options.apiUrl, "http://127.0.0.1:4100");
  assert.equal(parsed.options.channel, "beta");
  assert.equal(parsed.options.version, "0.4.0");
  assert.equal(parsed.options.build, 7);
  assert.equal(parsed.options.mandatory, true);

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-pub-local-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const dmgBuf = Buffer.from("dmg-binary-contents");
  const apkBuf = Buffer.from("apk-binary-contents");
  const dmgSha = createHash("sha256").update(dmgBuf).digest("hex");
  await fsp.writeFile(path.join(tmpDir, "LSM.Comms-0.2.0-arm64.dmg"), dmgBuf);
  await fsp.writeFile(path.join(tmpDir, "LSM.Comms-0.2.0-android-arm64.apk"), apkBuf);
  await fsp.writeFile(path.join(tmpDir, "LSM.Comms-0.2.0-mac.zip"), Buffer.from("skip-zip"));
  await fsp.writeFile(path.join(tmpDir, "LSM.Comms-0.2.0.apk.part"), Buffer.from("skip-part"));
  await fsp.mkdir(path.join(tmpDir, "nested.dmg"));

  const jwtSecret = "deploy-cli-test-secret-32-chars!!";
  const uploads: Array<{ platform: string; version: string; fileName: string; size: number }> = [];

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url ?? "/";
    if (req.method === "GET" && reqUrl.startsWith("/api/v1/updates/latest")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          channel: "stable",
          releases: [
            toClientReleaseDto(
              makeReleaseRow({
                platform: "desktop_mac_arm64",
                version: "0.2.0",
                sha256: dmgSha,
                fileName: "LSM.Comms-0.2.0-arm64.dmg",
              }),
              "Auto-Deploy Worker",
            ),
          ],
        }),
      );
      return;
    }

    if (req.method === "POST" && reqUrl === "/api/v1/admin/releases") {
      const authorized = await verifyDeployReleaseToken(req.headers.authorization, jwtSecret);
      if (!authorized) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const form = await new Request("http://127.0.0.1/api/v1/admin/releases", {
        method: "POST",
        headers: { "content-type": String(req.headers["content-type"] ?? "") },
        body: Buffer.concat(chunks),
      }).formData();

      const platform = String(form.get("platform")) as ClientReleasePlatform;
      const version = String(form.get("version"));
      const file = form.get("file") as File;
      const fileBuf = Buffer.from(await file.arrayBuffer());
      const sha256 = createHash("sha256").update(fileBuf).digest("hex");
      uploads.push({ platform, version, fileName: file.name, size: fileBuf.length });

      const dto = toClientReleaseDto(
        makeReleaseRow({
          platform,
          version,
          versionCode: Number(form.get("versionCode")),
          fileName: file.name,
          sizeBytes: fileBuf.length,
          sha256,
          publishedById: null,
        }),
        "Auto-Deploy Worker",
      );
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ release: dto }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const result = await publishLocalReleases({
    apiUrl: `http://127.0.0.1:${addr.port}`,
    dir: tmpDir,
    channel: "stable",
    build: 3,
    notes: "CI auto-publish",
    mandatory: false,
    jwtSecret,
  });

  assert.equal(result.total, 2);
  assert.deepEqual(result.skipped, ["LSM.Comms-0.2.0-arm64.dmg"]);
  assert.equal(result.published.length, 1);
  assert.deepEqual(uploads, [
    {
      platform: "android_arm64",
      version: "0.2.0",
      fileName: "LSM.Comms-0.2.0-android-arm64.apk",
      size: apkBuf.length,
    },
  ]);
  assert.equal(result.published[0]?.publishedByName, "Auto-Deploy Worker");
});

test("HEAD /api/v1/updates/download/:id/:fileName issues S3 HEAD and returns release metadata headers", async (t) => {
  const sha = "b".repeat(64);
  mockDbSelectSequence(t, () => [
    makeReleaseRow({
      platform: "android_arm64",
      fileName: "LSM.Comms-0.2.0-android-arm64.apk",
      sizeBytes: 40_883_178,
      sha256: sha,
      contentType: "application/vnd.android.package-archive",
    }),
  ]);
  const s3Methods: string[] = [];
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async (_input: string | URL | Request, init?: RequestInit) => {
      s3Methods.push(init?.method ?? "GET");
      return new Response(null, {
        status: 200,
        headers: {
          "content-type": "application/vnd.android.package-archive",
          "content-length": "40883178",
          "accept-ranges": "bytes",
        },
      });
    },
  );
  t.after(() => fetchMock.mock.restore());

  const res = await app.inject({
    method: "HEAD",
    url: `/api/v1/updates/download/${RELEASE_ID}/LSM.Comms-0.2.0-android-arm64.apk`,
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(s3Methods, ["HEAD"]);
  assert.equal(res.headers["x-checksum-sha256"], sha);
  assert.equal(res.headers["content-length"], "40883178");
  assert.match(
    String(res.headers["content-disposition"]),
    /^attachment; filename="LSM\.Comms-0\.2\.0-android-arm64\.apk"/,
  );
});

test("GET /api/v1/updates/download/:id/:fileName maps transient S3 timeout errors to HTTP 503", async (t) => {
  mockDbSelectSequence(t, () => [makeReleaseRow()]);
  let attempts = 0;
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    attempts += 1;
    const cause = Object.assign(new Error("Connect Timeout Error"), {
      code: "UND_ERR_CONNECT_TIMEOUT",
    });
    throw Object.assign(new TypeError("fetch failed"), { cause });
  });
  t.after(() => fetchMock.mock.restore());

  const res = await app.inject({
    method: "GET",
    url: `/api/v1/updates/download/${RELEASE_ID}/LSM.Comms-Setup-0.2.0.exe`,
  });
  assert.equal(res.statusCode, 503);
  assert.equal(attempts, 3);
  assert.match(String((res.json() as { error?: string }).error), /временно недоступно/i);
});
