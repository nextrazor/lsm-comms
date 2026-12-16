#!/usr/bin/env node
/**
 * Syncs Microsoft Fluent UI Emoji (3D static + Animated, MIT License) into
 * `apps/web/public/emojis/fluent/{static,animated}/` as compact WebP assets
 * and generates `packages/shared/src/fluent-emoji-manifest.ts`.
 *
 * Usage:
 *   node scripts/sync-fluent-emoji.mjs                     # All 3D static + core animated (~230)
 *   node scripts/sync-fluent-emoji.mjs --animated-scope=all # All 3D static + all base animated
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const STATIC_DIR = path.join(REPO_ROOT, "apps/web/public/emojis/fluent/static");
const ANIMATED_DIR = path.join(REPO_ROOT, "apps/web/public/emojis/fluent/animated");
const MANIFEST_PATH = path.join(REPO_ROOT, "packages/shared/src/fluent-emoji-manifest.ts");

const STATIC_RAW_BASE = "https://raw.githubusercontent.com/microsoft/fluentui-emoji/main/";
const ANIMATED_MEDIA_BASE =
  "https://media.githubusercontent.com/media/microsoft/fluentui-emoji-animated/main/";

const args = new Set(process.argv.slice(2));
const animatedAll = args.has("--animated-scope=all");
const CONCURRENCY = 12;

/**
 * Curated high-frequency animated emoji groups & codepoints for the default repo bundle:
 * - ALL "Smileys & Emotion" emojis (~160+)
 * - Popular gestures/hands, hearts, celebration, work/chat reactions (~80+)
 */
const EXTRA_CORE_ANIMATED_CODEPOINTS = new Set([
  // Hand gestures & people reactions
  "1f44b",
  "1f91a",
  "1f590",
  "270b",
  "1f596",
  "1f44c",
  "1f90c",
  "1f90f",
  "270c",
  "1f91e",
  "1f91f",
  "1f918",
  "1f919",
  "1f448",
  "1f449",
  "1f446",
  "1f595",
  "1f447",
  "261d",
  "1f44d",
  "1f44e",
  "270a",
  "1f44a",
  "1f91b",
  "1f91c",
  "1f44f",
  "1f64c",
  "1f450",
  "1f932",
  "1f91d",
  "1f64f",
  "1f4aa",
  "1f9e0",
  "1f440",
  "1f926",
  "1f937",
  "1f647",
  "1f646",
  "1f645",
  "1f483",
  "1f57a",
  // Popular chat / work / celebration / symbols / animals / food
  "1f525",
  "2728",
  "1f389",
  "1f38a",
  "1f680",
  "1f4af",
  "2705",
  "274c",
  "26a1",
  "1f4a1",
  "1f3c6",
  "1f947",
  "1f3af",
  "1f4a5",
  "1f4ab",
  "1f31f",
  "2b50",
  "1f308",
  "2600",
  "1f31e",
  "1f319",
  "2744",
  "1f381",
  "1f382",
  "1f388",
  "1f973",
  "1f37e",
  "1f37b",
  "2615",
  "1f355",
  "1f354",
  "1f370",
  "1f369",
  "1f436",
  "1f431",
  "1f98a",
  "1f981",
  "1f43b",
  "1f43c",
  "1f984",
  "1f40d",
  "1f41d",
  "1f98b",
  "1f422",
  "1f427",
  "1f989",
  "1f985",
  "1f339",
  "1f33b",
  "1f340",
  "1f4bb",
  "1f4f1",
  "1f4e7",
  "1f4cc",
  "1f4ce",
  "1f4c8",
  "1f4b0",
  "1f4b8",
  "1f48e",
  "1f451",
  "1f514",
  "23f0",
  "23f3",
  "1f6a8",
  "1f6e0",
  "2699",
  "1f512",
  "1f513",
  "1f511",
  "1f4e2",
  "1f3b5",
  "1f3b6",
  "1f3a7",
  "1f3a4",
  "1f3ac",
  "1f3ae",
  "26bd",
  "1f3c0",
  "1f3be",
  "1f3b2",
  "2764",
  "2764-200d-1f525",
  "2764-200d-1fa79",
  "1f494",
  "1f9e1",
  "1f49b",
  "1f49a",
  "1f499",
  "1f49c",
  "1f5a4",
  "1f90d",
  "1f90e",
  "1fa77",
  "1fa75",
  "1fa76",
  "1f496",
  "1f497",
  "1f493",
  "1f495",
  "1f498",
  "1f49d",
  "1f49e",
  "1f48b",
  "2757",
  "2753",
  "203c",
  "2049",
  "1f197",
  "1f195",
  "1f192",
  "1f198",
  "1f51d",
  "1f51c",
  "267b",
  "26a0",
  "1f6ab",
  "1f441",
  "1f47b",
]);

