#!/usr/bin/env node
/**
 * Runs TypeScript unit tests via `tsx --test`, script harness tests via `node --test`,
 * and Python worker tests via `unittest`.
 * Optional CLI filter argument matches substrings of discovered test paths.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");
const filter = (process.argv.slice(2).find((a) => !a.startsWith("-")) || "").trim().toLowerCase();

function discoverTsTestFiles() {
  const found = [];
  for (const baseDir of ["packages", "apps"]) {
    const absBase = path.join(repoRoot, baseDir);
    if (!fs.existsSync(absBase)) continue;
    for (const entry of fs.readdirSync(absBase, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const testsDir = path.join(absBase, entry.name, "tests");
      if (!fs.existsSync(testsDir)) continue;
      for (const file of fs.readdirSync(testsDir, { withFileTypes: true })) {
        if (file.isFile() && file.name.endsWith(".test.ts")) {
          found.push(path.join(baseDir, entry.name, "tests", file.name));
        }
      }
    }
  }
  const scriptsTestsDir = path.join(repoRoot, "scripts/tests");
  if (fs.existsSync(scriptsTestsDir)) {
    for (const file of fs.readdirSync(scriptsTestsDir, { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith(".test.ts")) {
        found.push(path.join("scripts/tests", file.name));
      }
    }
  }
  return found.sort();
}

function discoverScriptMjsTestFiles() {
  const scriptsTestsDir = path.join(repoRoot, "scripts/tests");
  if (!fs.existsSync(scriptsTestsDir)) return [];
  return fs
    .readdirSync(scriptsTestsDir, { withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".test.mjs"))
    .map((f) => path.join("scripts/tests", f.name))
    .sort();
}

function discoverPyTestFiles() {
  const scriptsDir = path.join(repoRoot, "apps/ai-agent/scripts");
  if (!fs.existsSync(scriptsDir)) return [];
  return fs
    .readdirSync(scriptsDir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^test_.*_worker\.py$/.test(f.name))
    .map((f) => path.join("apps/ai-agent/scripts", f.name))
    .sort();
}

function resolveTsxCommand() {
  const binName = process.platform === "win32" ? "tsx.cmd" : "tsx";
  for (const rel of [
    path.join("node_modules/.bin", binName),
    path.join("apps/api/node_modules/.bin", binName),
    path.join("apps/web/node_modules/.bin", binName),
  ]) {
    const abs = path.join(repoRoot, rel);
    if (fs.existsSync(abs)) return { cmd: abs, prefixArgs: [] };
  }
  return { cmd: "pnpm", prefixArgs: ["exec", "tsx"] };
}

function runStep(label, command, args) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(command, args, { cwd: repoRoot, stdio: "inherit", env: process.env });
  if (res.error) {
    console.error(`[unit-tests] Failed to run ${command}: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`[unit-tests] ${label} exited with code ${res.status ?? 1}`);
    process.exit(res.status ?? 1);
  }
}

const matchesFilter = (file) => !filter || file.replace(/\\/g, "/").toLowerCase().includes(filter);
const tsTestFiles = discoverTsTestFiles().filter(matchesFilter);
const scriptMjsTestFiles = discoverScriptMjsTestFiles().filter(matchesFilter);
const pyTestFiles = discoverPyTestFiles().filter(matchesFilter);

if (tsTestFiles.length === 0 && scriptMjsTestFiles.length === 0 && pyTestFiles.length === 0) {
  console.error(
    filter
      ? `[unit-tests] No unit test files matched filter "${filter}"`
      : "[unit-tests] No TypeScript, Script, or Python unit test files discovered",
  );
  process.exit(1);
}

if (tsTestFiles.length > 0) {
  console.log(`[unit-tests] Discovered ${tsTestFiles.length} TypeScript test files:`);
  for (const file of tsTestFiles) console.log(`  - ${file}`);
  const { cmd, prefixArgs } = resolveTsxCommand();
  runStep("TypeScript Unit Tests (tsx --test)", cmd, [...prefixArgs, "--test", ...tsTestFiles]);
}

if (scriptMjsTestFiles.length > 0) {
  console.log(`\n[unit-tests] Discovered ${scriptMjsTestFiles.length} Script harness test files:`);
  for (const file of scriptMjsTestFiles) console.log(`  - ${file}`);
  runStep("Script Harness Unit Tests (node --test)", process.execPath, [
    "--test",
    ...scriptMjsTestFiles,
  ]);
}

if (pyTestFiles.length > 0) {
  console.log(`\n[unit-tests] Discovered ${pyTestFiles.length} Python worker test files:`);
  for (const file of pyTestFiles) console.log(`  - ${file}`);
  const pythonBin = process.env.PYTHON_BIN || "python3";
  runStep("Python AI Worker Unit Tests (unittest)", pythonBin, [
    "-m",
    "unittest",
    "-v",
    ...pyTestFiles,
  ]);
}

console.log("\n[unit-tests] All unit test suites passed.");
