import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AiAgentRuntimeConfigDTO, ReleaseFeedRuntimeDTO } from "@lsm/shared/agent";
import { validateOutboundUrl } from "@lsm/shared/url-guard";
import { connectorFetch } from "../lib/http-client.js";
import { verifyScreenshotsRelevance } from "./editorial.js";
import type { GitHubRepoSnapshot, RepoImageAsset } from "./github-source.js";
import { buildReviewerPreviewApiResponse } from "./reviewer-fixtures.js";
import {
  findCommsScenario,
  findReviewerScenario,
  normalizeScreenshotPlan,
  type ReleaseScreenshotPlanItem,
} from "./screenshot-scenarios.js";

const execFileAsync = promisify(execFile);

interface PlaywrightBrowser {
  newContext: (opts: {
    viewport: { width: number; height: number };
    deviceScaleFactor?: number;
    ignoreHTTPSErrors?: boolean;
    locale?: string;
  }) => Promise<PlaywrightContext>;
  close: () => Promise<void>;
}
interface PlaywrightContext {
  addInitScript: (script: string) => Promise<void>;
  newPage: () => Promise<PlaywrightPage>;
  close: () => Promise<void>;
}
interface PlaywrightPage {
  goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<unknown>;
  waitForTimeout: (ms: number) => Promise<void>;
  screenshot: (opts?: { type?: "png"; fullPage?: boolean }) => Promise<Buffer>;
  keyboard: {
    press: (key: string) => Promise<void>;
  };
  locator: (selector: string) => {
    first: () => {
      isVisible: (opts?: { timeout?: number }) => Promise<boolean>;
      click: (opts?: { timeout?: number }) => Promise<void>;
      scrollIntoViewIfNeeded?: (opts?: { timeout?: number }) => Promise<void>;
    };
  };
  close: () => Promise<void>;
}

interface CapturedCandidate {
  asset: RepoImageAsset;
  expectedVisual: string;
}

const CHROMIUM_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter((p): p is string => Boolean(p));

function resolveChromiumPath(): string | undefined {
  for (const candidate of CHROMIUM_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function hashImageBuffer(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export function deduplicateImageAssets(assets: RepoImageAsset[]): RepoImageAsset[] {
  const seen = new Set<string>();
  const out: RepoImageAsset[] = [];
  for (const item of assets) {
    const digest = hashImageBuffer(item.buffer);
    if (seen.has(digest)) continue;
    seen.add(digest);
    out.push(item);
  }
  return out;
}

async function launchHeadlessBrowser(): Promise<PlaywrightBrowser | null> {
  try {
    const pw = (await import("playwright-core")) as unknown as {
      chromium: {
        launch: (opts: {
          headless: boolean;
          executablePath?: string;
          args: string[];
        }) => Promise<PlaywrightBrowser>;
      };
    };
    const executablePath = resolveChromiumPath();
    return await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--hide-scrollbars",
      ],
    });
  } catch {
    return null;
  }
}

async function resetCommsUiState(page: PlaywrightPage): Promise<void> {
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(150);
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(150);
}

