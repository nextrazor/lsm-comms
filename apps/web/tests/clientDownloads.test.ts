import assert from "node:assert/strict";
import test from "node:test";
import type { ClientReleaseDTO, ClientReleasePlatform } from "@lsm/shared/client";
import {
  buildMacTerminalInstallCommand,
  CLIENT_PLATFORM_INFO,
  CLIENT_PLATFORMS_ORDERED,
  detectVisitorEnvironment,
  formatBytesMb,
  isDesktopReleasePlatform,
  MAC_UNLOCK_COMMAND,
  mapDesktopBridgePlatform,
  parseDesktopUpdaterState,
  pickRecommendedReleases,
  type ReleaseDownloadDeps,
  type ReleaseDownloadResult,
  startReleaseDownload,
} from "../src/lib/clientDownloads.js";

function makeRelease(
  platform: ClientReleasePlatform,
  overrides: Partial<ClientReleaseDTO> = {},
): ClientReleaseDTO {
  return {
    id: `rel-${platform}`,
    platform,
    channel: "stable",
    version: "1.2.3",
    versionCode: 10203,
    minSupportedVersion: null,
    mandatory: false,
    releaseNotes: "Улучшена стабильность звонков",
    fileName: `lsm-comms-${platform}-1.2.3.bin`,
    sizeBytes: 89_128_960,
    sha256: "a".repeat(64),
    sha512Base64: "YQ==",
    contentType: "application/octet-stream",
    isActive: true,
    downloadUrl: `/api/v1/updates/download/rel-${platform}`,
    publishedById: "admin-1",
    publishedByName: "Admin",
    createdAt: "2026-12-14T12:00:00.000Z",
    ...overrides,
  };
}

test("detectVisitorEnvironment: identifies macOS Apple Silicon, Intel, and ambiguous Safari", () => {
  const macUa =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  assert.deepEqual(detectVisitorEnvironment(macUa, "MacIntel", "macOS", "arm"), {
    os: "macos",
    archHint: "arm64",
  });
  assert.deepEqual(detectVisitorEnvironment(macUa, "MacIntel", "macOS", "x86"), {
    os: "macos",
    archHint: "x64",
  });
  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      "MacIntel",
      "",
      "",
    ),
    {
      os: "macos",
      archHint: "unknown",
    },
  );
});

test("detectVisitorEnvironment: identifies Windows, Android, iOS, iPadOS, Linux, and unknown", () => {
  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "Win32",
      "Windows",
      "x86",
    ),
    { os: "windows", archHint: "x64" },
  );

  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (Windows NT 10.0; ARM64) AppleWebKit/537.36",
      "Win32",
      "Windows",
      "arm",
    ),
    { os: "windows", archHint: "arm64" },
  );

  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36",
      "Linux armv8l",
      "Android",
      "",
    ),
    { os: "android", archHint: "unknown" },
  );

  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (Linux; Android 14; aarch64) AppleWebKit/537.36",
      "Linux aarch64",
      "Android",
      "arm",
    ),
    { os: "android", archHint: "arm64" },
  );

  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      "iPhone",
      "",
      "",
    ),
    { os: "ios", archHint: "arm64" },
  );

  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      "MacIntel",
      "",
      "",
    ),
    { os: "ios", archHint: "arm64" },
  );

  assert.deepEqual(
    detectVisitorEnvironment(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "Linux x86_64",
      "Linux",
      "x86",
    ),
    { os: "linux", archHint: "x64" },
  );

  assert.deepEqual(detectVisitorEnvironment("", "", "", ""), {
    os: "unknown",
    archHint: "unknown",
  });
});

test("pickRecommendedReleases: selects primary and secondary releases across macOS, Windows, and Android", () => {
  const allReleases = CLIENT_PLATFORMS_ORDERED.map((p) => makeRelease(p));

  const macArm = pickRecommendedReleases(allReleases, { os: "macos", archHint: "arm64" });
  assert.equal(macArm.expectedPrimaryPlatform, "desktop_mac_arm64");
  assert.equal(macArm.primary?.platform, "desktop_mac_arm64");
  assert.equal(macArm.secondary?.platform, "desktop_mac_x64");

  const macUnknown = pickRecommendedReleases(allReleases, { os: "macos", archHint: "unknown" });
  assert.equal(macUnknown.expectedPrimaryPlatform, "desktop_mac_arm64");
  assert.equal(macUnknown.primary?.platform, "desktop_mac_arm64");
  assert.equal(macUnknown.secondary?.platform, "desktop_mac_x64");

  const macIntel = pickRecommendedReleases(allReleases, { os: "macos", archHint: "x64" });
  assert.equal(macIntel.expectedPrimaryPlatform, "desktop_mac_x64");
  assert.equal(macIntel.primary?.platform, "desktop_mac_x64");
  assert.equal(macIntel.secondary?.platform, "desktop_mac_arm64");

  const win = pickRecommendedReleases(allReleases, { os: "windows", archHint: "x64" });
  assert.equal(win.expectedPrimaryPlatform, "desktop_win_x64");
  assert.equal(win.primary?.platform, "desktop_win_x64");
  assert.equal(win.secondary?.platform, "desktop_win_portable");

  const androidBoth = pickRecommendedReleases(allReleases, { os: "android", archHint: "arm64" });
  assert.equal(androidBoth.expectedPrimaryPlatform, "android_arm64");
  assert.equal(androidBoth.primary?.platform, "android_arm64");
  assert.equal(androidBoth.secondary?.platform, "android_universal");
});

