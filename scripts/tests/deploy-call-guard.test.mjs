import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const checkScript = path.join(repoRoot, "infra/deploy/check-active-calls.sh");
const autodeployScript = path.join(repoRoot, "infra/deploy/autodeploy.sh");

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function runBashAsync(scriptPath, args = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", [scriptPath, ...args], {
      cwd: repoRoot,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function runCheck(env, args = []) {
  return runBashAsync(checkScript, args, env);
}

test("check-active-calls.sh: allows deploy when API and ai-agent are idle, defers (75) when calls/AI active", async (t) => {
  let apiStatus = 200;
  let apiBody = JSON.stringify({ safeToDeploy: true, summary: "No active meetings" });
  let aiSessions = 0;

  const srv = await startMockServer((req, res) => {
    if (req.url === "/internal/deploy-readiness") {
      res.writeHead(apiStatus, { "Content-Type": "application/json" });
      res.end(apiBody);
      return;
    }
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", activeSessions: aiSessions }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  t.after(() => srv.close());

  const baseEnv = {
    DEPLOY_READINESS_URL: `${srv.baseUrl}/internal/deploy-readiness`,
    AI_AGENT_HEALTH_URL: `${srv.baseUrl}/health`,
  };

  // Idle -> exit 0
  const idle = await runCheck(baseEnv);
  assert.equal(idle.status, 0, idle.stderr);
  assert.match(idle.stdout, /No active meetings/);

  // Active meeting in API -> exit 75
  apiBody = JSON.stringify({
    safeToDeploy: false,
    summary: "2 active room(s) (7 participant(s))",
  });
  const busyApi = await runCheck(baseEnv);
  assert.equal(busyApi.status, 75);
  assert.match(busyApi.stdout, /2 active room\(s\)/);

  // Forced bypass -> exit 0 even during active meeting
  const forced = await runCheck(baseEnv, ["--force"]);
  assert.equal(forced.status, 0);
  assert.match(forced.stdout, /forced bypass/);

  // API idle, but ai-agent reports activeSessions > 0 -> exit 75
  apiBody = JSON.stringify({ safeToDeploy: true, summary: "No active meetings" });
  aiSessions = 1;
  const busyAi = await runCheck(baseEnv);
  assert.equal(busyAi.status, 75);
  assert.match(busyAi.stdout, /1 active AI agent session/);

  // Legacy API (404) with idle ai-agent -> exit 0; with busy ai-agent -> exit 75
  apiStatus = 404;
  apiBody = "Not Found";
  const legacyBusy = await runCheck(baseEnv);
  assert.equal(legacyBusy.status, 75);
  aiSessions = 0;
  const legacyIdle = await runCheck(baseEnv);
  assert.equal(legacyIdle.status, 0);

  // Fail-safe on HTTP 500 or malformed JSON -> exit 75
  apiStatus = 500;
  apiBody = "internal error";
  assert.equal((await runCheck(baseEnv)).status, 75);
  apiStatus = 200;
  apiBody = "not-json";
  assert.equal((await runCheck(baseEnv)).status, 75);
});

test("check-active-calls.sh: --confirm-quiet re-checks and catches a call starting during quiet window", async (t) => {
  let probeCount = 0;
  const srv = await startMockServer((req, res) => {
    if (req.url === "/internal/deploy-readiness") {
      probeCount += 1;
      const safe = probeCount === 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          safeToDeploy: safe,
          summary: safe ? "Idle" : "1 active room(s) (1 participant(s))",
        }),
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", activeSessions: 0 }));
  });
  t.after(() => srv.close());

  const res = await runCheck(
    {
      DEPLOY_READINESS_URL: `${srv.baseUrl}/internal/deploy-readiness`,
      AI_AGENT_HEALTH_URL: `${srv.baseUrl}/health`,
    },
    ["--confirm-quiet", "1"],
  );
  assert.equal(res.status, 75);
  assert.equal(probeCount, 2);
});

test("autodeploy.sh: defers commit while call guard returns 75 and deploys automatically after meeting ends", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-autodeploy-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const originDir = path.join(tmp, "origin.git");
  const workDir = path.join(tmp, "work");
  const stateDir = path.join(tmp, "state");
  const deployDir = path.join(tmp, "deploy");
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(deployDir, { recursive: true });

  const git = (cwd, args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
    return r.stdout.trim();
  };

  git(tmp, ["init", "--bare", originDir]);
  git(workDir, ["init", "-b", "main"]);
  git(workDir, ["config", "user.email", "test@example.com"]);
  git(workDir, ["config", "user.name", "Test"]);
  for (const rel of [
    "docker-compose.prod.yml",
    "Dockerfile.api",
    "Dockerfile.web",
    "packages/shared/package.json",
    "apps/api/package.json",
    "apps/web/package.json",
    "infra/deploy/rsync-exclude",
  ]) {
    const abs = path.join(workDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, rel.endsWith(".json") ? "{}\n" : "# test\n");
  }
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "initial deployable commit"]);
  git(workDir, ["remote", "add", "origin", originDir]);
  git(workDir, ["push", "-u", "origin", "main"]);
  const headSha = git(workDir, ["rev-parse", "HEAD"]);

  // Controllable mock call guard and mock deploy script
  const guardModeFile = path.join(tmp, "guard_mode");
  const deployModeFile = path.join(tmp, "deploy_mode");
  const deployLogFile = path.join(tmp, "deploy_calls.log");
  fs.writeFileSync(guardModeFile, "busy");
  fs.writeFileSync(deployModeFile, "ok");

  const mockGuard = path.join(tmp, "mock-guard.sh");
  fs.writeFileSync(
    mockGuard,
    `#!/usr/bin/env bash
mode=$(cat "${guardModeFile}")
if [[ "$mode" == "busy" ]]; then
  echo "1 active room(s) (3 participant(s))"
  exit 75
fi
echo "No active meetings"
exit 0
`,
    { mode: 0o755 },
  );

  const mockDeploy = path.join(tmp, "mock-deploy.sh");
  fs.writeFileSync(
    mockDeploy,
    `#!/usr/bin/env bash
echo "$1" >> "${deployLogFile}"
mode=$(cat "${deployModeFile}")
if [[ "$mode" == "defer" ]]; then
  exit 75
fi
exit 0
`,
    { mode: 0o755 },
  );

  const cfgFile = path.join(tmp, "config.env");
  fs.writeFileSync(
    cfgFile,
    [
      `REPO_URL=${originDir}`,
      "BRANCH=main",
      `DEPLOY_DIR=${deployDir}`,
      `STATE_DIR=${stateDir}`,
      `CHECK_ACTIVE_CALLS_SCRIPT=${mockGuard}`,
      `DEPLOY_SCRIPT_OVERRIDE=${mockDeploy}`,
    ].join("\n"),
  );

  const shimBin = path.join(tmp, "bin");
  fs.mkdirSync(shimBin, { recursive: true });
  // macOS lacks util-linux flock; provide a no-op shim for single-process tests when absent.
  if (spawnSync("sh", ["-c", "command -v flock >/dev/null 2>&1"]).status !== 0) {
    fs.writeFileSync(path.join(shimBin, "flock"), "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
  }
  const testEnv = { PATH: `${shimBin}:${process.env.PATH ?? ""}` };

  const runAutodeploy = (extraArgs = []) =>
    runBashAsync(autodeployScript, ["--config", cfgFile, ...extraArgs], testEnv);

  // 1. Meeting active -> Gate 1 defers without running deploy or writing last_failed_sha
  const r1 = await runAutodeploy();
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /deferring/);
  assert.equal(fs.existsSync(deployLogFile), false);
  assert.equal(fs.existsSync(path.join(stateDir, "state/last_failed_sha")), false);
  assert.equal(fs.existsSync(path.join(stateDir, "state/last_deployed_sha")), false);
  assert.equal(fs.readFileSync(path.join(stateDir, "state/deferred_sha"), "utf8").trim(), headSha);

  // 2. Meeting ends, but a new meeting starts during build -> Gate 2 returns 75 -> still NOT failed
  fs.writeFileSync(guardModeFile, "idle");
  fs.writeFileSync(deployModeFile, "defer");
  const r2 = await runAutodeploy();
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /deferred/);
  assert.equal(fs.existsSync(path.join(stateDir, "state/last_failed_sha")), false);
  assert.equal(fs.existsSync(path.join(stateDir, "state/last_deployed_sha")), false);
  assert.equal(fs.readFileSync(path.join(stateDir, "state/deferred_sha"), "utf8").trim(), headSha);

  // 3. Meeting finishes -> next tick automatically completes deployment and clears deferred state
  fs.writeFileSync(deployModeFile, "ok");
  const r3 = await runAutodeploy();
  assert.equal(r3.status, 0, r3.stderr);
  assert.match(r3.stdout, /completed/);
  assert.equal(
    fs.readFileSync(path.join(stateDir, "state/last_deployed_sha"), "utf8").trim(),
    headSha,
  );
  assert.equal(fs.existsSync(path.join(stateDir, "state/deferred_sha")), false);
});
