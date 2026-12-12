#!/usr/bin/env node
/**
 * Configures Git to use repository-tracked hooks in `.githooks/` and ensures
 * hook scripts are executable. Safe to invoke from `package.json#prepare`.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");
const gitPath = path.join(repoRoot, ".git");
const hooksDir = path.join(repoRoot, ".githooks");
const hookFiles = ["pre-commit", "pre-push"];

const ciEnv = (process.env.CI ?? "").toLowerCase();
if (ciEnv === "true" || ciEnv === "1" || !fs.existsSync(gitPath) || !fs.existsSync(hooksDir)) {
  process.exit(0);
}

for (const name of hookFiles) {
  const hookPath = path.join(hooksDir, name);
  if (fs.existsSync(hookPath) && process.platform !== "win32") {
    fs.chmodSync(hookPath, 0o755);
  }
}

const result = spawnSync("git", ["config", "core.hooksPath", ".githooks"], {
  cwd: repoRoot,
  encoding: "utf8",
});

if (result.error) {
  if ("code" in result.error && result.error.code === "ENOENT") {
    process.exit(0);
  }
  console.error(`[setup-hooks] Failed to configure git hooks: ${result.error.message}`);
  process.exit(1);
}

if (result.status !== 0) {
  const stderr = (result.stderr ?? "").trim();
  console.error(
    `[setup-hooks] git config core.hooksPath failed (exit ${result.status ?? 1})${stderr ? `: ${stderr}` : ""}`,
  );
  process.exit(result.status ?? 1);
}

console.log("[setup-hooks] Git hooks enabled (core.hooksPath=.githooks).");