test("pickRecommendedReleases: promotes android_universal, handles missing/inactive builds and iOS/Linux", () => {
  const universalOnly = [makeRelease("android_universal"), makeRelease("desktop_win_x64")];
  const androidFallback = pickRecommendedReleases(universalOnly, {
    os: "android",
    archHint: "unknown",
  });
  assert.equal(androidFallback.expectedPrimaryPlatform, "android_arm64");
  assert.equal(androidFallback.primary?.platform, "android_universal");
  assert.equal(androidFallback.secondary, null);

  const missingMac = pickRecommendedReleases(
    [makeRelease("desktop_win_x64"), makeRelease("desktop_mac_arm64", { isActive: false })],
    { os: "macos", archHint: "arm64" },
  );
  assert.equal(missingMac.expectedPrimaryPlatform, "desktop_mac_arm64");
  assert.equal(missingMac.primary, null);
  assert.equal(missingMac.secondary, null);

  for (const os of ["ios", "linux", "unknown"] as const) {
    const res = pickRecommendedReleases(universalOnly, { os, archHint: "unknown" });
    assert.equal(res.primary, null);
    assert.equal(res.secondary, null);
    assert.equal(res.expectedPrimaryPlatform, null);
  }
});

test("parseDesktopUpdaterState: validates valid and invalid IPC snapshots", () => {
  const validWithRelease = parseDesktopUpdaterState({
    status: "downloading",
    platform: "darwin",
    currentVersion: "1.0.0",
    currentBuild: 100,
    serverUrl: "https://comms.example.local",
    mandatory: true,
    downloadedBytes: 10_485_760,
    totalBytes: 52_428_800,
    percent: 20,
    sha256Verified: false,
    errorMessage: null,
    lastCheckedAt: "2026-12-14T10:00:00.000Z",
    release: {
      id: "rel-1",
      platform: "desktop_mac_arm64",
      channel: "stable",
      version: "1.1.0",
      versionCode: 10100,
      minSupportedVersion: "1.0.0",
      mandatory: true,
      releaseNotes: "Критический патч",
      fileName: "LSM.Comms-1.1.0-arm64.dmg",
      sizeBytes: 52_428_800,
      sha256: "b".repeat(64),
      downloadUrl: "/api/v1/updates/download/rel-1",
      createdAt: "2026-12-14T09:50:00.000Z",
    },
  });

  assert.equal(validWithRelease?.status, "downloading");
  assert.equal(validWithRelease?.currentBuild, 100);
  assert.equal(validWithRelease?.mandatory, true);
  assert.equal(validWithRelease?.percent, 20);
  assert.equal(validWithRelease?.release?.version, "1.1.0");

  const validUpToDate = parseDesktopUpdaterState({
    status: "up-to-date",
    currentVersion: "1.1.0",
    release: null,
    mandatory: false,
    percent: 0,
    errorMessage: null,
  });
  assert.equal(validUpToDate?.status, "up-to-date");
  assert.equal(validUpToDate?.release, null);

  assert.equal(parseDesktopUpdaterState(null), null);
  assert.equal(parseDesktopUpdaterState([]), null);
  assert.equal(
    parseDesktopUpdaterState({
      status: "bogus",
      currentVersion: "1.0.0",
      release: null,
      mandatory: false,
      percent: 0,
    }),
    null,
  );
  assert.equal(
    parseDesktopUpdaterState({
      status: "available",
      currentVersion: "1.0.0",
      release: { id: "incomplete" },
      mandatory: false,
      percent: 0,
    }),
    null,
  );
  assert.equal(
    parseDesktopUpdaterState({
      status: "idle",
      currentVersion: "1.0.0",
      release: null,
      mandatory: false,
      percent: Number.NaN,
    }),
    null,
  );
});

