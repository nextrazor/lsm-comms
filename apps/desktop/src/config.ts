import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  isGlobalHotkeyValid,
  normalizeMicHotkey,
  normalizeServerUrl as sharedNormalizeServerUrl,
} from "@lsm/shared/client";
import { app } from "electron";

declare const __DEFAULT_SERVER_URL__: string | undefined;

const FALLBACK_SERVER_URL = "https://comms.countryclub.dev";

function resolveDefaultServerUrl(): string {
  if (typeof __DEFAULT_SERVER_URL__ !== "string") return FALLBACK_SERVER_URL;
  const trimmed = __DEFAULT_SERVER_URL__.trim();
  if (!trimmed) return FALLBACK_SERVER_URL;
  try {
    return sharedNormalizeServerUrl(trimmed);
  } catch {
    return FALLBACK_SERVER_URL;
  }
}

export const DEFAULT_SERVER_URL = resolveDefaultServerUrl();
export const VALID_SCREEN_PRESETS = new Set([
  "active",
  "universal",
  "clean_text",
  "cinema_fhd",
  "retina_qhd",
  "slides_4k",
  "data_saver",
  "custom",
]);
export const ALLOWED_PERMISSIONS = new Set([
  "media",
  "display-capture",
  "notifications",
  "audioCapture",
  "speaker-selection",
  "speech-recognition",
  "screen-wake-lock",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "pointerLock",
]);
export interface WindowBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
}
interface DisplayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface DisplayLike {
  id?: number;
  bounds: DisplayRect;
  workArea?: DisplayRect;
}
export type DesktopTheme = "dark" | "light";
export interface DesktopNotificationSettings {
  deviceId: string;
  notifyCalls: boolean;
  notifyMessages: boolean;
  notifyMail: boolean;
  notifyMeetings: boolean;
  privacyHideContent: boolean;
  focusOnIncomingCall: boolean;
  minimizeToTray: boolean;
  openAtLogin: boolean;
}
export interface DesktopConfig {
  serverUrl: string;
  minimizeToTray: boolean;
  windowBounds: WindowBounds;
  theme: DesktopTheme;
  globalMicHotkey: string | null;
  deviceId?: string;
  notifyCalls?: boolean;
  notifyMessages?: boolean;
  notifyMail?: boolean;
  notifyMeetings?: boolean;
  privacyHideContent?: boolean;
  focusOnIncomingCall?: boolean;
  openAtLogin?: boolean;
}

export function resolveDesktopNotificationSettings(
  cfg: DesktopConfig | null | undefined,
): DesktopNotificationSettings {
  return {
    deviceId: typeof cfg?.deviceId === "string" && cfg.deviceId.trim() ? cfg.deviceId : "desktop",
    notifyCalls: cfg?.notifyCalls !== false,
    notifyMessages: cfg?.notifyMessages !== false,
    notifyMail: cfg?.notifyMail !== false,
    notifyMeetings: cfg?.notifyMeetings !== false,
    privacyHideContent: cfg?.privacyHideContent === true,
    focusOnIncomingCall: cfg?.focusOnIncomingCall !== false,
    minimizeToTray: cfg?.minimizeToTray !== false,
    openAtLogin: cfg?.openAtLogin === true,
  };
}

const DEFAULT_BOUNDS = { width: 1280, height: 820 };
export const normalizeDesktopTheme = (value: unknown): DesktopTheme =>
  value === "light" ? "light" : "dark";

export function normalizeServerUrl(raw: string): string {
  return sharedNormalizeServerUrl(raw);
}

const tryNormalizeUrl = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  try {
    return normalizeServerUrl(v);
  } catch {
    return null;
  }
};

export const getConfigPath = (): string => path.join(app.getPath("userData"), "config.json");

