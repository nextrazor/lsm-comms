import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const GUARDRAILS_SRC = path.join(REPO_ROOT, "scripts/guardrails.mjs");
const ISOLATED_GIT_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
);

const createdTempDirs = [];

after(() => {
  for (const dir of createdTempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempGuardrailsRepo(initialOverrides = {}, initialTestOverrides = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lsm-guardrails-test-")));
  createdTempDirs.push(dir);

  execFileSync("git", ["init", "-q"], { cwd: dir, env: ISOLATED_GIT_ENV });
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.copyFileSync(GUARDRAILS_SRC, path.join(dir, "scripts/guardrails.mjs"));

  const baselinePath = path.join(dir, "scripts/guardrails-baseline.json");
  fs.writeFileSync(
    baselinePath,
    `${JSON.stringify(
      {
        maxLinesDefault: 600,
        overrides: initialOverrides,
        maxTestLinesDefault: 650,
        testOverrides: initialTestOverrides,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  function writeFile(relPath, content) {
    const abs = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
    return abs;
  }

  const readBaselineJson = () => JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const run = (args = []) =>
    spawnSync(process.execPath, [path.join(dir, "scripts/guardrails.mjs"), ...args], {
      cwd: dir,
      env: ISOLATED_GIT_ENV,
      encoding: "utf8",
    });

  return { dir, baselinePath, writeFile, readBaselineJson, run };
}

const makeLines = (count, prefix = "export const line") =>
  `${Array.from({ length: count }, (_, i) => `${prefix}${i + 1} = ${i + 1};`).join("\n")}\n`;

function makeValidTestFile(totalLines) {
  const header = [
    'import assert from "node:assert/strict";',
    'import test from "node:test";',
    'import { compute } from "../src/ok.js";',
    'test("computes expected value", () => { assert.equal(compute(2), 4); });',
  ];
  const pad = Array.from(
    { length: Math.max(0, totalLines - header.length) },
    (_, i) => `const p${i} = ${i};`,
  );
  return `${[...header, ...pad].join("\n")}\n`;
}

describe("guardrails.mjs — architectural & security gates", () => {
  it("passes on a clean isolated git repository", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile("packages/shared/src/ok.ts", "export const version = 1;\n");
    repo.writeFile(
      "apps/web/src/ok.ts",
      'import { version } from "@lsm/shared";\nexport { version };\n',
    );
    repo.writeFile("apps/api/src/services/ok.ts", "export const ok = 1;\n");
    repo.writeFile("apps/api/src/routes/ok.ts", 'import "../services/ok";\n');
    repo.writeFile(".env.example", "DATABASE_URL=postgres://localhost/lsm\n");

    const res = repo.run();
    assert.equal(res.status, 0, `Expected pass, stderr: ${res.stderr}`);
    assert.match(res.stdout, /\[guardrails\] PASS \(repo\)/);
  });

  it("catches zero-suppression violations (biome, ts suppressions, explicit any) and ignores comments/strings", () => {
    const repo = createTempGuardrailsRepo();
    const biomeSup = ["biome", "ignore"].join("-");
    const tsSup = ["@ts", "ignore"].join("-");
    const tsExpect = ["@ts", "expect", "error"].join("-");

    // Comments/strings containing ": any" must NOT false-positive.
    repo.writeFile(
      "apps/web/src/clean-comments.ts",
      [
        "// Documentation note: avoid using : any or as any in code",
        'export const note = "do not cast x as any or type y: any";',
        "export const safe: unknown = 42;",
        "",
      ].join("\n"),
    );
    const cleanRes = repo.run();
    assert.equal(cleanRes.status, 0, `Comments/strings should not fail: ${cleanRes.stderr}`);

    // Real violations must all be caught.
    repo.writeFile(
      "apps/web/src/suppressions.ts",
      [
        `// ${biomeSup} lint/suspicious/noExplicitAny: bypass`,
        `// ${tsSup}`,
        `// ${tsExpect}`,
        "export function bad(x: any) {",
        "  return x as any;",
        "}",
        "",
      ].join("\n"),
    );

    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /\[zero-suppression\].*suppression/);
    assert.match(res.stderr, /\[zero-suppression\].*explicit any/);
    assert.ok(res.stderr.includes(biomeSup));
    assert.ok(res.stderr.includes(tsSup));
    assert.ok(res.stderr.includes(tsExpect));
  });

  it("does not let TSX closing tags blind Gate 1 or Gate 2 on the same line", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile(
      "apps/web/src/clean-tsx.tsx",
      'export const isUrl = (u: string) => /^https?:\\/\\//i.test(u.replace(/>/g, "&gt;"));\n',
    );
    assert.equal(repo.run().status, 0);

    repo.writeFile(
      "apps/web/src/tsx-blinding.tsx",
      [
        "export function View(x: unknown) { return <div>hi</div> && (x as any); }",
        'export const el = <span>x</span>; require("@lsm/api");',
        "",
      ].join("\n"),
    );
    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /tsx-blinding\.tsx:1 \[zero-suppression\].*explicit any/);
    assert.match(res.stderr, /tsx-blinding\.tsx:2 \[module-boundaries\].*@lsm\/api/);
  });

  it("catches Python comment suppressions while ignoring string literals", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile(
      "apps/ai-agent/scripts/clean_py.py",
      '# Note: avoid adding type: ignore or noqa in comments\nMSG = "# type: ignore # pyright: ignore # noqa"\nDOC = """\n# type: ignore\n# noqa: F401\n"""\n',
    );
    assert.equal(repo.run().status, 0);

    repo.writeFile(
      "apps/ai-agent/scripts/bad_py.py",
      "a = 1  # type: ignore[assignment]\nb = 2  # pyright: ignore[reportGeneralTypeIssues]\nc = 3  # noqa: F401\n",
    );
    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /bad_py\.py:1 \[zero-suppression\].*type: ignore/);
    assert.match(res.stderr, /bad_py\.py:2 \[zero-suppression\].*pyright: ignore/);
    assert.match(res.stderr, /bad_py\.py:3 \[zero-suppression\].*noqa/);
  });

  it("catches forbidden cross-layer module boundary imports", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile("packages/shared/src/bad.ts", 'import React from "react";\nexport { React };\n');
    repo.writeFile("apps/web/src/bad.ts", 'import { x } from "@lsm/api";\nexport { x };\n');
    repo.writeFile(
      "apps/mobile/src/bad.ts",
      'import { y } from "../../web/src/App";\nexport { y };\n',
    );
    repo.writeFile(
      "apps/api/src/bad.ts",
      'import electron from "electron";\nexport { electron };\n',
    );
    repo.writeFile("apps/api/src/services/bad.ts", 'import "../routes/ok";\n');

    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /packages\/shared\/src\/bad\.ts:1 \[module-boundaries\]/);
    assert.match(res.stderr, /apps\/web\/src\/bad\.ts:1 \[module-boundaries\]/);
    assert.match(res.stderr, /apps\/mobile\/src\/bad\.ts:1 \[module-boundaries\]/);
    assert.match(res.stderr, /apps\/api\/src\/bad\.ts:1 \[module-boundaries\]/);
    assert.match(res.stderr, /apps\/api\/src\/services\/bad\.ts:1 \[module-boundaries\]/);
  });

  it("catches duplicate DTO and auth token contract redeclarations", () => {
    const repo = createTempGuardrailsRepo();
    // Canonical locations are allowed.
    repo.writeFile(
      "packages/shared/src/types.ts",
      "export interface ChatMessageDTO { id: string; }\n",
    );
    repo.writeFile(
      "apps/api/src/services/auth.ts",
      "export interface UserTokenPayload { sub: string; }\n",
    );
    assert.equal(repo.run().status, 0);

    // Redeclarations outside canonical locations must fail.
    repo.writeFile("apps/web/src/dup-dto.ts", "export interface ChatMessageDTO { id: string; }\n");
    repo.writeFile(
      "apps/api/src/routes/dup-auth.ts",
      "export type UserTokenPayload = { sub: string };\n",
    );

    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /apps\/web\/src\/dup-dto\.ts:1 \[contract-ssot\]/);
    assert.match(res.stderr, /apps\/api\/src\/routes\/dup-auth\.ts:1 \[contract-ssot\]/);
  });

  it("catches forbidden paths and secret content patterns with redacted output", () => {
    const repo = createTempGuardrailsRepo();
    const fakeOpenAi = ["sk", "proj", "0123456789abcdef0123456789"].join("-");
    const fakeGhPat = ["ghp", "abcdefghijklmnopqrstuvwxyz012345"].join("_");
    const fakeAws = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    const fakePemHeader = ["-----BEGIN RSA", "PRIVATE KEY-----"].join(" ");
    const fakeSshPath = ["~/.ssh/", "corp_prod_key"].join("");

    repo.writeFile(".env.local", "SECRET=1\n");
    repo.writeFile("tmp/artifact.txt", "temp\n");
    repo.writeFile("certs/server.pem", "not-real\n");
    repo.writeFile(
      "apps/api/src/leaked.ts",
      [
        `const a = "${fakeOpenAi}";`,
        `const b = "${fakeGhPat}";`,
        `const c = "${fakeAws}";`,
        `const d = "${fakePemHeader}";`,
        `const e = "${fakeSshPath}";`,
        "export { a, b, c, d, e };",
        "",
      ].join("\n"),
    );

    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /\.env\.local:1 \[secret-hygiene\]/);
    assert.match(res.stderr, /tmp\/artifact\.txt:1 \[secret-hygiene\]/);
    assert.match(res.stderr, /certs\/server\.pem:1 \[secret-hygiene\]/);
    assert.match(res.stderr, /apps\/api\/src\/leaked\.ts:1 \[secret-hygiene\]/);
    assert.match(res.stderr, /apps\/api\/src\/leaked\.ts:2 \[secret-hygiene\]/);
    assert.match(res.stderr, /apps\/api\/src\/leaked\.ts:3 \[secret-hygiene\]/);
    assert.match(res.stderr, /apps\/api\/src\/leaked\.ts:4 \[secret-hygiene\]/);
    assert.match(res.stderr, /apps\/api\/src\/leaked\.ts:5 \[secret-hygiene\]/);
    // Ensure matched secret material is redacted from stderr output.
    assert.equal(res.stderr.includes(fakeOpenAi), false);
    assert.equal(res.stderr.includes(fakeGhPat), false);
  });

  it("enforces file-size ratchet limits for source (>600) and test (>650) files", () => {
    const repo = createTempGuardrailsRepo(
      { "apps/web/src/legacy.ts": 620 },
      { "apps/web/tests/legacy.test.ts": 680 },
    );
    repo.writeFile("apps/web/src/legacy.ts", makeLines(620));
    repo.writeFile("apps/web/tests/legacy.test.ts", makeValidTestFile(680));
    repo.writeFile("apps/web/tests/ok.test.ts", makeValidTestFile(650));
    assert.equal(repo.run().status, 0);

    // Growing baselined source/test by 1 line or adding new oversized source/test must fail.
    repo.writeFile("apps/web/src/legacy.ts", makeLines(621));
    repo.writeFile("apps/api/src/oversized-new.ts", makeLines(605));
    repo.writeFile("apps/web/tests/legacy.test.ts", makeValidTestFile(681));
    repo.writeFile("apps/api/tests/oversized-new.test.ts", makeValidTestFile(655));

    const res = repo.run();
    assert.equal(res.status, 1);
    assert.match(res.stderr, /apps\/web\/src\/legacy\.ts:1 \[file-size-ratchet\].*621 lines.*620/);
    assert.match(
      res.stderr,
      /apps\/api\/src\/oversized-new\.ts:1 \[file-size-ratchet\].*605 lines.*600/,
    );
    assert.match(
      res.stderr,
      /apps\/web\/tests\/legacy\.test\.ts:1 \[test-quality\].*681 lines.*680/,
    );
    assert.match(
      res.stderr,
      /apps\/api\/tests\/oversized-new\.test\.ts:1 \[test-quality\].*655 lines.*650/,
    );
  });
});

