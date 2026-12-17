import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { compareSemver } from "@lsm/shared/client";
import type * as CallGuardMod from "../src/call-update-guard.js";
import type * as ConfigMod from "../src/config.js";
import type * as UpdaterMod from "../src/updater.js";

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-desktop-test-"));
type ModuleLoader = (request: string, parent: unknown, isMain: boolean) => unknown;
const modInternal = Module as unknown as { _load: ModuleLoader };
const origLoad = modInternal._load;

modInternal._load = function mockedElectronLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === "electron") {
    return {
      app: {
        getPath: (n: string) => (n === "userData" ? tmpUserData : os.tmpdir()),
        isPackaged: false,
        quit: () => {},
      },
      shell: { openPath: async () => "", showItemInFolder: () => {} },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

let configMod!: typeof ConfigMod;
let updaterMod!: typeof UpdaterMod;
let callGuardMod!: typeof CallGuardMod;

before(async () => {
  configMod = await import("../src/config.js");
  updaterMod = await import("../src/updater.js");
  callGuardMod = await import("../src/call-update-guard.js");
});

after(() => {
  modInternal._load = origLoad;
  fs.rmSync(tmpUserData, { recursive: true, force: true });
});

test("desktop/config: validateBoundsForDisplays handles disconnected external monitors & clamping", () => {
  const {
    validateBoundsForDisplays,
    normalizeServerUrl,
    normalizeDesktopTheme,
    loadConfig,
    saveConfig,
  } = configMod;
  const primary = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 25, width: 1920, height: 1055 },
  };
  const external = {
    id: 2,
    bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
    workArea: { x: 1920, y: 0, width: 2560, height: 1440 },
  };

  assert.deepEqual(validateBoundsForDisplays({ width: 1100, height: 700, x: 500, y: 200 }, []), {
    width: 1100,
    height: 700,
  });
  assert.deepEqual(validateBoundsForDisplays({ width: 1000, height: 600 }, [primary], primary), {
    width: 1000,
    height: 600,
    x: 460,
    y: 253,
  });
  assert.deepEqual(
    validateBoundsForDisplays(
      { width: 1200, height: 800, x: 2200, y: 120 },
      [primary, external],
      primary,
    ),
    { width: 1200, height: 800, x: 2200, y: 120 },
  );
  assert.deepEqual(
    validateBoundsForDisplays({ width: 1200, height: 800, x: 2200, y: 120 }, [primary], primary),
    { width: 1280, height: 820, x: 320, y: 143 },
  );

  const offTop = validateBoundsForDisplays(
    { width: 1000, height: 700, x: 100, y: -150 },
    [primary],
    primary,
  );
  assert.equal(offTop.x, 320);
  assert.equal(offTop.y, 143);
  assert.deepEqual(
    validateBoundsForDisplays({ width: 1000, height: 700, x: 100, y: -6 }, [primary], primary),
    { width: 1000, height: 700, x: 100, y: -6 },
  );

  assert.equal(configMod.DEFAULT_SERVER_URL, "https://comms.countryclub.dev");
  assert.equal(normalizeServerUrl("comms.example.com/chat"), "https://comms.example.com");
  assert.equal(normalizeServerUrl("http://localhost:5173/"), "http://localhost:5173");
  assert.throws(() => normalizeServerUrl("   "));
  assert.throws(() => normalizeServerUrl("https://invalid host"));
  assert.equal(normalizeDesktopTheme("light"), "light");
  assert.equal(normalizeDesktopTheme("unexpected"), "dark");

  const prevEnvUrl = process.env.LSM_DESKTOP_SERVER_URL;
  delete process.env.LSM_DESKTOP_SERVER_URL;
  try {
    saveConfig({
      serverUrl: "https://meet.corp.local",
      minimizeToTray: false,
      windowBounds: { width: 1400, height: 900, x: 50, y: 60 },
      theme: "light",
      globalMicHotkey: "Ctrl+Shift+KeyM",
    });
    const loaded = loadConfig();
    assert.equal(loaded.serverUrl, "https://meet.corp.local");
    assert.equal(loaded.minimizeToTray, false);
    assert.equal(loaded.theme, "light");
    assert.equal(loaded.globalMicHotkey, "Ctrl+Shift+KeyM");
    assert.deepEqual(loaded.windowBounds, { width: 1400, height: 900, x: 50, y: 60 });
  } finally {
    if (prevEnvUrl !== undefined) process.env.LSM_DESKTOP_SERVER_URL = prevEnvUrl;
  }
});

