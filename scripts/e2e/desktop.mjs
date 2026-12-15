import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";
import { assert, ReportWriter, ROOT, readAppVersion } from "../lib/e2e.mjs";

async function runDesktop() {
  const rawServer = process.env.LSM_SERVER_URL || process.env.LSM_DESKTOP_SERVER_URL;
  if (!rawServer) {
    throw new Error(
      "LSM_SERVER_URL env variable is required for desktop E2E (do not hardcode private domains).",
    );
  }
  const serverUrl = new URL(rawServer).origin;
  const macOnly = process.env.MAC_ONLY === "1" || process.argv.includes("--mac-only");
  const ver = readAppVersion("apps/desktop/package.json");
  const relDir = path.join(ROOT, "apps/desktop/release");
  const report = new ReportWriter("desktop-verify", { checks: {}, version: ver, macOnly });

  const dmgPath = path.join(relDir, `LSM.Comms-${ver}-arm64.dmg`);
  const zipPath = path.join(relDir, `LSM.Comms-${ver}-arm64-mac.zip`);
  const appBin = path.join(relDir, "mac-arm64/LSM.Comms.app/Contents/MacOS/LSM.Comms");
  assert(fs.existsSync(dmgPath), `Missing DMG: ${dmgPath}`);
  assert(fs.existsSync(zipPath), `Missing ZIP: ${zipPath}`);
  assert(fs.existsSync(appBin), `Missing App binary: ${appBin}`);
  execSync(`hdiutil verify "${dmgPath}"`, { stdio: "pipe" });

  if (!macOnly) {
    for (const exe of [`LSM.Comms-Setup-${ver}.exe`, `LSM.Comms-Portable-${ver}.exe`]) {
      const p = path.join(relDir, exe);
      assert(
        fs.existsSync(p) && fs.statSync(p).size > 50 * 1024 * 1024,
        `Missing/small Windows EXE: ${p}`,
      );
      const kind = execSync(`file "${p}"`, { encoding: "utf8" });
      assert(kind.includes("PE32"), `Unexpected EXE file type: ${kind}`);
    }
  }
  report.data.checks.artifacts = "passed";

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-desktop-e2e-"));
  const cleanEnv = { ...process.env };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: appBin,
    env: { ...cleanEnv, LSM_TEST_USER_DATA_DIR: userDataDir, LSM_DESKTOP_SERVER_URL: serverUrl },
  });

  try {
    const win = await app.firstWindow();
    await win.waitForLoadState("domcontentloaded");
    await win.getByText("Регистрация").first().waitFor({ timeout: 20000 });
    assert(
      win.url().startsWith(serverUrl),
      `Expected Electron URL to start with ${serverUrl}, got ${win.url()}`,
    );

    const bridge = await win.evaluate(async () => {
      const d = window.lsmDesktop;
      if (!d) return null;
      d.setUnreadCount?.(3);
      d.setTheme?.("dark");
      const [info, notifSettings, osPerms] = await Promise.all([
        d.getInfo?.(),
        d.getNotificationSettings?.(),
        d.getOsPermissions?.(),
      ]);
      return {
        isDesktop: d.isDesktop,
        serverUrl: info?.serverUrl || d.serverUrl,
        hasNotifApi:
          Boolean(notifSettings?.deviceId) &&
          typeof osPerms?.notificationsSupported === "boolean" &&
          typeof osPerms?.microphone === "string" &&
          typeof d.sendTestNotification === "function",
      };
    });
    assert(
      bridge?.isDesktop === true && bridge?.serverUrl === serverUrl && bridge?.hasNotifApi === true,
      `Desktop bridge mismatch: ${JSON.stringify(bridge)}`,
    );
    await report.screenshot(win, "01-desktop-main-window.png");

    // Server settings modal + testServer IPC
    const settingsWinPromise = app.waitForEvent("window", { timeout: 10000 });
    await win.evaluate(() => window.lsmDesktop?.openServerSettings?.());
    const settingsWin = await settingsWinPromise;
    await settingsWin.waitForLoadState("domcontentloaded");
    const testRes = await settingsWin.evaluate(
      async (url) => window.lsmConnect?.testServer?.(url),
      serverUrl,
    );
    assert(testRes && testRes.ok !== false, `testServer failed: ${JSON.stringify(testRes)}`);
    await report.screenshot(settingsWin, "02-desktop-server-settings.png");
    if (settingsWin !== win) await settingsWin.close().catch(() => {});

    // Screen picker opens & #cancelBtn rejects getDisplayMedia cleanly
    const pickerWinPromise = app.waitForEvent("window", { timeout: 10000 });
    const pickPromise = win.evaluate(() =>
      navigator.mediaDevices
        .getDisplayMedia({ video: true })
        .then(() => "resolved")
        .catch((e) => `rejected:${e?.name || e}`),
    );
    const pickerWin = await pickerWinPromise;
    assert(pickerWin && pickerWin !== win, "Screen picker window did not open");
    await pickerWin.waitForLoadState("domcontentloaded");
    await pickerWin.locator("#grid").waitFor({ timeout: 5000 });
    await report.screenshot(pickerWin, "03-desktop-screen-picker.png");
    await pickerWin.locator("#cancelBtn").click();
    const pickOut = await pickPromise;
    assert(
      pickOut.startsWith("rejected"),
      `Expected screen picker cancel rejection, got ${pickOut}`,
    );
    report.data.checks.electronWindowAndBridge = "passed";
    report.save();
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

export const suite = {
  id: "desktop",
  description:
    "Electron Desktop installer verification & packaged app runtime checks (bridge, server settings, screen picker)",
  cases: {
    desktop: {
      description: "Verify DMG/EXE artifacts & packaged Electron runtime against LSM_SERVER_URL",
      run: runDesktop,
    },
  },
};