async function captureCommsLiveScreenshots(
  cfg: AiAgentRuntimeConfigDTO,
  plan: ReleaseScreenshotPlanItem[],
  maxCount: number,
): Promise<CapturedCandidate[]> {
  if (maxCount <= 0 || plan.length === 0) return [];
  const tokenRes = await connectorFetch("/release-channels/preview-token", {
    method: "POST",
    body: {},
    timeoutMs: 10_000,
  });
  if (!tokenRes.ok) return [];
  const { token } = (await tokenRes.json()) as { token?: string };
  if (!token) return [];

  const browser = await launchHeadlessBrowser();
  if (!browser) return [];

  const baseUrl = (
    process.env.PLUSHKIN_SCREENSHOT_COMMS_URL ||
    process.env.WEB_URL ||
    cfg.openRouterSiteUrl ||
    "http://web:80"
  ).replace(/\/+$/, "");

  const out: CapturedCandidate[] = [];
  const seenHashes = new Set<string>();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
    locale: "ru-RU",
  });

  try {
    const safeToken = JSON.stringify(token);
    await ctx.addInitScript(
      `try { localStorage.setItem("lsm_comms_token", ${safeToken}); localStorage.setItem("lsm_comms_theme", "dark"); } catch {}`,
    );
    const page = await ctx.newPage();
    await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 25_000 }).catch(() => {});
    await page.waitForTimeout(1_800);

    // Ensure the workspace shell actually authenticated and loaded (not a login/error screen)
    const shellReady = await page
      .locator('[data-testid="nav-tab-chats"]')
      .first()
      .isVisible({ timeout: 5_000 })
      .catch(() => false);
    if (!shellReady) return [];

    for (const item of plan) {
      if (out.length >= maxCount) break;
      const scenario = findCommsScenario(item.target);
      if (!scenario) continue;
      try {
        await resetCommsUiState(page);
        let stepsOk = true;
        for (const step of scenario.steps) {
          if (step.action === "wait") {
            await page.waitForTimeout(step.ms ?? 300);
            continue;
          }
          if (!step.selector) continue;
          const loc = page.locator(step.selector).first();
          const visible = await loc.isVisible({ timeout: 3_000 }).catch(() => false);
          if (!visible) {
            if (step.action === "click") {
              stepsOk = false;
              break;
            }
            continue;
          }
          await loc.click({ timeout: 3_000 });
        }
        if (!stepsOk) continue;

        if (item.clickTestId) {
          const extraLoc = page.locator(`[data-testid="${item.clickTestId}"]`).first();
          if (await extraLoc.isVisible({ timeout: 1_500 }).catch(() => false)) {
            await extraLoc.click({ timeout: 1_500 }).catch(() => {});
            await page.waitForTimeout(450);
          }
        }

        const verified = await page
          .locator(scenario.verifySelector)
          .first()
          .isVisible({ timeout: 2_500 })
          .catch(() => false);
        if (!verified) continue;

        const buf = await page.screenshot({ type: "png", fullPage: false });
        if (buf.length <= 5_000) continue;
        const digest = hashImageBuffer(buf);
        if (seenHashes.has(digest)) continue;
        seenHashes.add(digest);

        out.push({
          asset: {
            fileName: `comms-${scenario.key}.png`,
            mimeType: "image/png",
            buffer: buf,
            caption: item.caption || scenario.defaultCaption,
          },
          expectedVisual: item.expectedVisual || scenario.description,
        });
      } catch {
        /* continue with remaining planned targets */
      }
    }
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
  return out;
}

const REVIEWER_MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

