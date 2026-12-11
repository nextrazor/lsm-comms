#!/usr/bin/env node
/**
 * Real-browser E2E verification for LSM.Comms Web Auto-Update & Cache Invalidation.
 *
 * Verifies:
 * 1. Production build of `apps/web` emits `dist/version.json`, injects buildId into
 *    `dist/index.html` (<meta name="lsm-web-build-id">) and `dist/sw.js` (SW_BUILD_ID).
 * 2. Serving the real built app over HTTP with Nginx-equivalent Cache-Control headers.
 * 3. Opening the app in headless Chromium (Playwright), seeding a stale CacheStorage
 *    bucket, then simulating a new deployment on the server (new buildId in version.json
 *    + updated index.html title & build meta).
 * 4. Confirming that the live app automatically detects the new build, displays the
 *    update banner, clears CacheStorage, reloads the page, and renders the new version.
 * 5. Confirming reload-loop protection (`loop_blocked` state with manual reload button)
 *    if a misconfigured proxy keeps serving stale HTML while version.json has a new ID.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";

const repoRoot = path.resolve(import.meta.dirname, "..");
const distDir = path.join(repoRoot, "apps/web/dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

async function main() {
  assert.ok(fs.existsSync(distDir), `dist directory not found at ${distDir}. Run pnpm --filter @lsm/web build first.`);

  const versionJsonPath = path.join(distDir, "version.json");
  const indexHtmlPath = path.join(distDir, "index.html");
  const swJsPath = path.join(distDir, "sw.js");

  assert.ok(fs.existsSync(versionJsonPath), "dist/version.json must exist");
  assert.ok(fs.existsSync(indexHtmlPath), "dist/index.html must exist");
  assert.ok(fs.existsSync(swJsPath), "dist/sw.js must exist");

  const initialManifest = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
  const initialIndexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  const initialSwJs = fs.readFileSync(swJsPath, "utf8");

  assert.ok(initialManifest.buildId && typeof initialManifest.buildId === "string", "version.json must contain buildId");
  assert.ok(
    initialIndexHtml.includes(`<meta name="lsm-web-build-id" content="${initialManifest.buildId}" />`),
    "dist/index.html must contain matching lsm-web-build-id meta tag",
  );
  assert.ok(
    initialSwJs.includes(`const SW_BUILD_ID = "${initialManifest.buildId}";`),
    "dist/sw.js must contain injected SW_BUILD_ID",
  );
  assert.ok(!initialSwJs.includes("__LSM_SW_BUILD_ID__"), "dist/sw.js must not contain raw placeholder");

  console.log(`[e2e-web-autoupdate] Build artifacts verified. Initial buildId=${initialManifest.buildId}`);

  // Stateful test HTTP server mimicking infra/nginx/web.conf
  let servedVersion = { ...initialManifest };
  let servedIndexHtml = initialIndexHtml;

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    if (pathname === "/version.json") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
        Expires: "0",
      });
      res.end(JSON.stringify(servedVersion));
      return;
    }

    if (pathname === "/" || pathname === "/index.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
        Expires: "0",
      });
      res.end(servedIndexHtml);
      return;
    }

    if (pathname.startsWith("/api/")) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    const filePath = path.join(distDir, pathname.replace(/^\/+/, ""));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      const isImmutable = pathname.startsWith("/assets/");
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": isImmutable
          ? "public, max-age=2592000, immutable"
          : "no-cache, no-store, must-revalidate",
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // SPA fallback
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
    });
    res.end(servedIndexHtml);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  console.log(`[e2e-web-autoupdate] Test server listening on ${baseUrl}`);

  const candidateChromePaths = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const executablePath = candidateChromePaths.find((p) => fs.existsSync(p));

  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ["--no-sandbox"],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    // 1. Open initial version
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#root > *", { timeout: 15000 });

    const initialMeta = await page.getAttribute('meta[name="lsm-web-build-id"]', "content");
    assert.equal(initialMeta, initialManifest.buildId);

    // Seed a stale CacheStorage bucket to verify it gets purged on update
    const seededKeys = await page.evaluate(async () => {
      const cache = await caches.open("lsm-comms-shell-stale-v0");
      await cache.put("/stale-marker", new Response("stale-data"));
      return caches.keys();
    });
    assert.ok(seededKeys.includes("lsm-comms-shell-stale-v0"), "Stale cache should be seeded");
    console.log(`[e2e-web-autoupdate] Initial page loaded and stale cache seeded:`, seededKeys);

    // 2. Simulate new deployment on server (new buildId + updated title/meta in HTML)
    const deployedBuildId = `${initialManifest.buildId}-deployed-v2`;
    servedVersion = {
      buildId: deployedBuildId,
      version: "0.1.1",
      builtAt: new Date().toISOString(),
    };
    servedIndexHtml = initialIndexHtml
      .replace('<html lang="ru">', '<html lang="ru" data-deploy-release="v2-updated">')
      .replace(
        `<meta name="lsm-web-build-id" content="${initialManifest.buildId}" />`,
        `<meta name="lsm-web-build-id" content="${deployedBuildId}" />`,
      );

    // Trigger immediate update check via window focus/online event (simulating user returning to tab)
    const navPromise = page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 15000 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
    });

    // Verify updating banner appears before reload
    await page.waitForSelector('[data-testid="web-autoupdate-banner"][data-update-status="updating"]', {
      timeout: 5000,
    });
    console.log("[e2e-web-autoupdate] Update banner appeared with status=updating");

    // Wait for automatic page reload
    await navPromise;
    await page.waitForSelector("#root > *", { timeout: 15000 });

    // Verify new HTML was rendered and stale cache was cleared!
    const deployAttr = await page.getAttribute("html", "data-deploy-release");
    const newMeta = await page.getAttribute('meta[name="lsm-web-build-id"]', "content");
    const remainingCaches = await page.evaluate(async () => caches.keys());

    assert.equal(deployAttr, "v2-updated", "Page must render updated HTML after auto-reload");
    assert.equal(newMeta, deployedBuildId, "Page must render updated buildId meta tag");
    assert.ok(
      !remainingCaches.includes("lsm-comms-shell-stale-v0"),
      `Stale cache must be cleared on auto-update, remaining: ${JSON.stringify(remainingCaches)}`,
    );
    console.log(
      `[e2e-web-autoupdate] Auto-reload succeeded! deployAttr="${deployAttr}", meta="${newMeta}", remainingCaches=${JSON.stringify(remainingCaches)}`,
    );

    // 3. Verify reload-loop protection:
    // Because the compiled JS bundle still has initialManifest.buildId baked in as __LSM_WEB_BUILD_ID__,
    // triggering another check for the SAME deployedBuildId within 60s must NOT infinite-reload;
    // instead it must transition to status="loop_blocked" with a manual reload button.
    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
    });
    await page.waitForSelector('[data-testid="web-autoupdate-banner"][data-update-status="loop_blocked"]', {
      timeout: 8000,
    });
    const manualBtnVisible = await page.isVisible('[data-testid="web-autoupdate-apply-btn"]');
    assert.equal(manualBtnVisible, true, "Manual update button must be visible in loop_blocked state");
    console.log("[e2e-web-autoupdate] Reload-loop protection verified (status=loop_blocked, manual button visible)");

    console.log("\n[e2e-web-autoupdate] ALL CHECKS PASSED!");
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error("[e2e-web-autoupdate] FAILED:", err);
  process.exit(1);
});
