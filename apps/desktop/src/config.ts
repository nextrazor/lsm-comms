import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

export const DEFAULT_SERVER_URL = "https://comms.countryclub.dev";
export interface WindowBounds { width: number; height: number; x?: number; y?: number; }
export interface DisplayRect { x: number; y: number; width: number; height: number; }
export interface DisplayLike { id?: number; bounds: DisplayRect; workArea?: DisplayRect; }
export type DesktopTheme = "dark" | "light";
export interface DesktopConfig { serverUrl: string; minimizeToTray: boolean; windowBounds: WindowBounds; theme: DesktopTheme; }

const DEFAULT_BOUNDS = { width: 1280, height: 820 };
export const normalizeDesktopTheme = (value: unknown): DesktopTheme => (value === "light" ? "light" : "dark");

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("URL сервера не может быть пустым");
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try { parsed = new URL(withScheme); } catch { throw new Error("Некорректный формат URL (ожидается https://...)"); }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Поддерживаются только протоколы http:// и https://");
  }
  return parsed.origin;
}

const tryNormalizeUrl = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  try { return normalizeServerUrl(v); } catch { return null; }
};

export const getConfigPath = (): string => path.join(app.getPath("userData"), "config.json");

export function loadConfig(): DesktopConfig {
  let stored: Partial<DesktopConfig> = {};
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) stored = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<DesktopConfig>;
  } catch { stored = {}; }
  const b = stored.windowBounds;
  return {
    serverUrl: tryNormalizeUrl(process.env.LSM_DESKTOP_SERVER_URL) ?? tryNormalizeUrl(stored.serverUrl) ?? DEFAULT_SERVER_URL,
    minimizeToTray: typeof stored.minimizeToTray === "boolean" ? stored.minimizeToTray : true,
    windowBounds: {
      width: typeof b?.width === "number" && b.width >= 640 ? b.width : DEFAULT_BOUNDS.width,
      height: typeof b?.height === "number" && b.height >= 480 ? b.height : DEFAULT_BOUNDS.height,
      ...(typeof b?.x === "number" ? { x: b.x } : {}),
      ...(typeof b?.y === "number" ? { y: b.y } : {}),
    },
    theme: normalizeDesktopTheme(stored.theme),
  };
}

function centerBoundsOnArea(area: DisplayRect, targetW: number, targetH: number): WindowBounds {
  const width = area.width > 0 ? Math.min(targetW, Math.round(area.width)) : targetW;
  const height = area.height > 0 ? Math.min(targetH, Math.round(area.height)) : targetH;
  return { width, height, x: Math.round(area.x + Math.max(0, (area.width - width) / 2)), y: Math.round(area.y + Math.max(0, (area.height - height) / 2)) };
}

/** Ensure saved window bounds intersect at least one connected display; fall back to centered defaults on primary. */
export function validateBoundsForDisplays(bounds: WindowBounds, displays: readonly DisplayLike[], primaryDisplay?: DisplayLike): WindowBounds {
  const width = typeof bounds.width === "number" && Number.isFinite(bounds.width) && bounds.width >= 640 ? Math.round(bounds.width) : DEFAULT_BOUNDS.width;
  const height = typeof bounds.height === "number" && Number.isFinite(bounds.height) && bounds.height >= 480 ? Math.round(bounds.height) : DEFAULT_BOUNDS.height;
  if (displays.length === 0) return { width, height };

  const primaryArea = (primaryDisplay ?? displays[0]).workArea ?? (primaryDisplay ?? displays[0]).bounds;
  if (typeof bounds.x !== "number" || !Number.isFinite(bounds.x) || typeof bounds.y !== "number" || !Number.isFinite(bounds.y)) {
    return centerBoundsOnArea(primaryArea, width, height);
  }
  const x = Math.round(bounds.x), y = Math.round(bounds.y);
  const minW = Math.min(80, width), minH = Math.min(40, height);
  for (const d of displays) {
    const a = d.workArea ?? d.bounds;
    const ow = Math.max(0, Math.min(x + width, a.x + a.width) - Math.max(x, a.x));
    const oh = Math.max(0, Math.min(y + height, a.y + a.height) - Math.max(y, a.y));
    // Require title-bar reachability (allow small negative frame border offsets like -8 on Windows)
    if (ow >= minW && oh >= minH && y >= a.y - 32) {
      return {
        width: width > a.width + 32 ? Math.max(640, Math.round(a.width)) : width,
        height: height > a.height + 32 ? Math.max(480, Math.round(a.height)) : height,
        x, y,
      };
    }
  }
  return centerBoundsOnArea(primaryArea, DEFAULT_BOUNDS.width, DEFAULT_BOUNDS.height);
}

/** Persist desktop config atomically via temp file + rename. */
export function saveConfig(next: DesktopConfig): void {
  const configPath = getConfigPath(), tmpPath = `${configPath}.tmp`;
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
  try {
    fs.renameSync(tmpPath, configPath);
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}
