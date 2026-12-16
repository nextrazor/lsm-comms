import {
  CLIENT_RELEASE_PLATFORMS,
  type ClientReleaseDTO,
  type ClientReleasePlatform,
} from "@lsm/shared/client";
import type { DesktopUpdaterReleaseSnapshot, DesktopUpdaterStateSnapshot } from "./desktopBridge";

export type VisitorOs = "macos" | "windows" | "android" | "ios" | "linux" | "unknown";

export interface VisitorEnvironment {
  os: VisitorOs;
  archHint: "arm64" | "x64" | "unknown";
}

interface NavigatorWithUaData {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: {
    platform?: string;
    architecture?: string;
  };
}

const VALID_UPDATER_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "idle",
  "checking",
  "up-to-date",
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
  "error",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function detectArchHint(
  ua: string,
  navPlatform: string,
  uaDataArch: string,
  ignoreLegacyMacIntel: boolean,
): "arm64" | "x64" | "unknown" {
  if (/arm64|aarch64|\barm\b/i.test(uaDataArch)) return "arm64";
  if (/x86_64|x64|amd64|\bx86\b/i.test(uaDataArch)) return "x64";

  if (/arm64|aarch64|apple\s*silicon/i.test(ua) || /arm64|aarch64/i.test(navPlatform)) {
    return "arm64";
  }

  if (ignoreLegacyMacIntel) {
    return "unknown";
  }

  if (/x86_64|x64|amd64|win64|wow64/i.test(ua) || /x86_64|win64|amd64/i.test(navPlatform)) {
    return "x64";
  }
  return "unknown";
}

/**
 * Detects visitor OS and CPU architecture hint safely in both browser and Node environments.
 */
export function detectVisitorEnvironment(
  ua?: string,
  navPlatform?: string,
  uaDataPlatform?: string,
  uaDataArch?: string,
): VisitorEnvironment {
  const nav: NavigatorWithUaData | undefined =
    typeof navigator !== "undefined" ? (navigator as NavigatorWithUaData) : undefined;
  const resolvedUa = ua ?? nav?.userAgent ?? "";
  const resolvedPlatform = navPlatform ?? nav?.platform ?? "";
  const resolvedUaDataPlatform = uaDataPlatform ?? nav?.userAgentData?.platform ?? "";
  const resolvedUaDataArch = uaDataArch ?? nav?.userAgentData?.architecture ?? "";
  const liveTouchPoints =
    ua === undefined && navPlatform === undefined ? (nav?.maxTouchPoints ?? 0) : 0;

  if (
    /android/i.test(resolvedUa) ||
    /android/i.test(resolvedPlatform) ||
    /android/i.test(resolvedUaDataPlatform)
  ) {
    return {
      os: "android",
      archHint: detectArchHint(resolvedUa, resolvedPlatform, resolvedUaDataArch, false),
    };
  }

  const isIpadTouchMac =
    (/mac/i.test(resolvedPlatform) || /macintosh/i.test(resolvedUa)) &&
    (liveTouchPoints > 1 || /\bmobile\b/i.test(resolvedUa));

  if (
    /iphone|ipad|ipod/i.test(resolvedUa) ||
    /iphone|ipad|ipod|^ios$/i.test(resolvedPlatform) ||
    /^ios$/i.test(resolvedUaDataPlatform) ||
    isIpadTouchMac
  ) {
    return { os: "ios", archHint: "arm64" };
  }

  if (
    /windows|win32|win64|wow64/i.test(resolvedUa) ||
    /\bwin/i.test(resolvedPlatform) ||
    /windows/i.test(resolvedUaDataPlatform)
  ) {
    return {
      os: "windows",
      archHint: detectArchHint(resolvedUa, resolvedPlatform, resolvedUaDataArch, false),
    };
  }

  if (
    /macintosh|mac\s*os\s*x|darwin/i.test(resolvedUa) ||
    /\bmac/i.test(resolvedPlatform) ||
    /macos/i.test(resolvedUaDataPlatform)
  ) {
    return {
      os: "macos",
      archHint: detectArchHint(resolvedUa, resolvedPlatform, resolvedUaDataArch, true),
    };
  }

  if (
    /linux|x11/i.test(resolvedUa) ||
    /linux/i.test(resolvedPlatform) ||
    /linux/i.test(resolvedUaDataPlatform)
  ) {
    return {
      os: "linux",
      archHint: detectArchHint(resolvedUa, resolvedPlatform, resolvedUaDataArch, false),
    };
  }

  return { os: "unknown", archHint: "unknown" };
}