describe("guardrails.mjs --update-baseline — strict tighten-only ratchet", () => {
  it("tightens shrunk source & test files, refuses raises by default, and allows raises only with --allow-raise", () => {
    const repo = createTempGuardrailsRepo(
      { "apps/web/src/big.ts": 650, "apps/api/src/shrink-under-default.ts": 620 },
      { "apps/web/tests/big.test.ts": 700, "apps/api/tests/shrink.test.ts": 670 },
    );

    // 1. Shrink source & test files below baseline/default.
    repo.writeFile("apps/web/src/big.ts", makeLines(630));
    repo.writeFile("apps/api/src/shrink-under-default.ts", makeLines(500));
    repo.writeFile("apps/web/tests/big.test.ts", makeValidTestFile(680));
    repo.writeFile("apps/api/tests/shrink.test.ts", makeValidTestFile(600));

    const tightenRes = repo.run(["--update-baseline"]);
    assert.equal(tightenRes.status, 0, `Expected tighten-only pass, stderr: ${tightenRes.stderr}`);
    assert.match(tightenRes.stdout, /tighten-only/);
    assert.deepEqual(repo.readBaselineJson(), {
      maxLinesDefault: 600,
      overrides: { "apps/web/src/big.ts": 630 },
      maxTestLinesDefault: 650,
      testOverrides: { "apps/web/tests/big.test.ts": 680 },
    });

    // 2. Grow baselined source & test files: --update-baseline MUST refuse!
    repo.writeFile("apps/web/src/big.ts", makeLines(645));
    repo.writeFile("apps/web/tests/big.test.ts", makeValidTestFile(695));
    const refuseGrowRes = repo.run(["--update-baseline"]);
    assert.equal(refuseGrowRes.status, 1);
    assert.match(refuseGrowRes.stderr, /REFUSED.*tighten-only/);
    assert.match(refuseGrowRes.stderr, /\[grown\] apps\/web\/src\/big\.ts: 645 lines.*630/);
    assert.match(refuseGrowRes.stderr, /\[grown\] apps\/web\/tests\/big\.test\.ts: 695 lines.*680/);
    assert.deepEqual(repo.readBaselineJson().testOverrides, { "apps/web/tests/big.test.ts": 680 });

    // 3. Add brand-new oversized source & test files: --update-baseline MUST refuse!
    repo.writeFile("apps/web/src/big.ts", makeLines(630));
    repo.writeFile("apps/web/tests/big.test.ts", makeValidTestFile(680));
    repo.writeFile("apps/api/src/brand-new-huge.ts", makeLines(615));
    repo.writeFile("apps/api/tests/brand-new-huge.test.ts", makeValidTestFile(665));
    const refuseNewRes = repo.run(["--update-baseline"]);
    assert.equal(refuseNewRes.status, 1);
    assert.match(
      refuseNewRes.stderr,
      /\[new\]\s+apps\/api\/src\/brand-new-huge\.ts: 615 lines.*600/,
    );
    assert.match(
      refuseNewRes.stderr,
      /\[new\]\s+apps\/api\/tests\/brand-new-huge\.test\.ts: 665 lines.*650/,
    );

    // 4. --allow-raise without --update-baseline must fail with exit code 2.
    const badFlagRes = repo.run(["--allow-raise"]);
    assert.equal(badFlagRes.status, 2);
    assert.match(
      badFlagRes.stderr,
      /--allow-raise can only be used together with --update-baseline/,
    );

    // 5. --update-baseline --allow-raise permits raising and adding both source & test entries.
    repo.writeFile("apps/web/src/big.ts", makeLines(645));
    repo.writeFile("apps/web/tests/big.test.ts", makeValidTestFile(695));
    const allowRes = repo.run(["--update-baseline", "--allow-raise"]);
    assert.equal(allowRes.status, 0, `Expected --allow-raise pass, stderr: ${allowRes.stderr}`);
    assert.match(allowRes.stdout, /allow-raise/);
    assert.deepEqual(repo.readBaselineJson(), {
      maxLinesDefault: 600,
      overrides: { "apps/api/src/brand-new-huge.ts": 615, "apps/web/src/big.ts": 645 },
      maxTestLinesDefault: 650,
      testOverrides: {
        "apps/api/tests/brand-new-huge.test.ts": 665,
        "apps/web/tests/big.test.ts": 695,
      },
    });
  });
});