function normalizeCodepointFromMeta(rawUnicode) {
  return String(rawUnicode || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((p) => p && p !== "fe0f")
    .join("-");
}

function encodeUrlPath(relPath) {
  return relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "lsm-comms-fluent-emoji-sync" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "lsm-comms-fluent-emoji-sync" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function runPythonConvert(mode, inputBuf, outPath) {
  return new Promise((resolve, reject) => {
    const pyCode =
      mode === "static"
        ? `
import io, sys
from PIL import Image
im = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGBA")
im = im.resize((72, 72), Image.Resampling.LANCZOS)
im.save(sys.argv[1], format="WEBP", quality=82, method=4)
`
        : `
import io, sys
from PIL import Image, ImageSequence
im = Image.open(io.BytesIO(sys.stdin.buffer.read()))
raw = [(f.convert("RGBA"), f.info.get("duration", 33) or 33) for f in ImageSequence.Iterator(im)]
stride = 2 if len(raw) > 36 else 1
frames = [raw[i][0].resize((96, 96), Image.Resampling.LANCZOS) for i in range(0, len(raw), stride)]
durs = [max(25, int(sum(x[1] for x in raw[i:i+stride]))) for i in range(0, len(raw), stride)]
if len(frames) == 1:
    frames[0].save(sys.argv[1], format="WEBP", quality=75, method=4)
else:
    frames[0].save(
        sys.argv[1],
        format="WEBP",
        save_all=True,
        append_images=frames[1:],
        duration=durs,
        loop=0,
        quality=64,
        method=4,
        minimize_size=True,
    )
`;
    const child = spawn("python3", ["-c", pyCode, outPath], {
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`python3 exit ${code}: ${stderr.trim()}`));
    });
    child.stdin.end(inputBuf);
  });
}

async function runPool(items, worker, concurrency) {
  let nextIdx = 0;
  let done = 0;
  const total = items.length;
  const errors = [];
  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (nextIdx < total) {
      const idx = nextIdx++;
      try {
        await worker(items[idx], idx);
      } catch (err) {
        errors.push({ item: items[idx], error: err instanceof Error ? err.message : String(err) });
      }
      done += 1;
      if (done % 100 === 0 || done === total) {
        process.stdout.write(`  progress: ${done}/${total} (errors: ${errors.length})\n`);
      }
    }
  });
  await Promise.all(runners);
  return errors;
}