export const CLIENT_PLATFORM_INFO: Record<
  ClientReleasePlatform,
  {
    label: string;
    shortLabel: string;
    group: "desktop" | "mobile";
    badge: string;
    hint: string;
    autoBuiltByWorker: boolean;
  }
> = {
  desktop_mac_arm64: {
    label: "macOS (Apple Silicon)",
    shortLabel: "macOS M1–M4",
    group: "desktop",
    badge: "arm64 · .dmg",
    hint: "Для Mac с процессорами Apple M1, M2, M3, M4",
    autoBuiltByWorker: false,
  },
  desktop_mac_x64: {
    label: "macOS (Intel)",
    shortLabel: "macOS Intel",
    group: "desktop",
    badge: "x64 · .dmg",
    hint: "Для Mac с процессорами Intel",
    autoBuiltByWorker: false,
  },
  desktop_win_x64: {
    label: "Windows (Установщик)",
    shortLabel: "Windows Setup",
    group: "desktop",
    badge: "x64 · .exe",
    hint: "Стандартная установка с ярлыками и автообновлением",
    autoBuiltByWorker: true,
  },
  desktop_win_portable: {
    label: "Windows (Portable)",
    shortLabel: "Windows Portable",
    group: "desktop",
    badge: "x64 · portable",
    hint: "Запуск без установки с флешки или из любой папки",
    autoBuiltByWorker: true,
  },
  android_arm64: {
    label: "Android (arm64-v8a)",
    shortLabel: "Android arm64",
    group: "mobile",
    badge: "arm64 · .apk",
    hint: "Рекомендуется для современных Android-смартфонов",
    autoBuiltByWorker: false,
  },
  android_universal: {
    label: "Android (Universal)",
    shortLabel: "Android Universal",
    group: "mobile",
    badge: "universal · .apk",
    hint: "Совместимая сборка для всех архитектур Android",
    autoBuiltByWorker: false,
  },
};

export const CLIENT_PLATFORMS_ORDERED: ClientReleasePlatform[] = [
  "desktop_mac_arm64",
  "desktop_mac_x64",
  "desktop_win_x64",
  "desktop_win_portable",
  "android_arm64",
  "android_universal",
];

/**
 * Picks primary and secondary recommended releases for the detected visitor environment.
 */