describe("guardrails.mjs — Gate 6 (test-quality anti-slop)", () => {
  it("passes on behavioral JS/TS, script & Python tests, emits telemetry, and accepts -- passthrough", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile(
      "apps/web/tests/good.test.ts",
      `import assert from "node:assert/strict";
import test from "node:test";
import { formatName } from "../src/fmt.js";
function assertValidUser(u: { id: string }) { assert.equal(u.id.length > 0, true); }
test("formats name and cleans up", async (t) => {
  t.after(() => Promise.resolve().catch(() => {}));
  assert.equal(formatName("ada"), "Ada");
  assert.notEqual("alpha", "beta");
  assert.ok(formatName.length >= 1);
  assertValidUser({ id: "u1" });
});\n`,
    );
    repo.writeFile(
      "scripts/tests/good.test.mjs",
      `import assert from "node:assert/strict";\nimport test from "node:test";\nimport { helper } from "../helper.mjs";\ntest("helper returns doubled value", () => { assert.equal(helper(3), 6); });\n`,
    );
    repo.writeFile(
      "apps/ai-agent/scripts/test_good_worker.py",
      `import unittest\nimport stt_worker\nclass TestGood(unittest.TestCase):\n    def test_behavior(self):\n        self.assertEqual(stt_worker.run("hi"), "HI")\n`,
    );

    const res = repo.run(["--"]);
    assert.equal(res.status, 0, `Expected Gate 6 pass, stderr: ${res.stderr}`);
    assert.match(res.stdout, /tests: 3 files \/ 3 cases \/ 6 asserts/);
    assert.equal(repo.run(["--", "--staged"]).status, 0);
  });

  it("catches JS/TS skips, zero-asserts, tautologies, existence-only, empty catch, missing SUT, duplicate & copy-paste tests", () => {
    const repo = createTempGuardrailsRepo();
    const copyBody = (tag) => `  const seed = "${tag}";
  const input = { userId: seed, roomId: seed, role: seed };
  const s1 = transform(input.userId);
  const s2 = transform(input.roomId);
  const s3 = transform(input.role);
  const parts = [s1, s2, s3].join(":").split(":");
  const count = parts.length;
  const total = count + s1.length;
  assert.equal(count, 3);
  assert.ok(total >= 3);
  assert.equal(parts[0], s1);
  assert.equal(parts[2], s3);`;

    repo.writeFile(
      "apps/web/tests/slop.test.ts",
      `import assert from "node:assert/strict";
import test, { describe, it } from "node:test";
import { transform } from "../src/transform.js";
test.skip("skipped call", () => { assert.equal(transform("a"), "a"); });
describe.skip("skipped suite", () => {});
it("opt skip", { skip: true }, () => { assert.equal(transform("b"), "b"); });
test("opt todo", { todo: true }, () => { assert.equal(transform("c"), "c"); });
test("zero assertions", () => { transform("noop"); });
test("tautologies", () => {
  const x = transform("x");
  assert.ok(true);
  assert.equal(true, true);
  assert.strictEqual(1, 1);
  assert.equal(x, x);
});
test("existence only", () => { assert.ok(typeof transform === "function"); assert.ok(transform); });
test("swallowed error", () => {
  try { transform("bad"); } catch {}
  try { transform("bad2"); } catch (_) {}
  assert.equal(transform("ok"), "ok");
});
test("dup title", () => { assert.equal(transform("d1"), "d1"); });
test("dup title", () => { assert.equal(transform("d2"), "d2"); });
test("copy block one", () => {\n${copyBody("alpha")}\n});
test("copy block two", () => {\n${copyBody("beta")}\n});\n`,
    );
    const orphanTest =
      'import assert from "node:assert/strict";\nimport test from "node:test";\ntest("local only", () => { assert.equal(2 + 2, 4); });\n';
    repo.writeFile("apps/api/tests/no-sut.test.ts", orphanTest);
    repo.writeFile("scripts/tests/no-sut.test.mjs", orphanTest);

    const res = repo.run();
    assert.equal(res.status, 1);
    for (const pattern of [
      /slop\.test\.ts:\d+ \[test-quality\] Skipped\/disabled\/focused test call "test\.skip\("/,
      /slop\.test\.ts:\d+ \[test-quality\] Skipped\/disabled\/focused test call "describe\.skip\("/,
      /slop\.test\.ts:\d+ \[test-quality\] Skipped\/disabled\/focused test option "\{ skip: \.\.\. \}"/,
      /slop\.test\.ts:\d+ \[test-quality\] Skipped\/disabled\/focused test option "\{ todo: \.\.\. \}"/,
      /slop\.test\.ts:\d+ \[test-quality\] Test "zero assertions" has 0 assertions/,
      /slop\.test\.ts:\d+ \[test-quality\] Tautological assertion "assert\.ok\(true\)"/,
      /slop\.test\.ts:\d+ \[test-quality\] Tautological self-equality "assert\.equal\(true, true\)"/,
      /slop\.test\.ts:\d+ \[test-quality\] Tautological self-equality "assert\.strictEqual\(1, 1\)"/,
      /slop\.test\.ts:\d+ \[test-quality\] Tautological self-equality "assert\.equal\(x, x\)"/,
      /slop\.test\.ts:\d+ \[test-quality\] Test "existence only" only performs existence\/typeof/,
      /slop\.test\.ts:\d+ \[test-quality\] Empty catch block swallows errors/,
      /slop\.test\.ts:\d+ \[test-quality\] Duplicate test title "dup title"/,
      /slop\.test\.ts:\d+ \[test-quality\] Near-duplicate copy-paste test/,
      /apps\/api\/tests\/no-sut\.test\.ts:1 \[test-quality\] Test file must import at least one production module/,
      /scripts\/tests\/no-sut\.test\.mjs:1 \[test-quality\] Script test file must import or reference at least one \.\.\//,
    ]) {
      assert.match(res.stderr, pattern);
    }
  });

  it("catches Python skips, zero-asserts, tautologies, existence-only, except-pass, missing worker SUT & duplicate methods", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile(
      "apps/ai-agent/scripts/test_slop_worker.py",
      `import unittest
class TestSlop(unittest.TestCase):
    @unittest.skip("nope")
    def test_skipped(self):
        self.skipTest("later")
        self.assertEqual(1 + 1, 2)
    def test_zero(self):
        val = 1 + 1
    def test_tautology(self):
        x = 42
        self.assertTrue(True)
        self.assertEqual(x, x)
    def test_exist_only(self):
        obj = object()
        self.assertIsNotNone(obj)
    def test_swallow(self):
        try:
            int("x")
        except ValueError:
            pass
        self.assertEqual(2 + 2, 4)
    def test_dup(self):
        self.assertEqual(1 + 2, 3)
    def test_dup(self):
        self.assertEqual(2 + 3, 5)\n`,
    );

    const res = repo.run();
    assert.equal(res.status, 1);
    for (const pattern of [
      /test_slop_worker\.py:1 \[test-quality\] Python test file must import or load a local worker module/,
      /test_slop_worker\.py:\d+ \[test-quality\] Skipped Python test decorator "@unittest\.skip"/,
      /test_slop_worker\.py:\d+ \[test-quality\] Skipped Python test call "self\.skipTest\("/,
      /test_slop_worker\.py:\d+ \[test-quality\] Python test "test_zero" has 0 assertions/,
      /test_slop_worker\.py:\d+ \[test-quality\] Tautological assertion "self\.assertTrue\(True\)"/,
      /test_slop_worker\.py:\d+ \[test-quality\] Tautological self-equality "self\.assertEqual\(x, x\)"/,
      /test_slop_worker\.py:\d+ \[test-quality\] Python test "test_exist_only" only performs existence checks/,
      /test_slop_worker\.py:\d+ \[test-quality\] Empty "except: pass" swallows errors/,
      /test_slop_worker\.py:\d+ \[test-quality\] Duplicate test method "test_dup"/,
    ]) {
      assert.match(res.stderr, pattern);
    }
  });

  it("scopes duplicate test titles per describe() block in JS/TS and per class in Python", () => {
    const repo = createTempGuardrailsRepo();
    const jsHead =
      'import assert from "node:assert/strict";\nimport { describe, it } from "node:test";\nimport { fmt } from "../src/fmt.js";\n';
    const pyHeader = `import unittest
import stt_worker
class TestA(unittest.TestCase):
    def test_empty(self):
        payload = """
col0
"""
        self.assertEqual(stt_worker.run(payload), "col0")
class TestB(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(stt_worker.run(" "), "")\n`;
    repo.writeFile(
      "apps/web/tests/scoped.test.ts",
      `${jsHead}describe("a", () => { it("rejects empty", () => { assert.equal(fmt(""), ""); }); });\ndescribe("b", () => { it("rejects empty", () => { assert.equal(fmt(" "), ""); }); });\n`,
    );
    repo.writeFile("apps/ai-agent/scripts/test_scoped_worker.py", pyHeader);
    const okRes = repo.run();
    assert.equal(okRes.status, 0, `Expected distinct scopes to pass: ${okRes.stderr}`);

    repo.writeFile(
      "apps/web/tests/scoped.test.ts",
      `${jsHead}describe("a", () => {\n  it("rejects empty", () => { assert.equal(fmt(""), ""); });\n  it("rejects empty", () => { assert.equal(fmt("x"), "x"); });\n});\n`,
    );
    repo.writeFile(
      "apps/ai-agent/scripts/test_scoped_worker.py",
      `${pyHeader}    def test_empty(self):\n        self.assertEqual(stt_worker.run("x"), "x")\n`,
    );
    const dupRes = repo.run();
    assert.equal(dupRes.status, 1);
    assert.match(
      dupRes.stderr,
      /scoped\.test\.ts:6 \[test-quality\] Duplicate test title "rejects empty"/,
    );
    assert.match(
      dupRes.stderr,
      /test_scoped_worker\.py:12 \[test-quality\] Duplicate test method "test_empty"/,
    );
  });
});

