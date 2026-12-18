import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  app,
  type DesktopCapturerSource,
  desktopCapturer,
  Notification,
  nativeImage,
  shell,
  systemPreferences,
} from "electron";
import type { DesktopConfig } from "./config";

const execFileAsync = promisify(execFile);

export const MAC_APP_BUNDLE_ID = "dev.countryclub.lsmcomms.desktop";
const MAC_SCREEN_DENIED_MESSAGE =
  "macOS отклонила доступ к записи экрана. Если после обновления переключатель LSM.Comms уже включён, сбросьте доступ, включите его заново в Системных настройках и перезапустите приложение.";

export type DesktopMediaAccessStatus =
  | "granted"
  | "denied"
  | "restricted"
  | "not-determined"
  | "unknown";

export interface DesktopOsPermissionsStatus {
  platform: string;
  notificationsSupported: boolean;
  microphone: DesktopMediaAccessStatus;
  camera: DesktopMediaAccessStatus;
  screen: DesktopMediaAccessStatus;
  openAtLogin: boolean;
  minimizeToTray: boolean;
}

export interface ScreenSourcesFetchResult {
  sources: DesktopCapturerSource[];
  permissionError: string | null;
  screenPermissionStatus: DesktopMediaAccessStatus;
}

export interface ResetScreenPermissionResult {
  ok: boolean;
  resetServices: string[];
  status: DesktopMediaAccessStatus;
  openedSettings: boolean;
  requiresRestart: boolean;
  error?: string;
}

function readMediaStatus(kind: "microphone" | "camera" | "screen"): DesktopMediaAccessStatus {
  if (process.platform !== "darwin") return "granted";
  try {
    const raw = systemPreferences?.getMediaAccessStatus?.(kind);
    if (raw === "granted" || raw === "denied" || raw === "restricted" || raw === "not-determined") {
      return raw;
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

export function getOsPermissionStatus(cfg: DesktopConfig): DesktopOsPermissionsStatus {
  let openAtLogin = cfg.openAtLogin === true;
  try {
    if (typeof app.getLoginItemSettings === "function") {
      openAtLogin = Boolean(app.getLoginItemSettings().openAtLogin);
    }
  } catch {
    /* ignore in mocked/test environments */
  }
  return {
    platform: process.platform,
    notificationsSupported:
      typeof Notification?.isSupported === "function" ? Notification.isSupported() : false,
    microphone: readMediaStatus("microphone"),
    camera: readMediaStatus("camera"),
    screen: readMediaStatus("screen"),
    openAtLogin,
    minimizeToTray: cfg.minimizeToTray !== false,
  };
}

export async function requestOsMediaAccess(
  kind: "microphone" | "camera",
): Promise<{ granted: boolean; status: DesktopMediaAccessStatus }> {
  if (process.platform !== "darwin" || typeof systemPreferences?.askForMediaAccess !== "function") {
    return { granted: true, status: "granted" };
  }
  try {
    const granted = await systemPreferences.askForMediaAccess(kind);
    return { granted, status: readMediaStatus(kind) };
  } catch {
    return { granted: false, status: readMediaStatus(kind) };
  }
}

export async function openOsSettings(
  section: "notifications" | "microphone" | "camera" | "screen",
): Promise<boolean> {
  const macUrls: Record<typeof section, string> = {
    notifications: "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
    microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
    camera: "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
    screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  };
  const winUrls: Record<typeof section, string> = {
    notifications: "ms-settings:notifications",
    microphone: "ms-settings:privacy-microphone",
    camera: "ms-settings:privacy-webcam",
    screen: "ms-settings:privacy",
  };
  const target =
    process.platform === "darwin"
      ? macUrls[section]
      : process.platform === "win32"
        ? winUrls[section]
        : null;
  if (!target) return false;
  try {
    await shell.openExternal(target);
    return true;
  } catch {
    return false;
  }
}

export async function fetchDesktopScreenSources(deps?: {
  platform?: string;
  getMediaAccessStatus?: (kind: "microphone" | "camera" | "screen") => DesktopMediaAccessStatus;
  getSources?: typeof desktopCapturer.getSources;
}): Promise<ScreenSourcesFetchResult> {
  const platform = deps?.platform ?? process.platform;
  const readScreen = (): DesktopMediaAccessStatus =>
    platform !== "darwin"
      ? "granted"
      : deps?.getMediaAccessStatus
        ? deps.getMediaAccessStatus("screen")
        : readMediaStatus("screen");
  const getSources = deps?.getSources ?? ((opts) => desktopCapturer.getSources(opts));
  const thumbnailSize = { width: 256, height: 144 };

  try {
    const sources = await getSources({
      types: ["screen", "window"],
      thumbnailSize,
      fetchWindowIcons: true,
    });
    const screenPermissionStatus = readScreen();
    if (
      platform === "darwin" &&
      (screenPermissionStatus === "denied" || screenPermissionStatus === "restricted")
    ) {
      return {
        sources: [],
        permissionError: MAC_SCREEN_DENIED_MESSAGE,
        screenPermissionStatus,
      };
    }
    return { sources, permissionError: null, screenPermissionStatus };
  } catch (err) {
    try {
      const sources = await getSources({ types: ["screen"], thumbnailSize });
      const screenPermissionStatus = readScreen();
      if (
        platform === "darwin" &&
        (screenPermissionStatus === "denied" || screenPermissionStatus === "restricted")
      ) {
        return {
          sources: [],
          permissionError: MAC_SCREEN_DENIED_MESSAGE,
          screenPermissionStatus,
        };
      }
      return { sources, permissionError: null, screenPermissionStatus };
    } catch (screenErr) {
      const screenPermissionStatus = readScreen();
      const e = screenErr instanceof Error ? screenErr : err instanceof Error ? err : null;
      const permissionError =
        platform === "darwin" &&
        (screenPermissionStatus === "denied" || screenPermissionStatus === "restricted")
          ? MAC_SCREEN_DENIED_MESSAGE
          : e
            ? e.message
            : "Не удалось получить список экранов";
      return { sources: [], permissionError, screenPermissionStatus };
    }
  }
}

export async function resetOsScreenPermission(deps?: {
  platform?: string;
  bundleId?: string;
  execCmd?: (file: string, args: string[]) => Promise<unknown>;
  getMediaAccessStatus?: (kind: "microphone" | "camera" | "screen") => DesktopMediaAccessStatus;
  probeSources?: () => Promise<unknown>;
  openSettings?: () => Promise<boolean>;
}): Promise<ResetScreenPermissionResult> {
  const platform = deps?.platform ?? process.platform;
  if (platform !== "darwin") {
    return {
      ok: true,
      resetServices: [],
      status: "granted",
      openedSettings: false,
      requiresRestart: false,
    };
  }
  const bundleId = deps?.bundleId || MAC_APP_BUNDLE_ID;
  const runCmd = deps?.execCmd ?? ((file, args) => execFileAsync(file, args));
  const readScreen = (): DesktopMediaAccessStatus =>
    deps?.getMediaAccessStatus ? deps.getMediaAccessStatus("screen") : readMediaStatus("screen");
  const resetServices: string[] = [];
  let screenResetError: string | undefined;

  try {
    await runCmd("tccutil", ["reset", "ScreenCapture", bundleId]);
    resetServices.push("ScreenCapture");
  } catch (err) {
    screenResetError = err instanceof Error ? err.message : "Не удалось сбросить ScreenCapture";
  }

  try {
    await runCmd("tccutil", ["reset", "AudioCapture", bundleId]);
    resetServices.push("AudioCapture");
  } catch {
    /* AudioCapture may not exist on older macOS versions */
  }

  try {
    if (deps?.probeSources) {
      await deps.probeSources();
    } else {
      await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 1, height: 1 },
      });
    }
  } catch {
    /* probing triggers macOS Screen Recording registration for the current binary */
  }

  const openedSettings = deps?.openSettings
    ? await deps.openSettings()
    : await openOsSettings("screen");
  const status = readScreen();
  const ok = resetServices.includes("ScreenCapture") || status === "granted";
  return {
    ok,
    resetServices,
    status,
    openedSettings,
    requiresRestart: status !== "granted",
    ...(screenResetError && !ok ? { error: screenResetError } : {}),
  };
}

