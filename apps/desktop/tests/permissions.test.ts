import assert from "node:assert/strict";
import Module from "node:module";
import test, { after, before } from "node:test";
import type { DesktopCapturerSource } from "electron";
import type * as PermissionsMod from "../src/permissions.js";
import type * as UpdaterInstallerMod from "../src/updater-installer.js";

type ModuleLoader = (request: string, parent: unknown, isMain: boolean) => unknown;
const modInternal = Module as unknown as { _load: ModuleLoader };
const origLoad = modInternal._load;

const openedExternalUrls: string[] = [];

modInternal._load = function mockedElectronLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === "electron") {
    return {
      app: {
        getLoginItemSettings: () => ({ openAtLogin: false }),
        isPackaged: false,
      },
      Notification: { isSupported: () => true },
      nativeImage: { createFromBitmap: () => null },
      desktopCapturer: { getSources: async () => [] },
      shell: {
        openExternal: async (url: string) => {
          openedExternalUrls.push(url);
        },
      },
      systemPreferences: {
        getMediaAccessStatus: () => "granted",
        askForMediaAccess: async () => true,
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

let permissionsMod!: typeof PermissionsMod;
let updaterInstallerMod!: typeof UpdaterInstallerMod;

before(async () => {
  permissionsMod = await import("../src/permissions.js");
  updaterInstallerMod = await import("../src/updater-installer.js");
});

after(() => {
  modInternal._load = origLoad;
});

const fakeSource = (id: string, name: string): DesktopCapturerSource =>
  ({
    id,
    name,
    display_id: "1",
    thumbnail: { toJPEG: () => Buffer.from("jpg") },
    appIcon: { isEmpty: () => true, toDataURL: () => "" },
  }) as unknown as DesktopCapturerSource;

test("fetchDesktopScreenSources blocks macOS wallpaper-only sources when screen TCC is denied", async () => {
  const res = await permissionsMod.fetchDesktopScreenSources({
    platform: "darwin",
    getMediaAccessStatus: () => "denied",
    getSources: async () => [fakeSource("screen:0:0", "Entire Screen")],
  });
  assert.deepEqual(res.sources, []);
  assert.equal(res.screenPermissionStatus, "denied");
  assert.ok(res.permissionError?.includes("macOS отклонила доступ к записи экрана"));
});

test("fetchDesktopScreenSources returns sources when macOS screen permission is granted", async () => {
  const src = fakeSource("window:42:0", "LSM.Comms");
  const res = await permissionsMod.fetchDesktopScreenSources({
    platform: "darwin",
    getMediaAccessStatus: () => "granted",
    getSources: async () => [src],
  });
  assert.equal(res.sources.length, 1);
  assert.equal(res.sources[0]?.id, "window:42:0");
  assert.equal(res.permissionError, null);
  assert.equal(res.screenPermissionStatus, "granted");
});

test("fetchDesktopScreenSources falls back to screen-only capture on non-darwin when window capture fails", async () => {
  let calls = 0;
  const res = await permissionsMod.fetchDesktopScreenSources({
    platform: "win32",
    getSources: async (opts) => {
      calls += 1;
      if (opts.types.includes("window")) throw new Error("window capture failed");
      return [fakeSource("screen:1:0", "Screen 1")];
    },
  });
  assert.equal(calls, 2);
  assert.equal(res.sources.length, 1);
  assert.equal(res.permissionError, null);
  assert.equal(res.screenPermissionStatus, "granted");
});

test("resetOsScreenPermission resets stale macOS ScreenCapture/AudioCapture TCC, probes sources, and opens settings", async () => {
  const commands: Array<{ file: string; args: string[] }> = [];
  let probed = false;
  let settingsOpened = false;

  const res = await permissionsMod.resetOsScreenPermission({
    platform: "darwin",
    bundleId: "dev.countryclub.lsmcomms.desktop",
    execCmd: async (file, args) => {
      commands.push({ file, args });
      if (args[1] === "AudioCapture") throw new Error("unsupported on old macOS");
    },
    probeSources: async () => {
      probed = true;
    },
    openSettings: async () => {
      settingsOpened = true;
      return true;
    },
    getMediaAccessStatus: () => "denied",
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.resetServices, ["ScreenCapture"]);
  assert.equal(res.openedSettings, true);
  assert.equal(res.requiresRestart, true);
  assert.equal(probed, true);
  assert.equal(settingsOpened, true);
  assert.deepEqual(commands, [
    { file: "tccutil", args: ["reset", "ScreenCapture", "dev.countryclub.lsmcomms.desktop"] },
    { file: "tccutil", args: ["reset", "AudioCapture", "dev.countryclub.lsmcomms.desktop"] },
  ]);
});

test("resetOsScreenPermission is a granted no-op on non-macOS platforms", async () => {
  const res = await permissionsMod.resetOsScreenPermission({ platform: "win32" });
  assert.deepEqual(res, {
    ok: true,
    resetServices: [],
    status: "granted",
    openedSettings: false,
    requiresRestart: false,
  });
});

test("buildMacUpdateScript resets ScreenCapture and AudioCapture only for ad-hoc signed bundles", () => {
  const relaunchScript = updaterInstallerMod.buildMacUpdateScript({ relaunch: true });
  assert.ok(relaunchScript.includes('codesign -dv "$LSM_APP" 2>&1 | grep -q "Signature=adhoc"'));
  assert.ok(relaunchScript.includes('tccutil reset ScreenCapture "$BUNDLE_ID"'));
  assert.ok(relaunchScript.includes('tccutil reset AudioCapture "$BUNDLE_ID"'));
  assert.ok(relaunchScript.includes('open -n "$LSM_APP"'));

  const silentScript = updaterInstallerMod.buildMacUpdateScript({ relaunch: false });
  assert.ok(silentScript.includes('tccutil reset ScreenCapture "$BUNDLE_ID"'));
  assert.equal(silentScript.includes('open -n "$LSM_APP"'), false);
});