async function prepareReviewerWebDist(
  feed: ReleaseFeedRuntimeDTO,
  headSha: string,
): Promise<string | null> {
  const cacheRoot = path.join(os.tmpdir(), "lsm-plushkin-reviewer-preview");
  const distCacheDir = path.join(cacheRoot, "builds", headSha.slice(0, 12));
  if (existsSync(path.join(distCacheDir, "index.html"))) {
    return distCacheDir;
  }
  await fsp.mkdir(cacheRoot, { recursive: true });

  const workDir = path.join(cacheRoot, "src");
  const tarballPath = path.join(cacheRoot, `repo-${headSha.slice(0, 12)}.tar.gz`);
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "LSM-Comms-Plushkin-Release-Watcher/1.0",
    ...(feed.githubToken ? { authorization: `Bearer ${feed.githubToken}` } : {}),
  };

  const res = await fetch(
    `https://api.github.com/repos/${feed.repoOwner}/${feed.repoName}/tarball/${encodeURIComponent(headSha)}`,
    { headers, signal: AbortSignal.timeout(45_000) },
  );
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  await fsp.writeFile(tarballPath, buf);

  const extractDir = path.join(cacheRoot, `extract-${Date.now()}`);
  await fsp.mkdir(extractDir, { recursive: true });
  try {
    await execFileAsync("tar", ["-xzf", tarballPath, "-C", extractDir, "--strip-components=1"], {
      timeout: 30_000,
    });
    if (!existsSync(path.join(extractDir, "web", "App.tsx"))) {
      return null;
    }
    const cachedNodeModules = path.join(workDir, "node_modules");
    await fsp.mkdir(workDir, { recursive: true });
    if (existsSync(cachedNodeModules)) {
      await fsp.rename(cachedNodeModules, path.join(extractDir, "node_modules")).catch(() => {});
    }
    await fsp.rm(workDir, { recursive: true, force: true });
    await fsp.rename(extractDir, workDir);

    if (!existsSync(path.join(workDir, "node_modules", "vite"))) {
      await execFileAsync("npm", ["ci", "--no-audit", "--no-fund"], {
        cwd: workDir,
        timeout: 120_000,
      });
    }
    await execFileAsync("npx", ["vite", "build"], {
      cwd: workDir,
      timeout: 60_000,
    });

    const builtWeb = existsSync(path.join(workDir, "dist", "web", "index.html"))
      ? path.join(workDir, "dist", "web")
      : existsSync(path.join(workDir, "dist", "index.html"))
        ? path.join(workDir, "dist")
        : null;
    if (!builtWeb) return null;

    await fsp.mkdir(path.dirname(distCacheDir), { recursive: true });
    await fsp.cp(builtWeb, distCacheDir, { recursive: true });
    return distCacheDir;
  } catch {
    return null;
  } finally {
    await fsp.rm(tarballPath, { force: true }).catch(() => {});
    await fsp.rm(extractDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function captureReviewerPreviewScreenshots(
  feed: ReleaseFeedRuntimeDTO,
  snapshot: GitHubRepoSnapshot,
  plan: ReleaseScreenshotPlanItem[],
  maxCount: number,
): Promise<CapturedCandidate[]> {
  if (maxCount <= 0 || plan.length === 0) return [];
  const browser = await launchHeadlessBrowser();
  if (!browser) return [];

  const distDir = await prepareReviewerWebDist(feed, snapshot.headSha);
  if (!distDir) {
    await browser.close().catch(() => {});
    return [];
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url || "/";
    if (reqUrl.startsWith("/api/events")) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(": ping\n\n");
      return;
    }
    if (reqUrl.startsWith("/api/")) {
      const mock = buildReviewerPreviewApiResponse(reqUrl);
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(mock ?? {}));
      return;
    }
    const cleanPath = decodeURIComponent(reqUrl.split("?")[0] || "/");
    const safeRel = path.normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, "");
    let filePath = path.join(distDir, safeRel === "/" ? "index.html" : safeRel);
    if (!existsSync(filePath) || (await fsp.stat(filePath)).isDirectory()) {
      filePath = path.join(distDir, "index.html");
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "content-type": REVIEWER_MIME_BY_EXT[ext] || "application/octet-stream" });
    res.end(await fsp.readFile(filePath));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const previewUrl = `http://127.0.0.1:${port}`;

  const out: CapturedCandidate[] = [];
  const seenHashes = new Set<string>();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: "ru-RU",
  });
  try {
    const page = await ctx.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(1_000);
    for (const item of plan) {
      if (out.length >= maxCount) break;
      const tab = findReviewerScenario(item.target);
      if (!tab) continue;
      const btn = page.locator(`button:has-text("${tab.buttonText}")`).first();
      if (!(await btn.isVisible({ timeout: 2_500 }).catch(() => false))) continue;
      await btn.click({ timeout: 2_500 }).catch(() => {});
      await page.waitForTimeout(700);

      const buf = await page.screenshot({ type: "png", fullPage: false });
      if (buf.length <= 5_000) continue;
      const digest = hashImageBuffer(buf);
      if (seenHashes.has(digest)) continue;
      seenHashes.add(digest);

      out.push({
        asset: {
          fileName: `reviewer-${tab.key}.png`,
          mimeType: "image/png",
          buffer: buf,
          caption: item.caption || tab.defaultCaption,
        },
        expectedVisual: item.expectedVisual || tab.description,
      });
    }
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  return out;
}