test("formatBytesMb, platform metadata, and desktop bridge mapping behave consistently", () => {
  assert.equal(formatBytesMb(0), "0 МБ");
  assert.equal(formatBytesMb(-100), "0 МБ");
  assert.equal(formatBytesMb(524_288), "0.5 МБ");
  assert.equal(formatBytesMb(89_128_960), "85 МБ");

  assert.equal(CLIENT_PLATFORMS_ORDERED.length, 6);
  assert.equal(CLIENT_PLATFORM_INFO.desktop_win_x64.autoBuiltByWorker, true);
  assert.equal(CLIENT_PLATFORM_INFO.desktop_win_portable.autoBuiltByWorker, true);
  assert.equal(CLIENT_PLATFORM_INFO.desktop_mac_arm64.autoBuiltByWorker, false);
  assert.equal(CLIENT_PLATFORM_INFO.desktop_mac_x64.autoBuiltByWorker, false);
  assert.equal(CLIENT_PLATFORM_INFO.android_arm64.autoBuiltByWorker, false);
  assert.equal(CLIENT_PLATFORM_INFO.android_universal.autoBuiltByWorker, false);

  assert.equal(isDesktopReleasePlatform("desktop_mac_arm64"), true);
  assert.equal(isDesktopReleasePlatform("desktop_mac_x64"), true);
  assert.equal(isDesktopReleasePlatform("desktop_win_x64"), true);
  assert.equal(isDesktopReleasePlatform("desktop_win_portable"), true);
  assert.equal(isDesktopReleasePlatform("android_arm64"), false);
  assert.equal(isDesktopReleasePlatform("android_universal"), false);

  assert.equal(mapDesktopBridgePlatform("darwin"), "desktop_mac_arm64");
  assert.equal(mapDesktopBridgePlatform("win32"), "desktop_win_x64");
  assert.equal(mapDesktopBridgePlatform("desktop_win_portable"), "desktop_win_portable");
  assert.equal(mapDesktopBridgePlatform("linux"), null);
});

test("macOS install and unlock commands resolve URLs safely and include SHA-256 verification when valid", () => {
  assert.ok(MAC_UNLOCK_COMMAND.includes("xattr -cr /Applications/LSM.Comms.app"));
  assert.ok(MAC_UNLOCK_COMMAND.includes("open /Applications/LSM.Comms.app"));

  const validSha = "a".repeat(64);
  const cmdWithSha = buildMacTerminalInstallCommand("https://comms.lanplm.ru", {
    downloadUrl: "/api/v1/updates/download/rel-1/LSM.Comms-0.2.0-arm64.dmg",
    sha256: validSha,
  });
  assert.ok(
    cmdWithSha.includes(
      "'https://comms.lanplm.ru/api/v1/updates/download/rel-1/LSM.Comms-0.2.0-arm64.dmg'",
    ),
  );
  assert.ok(cmdWithSha.includes(`'${validSha}' "$DIR/app.dmg" | shasum -a 256 -c -`));
  assert.ok(cmdWithSha.includes('ditto "$DIR/mnt/LSM.Comms.app" /Applications/LSM.Comms.app'));

  const cmdWithQuoteAndBadSha = buildMacTerminalInstallCommand("https://comms.countryclub.dev", {
    downloadUrl: "/api/v1/updates/download/rel-2/app'test.dmg",
    sha256: "not-hex",
  });
  assert.ok(cmdWithQuoteAndBadSha.includes("app'\\''test.dmg"));
  assert.equal(cmdWithQuoteAndBadSha.includes("shasum -a 256"), false);
});

test("startReleaseDownload navigates on 200 HEAD and returns actionable errors without navigating on failures", async () => {
  const rel = makeRelease("android_arm64");
  const navigated: string[] = [];
  const headRequests: Array<{ url: string; method?: string; cache?: RequestCache }> = [];

  const runDownload = (deps: ReleaseDownloadDeps): Promise<ReleaseDownloadResult> =>
    startReleaseDownload(rel, deps);

  const okRes = await runDownload({
    fetchFn: async (input, init) => {
      headRequests.push({ url: String(input), method: init?.method, cache: init?.cache });
      return new Response(null, { status: 200 });
    },
    navigate: (url) => navigated.push(url),
  });
  assert.deepEqual(okRes, { ok: true });
  assert.deepEqual(headRequests, [{ url: rel.downloadUrl, method: "HEAD", cache: "no-store" }]);
  assert.deepEqual(navigated, [rel.downloadUrl]);

  const err503 = await runDownload({
    fetchFn: async () => new Response(null, { status: 503 }),
    navigate: (url) => navigated.push(url),
  });
  assert.equal(err503.ok, false);
  if (!err503.ok) {
    assert.equal(err503.status, 503);
    assert.match(err503.error, /503/);
  }
  assert.deepEqual(navigated, [rel.downloadUrl]);

  const err404 = await runDownload({
    fetchFn: async () => new Response(null, { status: 404 }),
    navigate: (url) => navigated.push(url),
  });
  assert.equal(err404.ok, false);
  if (!err404.ok) {
    assert.equal(err404.status, 404);
    assert.match(err404.error, /404/);
  }
  assert.deepEqual(navigated, [rel.downloadUrl]);

  const errNet = await runDownload({
    fetchFn: async () => {
      throw new TypeError("Failed to fetch");
    },
    navigate: (url) => navigated.push(url),
  });
  assert.equal(errNet.ok, false);
  if (!errNet.ok) {
    assert.match(errNet.error, /сеть/i);
  }
  assert.deepEqual(navigated, [rel.downloadUrl]);

  let emptyFetchCalled = false;
  const errBlank = await startReleaseDownload(
    { downloadUrl: "   ", fileName: rel.fileName },
    {
      fetchFn: async () => {
        emptyFetchCalled = true;
        return new Response(null, { status: 200 });
      },
      navigate: (url) => navigated.push(url),
    },
  );
  assert.equal(emptyFetchCalled, false);
  assert.equal(errBlank.ok, false);
  assert.deepEqual(navigated, [rel.downloadUrl]);
});
