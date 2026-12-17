#!/usr/bin/env node
import process from "node:process";

const SUITE_IDS = [
  "vcs-core",
  "vcs-media",
  "vcs-breakouts",
  "mobile-pwa",
  "chat-core",
  "chat-v2-moderation",
  "chat-telegram",
  "calendar-exchange",
  "plushkin-core",
  "ux-profile-audit",
  "admin-security",
  "updates",
  "desktop",
  "whiteboard",
];

const COMPOSITE_ALIASES = {
  ux: [
    ["ux-profile-audit", "contacts-chat"],
    ["vcs-core", "clown-mask"],
  ],
  "user-fixes": [
    ["ux-profile-audit", "user-fixes-ui"],
    ["vcs-core", "call-invites-presence"],
    ["chat-v2-moderation", "security-regressions"],
  ],
};

async function loadSuites() {
  const map = new Map();
  for (const id of SUITE_IDS) {
    const mod = await import(`./e2e/${id}.mjs`);
    map.set(id, mod.suite);
  }
  return map;
}

function parseArgs(argv) {
  const opts = { list: false, help: false, targets: [] };
  let explicitCase = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list" || a === "-l") opts.list = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--case" || a === "-c") {
      explicitCase = argv[++i] || null;
    } else if (a.startsWith("--case=")) {
      explicitCase = a.slice("--case=".length);
    } else if (a.startsWith("--")) {
      // Pass-through flags (e.g. --mac-only) read by suites via process.argv
    } else {
      opts.targets.push(a);
    }
  }
  if (explicitCase) {
    if (opts.targets.length !== 1) {
      throw new Error("--case requires a single <suite> argument");
    }
    opts.targets = [`${opts.targets[0]}:${explicitCase}`];
  } else if (
    opts.targets.length === 2 &&
    SUITE_IDS.includes(opts.targets[0]) &&
    !opts.targets[1].includes(":")
  ) {
    opts.targets = [`${opts.targets[0]}:${opts.targets[1]}`];
  }
  return opts;
}

function printList(suites) {
  console.log(`Available E2E Suites (${suites.size}):\n`);
  for (const [id, suite] of suites) {
    console.log(`  ${id} — ${suite.description}`);
    for (const [cid, c] of Object.entries(suite.cases)) {
      console.log(`    • ${cid}: ${c.description}`);
    }
  }
  console.log("\nComposite Aliases:");
  for (const [alias, steps] of Object.entries(COMPOSITE_ALIASES)) {
    console.log(`  ${alias} -> ${steps.map(([s, c]) => `${s}:${c}`).join(" + ")}`);
  }
}

async function runSuiteSelection(suite, caseIds) {
  const ctx = suite.setup ? await suite.setup() : {};
  try {
    for (const cid of caseIds) {
      const def = suite.cases[cid];
      if (!def) throw new Error(`Unknown case '${cid}' in suite '${suite.id}'`);
      const t0 = Date.now();
      console.log(`\n==> [${suite.id}:${cid}] ${def.description}`);
      await def.run(ctx);
      console.log(`PASS [${suite.id}:${cid}] (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    }
  } finally {
    if (suite.teardown) await suite.teardown(ctx);
  }
}

async function main() {
  const suites = await loadSuites();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || opts.list || opts.targets.length === 0) {
    printList(suites);
    if (!opts.list && !opts.help && opts.targets.length === 0) {
      console.log("\nUsage: node scripts/e2e.mjs <suite|alias|all> [--case <caseId>]");
    }
    return;
  }

  for (const target of opts.targets) {
    if (target === "all") {
      for (const suite of suites.values()) {
        await runSuiteSelection(suite, Object.keys(suite.cases));
      }
      continue;
    }
    if (COMPOSITE_ALIASES[target]) {
      for (const [sid, cid] of COMPOSITE_ALIASES[target]) {
        await runSuiteSelection(suites.get(sid), [cid]);
      }
      continue;
    }
    const [sid, cid] = target.split(":");
    const suite = suites.get(sid);
    if (!suite) {
      throw new Error(`Unknown E2E suite or alias '${target}'. Run with --list.`);
    }
    await runSuiteSelection(suite, cid ? [cid] : Object.keys(suite.cases));
  }
}

main().catch((err) => {
  console.error("E2E runner failed:", err?.stack || err);
  process.exit(1);
});