describe("guardrails.mjs — Gate 7 (ui-antipatterns)", () => {
  it("passes on native sibling buttons, non-overlay slots, JSX prose quotes/slashes & commented/stringified markup", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile(
      "apps/web/src/components/GoodRow.tsx",
      `export function GoodRow({ onSelect, onMenu }: { onSelect: () => void; onMenu: () => void }) {
  // <button className="absolute inset-0" /> and <button><button /></button>
  const doc = '<button className="absolute inset-0" /><button><button /></button>';
  return (
    <li className="relative flex items-center" data-doc={doc} data-tpl={\`<button className="absolute inset-0" />\`}>
      {/* <button><button type="button">Ignored</button></button> */}
      <button type="button" onClick={() => onSelect()}><span>Don't break click</span></button>
      <button type="button">Команда: /help</button>
      <button type="button">Ctrl + /</button>
      <button type="button"><i>Hint: /help</i></button>
      <button type="button" onClick={onMenu}>Next</button>
      <button type="button" className="block w-full h-14" aria-label="Slot" />
    </li>
  );
}\n`,
    );
    const res = repo.run();
    assert.equal(res.status, 0, `Expected Gate 7 pass, stderr: ${res.stderr}`);
    assert.match(res.stdout, /\[guardrails\] PASS \(repo\):.*ui: 1\)/);
  });

  it("catches absolute inset-0 overlay buttons and nested buttons in repo and --staged modes", () => {
    const repo = createTempGuardrailsRepo();
    repo.writeFile(
      "apps/web/src/components/BadOverlay.tsx",
      `export function BadOverlay({ active, onSelect }: { active: boolean; onSelect: () => void }) {
  return (
    <li className="relative">
      <button type="button" onClick={() => onSelect()} className="absolute inset-0 z-10" />
      <button type="button" className={\`absolute inset-0 \${active ? "bg-sky-500" : ""}\`} />
      <button type="button" className="absolute inset-0"><span className="sr-only">Open</span></button>
      <div className="pointer-events-none relative"><span>Title</span></div>
    </li>
  );
}\n`,
    );
    repo.writeFile(
      "apps/web/src/components/BadNested.tsx",
      `export function BadNested({ onSelect, onDelete }: { onSelect: () => void; onDelete: () => void }) {
  return (
    <div>
      <button type="button" onClick={onSelect}><span>Title</span><button type="button" onClick={onDelete}>Del</button></button>
      <button type="button"><button type="button" aria-label="Nested self" /></button>
      <button type="button">Outer<button type="button">Inner</button></button>
    </div>
  );
}\n`,
    );

    const repoRes = repo.run();
    assert.equal(repoRes.status, 1);
    for (const pattern of [
      /BadOverlay\.tsx:4 \[ui-antipatterns\] Self-closing overlay <button/,
      /BadOverlay\.tsx:5 \[ui-antipatterns\] Self-closing overlay <button/,
      /BadOverlay\.tsx:6 \[ui-antipatterns\] Overlay <button/,
      /BadNested\.tsx:4 \[ui-antipatterns\] Nested <button> inside <button> \(opened at line 4\)/,
      /BadNested\.tsx:5 \[ui-antipatterns\] Nested <button> inside <button> \(opened at line 5\)/,
      /BadNested\.tsx:6 \[ui-antipatterns\] Nested <button> inside <button> \(opened at line 6\)/,
    ]) {
      assert.match(repoRes.stderr, pattern);
    }

    execFileSync("git", ["add", "apps/web/src/components/BadNested.tsx"], {
      cwd: repo.dir,
      env: ISOLATED_GIT_ENV,
    });
    const stagedRes = repo.run(["--staged"]);
    assert.equal(stagedRes.status, 1);
    assert.match(stagedRes.stderr, /BadNested\.tsx:4 \[ui-antipatterns\] Nested <button>/);
    assert.equal(stagedRes.stderr.includes("BadOverlay.tsx"), false);
  });
});