async function captureUrlListScreenshots(
  urls: string[],
  maxCount: number,
): Promise<RepoImageAsset[]> {
  if (maxCount <= 0 || urls.length === 0) return [];
  const browser = await launchHeadlessBrowser();
  if (!browser) return [];

  const out: RepoImageAsset[] = [];
  const seenHashes = new Set<string>();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: "ru-RU",
  });
  try {
    const page = await ctx.newPage();
    for (const rawUrl of urls.slice(0, maxCount)) {
      const check = await validateOutboundUrl(rawUrl, {
        requireHttps: false,
        allowPrivateNetwork: false,
      }).catch(() => ({
        ok: false as const,
        error: "invalid",
      }));
      if (!check.ok) continue;
      try {
        await page.goto(rawUrl, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
        await page.waitForTimeout(1_000);
        const buf = await page.screenshot({ type: "png", fullPage: false });
        if (buf.length <= 5_000) continue;
        const digest = hashImageBuffer(buf);
        if (seenHashes.has(digest)) continue;
        seenHashes.add(digest);
        out.push({
          fileName: `preview-${out.length + 1}.png`,
          mimeType: "image/png",
          buffer: buf,
          caption: `Скриншот ${new URL(rawUrl).hostname}`,
        });
      } catch {
        /* ignore failed URL */
      }
    }
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
  return out;
}

export async function collectScreenshotsForFeed(input: {
  feed: ReleaseFeedRuntimeDTO;
  snapshot: GitHubRepoSnapshot;
  hints?: string[];
  plan?: ReleaseScreenshotPlanItem[];
  headline?: string;
  summary?: string;
  cfg: AiAgentRuntimeConfigDTO;
}): Promise<RepoImageAsset[]> {
  const { feed, snapshot, cfg } = input;
  const maxCount = Math.max(0, Math.min(5, feed.maxScreenshots));
  if (maxCount === 0 || feed.screenshotMode === "none") return [];

  const repoMedia = deduplicateImageAssets(snapshot.repoMedia).slice(0, maxCount);

  if (feed.screenshotMode === "repo_media") {
    return repoMedia;
  }

  const remaining = maxCount - repoMedia.length;
  if (remaining <= 0) {
    return repoMedia;
  }

  const resolvedPlan =
    input.plan !== undefined
      ? input.plan.slice(0, remaining)
      : normalizeScreenshotPlan(input.hints ?? [], feed.screenshotMode, remaining);

  if (feed.screenshotMode === "comms_live") {
    if (resolvedPlan.length === 0) return repoMedia;
    const liveCandidates = await captureCommsLiveScreenshots(cfg, resolvedPlan, remaining);
    const verifiedLive = await verifyScreenshotsRelevance({
      cfg,
      headline: input.headline || feed.name,
      summary: input.summary || "",
      candidates: liveCandidates,
      conversationId: feed.conversationId,
    });
    return deduplicateImageAssets([...repoMedia, ...verifiedLive]).slice(0, maxCount);
  }

  if (feed.screenshotMode === "reviewer_preview") {
    if (resolvedPlan.length === 0) return repoMedia;
    const previewCandidates = await captureReviewerPreviewScreenshots(
      feed,
      snapshot,
      resolvedPlan,
      remaining,
    );
    const verifiedPreview = await verifyScreenshotsRelevance({
      cfg,
      headline: input.headline || feed.name,
      summary: input.summary || "",
      candidates: previewCandidates,
      conversationId: feed.conversationId,
    });
    return deduplicateImageAssets([...repoMedia, ...verifiedPreview]).slice(0, maxCount);
  }

  if (feed.screenshotMode === "url_list") {
    const shots = await captureUrlListScreenshots(feed.screenshotUrls, remaining);
    return deduplicateImageAssets([...repoMedia, ...shots]).slice(0, maxCount);
  }

  return [];
}
