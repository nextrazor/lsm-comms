import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AiAgentRuntimeConfigDTO, ReleaseFeedRuntimeDTO } from "@lsm/shared/agent";
import { validateOutboundUrl } from "@lsm/shared/url-guard";
import { connectorFetch } from "../lib/http-client.js";
import type { GitHubRepoSnapshot, RepoImageAsset } from "./github-source.js";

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
  locator: (selector: string) => {
    first: () => {
      isVisible: (opts?: { timeout?: number }) => Promise<boolean>;
      click: (opts?: { timeout?: number }) => Promise<void>;
    };
  };
  close: () => Promise<void>;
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

async function captureCommsLiveScreenshots(
  cfg: AiAgentRuntimeConfigDTO,
  hints: string[],
  maxCount: number,
): Promise<RepoImageAsset[]> {
  if (maxCount <= 0) return [];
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

  const navTargets: Array<{ key: string; label: string; buttonText: string }> = [
    { key: "chat", label: "Чаты и каналы LSM.Comms", buttonText: "Чаты" },
    { key: "meetings", label: "Встречи и ВКС LSM.Comms", buttonText: "Встречи" },
    { key: "calendar", label: "Календарь LSM.Comms", buttonText: "Календарь" },
    { key: "mail", label: "Почта LSM.Comms", buttonText: "Почта" },
    { key: "plushkin", label: "ИИ-ассистент Плюшкин в LSM.Comms", buttonText: "Плюшкин" },
    { key: "settings", label: "Настройки LSM.Comms", buttonText: "Настройки" },
    { key: "contacts", label: "Контакты LSM.Comms", buttonText: "Контакты" },
  ];

  const prioritized = [
    ...navTargets.filter((t) => hints.includes(t.key)),
    ...navTargets.filter((t) => !hints.includes(t.key)),
  ].slice(0, maxCount);

  const out: RepoImageAsset[] = [];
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
    await page.waitForTimeout(2_000);

    for (const target of prioritized) {
      if (out.length >= maxCount) break;
      try {
        const navBtn = page
          .locator(`button:has-text("${target.buttonText}"), a:has-text("${target.buttonText}")`)
          .first();
        if (await navBtn.isVisible({ timeout: 2_500 }).catch(() => false)) {
          await navBtn.click({ timeout: 2_500 }).catch(() => {});
          await page.waitForTimeout(1_200);
        } else if (out.length > 0) {
          continue;
        }
        const buf = await page.screenshot({ type: "png", fullPage: false });
        if (buf.length > 5_000) {
          out.push({
            fileName: `comms-${target.key}.png`,
            mimeType: "image/png",
            buffer: buf,
            caption: target.label,
          });
        }
      } catch {
        /* continue capturing remaining targets */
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

function buildReviewerPreviewApiResponse(urlPath: string): unknown | null {
  const clean = urlPath.split("?")[0] || "/";
  if (clean === "/api/auth/status") {
    return { authRequired: false, authenticated: true };
  }
  if (clean === "/api/status") {
    return {
      worker: {
        running: true,
        activeRuns: 1,
        queuedRuns: 0,
        concurrency: 2,
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      },
      configured: { gitlab: true, modelProxy: true, confluence: true },
    };
  }
  if (clean === "/api/runs") {
    const nowIso = new Date().toISOString();
    return {
      total: 2,
      runs: [
        {
          id: "preview-run-1",
          projectPath: "lsm.backend/core-service",
          mrIid: 412,
          mrTitle: "feat(review): incremental delta tracking across rounds",
          action: "review",
          status: "completed",
          roundNumber: 2,
          findingsCount: 2,
          fixedCount: 3,
          dryRun: false,
          model: "claude-sonnet-4-6",
          costUsd: 0.042,
          createdAt: nowIso,
          finishedAt: nowIso,
        },
        {
          id: "preview-run-2",
          projectPath: "lsm.frontend/web-shell",
          mrIid: 289,
          mrTitle: "feat(changelog): delivery channels & cuts UI",
          action: "describe",
          status: "completed",
          roundNumber: 1,
          findingsCount: 0,
          fixedCount: 0,
          dryRun: false,
          model: "gpt-5.6-luna",
          costUsd: 0.011,
          createdAt: nowIso,
          finishedAt: nowIso,
        },
      ],
    };
  }
  if (clean === "/api/changelog") {
    return {
      channel: "release",
      entries: [
        {
          id: "ch-1",
          channel: "release",
          projectPath: "lsm.internaltools/lsm-reviewer",
          mrIid: 108,
          title: "Инкрементальный diff и трекинг дельты между раундами ревью",
          jiraKeys: ["LSM-1420"],
          mergedAt: new Date().toISOString(),
        },
      ],
      cuts: [
        {
          id: "cut-1",
          channel: "release",
          label: "v1.4.0",
          createdAt: new Date().toISOString(),
        },
      ],
    };
  }
  if (clean === "/api/cuts") {
    return { cuts: [] };
  }
  if (clean === "/api/analytics") {
    return {
      totalCostUsd: 4.82,
      monthlyBudgetUsd: 50,
      totalRuns: 64,
      totalInputTokens: 1_240_000,
      totalCachedTokens: 680_000,
      totalOutputTokens: 145_000,
      byDay: [],
      byProject: [],
      byModel: [],
    };
  }
  if (clean === "/api/settings") {
    return {
      gitlabBaseUrl: "https://glab.lsm-platform.ru",
      hasGitlabToken: true,
      hasModelProxyKey: true,
      hasConfluenceToken: true,
      dryRun: false,
      model: "claude-sonnet-4-6",
      monthlyBudgetUsd: 50,
      reviewApiTokenMasked: "lsmrev_••••••",
    };
  }
  return null;
}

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
    // Reuse node_modules across builds to keep preview builds fast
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
  hints: string[],
  maxCount: number,
): Promise<RepoImageAsset[]> {
  if (maxCount <= 0) return [];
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

  const tabs: Array<{ key: string; label: string; buttonText: string }> = [
    { key: "dashboard", label: "LSM AI Reviewer — Проверки и раунды", buttonText: "Проверки" },
    { key: "changelog", label: "LSM AI Reviewer — Чейнджлог и отсечки", buttonText: "Чейнджлог" },
    { key: "analytics", label: "LSM AI Reviewer — Затраты и аналитика", buttonText: "Затраты" },
    { key: "settings", label: "LSM AI Reviewer — Настройки", buttonText: "Настройки" },
  ];
  const ordered = [
    ...tabs.filter((t) => hints.includes(t.key)),
    ...tabs.filter((t) => !hints.includes(t.key)),
  ].slice(0, maxCount);

  const out: RepoImageAsset[] = [];
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: "ru-RU",
  });
  try {
    const page = await ctx.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(1_000);
    for (const tab of ordered) {
      if (out.length >= maxCount) break;
      const btn = page.locator(`button:has-text("${tab.buttonText}")`).first();
      if (await btn.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await btn.click({ timeout: 2_000 }).catch(() => {});
        await page.waitForTimeout(700);
      }
      const buf = await page.screenshot({ type: "png", fullPage: false });
      if (buf.length > 5_000) {
        out.push({
          fileName: `reviewer-${tab.key}.png`,
          mimeType: "image/png",
          buffer: buf,
          caption: tab.label,
        });
      }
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
        if (buf.length > 5_000) {
          out.push({
            fileName: `preview-${out.length + 1}.png`,
            mimeType: "image/png",
            buffer: buf,
            caption: `Скриншот ${new URL(rawUrl).hostname}`,
          });
        }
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
  hints: string[];
  cfg: AiAgentRuntimeConfigDTO;
}): Promise<RepoImageAsset[]> {
  const { feed, snapshot, hints, cfg } = input;
  const maxCount = Math.max(0, Math.min(5, feed.maxScreenshots));
  if (maxCount === 0 || feed.screenshotMode === "none") return [];

  if (feed.screenshotMode === "repo_media") {
    return snapshot.repoMedia.slice(0, maxCount);
  }
  if (feed.screenshotMode === "comms_live") {
    const live = await captureCommsLiveScreenshots(cfg, hints, maxCount);
    return live.length > 0 ? live : snapshot.repoMedia.slice(0, maxCount);
  }
  if (feed.screenshotMode === "reviewer_preview") {
    const preview = await captureReviewerPreviewScreenshots(feed, snapshot, hints, maxCount);
    return preview.length > 0 ? preview : snapshot.repoMedia.slice(0, maxCount);
  }
  if (feed.screenshotMode === "url_list") {
    const shots = await captureUrlListScreenshots(feed.screenshotUrls, maxCount);
    return shots.length > 0 ? shots : snapshot.repoMedia.slice(0, maxCount);
  }
  return [];
}
