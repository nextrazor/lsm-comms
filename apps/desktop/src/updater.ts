import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { app, shell } from "electron";

type DesktopPlatformKey =
  | "desktop_mac_arm64"
  | "desktop_mac_x64"
  | "desktop_win_x64"
  | "desktop_win_portable";
export type DetectedDesktopPlatform = DesktopPlatformKey | "unsupported";
type UpdaterStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "verifying"
  | "downloaded"
  | "installing"
  | "error";

export interface UpdaterReleaseInfo {
  id: string;
  platform: DesktopPlatformKey | string;
  channel: string;
  version: string;
  versionCode: number;
  minSupportedVersion: string | null;
  mandatory: boolean;
  releaseNotes: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  createdAt: string;
}
export interface UpdaterState {
  status: UpdaterStatus;
  platform: DetectedDesktopPlatform;
  unsupportedPlatform: boolean;
  currentVersion: string;
  currentBuild: number;
  serverUrl: string;
  release: UpdaterReleaseInfo | null;
  mandatory: boolean;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  downloadedFilePath: string | null;
  sha256Verified: boolean;
  deferredInstall: boolean;
  errorMessage: string | null;
  lastCheckedAt: string | null;
}
export interface DesktopUpdaterDeps {
  appVersion: string;
  appBuild?: number;
  getServerUrl: () => string;
  isCallActive?: () => boolean;
  onStateChange: (state: UpdaterState) => void;
  onOpenUpdaterWindow: () => void;
  onNotifyAvailable: (release: UpdaterReleaseInfo, mandatory: boolean) => void;
  onBeforeQuitForInstall: () => void;
}

/** Detect the desktop release platform key for auto-updates. */
export function detectDesktopPlatform(): DetectedDesktopPlatform {
  if (process.platform === "darwin")
    return process.arch === "arm64"
      ? "desktop_mac_arm64"
      : process.arch === "x64"
        ? "desktop_mac_x64"
        : "unsupported";
  if (process.platform === "win32")
    return process.env.PORTABLE_EXECUTABLE_FILE ? "desktop_win_portable" : "desktop_win_x64";
  return "unsupported";
}

/** Compute and verify a file's SHA-256 hex digest. */
export async function verifyFileSha256(
  filePath: string,
  expectedSha256: string,
): Promise<{ ok: boolean; actualSha256: string }> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  const actualSha256 = hash.digest("hex").toLowerCase();
  return { ok: actualSha256 === expectedSha256.trim().toLowerCase(), actualSha256 };
}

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

const sanitizeFileName = (raw: string) =>
  path.basename(raw || "update.bin").replace(/[^a-zA-Z0-9._-]+/g, "_") || "update.bin";
const rmSafe = (p: string, recursive = false) =>
  fsp.rm(p, { recursive, force: true }).catch(() => {});
const abortReasonMsg = (signal: AbortSignal, err: unknown, fallback: string) =>
  (signal.aborted && signal.reason instanceof Error ? signal.reason.message : null) ||
  (err instanceof Error ? err.message : fallback);
const unsupportedPlatformMsg = () =>
  `Автообновления не поддерживаются для платформы ${process.platform} (${process.arch}).`;

