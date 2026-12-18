import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";

export type DesktopPlatformKey =
  | "desktop_mac_arm64"
  | "desktop_mac_x64"
  | "desktop_win_x64"
  | "desktop_win_portable";
export type DetectedDesktopPlatform = DesktopPlatformKey | "unsupported";

function resolveMacAppBundlePath(): string | null {
  if (process.platform !== "darwin") return null;
  let cur = path.dirname(process.execPath);
  for (let i = 0; i < 6; i++) {
    if (path.basename(cur).endsWith(".app")) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export const DEFAULT_MAC_BUNDLE_ID = "dev.countryclub.lsmcomms.desktop";

/**
 * Build the detached shell script that swaps the macOS `.app` bundle after exit.
 * For ad-hoc signed builds (`Signature=adhoc`), each update changes the binary CDHash,
 * leaving macOS Screen Recording / System Audio TCC toggles stuck in a stale "ON but denied"
 * state; resetting ScreenCapture & AudioCapture clears the stale CDHash entry while leaving
 * properly Developer-ID-signed builds untouched.
 */
export function buildMacUpdateScript(opts: { relaunch: boolean }): string {
  const scriptLines = [
    "#!/bin/sh",
    "set -eu",
    'while kill -0 "$LSM_PID" 2>/dev/null; do sleep 0.2; done',
    "MNT_DIR=$(mktemp -d /tmp/lsm-update-mnt.XXXXXX)",
    'cleanup() { hdiutil detach "$MNT_DIR" -quiet 2>/dev/null || true; rm -rf "$MNT_DIR"; rm -f "$LSM_SCRIPT"; }',
    "trap cleanup EXIT",
    'hdiutil attach -nobrowse -readonly -mountpoint "$MNT_DIR" "$LSM_DMG" >/dev/null',
    'SRC_APP=$(find "$MNT_DIR" -maxdepth 2 -name "*.app" | head -n 1); if [ -z "$SRC_APP" ]; then exit 1; fi',
    'APP_NEW="$LSM_APP.new"; APP_BAK="$LSM_APP.bak"; rm -rf "$APP_NEW" "$APP_BAK"',
    'ditto "$SRC_APP" "$APP_NEW"; mv "$LSM_APP" "$APP_BAK"',
    'if mv "$APP_NEW" "$LSM_APP"; then rm -rf "$APP_BAK"; else mv "$APP_BAK" "$LSM_APP" || true; exit 1; fi',
    'xattr -cr "$LSM_APP" 2>/dev/null || true',
    'if codesign -dv "$LSM_APP" 2>&1 | grep -q "Signature=adhoc"; then',
    `  BUNDLE_ID=$(defaults read "$LSM_APP/Contents/Info" CFBundleIdentifier 2>/dev/null || printf '%s' "${DEFAULT_MAC_BUNDLE_ID}")`,
    '  tccutil reset ScreenCapture "$BUNDLE_ID" >/dev/null 2>&1 || true',
    '  tccutil reset AudioCapture "$BUNDLE_ID" >/dev/null 2>&1 || true',
    "fi",
    ...(opts.relaunch ? ['open -n "$LSM_APP"'] : []),
  ];
  return scriptLines.join("\n");
}

/**
 * Spawn a detached OS-native update helper that replaces the application after exit.
 * When `relaunch` is true, restarts the updated app; when false (auto-install on quit),
 * applies the update silently without reopening.
 */
export function launchDetachedInstaller(
  filePath: string,
  platform: DetectedDesktopPlatform,
  opts: { relaunch: boolean },
): boolean {
  if (process.platform === "darwin" && filePath.toLowerCase().endsWith(".dmg")) {
    const appBundle = resolveMacAppBundlePath();
    let canSwap = false;
    if (app.isPackaged && appBundle && !appBundle.startsWith("/Volumes/")) {
      try {
        fs.accessSync(path.dirname(appBundle), fs.constants.W_OK);
        canSwap = true;
      } catch {
        canSwap = false;
      }
    }
    if (!canSwap || !appBundle) return false;
    const scriptPath = path.join(os.tmpdir(), `lsm-apply-update-${Date.now()}.sh`);
    fs.writeFileSync(scriptPath, buildMacUpdateScript(opts), { mode: 0o700 });
    spawn("/bin/sh", [scriptPath], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        LSM_PID: String(process.pid),
        LSM_DMG: filePath,
        LSM_APP: appBundle,
        LSM_SCRIPT: scriptPath,
      },
    }).unref();
    return true;
  }
  if (process.platform === "win32" && platform !== "desktop_win_portable") {
    spawn(filePath, opts.relaunch ? [] : ["/S"], { detached: true, stdio: "ignore" }).unref();
    return true;
  }
  return false;
}