async function main() {
  fs.mkdirSync(STATIC_DIR, { recursive: true });
  fs.mkdirSync(ANIMATED_DIR, { recursive: true });

  console.log("1. Fetching GitHub file trees for Microsoft Fluent Emoji (static + animated)...");
  const [staticTree, animatedTree] = await Promise.all([
    fetchJson("https://api.github.com/repos/microsoft/fluentui-emoji/git/trees/main?recursive=1"),
    fetchJson(
      "https://api.github.com/repos/microsoft/fluentui-emoji-animated/git/trees/main?recursive=1",
    ),
  ]);

  // Index static 3D PNGs and metadata.json per asset folder
  const assetMetaByFolder = new Map();
  const static3dByFolder = new Map();
  for (const node of staticTree.tree || []) {
    if (node.type !== "blob") continue;
    const mMeta = node.path.match(/^assets\/([^/]+)\/metadata\.json$/);
    if (mMeta) {
      assetMetaByFolder.set(mMeta[1], node.path);
      continue;
    }
    const m3dDirect = node.path.match(/^assets\/([^/]+)\/3D\/[^/]+\.png$/);
    if (m3dDirect) {
      static3dByFolder.set(m3dDirect[1], node.path);
      continue;
    }
    const m3dDefault = node.path.match(/^assets\/([^/]+)\/Default\/3D\/[^/]+\.png$/);
    if (m3dDefault && !static3dByFolder.has(m3dDefault[1])) {
      static3dByFolder.set(m3dDefault[1], node.path);
    }
  }

  // Index animated PNGs per asset folder (default skin tone only)
  const animatedByFolder = new Map();
  for (const node of animatedTree.tree || []) {
    if (node.type !== "blob") continue;
    const mAnimDirect = node.path.match(/^assets\/([^/]+)\/animated\/[^/]+\.png$/i);
    if (mAnimDirect) {
      animatedByFolder.set(mAnimDirect[1], node.path);
      continue;
    }
    const mAnimDefault = node.path.match(/^assets\/([^/]+)\/Default\/animated\/[^/]+\.png$/i);
    if (mAnimDefault && !animatedByFolder.has(mAnimDefault[1])) {
      animatedByFolder.set(mAnimDefault[1], node.path);
    }
  }

  const folders = [...assetMetaByFolder.keys()].sort();
  console.log(
    `   Found ${folders.length} emoji folders (${static3dByFolder.size} static 3D, ${animatedByFolder.size} animated).`,
  );

  // Fetch metadata.json in parallel to map folder -> { codepoint, group }
  console.log("2. Loading metadata.json for codepoint mapping...");
  const entries = [];
  await runPool(
    folders,
    async (folder) => {
      const metaPath = assetMetaByFolder.get(folder);
      const staticPath = static3dByFolder.get(folder);
      if (!metaPath || !staticPath) return;
      const meta = await fetchJson(`${STATIC_RAW_BASE}${encodeUrlPath(metaPath)}`);
      const codepoint = normalizeCodepointFromMeta(meta.unicode);
      if (!codepoint) return;
      entries.push({
        folder,
        codepoint,
        group: String(meta.group || ""),
        staticPath,
        animatedPath: animatedByFolder.get(folder) ?? null,
      });
    },
    20,
  );

  // Deduplicate by codepoint
  const byCodepoint = new Map();
  for (const e of entries) {
    if (!byCodepoint.has(e.codepoint)) byCodepoint.set(e.codepoint, e);
  }
  const uniqueEntries = [...byCodepoint.values()].sort((a, b) =>
    a.codepoint.localeCompare(b.codepoint),
  );
  console.log(`   Mapped ${uniqueEntries.length} unique Unicode codepoints.`);

  // 3. Download & convert static 3D WebP
  const staticTodo = uniqueEntries.filter(
    (e) => !fs.existsSync(path.join(STATIC_DIR, `${e.codepoint}.webp`)),
  );
  console.log(
    `3. Converting static 3D WebP (${staticTodo.length} to download, ${uniqueEntries.length - staticTodo.length} cached)...`,
  );
  if (staticTodo.length > 0) {
    const errs = await runPool(
      staticTodo,
      async (e) => {
        const buf = await fetchBuffer(`${STATIC_RAW_BASE}${encodeUrlPath(e.staticPath)}`);
        const outPath = path.join(STATIC_DIR, `${e.codepoint}.webp`);
        await runPythonConvert("static", buf, outPath);
      },
      CONCURRENCY,
    );
    if (errs.length > 0)
      console.warn(`   Static warnings: ${errs.length} failed`, errs.slice(0, 5));
  }

  // 4. Download & convert animated WebP (core or all)
  const animatedCandidates = uniqueEntries.filter((e) => {
    if (!e.animatedPath) return false;
    if (animatedAll) return true;
    return e.group === "Smileys & Emotion" || EXTRA_CORE_ANIMATED_CODEPOINTS.has(e.codepoint);
  });
  const animatedTodo = animatedCandidates.filter(
    (e) => !fs.existsSync(path.join(ANIMATED_DIR, `${e.codepoint}.webp`)),
  );
  console.log(
    `4. Converting animated WebP (${animatedTodo.length} to download, ${animatedCandidates.length - animatedTodo.length} cached, scope=${animatedAll ? "all" : "core"})...`,
  );
  if (animatedTodo.length > 0) {
    const errs = await runPool(
      animatedTodo,
      async (e) => {
        const buf = await fetchBuffer(`${ANIMATED_MEDIA_BASE}${encodeUrlPath(e.animatedPath)}`);
        const outPath = path.join(ANIMATED_DIR, `${e.codepoint}.webp`);
        await runPythonConvert("animated", buf, outPath);
      },
      8,
    );
    if (errs.length > 0)
      console.warn(`   Animated warnings: ${errs.length} failed`, errs.slice(0, 5));
  }

  // 5. Generate manifest from files actually on disk
  const staticFiles = fs
    .readdirSync(STATIC_DIR)
    .filter((f) => f.endsWith(".webp"))
    .map((f) => f.slice(0, -5))
    .sort();
  const animatedFiles = fs
    .readdirSync(ANIMATED_DIR)
    .filter((f) => f.endsWith(".webp"))
    .map((f) => f.slice(0, -5))
    .sort();

  const manifestSource = `/**
 * Generated by scripts/sync-fluent-emoji.mjs from Microsoft Fluent UI Emoji (MIT License).
 * Static 3D count: ${staticFiles.length} | Animated count: ${animatedFiles.length}.
 * Maps normalized Unicode codepoints to self-hosted WebP assets under /emojis/fluent/.
 */
const STATIC_LIST = ${JSON.stringify(staticFiles.join(","))};
const ANIMATED_LIST = ${JSON.stringify(animatedFiles.join(","))};

export const FLUENT_STATIC_CODEPOINTS: ReadonlySet<string> = new Set<string>(
  STATIC_LIST ? STATIC_LIST.split(",") : [],
);

export const FLUENT_ANIMATED_CODEPOINTS: ReadonlySet<string> = new Set<string>(
  ANIMATED_LIST ? ANIMATED_LIST.split(",") : [],
);
`;
  fs.writeFileSync(MANIFEST_PATH, manifestSource, "utf8");
  console.log(
    `5. Wrote manifest (${staticFiles.length} static, ${animatedFiles.length} animated) -> ${MANIFEST_PATH}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