test("desktop/updater: SHA-256 verification, update check/download state machine & SemVer comparison", async () => {
  const { verifyFileSha256, detectDesktopPlatform, createDesktopUpdater } = updaterMod;
  const platform = detectDesktopPlatform();
  assert.ok(
    [
      "desktop_mac_arm64",
      "desktop_mac_x64",
      "desktop_win_x64",
      "desktop_win_portable",
      "unsupported",
    ].includes(platform),
  );

  const samplePath = path.join(tmpUserData, "sample-installer.bin");
  const payloadBytes = Buffer.from("LSM.Comms desktop installer test binary payload v1.2.3");
  fs.writeFileSync(samplePath, payloadBytes);
  const expectedSha = createHash("sha256").update(payloadBytes).digest("hex");

  const validSha = await verifyFileSha256(samplePath, expectedSha.toUpperCase());
  assert.equal(validSha.ok, true);
  assert.equal(validSha.actualSha256, expectedSha);
  const badSha = await verifyFileSha256(samplePath, "0".repeat(64));
  assert.equal(badSha.ok, false);
  assert.equal(badSha.actualSha256, expectedSha);

  assert.equal(compareSemver("1.2.0", "1.1.9"), 1);
  assert.ok(compareSemver("0.1.10", "0.1.2") > 0, "0.1.10 must be newer than 0.1.2");
  assert.equal(compareSemver("v1.0.0", "1.0.0"), 0);
  assert.ok(compareSemver("1.0.0", "1.0.0-beta.1") > 0);
  assert.ok(compareSemver("1.0.0-beta.2", "1.0.0-beta.1") > 0);
  assert.ok(compareSemver("1.0.0-beta.10", "1.0.0-beta.2") > 0);
  assert.ok(compareSemver("1.0.0-1", "1.0.0-alpha") < 0);
  if (platform === "unsupported") return;

  const origFetch = globalThis.fetch;
  let serveCorrupt = false;
  let serveCrossOrigin = false;
  let checkStatus = 200;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/v1/updates/check")) {
      if (checkStatus === 404) return new Response("Not Found", { status: 404 });
      return new Response(
        JSON.stringify({
          updateAvailable: true,
          mandatory: false,
          latest: {
            id: "rel-123",
            platform,
            channel: "stable",
            version: "0.9.9",
            versionCode: 99,
            minSupportedVersion: null,
            mandatory: false,
            releaseNotes: "Bugfixes",
            fileName: "LSM.Comms-0.9.9.dmg",
            sizeBytes: payloadBytes.length,
            sha256: expectedSha,
            createdAt: new Date().toISOString(),
            downloadUrl: serveCrossOrigin
              ? "https://evil.example.com/malware.dmg"
              : "/api/v1/updates/download/rel-123/LSM.Comms-0.9.9.dmg",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const bodyBytes = serveCorrupt ? Buffer.from("tampered-payload") : payloadBytes;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(bodyBytes));
        c.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-length": String(bodyBytes.length) },
    });
  }) as typeof fetch;

  try {
    const states: string[] = [];
    let openedWindow = 0;
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      autoDownload: false,
      getServerUrl: () => "https://comms.example.com",
      onStateChange: (s) => states.push(s.status),
      onOpenUpdaterWindow: () => {
        openedWindow++;
      },
      onNotifyAvailable: () => {},
      onBeforeQuitForInstall: () => {},
    });

    checkStatus = 404;
    const s404 = await updater.checkForUpdates({ silent: true });
    assert.equal(s404.status, "idle");
    assert.equal(s404.errorMessage, null);

    checkStatus = 200;
    const available = await updater.checkForUpdates({ silent: false });
    assert.equal(available.status, "available");
    assert.equal(openedWindow, 0);

    const downloaded = await updater.downloadUpdate();
    assert.equal(downloaded.status, "downloaded");
    assert.equal(downloaded.sha256Verified, true);
    assert.ok(downloaded.downloadedFilePath && fs.existsSync(downloaded.downloadedFilePath));
    assert.ok(states.includes("verifying"));

    serveCorrupt = true;
    const corrupt = await updater.downloadUpdate();
    assert.equal(corrupt.status, "error");
    assert.equal(corrupt.sha256Verified, false);
    assert.equal(corrupt.downloadedFilePath, null);
    assert.ok(corrupt.errorMessage?.includes("SHA-256"));

    serveCorrupt = false;
    serveCrossOrigin = true;
    await updater.checkForUpdates({ silent: true });
    const crossOriginErr = await updater.downloadUpdate();
    assert.equal(crossOriginErr.status, "error");
    assert.ok(crossOriginErr.errorMessage?.includes("источник"));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("desktop/updater: currentBuild tracking, build query param & silent notification behavior", async () => {
  const { detectDesktopPlatform, createDesktopUpdater } = updaterMod;
  const platform = detectDesktopPlatform();

  for (const invalidBuild of [undefined, 0, -4, 1.5]) {
    const fallbackUpdater = createDesktopUpdater({
      appVersion: "0.2.0",
      appBuild: invalidBuild,
      getServerUrl: () => "https://comms.example.com",
      onStateChange: () => {},
      onOpenUpdaterWindow: () => {},
      onNotifyAvailable: () => {},
      onBeforeQuitForInstall: () => {},
    });
    assert.equal(fallbackUpdater.getState().currentBuild, 1);
  }

  const notified: Array<{ version: string; mandatory: boolean }> = [];
  let openedWindow = 0;
  const updater = createDesktopUpdater({
    appVersion: "0.2.0",
    appBuild: 42,
    autoDownload: false,
    getServerUrl: () => "https://comms.example.com",
    onStateChange: () => {},
    onOpenUpdaterWindow: () => {
      openedWindow++;
    },
    onNotifyAvailable: (release, mandatory) => {
      notified.push({ version: release.version, mandatory });
    },
    onBeforeQuitForInstall: () => {},
  });
  assert.equal(updater.getState().currentBuild, 42);
  if (platform === "unsupported") return;

  const payloadV1 = Buffer.from("LSM.Comms build 43 installer bytes");
  const payloadV2 = Buffer.from("LSM.Comms build 44 installer bytes");
  const shaV1 = createHash("sha256").update(payloadV1).digest("hex");
  const shaV2 = createHash("sha256").update(payloadV2).digest("hex");

  let remoteBuild = 43;
  let remoteMandatory = false;
  let remotePayload = payloadV1;
  let remoteSha = shaV1;
  const requestedCheckUrls: URL[] = [];

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (rawUrl.includes("/api/v1/updates/check")) {
      requestedCheckUrls.push(new URL(rawUrl));
      return new Response(
        JSON.stringify({
          updateAvailable: true,
          mandatory: remoteMandatory,
          latest: {
            id: "rel-build-test",
            platform,
            channel: "stable",
            version: "0.2.0",
            versionCode: remoteBuild,
            minSupportedVersion: null,
            mandatory: remoteMandatory,
            releaseNotes: "Build 43 notes",
            fileName: "LSM.Comms-0.2.0.dmg",
            sizeBytes: remotePayload.length,
            sha256: remoteSha,
            createdAt: new Date().toISOString(),
            downloadUrl: "/api/v1/updates/download/rel-build-test/LSM.Comms-0.2.0.dmg",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(remotePayload));
        c.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-length": String(remotePayload.length) },
    });
  }) as typeof fetch;

  try {
    const firstCheck = await updater.checkForUpdates({ silent: true });
    assert.equal(requestedCheckUrls.length, 1);
    assert.equal(requestedCheckUrls[0]?.pathname, "/api/v1/updates/check");
    assert.equal(requestedCheckUrls[0]?.searchParams.get("version"), "0.2.0");
    assert.equal(requestedCheckUrls[0]?.searchParams.get("build"), "42");
    assert.equal(requestedCheckUrls[0]?.searchParams.get("channel"), "stable");
    assert.equal(firstCheck.status, "available");
    assert.equal(firstCheck.currentBuild, 42);
    assert.equal(firstCheck.release?.versionCode, 43);
    assert.equal(openedWindow, 0);
    assert.deepEqual(notified, [{ version: "0.2.0", mandatory: false }]);

    const downloaded = await updater.downloadUpdate();
    assert.equal(downloaded.status, "downloaded");
    assert.equal(downloaded.currentBuild, 42);
    assert.equal(downloaded.sha256Verified, true);

    const sameBuildRecheck = await updater.checkForUpdates({ silent: true });
    assert.equal(sameBuildRecheck.status, "downloaded");
    assert.equal(sameBuildRecheck.sha256Verified, true);

    remoteBuild = 44;
    remotePayload = payloadV2;
    remoteSha = shaV2;
    const newerBuildCheck = await updater.checkForUpdates({ silent: true });
    assert.equal(newerBuildCheck.status, "available");
    assert.equal(newerBuildCheck.release?.versionCode, 44);
    assert.equal(newerBuildCheck.sha256Verified, false);
    assert.equal(newerBuildCheck.downloadedFilePath, null);
    assert.equal(openedWindow, 0);

    remoteMandatory = true;
    const mandatoryCheck = await updater.checkForUpdates({ silent: true });
    assert.equal(mandatoryCheck.mandatory, true);
    assert.equal(openedWindow, 0);
    assert.equal(notified.length, 4);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("desktop/updater: defers mandatory prompt and install during active call and applies once call ends", async () => {
  const payload = Buffer.from("lsm-call-safe-desktop-installer");
  const sha = createHash("sha256").update(payload).digest("hex");
  let callActive = true;
  let openedWindow = 0;
  let quitCalls = 0;
  const notified: Array<{ version: string; mandatory: boolean }> = [];

  const updater = updaterMod.createDesktopUpdater({
    appVersion: "0.2.0",
    appBuild: 10,
    autoDownload: false,
    getServerUrl: () => "https://comms.example.test",
    isCallActive: () => callActive,
    onStateChange: () => {},
    onOpenUpdaterWindow: () => {
      openedWindow += 1;
    },
    onNotifyAvailable: (rel, mandatory) => {
      notified.push({ version: rel.version, mandatory });
    },
    onBeforeQuitForInstall: () => {
      quitCalls += 1;
    },
  });

  if (updater.getState().unsupportedPlatform) return;

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const u = new URL(String(input));
    if (u.pathname === "/api/v1/updates/check") {
      return new Response(
        JSON.stringify({
          updateAvailable: true,
          mandatory: true,
          latest: {
            id: "rel-call-safe",
            platform: updater.getState().platform,
            channel: "stable",
            version: "0.3.0",
            versionCode: 11,
            minSupportedVersion: "0.3.0",
            mandatory: true,
            releaseNotes: "Call safe test",
            fileName: "LSM.Comms-0.3.0.dmg",
            sizeBytes: payload.length,
            sha256: sha,
            createdAt: new Date().toISOString(),
            downloadUrl: "/api/v1/updates/download/rel-call-safe/LSM.Comms-0.3.0.dmg",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(payload));
        c.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-length": String(payload.length) },
    });
  }) as typeof fetch;

  try {
    // 1. Mandatory update arrives silently during an active call -> window must NOT pop up
    const checked = await updater.checkForUpdates({ silent: true });
    assert.equal(checked.status, "available");
    assert.equal(checked.mandatory, true);
    assert.equal(openedWindow, 0);
    assert.deepEqual(notified, [{ version: "0.3.0", mandatory: true }]);

    // 2. Download succeeds while call is active, install request defers instead of quitting
    const dl = await updater.downloadUpdate();
    assert.equal(dl.status, "downloaded");
    const deferred = await updater.installDownloadedUpdate();
    assert.deepEqual(deferred, { ok: true, deferred: true });
    assert.equal(updater.getState().deferredInstall, true);
    assert.equal(quitCalls, 0);

    // 3. Call ends -> deferred install automatically triggers
    callActive = false;
    updater.onCallActiveChanged(false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(updater.getState().deferredInstall, false);
    assert.equal(updater.getState().status, "installing");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("desktop/updater: check stays available for pill without popping modal, then downloads in background when requested", async () => {
  const payload = Buffer.from("lsm-bg-auto-download-payload");
  const sha = createHash("sha256").update(payload).digest("hex");
  let openedWindow = 0;
  const statuses: string[] = [];
  const updater = updaterMod.createDesktopUpdater({
    appVersion: "0.2.0",
    appBuild: 10,
    getServerUrl: () => "https://comms.example.test",
    onStateChange: (s) => statuses.push(s.status),
    onOpenUpdaterWindow: () => {
      openedWindow += 1;
    },
    onNotifyAvailable: () => {},
    onBeforeQuitForInstall: () => {},
  });
  if (updater.getState().unsupportedPlatform) return;

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const u = new URL(String(input));
    if (u.pathname === "/api/v1/updates/check") {
      return new Response(
        JSON.stringify({
          updateAvailable: true,
          mandatory: true,
          latest: {
            id: "rel-bg-auto",
            platform: updater.getState().platform,
            channel: "stable",
            version: "0.4.0",
            versionCode: 12,
            minSupportedVersion: "0.4.0",
            mandatory: true,
            releaseNotes: "Background download release",
            fileName: "LSM.Comms-0.4.0.dmg",
            sizeBytes: payload.length,
            sha256: sha,
            createdAt: new Date().toISOString(),
            downloadUrl: "/api/v1/updates/download/rel-bg-auto/LSM.Comms-0.4.0.dmg",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(payload));
        c.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-length": String(payload.length) },
    });
  }) as typeof fetch;

  try {
    assert.equal(updater.hasReadyUpdate(), false);
    assert.equal(updater.installOnQuit(), false);
    const checked = await updater.checkForUpdates({ silent: true });
    assert.equal(checked.status, "available");
    assert.equal(openedWindow, 0, "must never pop up a blocking modal window on silent check");
    assert.equal(updater.hasReadyUpdate(), false);

    // User clicks Download on the pill -> downloads & verifies in background
    const downloaded = await updater.downloadUpdate();
    assert.equal(downloaded.status, "downloaded");
    assert.equal(downloaded.sha256Verified, true);
    assert.equal(updater.hasReadyUpdate(), true);
    assert.ok(statuses.includes("downloading"));
    assert.ok(statuses.includes("verifying"));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("desktop/call-update-guard: defers cache reload during call and executes it on call end", async () => {
  let powerSaveStarted = false;
  let reloads = 0;
  const callStates: boolean[] = [];

  const guard = callGuardMod.createDesktopCallUpdateGuard({
    powerSaveBlocker: {
      start: () => {
        powerSaveStarted = true;
        return 7;
      },
      stop: () => {
        powerSaveStarted = false;
      },
      isStarted: () => powerSaveStarted,
    },
    onClearIdleCacheTimer: () => {},
    onDisableBackgroundThrottling: () => {},
    onCallActiveChanged: (a) => callStates.push(a),
    onClearCacheAndReload: async () => {
      reloads += 1;
    },
  });

  guard.setCallActive(true);
  assert.equal(guard.isCallActive(), true);
  assert.equal(powerSaveStarted, true);

  const res = await guard.requestCacheReload();
  assert.deepEqual(res, { ok: true, deferred: true });
  assert.equal(reloads, 0);
  assert.equal(guard.hasPendingCacheReload(), true);

  guard.setCallActive(false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(guard.isCallActive(), false);
  assert.equal(powerSaveStarted, false);
  assert.equal(reloads, 1);
  assert.equal(guard.hasPendingCacheReload(), false);
  assert.deepEqual(callStates, [true, false]);
});
