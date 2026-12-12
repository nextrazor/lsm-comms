import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const appVersion = String(pkg.version || "0.1.0");
const outDir = path.join(ROOT, "dist-electron");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "ui"), { recursive: true });

await build({
  entryPoints: ["main.ts", "preload.ts", "dialog-preload.ts"].map((f) => path.join(ROOT, "src", f)),
  outdir: outDir,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron"],
  sourcemap: false,
  minify: true,
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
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

console.log(`Built desktop main/preload bundles (v${appVersion}) -> ${outDir}`);