export async function ensureWindowsPortableAumid(
  appUserModelId: string,
  iconPath: string | null,
): Promise<void> {
  if (process.platform !== "win32") return;
  const regKey = `HKCU\\Software\\Classes\\AppUserModelId\\${appUserModelId}`;
  try {
    await execFileAsync("reg.exe", [
      "add",
      regKey,
      "/v",
      "DisplayName",
      "/t",
      "REG_SZ",
      "/d",
      "LSM.Comms",
      "/f",
    ]);
    if (iconPath) {
      await execFileAsync("reg.exe", [
        "add",
        regKey,
        "/v",
        "IconUri",
        "/t",
        "REG_SZ",
        "/d",
        iconPath,
        "/f",
      ]);
    }
  } catch {
    /* non-fatal on restricted Windows profiles */
  }
}

export function createWindowsBadgeImage(count: number): Electron.NativeImage | null {
  if (count <= 0 || typeof nativeImage?.createFromBitmap !== "function") return null;
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  const cx = 7.5;
  const cy = 7.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > 7.4) continue;
      const idx = (y * size + x) * 4;
      const isBorder = dist > 6.1;
      const isCenterDot = count >= 10 && dist < 2.2;
      // BGRA format for Electron nativeImage.createFromBitmap on Windows
      if (isBorder || isCenterDot) {
        buf[idx] = 255;
        buf[idx + 1] = 255;
        buf[idx + 2] = 255;
        buf[idx + 3] = 255;
      } else {
        buf[idx] = 72; // B
        buf[idx + 1] = 29; // G
        buf[idx + 2] = 225; // R (#e11d48)
        buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}
