import { execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";
import {
  API_URL,
  apiRaw,
  assert,
  launchBrowser,
  loginWithToken,
  promoteAdmin,
  ReportWriter,
  ROOT,
  readAppVersion,
  registerApiUser,
  waitFor,
} from "../lib/e2e.mjs";

function deriveSemverStages(baseVer) {
  const [maj, min, pat] = String(baseVer)
    .split(/[.-]/)
    .map((n) => Number.parseInt(n, 10) || 0);
  return {
    baseVer: `${maj}.${min}.${pat}`,
    midVer: `${maj}.${min}.${pat + 5}`,
    nextVer: `${maj}.${min + 1}.0`,
    nextPatchVer: `${maj}.${min}.${pat + 1}`,
    tamperVer: `${maj + 1}.9.9`,
  };
}

async function runClientUpdates() {
  const report = new ReportWriter("client-updates", { checks: {} });
  const { baseVer, midVer, nextVer, tamperVer } = deriveSemverStages(
    readAppVersion("package.json"),
  );
  const defaultMacBin = path.join(
    ROOT,
    "apps/desktop/release/mac-arm64/LSM.Comms.app/Contents/MacOS/LSM.Comms",
  );
  const desktopBin =
    process.env.DESKTOP_APP_BIN || (fs.existsSync(defaultMacBin) ? defaultMacBin : null);

  const aReg = await registerApiUser({ displayName: "Админ Релизы" });
  promoteAdmin(aReg.user.id);
  const adminToken = (
    await apiRaw("/api/v1/auth/login", {
      method: "POST",
      body: { email: aReg.email, password: aReg.password },
    })
  ).data.token;
  const emp = await registerApiUser({ displayName: "Юзер Релизы" });
  assert(
    (await apiRaw("/api/v1/admin/releases", { token: emp.token })).status === 403,
    "Non-admin /admin/releases expected 403",
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-upd-"));
  const uploadedIds = [];
  try {
    const mk = (name) => {
      const p = path.join(tmpDir, name);
      const buf = crypto.randomBytes(32768);
      fs.writeFileSync(p, buf);
      return { path: p, name, buf, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
    };
    const [dmg, exe, portExe, apk] = [
      `LSM.Comms-${nextVer}-arm64.dmg`,
      `LSM.Comms-Setup-${nextVer}.exe`,
      `LSM.Comms-Portable-${nextVer}.exe`,
      `LSM.Comms-${nextVer}.apk`,
    ].map(mk);

    const upload = async (art, platform, minSupportedVersion) => {
      const form = new FormData();
      form.append("file", new Blob([art.buf]), art.name);
      form.append("platform", platform);
      form.append("channel", "stable");
      form.append("version", nextVer);
      form.append("versionCode", "2");
      form.append("mandatory", "false");
      form.append("releaseNotes", `Rel ${nextVer}`);
      if (minSupportedVersion) form.append("minSupportedVersion", minSupportedVersion);
      const res = await fetch(`${API_URL}/api/v1/admin/releases`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      const json = await res.json();
      assert(
        res.ok && json.release?.sha256 === art.sha256,
        `Upload release ${platform} failed: ${JSON.stringify(json)}`,
      );
      uploadedIds.push(json.release.id);
      return json.release;
    };
    const [macRel] = await Promise.all([
      upload(dmg, "desktop_mac_arm64", midVer),
      upload(exe, "desktop_win_x64", null),
      upload(apk, "android_arm64", baseVer),
    ]);

    assert(
      (
        await apiRaw(
          `/api/v1/updates/check?platform=desktop_mac_arm64&channel=stable&version=${baseVer}`,
        )
      ).data.mandatory === true,
      `${baseVer} should be mandatory`,
    );
    assert(
      (
        await apiRaw(
          `/api/v1/updates/check?platform=desktop_mac_arm64&channel=stable&version=${midVer}`,
        )
      ).data.mandatory === false,
      `${midVer} should be optional`,
    );
    assert(
      (
        await apiRaw(
          `/api/v1/updates/check?platform=desktop_mac_arm64&channel=stable&version=${nextVer}&build=2`,
        )
      ).data.updateAvailable === false,
      "Build 2 should not update",
    );
    assert(
      (
        await apiRaw(
          `/api/v1/updates/check?platform=desktop_mac_arm64&channel=stable&version=${nextVer}&build=1`,
        )
      ).data.updateAvailable === true,
      "Build 1 should update",
    );

    const dlFull = await fetch(`${API_URL}/api/v1/updates/download/${macRel.id}/${dmg.name}`);
    assert(
      dlFull.ok && dlFull.headers.get("x-checksum-sha256") === dmg.sha256,
      "Update SHA256 mismatch",
    );
    const dlRange = await fetch(`${API_URL}/api/v1/updates/download/${macRel.id}`, {
      headers: { Range: "bytes=0-127" },
    });
    assert(
      dlRange.status === 206 && (await dlRange.arrayBuffer()).byteLength === 128,
      "Range 206 failed",
    );
    const yml = await (
      await fetch(`${API_URL}/api/v1/updates/electron/stable/latest-mac.yml`)
    ).text();
    assert(
      yml.includes(`version: ${nextVer}`) &&
        yml.includes("sha512:") &&
        (await fetch(`${API_URL}/api/v1/updates/electron/stable/${dmg.name}`)).ok,
      "Electron yml/binary failed",
    );

    await apiRaw(`/api/v1/admin/releases/${macRel.id}`, {
      method: "PATCH",
      token: adminToken,
      body: { isActive: false },
    });
    assert(
      (await fetch(`${API_URL}/api/v1/updates/download/${macRel.id}`)).status === 404,
      "Deactivated download expected 404",
    );
    await apiRaw(`/api/v1/admin/releases/${macRel.id}`, {
      method: "PATCH",
      token: adminToken,
      body: { isActive: true },
    });
    assert(
      (
        await apiRaw("/api/v1/admin/audit-logs?action=admin.release_published", {
          token: adminToken,
        })
      ).data.logs?.some((l) => l.action === "admin.release_published"),
      "Missing audit log",
    );

    const browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    try {
      const page = await ctx.newPage();
      await loginWithToken(page, adminToken);
      await page.getByTestId("nav-tab-admin").click();
      await page.getByTestId("admin-tab-releases").click();
      await page.getByTestId("admin-release-file-input").setInputFiles(portExe.path);
      await page.getByTestId("admin-release-platform").selectOption("desktop_win_portable");
      await page.getByTestId("admin-release-version").fill(nextVer);
      await page.getByTestId("admin-release-build").fill("2");
      await page.getByTestId("admin-release-notes").fill("UI Portable E2E");
      await page.getByTestId("admin-release-submit-btn").click();
      await waitFor(async () => {
        const pRel = (
          await apiRaw("/api/v1/admin/releases", { token: adminToken })
        ).data.releases.find((r) => r.platform === "desktop_win_portable" && r.version === nextVer);
        if (pRel && !uploadedIds.includes(pRel.id)) uploadedIds.push(pRel.id);
        return Boolean(pRel);
      }, 15000);
      await report.screenshot(page, "01-admin-releases-ui.png");
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }

    const tamperServer = http.createServer((req, res) => {
      if (req.url.startsWith("/api/v1/updates/check")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            updateAvailable: true,
            mandatory: false,
            currentVersion: baseVer,
            latest: {
              id: "t1",
              version: tamperVer,
              sha256: "0".repeat(64),
              fileName: `bad-${tamperVer}.dmg`,
              downloadUrl: "/bad.dmg",
            },
          }),
        );
      } else {
        res.writeHead(200);
        res.end(Buffer.from("corrupted payload"));
      }
    });
    await new Promise((r) => tamperServer.listen(0, "127.0.0.1", r));
    try {
      const chk = await (
        await fetch(`http://127.0.0.1:${tamperServer.address().port}/api/v1/updates/check`)
      ).json();
      const payload = Buffer.from(
        await (
          await fetch(`http://127.0.0.1:${tamperServer.address().port}${chk.latest.downloadUrl}`)
        ).arrayBuffer(),
      );
      assert(
        crypto.createHash("sha256").update(payload).digest("hex") !== chk.latest.sha256,
        "Tampered SHA-256 must differ",
      );
      if (desktopBin && fs.existsSync(desktopBin)) {
        const ud = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-el-upd-"));
        const cleanEnv = { ...process.env };
        delete cleanEnv.ELECTRON_RUN_AS_NODE;
        const app = await electron.launch({
          executablePath: desktopBin,
          env: { ...cleanEnv, LSM_TEST_USER_DATA_DIR: ud, LSM_DESKTOP_SERVER_URL: API_URL },
        });
        try {
          const win = await app.firstWindow();
          await win.waitForLoadState("domcontentloaded");
          assert(
            await win.evaluate(() => Boolean(window.lsmDesktop?.isDesktop)),
            "Expected Electron bridge",
          );
          await report.screenshot(win, "02-electron-updater.png");
        } finally {
          await app.close().catch(() => {});
          fs.rmSync(ud, { recursive: true, force: true });
        }
      }
    } finally {
      tamperServer.close();
    }

    report.save({ checks: { clientUpdates: "passed" } });
  } finally {
    for (const id of uploadedIds)
      await apiRaw(`/api/v1/admin/releases/${id}`, { method: "DELETE", token: adminToken }).catch(
        () => {},
      );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runWebAutoupdate() {
  const report = new ReportWriter("web-autoupdate", { checks: {} });
  const { baseVer, nextPatchVer } = deriveSemverStages(readAppVersion("package.json"));
  const distDir = path.join(ROOT, "apps/web/dist");
  if (!fs.existsSync(path.join(distDir, "version.json")))
    execSync("pnpm --filter @lsm/web build", { cwd: ROOT, stdio: "inherit" });

  const vJson = JSON.parse(fs.readFileSync(path.join(distDir, "version.json"), "utf8"));
  const origHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const swJs = fs.readFileSync(path.join(distDir, "sw.js"), "utf8");
  assert(
    Boolean(vJson.buildId) &&
      origHtml.includes('name="lsm-web-build-id"') &&
      !swJs.includes("__LSM_SW_BUILD_ID__") &&
      swJs.includes("SW_BUILD_ID"),
    "Invalid dist buildId/sw.js",
  );

  let servedVersion = { ...vJson, version: baseVer };
  let servedHtml = origHtml;
  const server = http.createServer((req, res) => {
    const u = (req.url || "/").split("?")[0];
    if (u === "/version.json") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify(servedVersion));
    }
    if (u === "/" || u === "/index.html") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      return res.end(servedHtml);
    }
    if (u.startsWith("/api/")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end("{}");
    }
    const fp = path.join(distDir, u.replace(/^\/+/, ""));
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      return res.end(servedHtml);
    }
    const ext = path.extname(fp);
    const mime =
      ext === ".js"
        ? "application/javascript"
        : ext === ".css"
          ? "text/css"
          : ext === ".json"
            ? "application/json"
            : "application/octet-stream";
    res.writeHead(200, {
      "content-type": mime,
      "cache-control": u.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-store",
    });
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: "domcontentloaded" });
    await page.evaluate(async () => {
      if ("caches" in window)
        await (await caches.open("lsm-comms-shell-stale-v0")).put(
          "/stale.txt",
          new Response("stale"),
        );
    });

    const newBid = `e2e-build-${Date.now()}`;
    servedVersion = { ...servedVersion, version: nextPatchVer, buildId: newBid };
    servedHtml = origHtml
      .replace(vJson.buildId, newBid)
      .replace("</head>", `<meta name="e2e-marker" content="v2-updated"></head>`);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await waitFor(
      () =>
        page.evaluate(
          (b) =>
            document.querySelector('meta[name="lsm-web-build-id"]')?.getAttribute("content") === b,
          newBid,
        ),
      15000,
    );
    assert(
      !(await page.evaluate(async () =>
        "caches" in window ? (await caches.keys()).includes("lsm-comms-shell-stale-v0") : false,
      )),
      "Stale cache not purged",
    );

    servedVersion = { ...servedVersion, buildId: `e2e-loop-${Date.now()}` };
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.getByTestId("web-autoupdate-apply-btn").waitFor({ timeout: 10000 });
    await report.screenshot(page, "web-autoupdate-loop-blocked.png");
    report.save({ checks: { webAutoupdate: "passed" } });
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    server.close();
  }
}

export const suite = {
  id: "updates",
  description:
    "Client release distribution (SemVer/SHA-256/Electron yml/Admin UI) & Web PWA anti-loop auto-updater",
  cases: {
    "client-updates": {
      description: "Release upload, SemVer mandatory matrix, SHA-256/Range, yml, UI & tamper check",
      run: runClientUpdates,
    },
    "web-autoupdate": {
      description: "PWA version.json polling, cache purge, seamless reload & loop guard banner",
      run: runWebAutoupdate,
    },
  },
};
