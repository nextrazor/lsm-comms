import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveDesktopBuildNumber } from "../../apps/desktop/scripts/build-main.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

test("resolveDesktopBuildNumber prioritizes env > desktop pkg > mobile versionCode > 1", () => {
  assert.equal(
    resolveDesktopBuildNumber({ envBuild: "42", pkgBuildNumber: 16, mobileVersionCode: 16 }),
    42,
  );
  assert.equal(
    resolveDesktopBuildNumber({ envBuild: undefined, pkgBuildNumber: 16, mobileVersionCode: 12 }),
    16,
  );
  assert.equal(
    resolveDesktopBuildNumber({ envBuild: "", pkgBuildNumber: undefined, mobileVersionCode: 16 }),
    16,
  );
  assert.equal(
    resolveDesktopBuildNumber({ envBuild: "0", pkgBuildNumber: -5, mobileVersionCode: "bad" }),
    1,
  );
});

test("desktop buildNumber matches mobile android.versionCode in repo manifests", () => {
  const desktopPkg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "apps/desktop/package.json"), "utf8"),
  );
  const mobileApp = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "apps/mobile/app.json"), "utf8"),
  );
  const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));

  assert.equal(desktopPkg.version, rootPkg.version);
  assert.equal(typeof desktopPkg.buildNumber, "number");
  assert.equal(desktopPkg.buildNumber, mobileApp.expo.android.versionCode);
});

test("bump-version.mjs keeps desktop buildNumber in sync with mobile android.versionCode", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-bump-version-"));
  try {
    const writeJson = (relPath, data) => {
      const fullPath = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    };
    const readJson = (relPath) => JSON.parse(fs.readFileSync(path.join(tmpDir, relPath), "utf8"));

    writeJson("package.json", { name: "root", version: "0.2.13" });
    writeJson("apps/web/package.json", { name: "@lsm/web", version: "0.2.13" });
    writeJson("apps/api/package.json", { name: "@lsm/api", version: "0.2.13" });
    writeJson("apps/desktop/package.json", {
      name: "@lsm/desktop",
      version: "0.2.13",
      buildNumber: 16,
    });
    writeJson("apps/mobile/package.json", { name: "@lsm/mobile", version: "0.2.13" });
    writeJson("apps/mobile/app.json", {
      expo: { version: "0.2.13", android: { versionCode: 16 } },
    });

    const scriptPath = path.join(REPO_ROOT, "scripts/bump-version.mjs");
    const autoInc = spawnSync(process.execPath, [scriptPath, "0.2.14"], {
      cwd: tmpDir,
      encoding: "utf8",
    });
    assert.equal(autoInc.status, 0, autoInc.stderr);
    assert.equal(readJson("apps/desktop/package.json").version, "0.2.14");
    assert.equal(readJson("apps/desktop/package.json").buildNumber, 17);
    assert.equal(readJson("apps/mobile/app.json").expo.android.versionCode, 17);

    const explicit = spawnSync(process.execPath, [scriptPath, "0.2.14", "--build", "25"], {
      cwd: tmpDir,
      encoding: "utf8",
    });
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.equal(readJson("apps/desktop/package.json").buildNumber, 25);
    assert.equal(readJson("apps/mobile/app.json").expo.android.versionCode, 25);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
