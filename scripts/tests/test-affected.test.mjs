import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  AFFECTED_RULES,
  planAffectedTests,
  readRootScripts,
  validateRulesAgainstPackageJson,
} from "../test-affected.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const TEST_AFFECTED_CLI = path.join(REPO_ROOT, "scripts/test-affected.mjs");

describe("test-affected.mjs — deterministic affected-test planner", () => {
  function runPlannerJson(filesCsv) {
    const res = spawnSync(process.execPath, [TEST_AFFECTED_CLI, "--files", filesCsv, "--json"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `Planner failed for ${filesCsv}: ${res.stderr}`);
    return JSON.parse(res.stdout);
  }

  it("validates that every mapped script exists in root package.json, covers all 35 E2E scripts, and rejects stale mappings", () => {
    const rootScripts = readRootScripts();
    assert.doesNotThrow(() => validateRulesAgainstPackageJson(rootScripts, AFFECTED_RULES));

    // Every test:e2e* and test:audit script in root package.json must be reachable by at least one rule.
    const allRootE2e = Object.keys(rootScripts).filter(
      (name) => name === "test:audit" || name === "test:e2e" || name.startsWith("test:e2e:"),
    );
    const mappedE2e = new Set(AFFECTED_RULES.flatMap((rule) => rule.e2eScripts));
    const unmapped = allRootE2e.filter((name) => !mappedE2e.has(name));
    assert.deepEqual(unmapped, [], `Unmapped root E2E scripts: ${unmapped.join(", ")}`);

    // Every non-wildcard unitFilter must match an existing path on disk.
    const uniqueUnitFilters = [
      ...new Set(AFFECTED_RULES.flatMap((rule) => rule.unitFilters)),
    ].filter((f) => f !== "*");
    for (const filterPath of uniqueUnitFilters) {
      assert.ok(
        fs.existsSync(path.join(REPO_ROOT, filterPath)),
        `Mapped unit filter path does not exist: ${filterPath}`,
      );
    }

    // Confirm stale mapping detection fails loudly.
    assert.throws(
      () =>
        validateRulesAgainstPackageJson(rootScripts, [
          {
            id: "stale-rule",
            reason: "Stale test",
            match: /^foo/,
            unitFilters: [],
            e2eScripts: ["test:e2e:does-not-exist"],
          },
        ]),
      /Stale script mapping[\s\S]*test:e2e:does-not-exist/,
    );
  });

  it("maps representative files across api, web, ai-agent, desktop, mobile, shared, scripts & docs", () => {
    const cases = [
      ["apps/web/src/index.css", ["apps/web"], ["test:e2e:ux-perf"]],
      [
        "apps/api/src/routes/exchange.ts",
        ["apps/api/tests/services.test.ts"],
        ["test:e2e:exchange", "test:e2e:mail", "test:e2e:scheduling"],
      ],
      [
        "apps/web/src/components/CalendarPanel.tsx",
        ["apps/web/tests/calendarViewMode.test.ts"],
        ["test:e2e:calendar", "test:e2e:reschedule"],
      ],
      [
        "apps/web/src/components/ChatPanel.tsx",
        ["apps/web"],
        ["test:e2e:messenger", "test:e2e:chat", "test:e2e:chat-v2"],
      ],
      [
        "apps/web/src/components/MeetingRoom.tsx",
        ["apps/web/tests/participantAudioVolume.test.ts"],
        ["test:e2e", "test:e2e:user-fixes"],
      ],
      [
        "apps/web/src/components/BreakoutRoomsPanel.tsx",
        ["apps/web/tests/breakoutRooms.test.ts"],
        ["test:e2e:breakouts"],
      ],
      [
        "apps/ai-agent/scripts/stt_worker.py",
        ["apps/ai-agent/scripts/test_stt_worker.py"],
        ["test:e2e:server-stt", "test:e2e:ai-agent"],
      ],
      [
        "apps/ai-agent/src/session-manager.ts",
        ["apps/ai-agent"],
        ["test:e2e:ai-agent", "test:e2e:plushkin-v2"],
      ],
      ["apps/desktop/src/main.ts", ["apps/desktop"], ["test:e2e:desktop"]],
      [
        "apps/mobile/src/screens/ChatDetailScreen.tsx",
        ["apps/mobile", "packages/shared"],
        ["test:e2e:pwa", "test:e2e:mobile-call"],
      ],
      ["packages/shared/src/types.ts", ["*"], ["test:e2e", "test:e2e:messenger", "test:audit"]],
      ["scripts/guardrails.mjs", ["scripts/tests"], []],
      [
        "apps/api/src/routes/connector-helpers.ts",
        ["apps/api", "apps/ai-agent"],
        ["test:e2e:ai-agent", "test:e2e:plushkin-v2", "test:e2e:server-stt"],
      ],
      ["pyrightconfig.json", ["*"], ["test:e2e", "test:e2e:ux-perf"]],
    ];

    const rootScripts = readRootScripts();
    for (const [files, expectUnit, expectE2e] of cases) {
      const plan = runPlannerJson(files);
      assert.deepEqual(plan.changedFiles, [files]);
      for (const u of expectUnit) {
        assert.ok(plan.unitFilters.includes(u), `Missing unit "${u}" for ${files}`);
      }
      for (const e of expectE2e) {
        assert.ok(plan.e2eScripts.includes(e), `Missing e2e "${e}" for ${files}`);
        assert.ok(Object.hasOwn(rootScripts, e), `Missing root script "${e}"`);
      }
      assert.ok(Array.isArray(plan.reasons) && plan.reasons.length >= 1);
    }

    // Docs-only changes require zero runtime tests.
    const docsPlan = runPlannerJson("docs/SPEC.md,README.md");
    assert.deepEqual(docsPlan.unitFilters, []);
    assert.deepEqual(docsPlan.e2eScripts, []);
  });

  it("merges and deduplicates multi-file plans and collapses redundant unit filters", () => {
    const plan = planAffectedTests([
      "apps/web/src/index.css",
      "apps/web/src/components/CalendarPanel.tsx",
      "apps/api/src/routes/exchange.ts",
    ]);

    assert.deepEqual(plan.changedFiles, [
      "apps/api/src/routes/exchange.ts",
      "apps/web/src/components/CalendarPanel.tsx",
      "apps/web/src/index.css",
    ]);
    // "apps/web" covers "apps/web/tests/calendarViewMode.test.ts" and "apps/web/tests/lib.test.ts"
    assert.ok(plan.unitFilters.includes("apps/web"));
    assert.equal(plan.unitFilters.includes("apps/web/tests/calendarViewMode.test.ts"), false);
    assert.ok(plan.unitFilters.includes("apps/api/tests/services.test.ts"));
    assert.ok(plan.e2eScripts.includes("test:e2e:ux-perf"));
    assert.ok(plan.e2eScripts.includes("test:e2e:calendar"));
    assert.ok(plan.e2eScripts.includes("test:e2e:exchange"));
    assert.ok(plan.e2eScripts.includes("test:e2e:mail"));
    assert.ok(plan.e2eScripts.includes("test:e2e:scheduling"));
  });

  it("prints human-readable verification commands in default non-JSON mode and ignores -- passthrough", () => {
    const res = spawnSync(
      process.execPath,
      [TEST_AFFECTED_CLI, "--files", "apps/web/src/index.css,apps/api/src/routes/exchange.ts"],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(res.status, 0, `Expected exit 0, stderr: ${res.stderr}`);
    assert.match(res.stdout, /pnpm run test:unit apps\/web/);
    assert.match(res.stdout, /pnpm run test:e2e:ux-perf/);
    assert.match(res.stdout, /pnpm run test:e2e:exchange/);

    const dashRes = spawnSync(
      process.execPath,
      [TEST_AFFECTED_CLI, "--", "--files", "apps/web/src/index.css", "--json"],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(dashRes.status, 0, `Expected -- passthrough exit 0, stderr: ${dashRes.stderr}`);
    assert.deepEqual(JSON.parse(dashRes.stdout).e2eScripts, ["test:e2e:ux-perf"]);
  });
});
