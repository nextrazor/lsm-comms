import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");

const parsePositiveInt = (raw) => {
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : Number.NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function readMobileVersionCode(repoRoot) {
  try {
    const mobileAppPath = path.join(repoRoot, "apps/mobile/app.json");
    if (!fs.existsSync(mobileAppPath)) return null;
    const mobileApp = JSON.parse(fs.readFileSync(mobileAppPath, "utf8"));
    return parsePositiveInt(mobileApp?.expo?.android?.versionCode);
  } catch {
    return null;
  }
}

export function resolveDesktopBuildNumber({
  envBuild = process.env.LSM_DESKTOP_BUILD_NUMBER,
  pkgBuildNumber,
  mobileVersionCode,
}) {
  return (
    parsePositiveInt(envBuild) ??
    parsePositiveInt(pkgBuildNumber) ??
    parsePositiveInt(mobileVersionCode) ??
    1
  );
}

async function runBuild() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const appVersion = String(pkg.version || "0.1.0");
  const appBuild = resolveDesktopBuildNumber({
    envBuild: process.env.LSM_DESKTOP_BUILD_NUMBER,
    pkgBuildNumber: pkg.buildNumber,
    mobileVersionCode: readMobileVersionCode(path.resolve(ROOT, "../..")),
  });
  const rawDefaultServerUrl = process.env.LSM_DEFAULT_SERVER_URL?.trim() || "";
  const defaultServerUrl = rawDefaultServerUrl ? rawDefaultServerUrl.replace(/\/+$/, "") : "";
  const outDir = path.join(ROOT, "dist-electron");

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "ui"), { recursive: true });

  await build({
    entryPoints: ["main.ts", "preload.ts", "dialog-preload.ts"].map((f) =>
      path.join(ROOT, "src", f),
    ),
    outdir: outDir,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["electron"],
    sourcemap: false,
    minify: true,
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_BUILD__: JSON.stringify(appBuild),
      __DEFAULT_SERVER_URL__: JSON.stringify(defaultServerUrl),
    },
  });

  for (const file of [
    "common.css",
    "common.js",
    "connect.html",
    "screen-picker.html",
    "updater.html",
  ]) {
    fs.copyFileSync(path.join(ROOT, "src/ui", file), path.join(outDir, "ui", file));
  }

  console.log(`Built desktop main/preload bundles (v${appVersion} #${appBuild}) -> ${outDir}`);
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  await runBuild();
}