export function pickRecommendedReleases(
  releases: ClientReleaseDTO[],
  env: VisitorEnvironment,
): {
  primary: ClientReleaseDTO | null;
  secondary: ClientReleaseDTO | null;
  expectedPrimaryPlatform: ClientReleasePlatform | null;
} {
  const byPlatform = new Map<ClientReleasePlatform, ClientReleaseDTO>();
  for (const rel of releases) {
    if (rel.isActive && !byPlatform.has(rel.platform)) {
      byPlatform.set(rel.platform, rel);
    }
  }

  if (env.os === "macos") {
    const primaryPlatform: ClientReleasePlatform =
      env.archHint === "x64" ? "desktop_mac_x64" : "desktop_mac_arm64";
    const secondaryPlatform: ClientReleasePlatform =
      env.archHint === "x64" ? "desktop_mac_arm64" : "desktop_mac_x64";
    return {
      primary: byPlatform.get(primaryPlatform) ?? null,
      secondary: byPlatform.get(secondaryPlatform) ?? null,
      expectedPrimaryPlatform: primaryPlatform,
    };
  }

  if (env.os === "windows") {
    return {
      primary: byPlatform.get("desktop_win_x64") ?? null,
      secondary: byPlatform.get("desktop_win_portable") ?? null,
      expectedPrimaryPlatform: "desktop_win_x64",
    };
  }

  if (env.os === "android") {
    const arm64 = byPlatform.get("android_arm64") ?? null;
    const universal = byPlatform.get("android_universal") ?? null;
    if (arm64) {
      return {
        primary: arm64,
        secondary: universal,
        expectedPrimaryPlatform: "android_arm64",
      };
    }
    return {
      primary: universal,
      secondary: null,
      expectedPrimaryPlatform: "android_arm64",
    };
  }

  return {
    primary: null,
    secondary: null,
    expectedPrimaryPlatform: null,
  };
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 МБ";
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} МБ`;
}

export function isDesktopReleasePlatform(platform: ClientReleasePlatform): boolean {
  return CLIENT_PLATFORM_INFO[platform].group === "desktop";
}

function parseReleaseSnapshot(raw: unknown): DesktopUpdaterReleaseSnapshot | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.id !== "string" ||
    typeof raw.platform !== "string" ||
    typeof raw.channel !== "string" ||
    typeof raw.version !== "string" ||
    typeof raw.versionCode !== "number" ||
    !Number.isFinite(raw.versionCode) ||
    (raw.minSupportedVersion !== null && typeof raw.minSupportedVersion !== "string") ||
    typeof raw.mandatory !== "boolean" ||
    typeof raw.releaseNotes !== "string" ||
    typeof raw.fileName !== "string" ||
    typeof raw.sizeBytes !== "number" ||
    !Number.isFinite(raw.sizeBytes) ||
    typeof raw.sha256 !== "string" ||
    typeof raw.downloadUrl !== "string" ||
    typeof raw.createdAt !== "string"
  ) {
    return null;
  }

  return {
    id: raw.id,
    platform: raw.platform,
    channel: raw.channel,
    version: raw.version,
    versionCode: raw.versionCode,
    minSupportedVersion: raw.minSupportedVersion,
    mandatory: raw.mandatory,
    releaseNotes: raw.releaseNotes,
    fileName: raw.fileName,
    sizeBytes: raw.sizeBytes,
    sha256: raw.sha256,
    downloadUrl: raw.downloadUrl,
    createdAt: raw.createdAt,
  };
}

/**
 * Validates and normalizes an untrusted Desktop updater state payload received over the IPC bridge.
 */
export function parseDesktopUpdaterState(raw: unknown): DesktopUpdaterStateSnapshot | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.status !== "string" ||
    !VALID_UPDATER_STATUSES.has(raw.status as DesktopUpdaterStateSnapshot["status"])
  ) {
    return null;
  }
  if (
    typeof raw.currentVersion !== "string" ||
    typeof raw.mandatory !== "boolean" ||
    typeof raw.percent !== "number" ||
    !Number.isFinite(raw.percent)
  ) {
    return null;
  }

  let release: DesktopUpdaterReleaseSnapshot | null = null;
  if (raw.release !== null && raw.release !== undefined) {
    release = parseReleaseSnapshot(raw.release);
    if (!release) return null;
  }

  return {
    status: raw.status as DesktopUpdaterStateSnapshot["status"],
    ...(typeof raw.platform === "string" ? { platform: raw.platform } : {}),
    currentVersion: raw.currentVersion,
    ...(typeof raw.currentBuild === "number" && Number.isFinite(raw.currentBuild)
      ? { currentBuild: raw.currentBuild }
      : {}),
    ...(typeof raw.serverUrl === "string" ? { serverUrl: raw.serverUrl } : {}),
    release,
    mandatory: raw.mandatory,
    ...(typeof raw.downloadedBytes === "number" && Number.isFinite(raw.downloadedBytes)
      ? { downloadedBytes: raw.downloadedBytes }
      : {}),
    ...(typeof raw.totalBytes === "number" && Number.isFinite(raw.totalBytes)
      ? { totalBytes: raw.totalBytes }
      : {}),
    percent: raw.percent,
    ...(typeof raw.sha256Verified === "boolean" ? { sha256Verified: raw.sha256Verified } : {}),
    ...(typeof raw.deferredInstall === "boolean" ? { deferredInstall: raw.deferredInstall } : {}),
    errorMessage: typeof raw.errorMessage === "string" ? raw.errorMessage : null,
    ...(raw.lastCheckedAt === null || typeof raw.lastCheckedAt === "string"
      ? { lastCheckedAt: raw.lastCheckedAt }
      : {}),
  };
}

export function mapDesktopBridgePlatform(bridgePlatform: string): ClientReleasePlatform | null {
  if (bridgePlatform === "darwin") return "desktop_mac_arm64";
  if (bridgePlatform === "win32") return "desktop_win_x64";
  if ((CLIENT_RELEASE_PLATFORMS as readonly string[]).includes(bridgePlatform)) {
    return bridgePlatform as ClientReleasePlatform;
  }
  return null;
}

export const MAC_UNLOCK_COMMAND =
  "xattr -cr /Applications/LSM.Comms.app && open /Applications/LSM.Comms.app";

function quoteShellSingle(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Builds a single-line macOS Terminal command that downloads the DMG directly
 * (avoiding browser quarantine flags), verifies SHA-256, installs into `/Applications`,
 * and launches `LSM.Comms.app`.
 */
export function buildMacTerminalInstallCommand(
  origin: string,
  release: Pick<ClientReleaseDTO, "downloadUrl" | "sha256">,
): string {
  const fullUrl = new URL(release.downloadUrl, origin).toString();
  const sha = release.sha256.trim().toLowerCase();
  const verifyStep = /^[0-9a-f]{64}$/.test(sha)
    ? `printf '%s  %s\\n' ${quoteShellSingle(sha)} "$DIR/app.dmg" | shasum -a 256 -c - && `
    : "";
  return (
    `DIR=$(mktemp -d /tmp/lsm-comms.XXXXXX) && mkdir -p "$DIR/mnt" && ` +
    `(curl -fSL ${quoteShellSingle(fullUrl)} -o "$DIR/app.dmg" && ` +
    verifyStep +
    `hdiutil attach -nobrowse -readonly -mountpoint "$DIR/mnt" "$DIR/app.dmg" >/dev/null && ` +
    `rm -rf /Applications/LSM.Comms.app && ` +
    `ditto "$DIR/mnt/LSM.Comms.app" /Applications/LSM.Comms.app && ` +
    `xattr -cr /Applications/LSM.Comms.app && ` +
    `open /Applications/LSM.Comms.app); ` +
    `hdiutil detach "$DIR/mnt" -quiet 2>/dev/null || true; rm -rf "$DIR"`
  );
}

export type ReleaseDownloadResult = { ok: true } | { ok: false; status?: number; error: string };

export interface ReleaseDownloadDeps {
  fetchFn?: typeof fetch;
  navigate?: (url: string) => void;
  timeoutMs?: number;
}

/**
 * Verifies release availability via preflight HEAD before navigating the browser
 * so transient 5xx/404 responses surface an actionable UI error instead of failing silently.
 */
export async function startReleaseDownload(
  release: Pick<ClientReleaseDTO, "downloadUrl" | "fileName">,
  deps?: ReleaseDownloadDeps,
): Promise<ReleaseDownloadResult> {
  const url = release.downloadUrl.trim();
  if (!url) {
    return { ok: false, error: "Ссылка для скачивания недоступна" };
  }

  const fetchFn = deps?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const navigate = deps?.navigate ?? ((target) => window.location.assign(target));
  const timeoutMs = deps?.timeoutMs ?? 12_000;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(url, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      const error =
        res.status === 404
          ? "Файл сборки не найден на сервере (HTTP 404). Обновите список."
          : res.status >= 500
            ? `Сервер загрузки временно недоступен (HTTP ${res.status}). Попробуйте ещё раз.`
            : `Не удалось начать загрузку (HTTP ${res.status}).`;
      return { ok: false, status: res.status, error };
    }
    navigate(url);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "Не удалось связаться с сервером для скачивания. Проверьте сеть и попробуйте снова.",
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
