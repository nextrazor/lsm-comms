#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const getArg = (flag, fallback) => {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
};
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

function detectPlatform(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".dmg"))
    return lower.includes("x64") ? "desktop_mac_x64" : "desktop_mac_arm64";
  if (lower.endsWith(".exe"))
    return lower.includes("portable") ? "desktop_win_portable" : "desktop_win_x64";
  if (lower.endsWith(".apk"))
    return lower.includes("universal") ? "android_universal" : "android_arm64";
  return null;
}

function extractVersion(fileName, fallbackVersion) {
  const clean = fileName
    .replace(/\.(dmg|zip|exe|apk)$/i, "")
    .replace(/(?:-android-arm64|-android-universal|-arm64|-x64|-mac)$/i, "");
  return clean.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/)?.[1] || fallbackVersion;
}

async function main() {
  const rawServer =
    getArg("--server") || process.env.LSM_SERVER_URL || process.env.LSM_RELEASE_SERVER || "";
  if (!rawServer.trim()) {
    console.error("Укажите --server <url> или переменную окружения LSM_SERVER_URL.");
    process.exit(1);
  }
  const server = rawServer.trim().replace(/\/+$/, "");
  const dir = path.resolve(ROOT, getArg("--dir", "dist/releases"));
  const channel = getArg("--channel", "stable");
  const notes = getArg("--notes", "");
  const mandatory = process.argv.includes("--mandatory");
  const minVersion = getArg("--min-version");

  let token = getArg("--token") || process.env.LSM_RELEASE_TOKEN || "";
  if (!token) {
    const email = getArg("--email") || process.env.LSM_RELEASE_EMAIL || "";
    const password = getArg("--password") || process.env.LSM_RELEASE_PASSWORD || "";
    if (!email || !password) {
      console.error(
        "Укажите --token <admin_jwt> или --email/--password (или LSM_RELEASE_TOKEN / LSM_RELEASE_EMAIL+PASSWORD).",
      );
      process.exit(1);
    }
    const loginRes = await fetch(`${server}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const loginData = await loginRes.json().catch(() => ({}));
    if (!loginRes.ok || !loginData.token) {
      console.error(`Ошибка входа на ${server}: ${loginData.error || `HTTP ${loginRes.status}`}`);
      process.exit(1);
    }
    token = loginData.token;
  }

  if (!fs.existsSync(dir)) {
    console.error(`Директория не найдена: ${dir}`);
    process.exit(1);
  }

  const rootPkg = readJson("package.json");
  const desktopPkg = readJson("apps/desktop/package.json");
  const mobileApp = readJson("apps/mobile/app.json");
  const defaultVersion = String(rootPkg.version || "");
  if (!defaultVersion) throw new Error("Missing version in root package.json");
  const defaultMobileBuild = Number(mobileApp?.expo?.android?.versionCode) || 1;
  const defaultDesktopBuild = Number(desktopPkg?.buildNumber) || defaultMobileBuild;
  const explicitBuild = getArg("--build") ? Number(getArg("--build")) : null;

  const candidates = fs
    .readdirSync(dir)
    .sort()
    .map((fileName) => {
      const platform = detectPlatform(fileName);
      if (!platform) return null;
      const defaultBuild = platform.startsWith("desktop_")
        ? defaultDesktopBuild
        : defaultMobileBuild;
      return {
        fileName,
        fullPath: path.join(dir, fileName),
        platform,
        version: extractVersion(fileName, defaultVersion),
        versionCode: explicitBuild || defaultBuild,
      };
    })
    .filter(Boolean);

  if (candidates.length === 0) {
    console.error(`В ${dir} не найдено подходящих сборок (.dmg, .exe, .apk).`);
    process.exit(1);
  }

  console.log(`Публикация ${candidates.length} сборок на ${server} (канал: ${channel})...`);
  const results = [];
  for (const item of candidates) {
    const stat = fs.statSync(item.fullPath);
    const form = new FormData();
    form.append("platform", item.platform);
    form.append("channel", channel);
    form.append("version", item.version);
    form.append("versionCode", String(item.versionCode));
    form.append("mandatory", mandatory ? "true" : "false");
    if (minVersion) form.append("minSupportedVersion", minVersion);
    form.append("releaseNotes", notes);
    form.append("file", await fs.openAsBlob(item.fullPath), item.fileName);

    console.log(
      `-> Загрузка ${item.fileName} (${item.platform} v${item.version}, ${(stat.size / 1048576).toFixed(1)} MiB)...`,
    );
    const res = await fetch(`${server}/api/v1/admin/releases`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.release) {
      console.error(`Ошибка загрузки ${item.fileName}: ${data.error || `HTTP ${res.status}`}`);
      process.exit(1);
    }
    results.push({
      platform: data.release.platform,
      version: data.release.version,
      build: data.release.versionCode,
      sizeMiB: (data.release.sizeBytes / 1048576).toFixed(1),
      sha256: data.release.sha256,
      downloadUrl: `${server}${data.release.downloadUrl}`,
    });
  }
  console.table(results);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