export function loadConfig(): DesktopConfig {
  let stored: Partial<DesktopConfig> = {};
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) stored = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<DesktopConfig>;
  } catch {
    stored = {};
  }
  const b = stored.windowBounds;
  return {
    serverUrl:
      tryNormalizeUrl(process.env.LSM_DESKTOP_SERVER_URL) ??
      tryNormalizeUrl(stored.serverUrl) ??
      DEFAULT_SERVER_URL,
    minimizeToTray: typeof stored.minimizeToTray === "boolean" ? stored.minimizeToTray : true,
    windowBounds: {
      width: typeof b?.width === "number" && b.width >= 640 ? b.width : DEFAULT_BOUNDS.width,
      height: typeof b?.height === "number" && b.height >= 480 ? b.height : DEFAULT_BOUNDS.height,
      ...(typeof b?.x === "number" ? { x: b.x } : {}),
      ...(typeof b?.y === "number" ? { y: b.y } : {}),
    },
    theme: normalizeDesktopTheme(stored.theme),
    globalMicHotkey:
      typeof stored.globalMicHotkey === "string" && isGlobalHotkeyValid(stored.globalMicHotkey)
        ? normalizeMicHotkey(stored.globalMicHotkey)
        : null,
    deviceId:
      typeof stored.deviceId === "string" && stored.deviceId.trim().length >= 8
        ? stored.deviceId.trim()
        : randomUUID(),
    notifyCalls: typeof stored.notifyCalls === "boolean" ? stored.notifyCalls : true,
    notifyMessages: typeof stored.notifyMessages === "boolean" ? stored.notifyMessages : true,
    notifyMail: typeof stored.notifyMail === "boolean" ? stored.notifyMail : true,
    notifyMeetings: typeof stored.notifyMeetings === "boolean" ? stored.notifyMeetings : true,
    privacyHideContent:
      typeof stored.privacyHideContent === "boolean" ? stored.privacyHideContent : false,
    focusOnIncomingCall:
      typeof stored.focusOnIncomingCall === "boolean" ? stored.focusOnIncomingCall : true,
    openAtLogin: typeof stored.openAtLogin === "boolean" ? stored.openAtLogin : false,
  };
}

function centerBoundsOnArea(area: DisplayRect, targetW: number, targetH: number): WindowBounds {
  const width = area.width > 0 ? Math.min(targetW, Math.round(area.width)) : targetW;
  const height = area.height > 0 ? Math.min(targetH, Math.round(area.height)) : targetH;
  return {
    width,
    height,
    x: Math.round(area.x + Math.max(0, (area.width - width) / 2)),
    y: Math.round(area.y + Math.max(0, (area.height - height) / 2)),
  };
}

/** Ensure saved window bounds intersect at least one connected display; fall back to centered defaults on primary. */
export function validateBoundsForDisplays(
  bounds: WindowBounds,
  displays: readonly DisplayLike[],
  primaryDisplay?: DisplayLike,
): WindowBounds {
  const width =
    typeof bounds.width === "number" && Number.isFinite(bounds.width) && bounds.width >= 640
      ? Math.round(bounds.width)
      : DEFAULT_BOUNDS.width;
  const height =
    typeof bounds.height === "number" && Number.isFinite(bounds.height) && bounds.height >= 480
      ? Math.round(bounds.height)
      : DEFAULT_BOUNDS.height;
  if (displays.length === 0) return { width, height };

  const fallbackDisplay = primaryDisplay ?? displays[0];
  if (!fallbackDisplay) return { width, height };

  const primaryArea = fallbackDisplay.workArea ?? fallbackDisplay.bounds;
  if (
    typeof bounds.x !== "number" ||
    !Number.isFinite(bounds.x) ||
    typeof bounds.y !== "number" ||
    !Number.isFinite(bounds.y)
  ) {
    return centerBoundsOnArea(primaryArea, width, height);
  }
  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  const minW = Math.min(80, width);
  const minH = Math.min(40, height);
  for (const d of displays) {
    const a = d.workArea ?? d.bounds;
    const ow = Math.max(0, Math.min(x + width, a.x + a.width) - Math.max(x, a.x));
    const oh = Math.max(0, Math.min(y + height, a.y + a.height) - Math.max(y, a.y));
    // Require title-bar reachability (allow small negative frame border offsets like -8 on Windows)
    if (ow >= minW && oh >= minH && y >= a.y - 32) {
      return {
        width: width > a.width + 32 ? Math.max(640, Math.round(a.width)) : width,
        height: height > a.height + 32 ? Math.max(480, Math.round(a.height)) : height,
        x,
        y,
      };
    }
  }
  return centerBoundsOnArea(primaryArea, DEFAULT_BOUNDS.width, DEFAULT_BOUNDS.height);
}

/** Persist desktop config atomically via temp file + rename. */
export function saveConfig(next: DesktopConfig): void {
  const configPath = getConfigPath();
  const tmpPath = `${configPath}.tmp`;
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
  try {
    fs.renameSync(tmpPath, configPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* ignore */
    }
    throw err;
  }
}