export function createDesktopUpdater(deps: DesktopUpdaterDeps) {
  const platform = detectDesktopPlatform();
  const appBuild =
    typeof deps.appBuild === "number" && Number.isInteger(deps.appBuild) && deps.appBuild > 0
      ? deps.appBuild
      : 1;
  let state: UpdaterState = {
    status: "idle",
    platform,
    unsupportedPlatform: platform === "unsupported",
    currentVersion: deps.appVersion,
    currentBuild: appBuild,
    serverUrl: deps.getServerUrl(),
    release: null,
    mandatory: false,
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    downloadedFilePath: null,
    sha256Verified: false,
    deferredInstall: false,
    errorMessage: null,
    lastCheckedAt: null,
  };
  let activeCheckPromise: Promise<UpdaterState> | null = null;
  let activeCheckSilent = true;
  let activeCheckController: AbortController | null = null;
  let activeDownloadPromise: Promise<UpdaterState> | null = null;
  let activeDownloadController: AbortController | null = null;
  let activeDownloadStream: fs.WriteStream | null = null;
  let activeDownloadPartPath: string | null = null;
  let abortingForQuit = false;
  let pendingMandatoryWindow = false;

  const emit = (patch: Partial<UpdaterState>): UpdaterState => {
    state = {
      ...state,
      ...patch,
      currentVersion: deps.appVersion,
      currentBuild: appBuild,
      serverUrl: deps.getServerUrl(),
    };
    deps.onStateChange(state);
    return state;
  };
  const emitError = (errorMessage: string) =>
    emit({ status: "error", downloadedFilePath: null, sha256Verified: false, errorMessage });
  const getState = (): UpdaterState => ({
    ...state,
    currentVersion: deps.appVersion,
    currentBuild: appBuild,
    serverUrl: deps.getServerUrl(),
  });
  const getUpdatesDir = () => path.join(app.getPath("userData"), "updates");

  async function pruneStaleInstallers(keepFilePath?: string | null): Promise<void> {
    const dir = getUpdatesDir();
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!entries) return;
    const keep = keepFilePath ? path.resolve(keepFilePath) : null;
    const candidates: Array<{ p: string; mtimeMs: number }> = [];

    await Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.resolve(dir, entry.name);
        if (keep) return fullPath !== keep ? rmSafe(fullPath, true) : undefined;
        if (!entry.isFile() || entry.name.endsWith(".part")) return rmSafe(fullPath, true);
        const st = await fsp.stat(fullPath).catch(() => null);
        if (st) candidates.push({ p: fullPath, mtimeMs: st.mtimeMs });
        else await rmSafe(fullPath, true);
      }),
    );
    if (!keep && candidates.length > 1) {
      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      await Promise.all(candidates.slice(1).map((c) => rmSafe(c.p)));
    }
  }

  async function checkForUpdates(opts?: { silent?: boolean }): Promise<UpdaterState> {
    const requestedSilent = Boolean(opts?.silent);
    if (["downloading", "verifying", "installing"].includes(state.status)) return getState();
    if (platform === "unsupported") {
      return emit({
        status: requestedSilent ? "idle" : "error",
        release: null,
        mandatory: false,
        lastCheckedAt: new Date().toISOString(),
        errorMessage: requestedSilent ? null : unsupportedPlatformMsg(),
      });
    }
    if (activeCheckPromise) {
      if (!requestedSilent) activeCheckSilent = false;
      return activeCheckPromise;
    }

    activeCheckSilent = requestedSilent;
    const run = (async (): Promise<UpdaterState> => {
      emit({ status: "checking", errorMessage: null });
      if (!activeDownloadPromise) await pruneStaleInstallers(state.downloadedFilePath);

      const controller = new AbortController();
      activeCheckController = controller;
      const timer = setTimeout(
        () => controller.abort(new Error("Таймаут проверки обновлений")),
        10_000,
      );
      try {
        const url = new URL("/api/v1/updates/check", deps.getServerUrl().replace(/\/+$/, ""));
        url.searchParams.set("platform", platform);
        url.searchParams.set("version", deps.appVersion);
        url.searchParams.set("build", String(appBuild));
        url.searchParams.set("channel", "stable");

        const res = await fetch(url.toString(), { signal: controller.signal });
        const isSilent = activeCheckSilent;
        if (res.status === 404) {
          return emit({
            status: isSilent ? "idle" : "error",
            release: null,
            mandatory: false,
            lastCheckedAt: new Date().toISOString(),
            errorMessage: isSilent
              ? null
              : "Сервер пока не поддерживает автообновления (/api/v1/updates/check вернул 404).",
          });
        }
        if (!res.ok) throw new Error(`Сервер вернул HTTP ${res.status}`);
        const data = (await res.json()) as {
          updateAvailable?: boolean;
          mandatory?: boolean;
          latest?: UpdaterReleaseInfo | null;
        };
        const checkedAt = new Date().toISOString();
        if (!data.updateAvailable || !data.latest) {
          return emit({
            status: "up-to-date",
            release: data.latest ?? null,
            mandatory: false,
            downloadedBytes: 0,
            totalBytes: 0,
            percent: 0,
            downloadedFilePath: null,
            sha256Verified: false,
            errorMessage: null,
            lastCheckedAt: checkedAt,
          });
        }
        const cached = Boolean(
          state.downloadedFilePath &&
            state.release?.id === data.latest.id &&
            state.release?.version === data.latest.version &&
            state.release?.versionCode === data.latest.versionCode &&
            state.release?.sha256 === data.latest.sha256 &&
            state.sha256Verified &&
            fs.existsSync(state.downloadedFilePath),
        );
        const nextState = emit({
          status: cached ? "downloaded" : "available",
          release: data.latest,
          mandatory: Boolean(data.mandatory),
          totalBytes: data.latest.sizeBytes,
          downloadedBytes: cached ? data.latest.sizeBytes : 0,
          percent: cached ? 100 : 0,
          downloadedFilePath: cached ? state.downloadedFilePath : null,
          sha256Verified: cached,
          errorMessage: null,
          lastCheckedAt: checkedAt,
        });
        const inCall = Boolean(deps.isCallActive?.());
        if (data.mandatory && isSilent && inCall) {
          pendingMandatoryWindow = true;
          deps.onNotifyAvailable(data.latest, true);
        } else if (data.mandatory || !isSilent) {
          pendingMandatoryWindow = false;
          deps.onOpenUpdaterWindow();
        } else {
          deps.onNotifyAvailable(data.latest, Boolean(data.mandatory));
        }
        return nextState;
      } catch (err) {
        const isSilent = activeCheckSilent || abortingForQuit;
        return emit({
          status: isSilent ? "idle" : "error",
          lastCheckedAt: new Date().toISOString(),
          errorMessage: isSilent
            ? null
            : abortReasonMsg(controller.signal, err, "Ошибка проверки обновлений"),
        });
      } finally {
        clearTimeout(timer);
        if (activeCheckController === controller) activeCheckController = null;
      }
    })().finally(() => {
      if (activeCheckPromise === run) activeCheckPromise = null;
    });

    activeCheckPromise = run;
    return run;
  }

  async function downloadUpdate(): Promise<UpdaterState> {
    if (activeDownloadPromise) return activeDownloadPromise;
    if (platform === "unsupported") return emitError(unsupportedPlatformMsg());
    const release = state.release;
    if (!release) return emitError("Нет информации о доступном обновлении");

    const run = (async (): Promise<UpdaterState> => {
      const serverOrigin = new URL(deps.getServerUrl()).origin;
      const resolvedUrl = new URL(release.downloadUrl, serverOrigin);
      if (resolvedUrl.origin !== serverOrigin)
        return emitError(`Недопустимый источник скачивания: ${resolvedUrl.origin}`);

      const updatesDir = getUpdatesDir();
      await fsp.mkdir(updatesDir, { recursive: true });
      const finalPath = path.join(updatesDir, sanitizeFileName(release.fileName));
      const partPath = `${finalPath}.part`;

      emit({
        status: "downloading",
        downloadedBytes: 0,
        totalBytes: release.sizeBytes,
        percent: 0,
        downloadedFilePath: null,
        sha256Verified: false,
        errorMessage: null,
      });

      const controller = new AbortController();
      activeDownloadController = controller;
      activeDownloadPartPath = partPath;
      abortingForQuit = false;
      let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
      const resetTimer = () => {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(
          () => controller.abort(new Error("Таймаут загрузки обновления (нет данных более 45с)")),
          45_000,
        );
      };

      try {
        resetTimer();
        const res = await fetch(resolvedUrl.toString(), { signal: controller.signal });
        if (!res.ok || !res.body) throw new Error(`Ошибка загрузки обновления: HTTP ${res.status}`);
        if (res.url && new URL(res.url).origin !== serverOrigin)
          throw new Error(`Недопустимый редирект загрузки: ${new URL(res.url).origin}`);

        const hdrLen = Number(res.headers.get("content-length") || 0);
        const totalBytes = hdrLen > 0 ? hdrLen : release.sizeBytes;
        let downloadedBytes = 0;
        let lastEmitMs = 0;
        const hash = createHash("sha256");

        const tracker = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            resetTimer();
            if (chunk.length > 0) {
              hash.update(chunk);
              downloadedBytes += chunk.length;
              const now = Date.now();
              if (now - lastEmitMs >= 120) {
                lastEmitMs = now;
                emit({
                  downloadedBytes,
                  totalBytes,
                  percent:
                    totalBytes > 0
                      ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
                      : 0,
                });
              }
            }
            cb(null, chunk);
          },
        });

        const outStream = fs.createWriteStream(partPath);
        activeDownloadStream = outStream;
        try {
          await pipeline(Readable.fromWeb(res.body as WebReadableStream), tracker, outStream, {
            signal: controller.signal,
          });
        } finally {
          if (activeDownloadStream === outStream) activeDownloadStream = null;
        }

        emit({ status: "verifying", downloadedBytes, totalBytes, percent: 100 });
        if (hash.digest("hex").toLowerCase() !== release.sha256.trim().toLowerCase()) {
          await rmSafe(partPath);
          return emitError(
            "Ошибка проверки контрольной суммы SHA-256 — файл повреждён или подменён",
          );
        }
        await rmSafe(finalPath);
        await fsp.rename(partPath, finalPath);
        await pruneStaleInstallers(finalPath);
        return emit({
          status: "downloaded",
          downloadedBytes,
          totalBytes: downloadedBytes,
          percent: 100,
          downloadedFilePath: finalPath,
          sha256Verified: true,
          errorMessage: null,
        });
      } catch (err) {
        await rmSafe(partPath);
        if (abortingForQuit) {
          return emit({
            status: state.release ? "available" : "idle",
            downloadedBytes: 0,
            percent: 0,
            downloadedFilePath: null,
            sha256Verified: false,
            errorMessage: null,
          });
        }
        return emitError(abortReasonMsg(controller.signal, err, "Не удалось скачать обновление"));
      } finally {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        if (activeDownloadController === controller) activeDownloadController = null;
        if (activeDownloadPartPath === partPath) activeDownloadPartPath = null;
        abortingForQuit = false;
      }
    })().finally(() => {
      if (activeDownloadPromise === run) activeDownloadPromise = null;
    });

    activeDownloadPromise = run;
    return run;
  }

  /** Abort active checks/downloads and remove partial files on quit. */
  function abortDownload(): void {
    abortingForQuit = true;
    activeCheckController?.abort(new Error("Проверка обновлений прервана при выходе"));
    activeDownloadController?.abort(new Error("Загрузка обновления прервана при выходе"));
    try {
      activeDownloadStream?.destroy();
    } catch {
      /* ignore */
    }
    activeDownloadStream = null;
    if (activeDownloadPartPath)
      try {
        fs.rmSync(activeDownloadPartPath, { force: true });
      } catch {
        /* ignore */
      }
  }

  async function installDownloadedUpdate(): Promise<{
    ok: boolean;
    deferred?: boolean;
    error?: string;
  }> {
    if (platform === "unsupported")
      return { ok: false, error: "Установка автообновлений для этой ОС не поддерживается" };
    const filePath = state.downloadedFilePath;
    if (!filePath || !state.sha256Verified || !fs.existsSync(filePath))
      return { ok: false, error: "Проверенный файл обновления не найден" };
    if (deps.isCallActive?.()) {
      emit({ deferredInstall: true, errorMessage: null });
      return { ok: true, deferred: true };
    }
    pendingMandatoryWindow = false;
    emit({ status: "installing", deferredInstall: false, errorMessage: null });

    try {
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
        if (canSwap && appBundle) {
          const scriptPath = path.join(os.tmpdir(), `lsm-apply-update-${Date.now()}.sh`);
          const scriptBody = [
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
            'xattr -cr "$LSM_APP" 2>/dev/null || true; open -n "$LSM_APP"',
          ].join("\n");
          await fsp.writeFile(scriptPath, scriptBody, { mode: 0o700 });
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
          deps.onBeforeQuitForInstall();
          app.quit();
          return { ok: true };
        }
        const openErr = await shell.openPath(filePath);
        if (openErr) throw new Error(openErr);
        return { ok: true };
      }
      if (process.platform === "win32" && platform !== "desktop_win_portable") {
        spawn(filePath, [], { detached: true, stdio: "ignore" }).unref();
        deps.onBeforeQuitForInstall();
        app.quit();
        return { ok: true };
      }
      shell.showItemInFolder(filePath);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка запуска установки обновления";
      emit({ status: "error", errorMessage: msg });
      return { ok: false, error: msg };
    }
  }

  function onCallActiveChanged(active: boolean): void {
    if (active) return;
    if (state.deferredInstall && state.downloadedFilePath && state.sha256Verified) {
      void installDownloadedUpdate();
      return;
    }
    if (pendingMandatoryWindow && state.mandatory && state.release) {
      pendingMandatoryWindow = false;
      deps.onOpenUpdaterWindow();
    }
  }

  return {
    getState,
    checkForUpdates,
    downloadUpdate,
    installDownloadedUpdate,
    abortDownload,
    onCallActiveChanged,
  };
}
