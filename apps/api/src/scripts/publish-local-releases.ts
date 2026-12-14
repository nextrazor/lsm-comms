import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ClientReleaseChannel,
  type ClientReleaseDTO,
  type ClientReleasePlatform,
  clientReleaseChannelSchema,
  type LatestClientReleasesDTO,
  semverStringSchema,
} from "@lsm/shared";
import { env } from "../env.js";
import { signDeployReleaseToken } from "../lib/releases.js";

export interface PublishLocalReleasesOptions {
  apiUrl: string;
  dir: string;
  channel: ClientReleaseChannel;
  version?: string;
  build: number;
  notes: string;
  mandatory: boolean;
  jwtSecret?: string;
}

export interface PublishLocalReleasesResult {
  total: number;
  published: ClientReleaseDTO[];
  skipped: string[];
}

const HELP_TEXT = [
  "Использование: release:publish-local [опции]",
  "",
  "Опции:",
  "  --api-url <url>          Внутренний URL API (по умолчанию LSM_API_INTERNAL_URL или http://127.0.0.1:4000)",
  "  --dir <path>             Директория со сборками (.dmg, .exe, .apk), по умолчанию dist/releases",
  "  --channel <stable|beta>  Канал релиза (по умолчанию stable)",
  "  --version <semver>       Fallback-версия, если SemVer отсутствует в имени файла (по умолчанию 0.1.0)",
  "  --build <int>            Номер сборки versionCode >= 1 (по умолчанию 1)",
  "  --notes <string>         Примечания к релизу",
  "  --mandatory              Пометить релиз как обязательный",
  "  --help, -h               Показать эту справку",
].join("\n");

/**
 * Detect target `ClientReleasePlatform` from a release artifact file name.
 * Non-release files (`.zip`, `.part`, etc.) return `null`.
 */
export function detectLocalReleasePlatform(fileName: string): ClientReleasePlatform | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".dmg")) {
    return lower.includes("x64") ? "desktop_mac_x64" : "desktop_mac_arm64";
  }
  if (lower.endsWith(".exe")) {
    return lower.includes("portable") ? "desktop_win_portable" : "desktop_win_x64";
  }
  if (lower.endsWith(".apk")) {
    return lower.includes("universal") ? "android_universal" : "android_arm64";
  }
  return null;
}

/**
 * Extract SemVer from an artifact file name after stripping release extension and arch suffixes.
 */
export function extractReleaseVersion(fileName: string, fallbackVersion = "0.1.0"): string {
  const clean = fileName
    .replace(/\.(dmg|zip|exe|apk)$/i, "")
    .replace(/(?:-android-arm64|-android-universal|-arm64|-x64|-mac)$/i, "");
  return clean.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/)?.[1] || fallbackVersion;
}

/**
 * Parse CLI arguments for local release publication.
 */
export function parsePublishArgs(
  argv: string[],
  defaultApiUrl = process.env.LSM_API_INTERNAL_URL || "http://127.0.0.1:4000",
): { help: boolean; options: PublishLocalReleasesOptions } {
  let apiUrl = defaultApiUrl;
  let dir = "dist/releases";
  let rawChannel = "stable";
  let version: string | undefined;
  let rawBuild = "1";
  let notes = "";
  let mandatory = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--mandatory") {
      mandatory = true;
      continue;
    }
    const readVal = (flag: string): string => {
      if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return next;
    };
    if (arg === "--api-url" || arg.startsWith("--api-url=")) apiUrl = readVal("--api-url");
    else if (arg === "--dir" || arg.startsWith("--dir=")) dir = readVal("--dir");
    else if (arg === "--channel" || arg.startsWith("--channel=")) rawChannel = readVal("--channel");
    else if (arg === "--version" || arg.startsWith("--version=")) version = readVal("--version");
    else if (arg === "--build" || arg.startsWith("--build=")) rawBuild = readVal("--build");
    else if (arg === "--notes" || arg.startsWith("--notes=")) notes = readVal("--notes");
    else throw new Error(`Unknown flag: ${arg}`);
  }

  const channelParsed = clientReleaseChannelSchema.safeParse(rawChannel);
  if (!channelParsed.success) {
    throw new Error(`Invalid --channel "${rawChannel}" (expected stable or beta)`);
  }
  if (version !== undefined) {
    const versionParsed = semverStringSchema.safeParse(version);
    if (!versionParsed.success) {
      throw new Error(`Invalid --version "${version}" (expected SemVer, e.g. 0.2.0)`);
    }
    version = versionParsed.data;
  }
  const build = Number(rawBuild);
  if (!Number.isInteger(build) || build < 1) {
    throw new Error(`Invalid --build "${rawBuild}" (expected integer >= 1)`);
  }

  return {
    help,
    options: {
      apiUrl: apiUrl.trim().replace(/\/+$/, ""),
      dir: path.resolve(process.cwd(), dir),
      channel: channelParsed.data,
      ...(version !== undefined ? { version } : {}),
      build,
      notes,
      mandatory,
    },
  };
}

async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex").toLowerCase();
}

/**
 * Scan a directory for release binaries and publish new or changed artifacts to the API.
 */
export async function publishLocalReleases(
  options: PublishLocalReleasesOptions,
): Promise<PublishLocalReleasesResult> {
  const stat = await fsp.stat(options.dir).catch(() => null);
  if (!stat?.isDirectory()) {
    throw new Error(`Директория с релизами не найдена: ${options.dir}`);
  }

  const entries = await fsp.readdir(options.dir, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const platform = detectLocalReleasePlatform(entry.name);
      if (!platform) return null;
      return {
        fileName: entry.name,
        fullPath: path.join(options.dir, entry.name),
        platform,
        version: extractReleaseVersion(entry.name, options.version ?? "0.1.0"),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.fileName.localeCompare(b.fileName));

  if (candidates.length === 0) {
    console.log(`В ${options.dir} не найдено подходящих сборок (.dmg, .exe, .apk).`);
    return { total: 0, published: [], skipped: [] };
  }

  const latestRes = await fetch(
    `${options.apiUrl}/api/v1/updates/latest?channel=${encodeURIComponent(options.channel)}`,
  );
  if (!latestRes.ok) {
    const errText = await latestRes.text().catch(() => "");
    throw new Error(
      `Не удалось получить список активных релизов (${latestRes.status}): ${errText || latestRes.statusText}`,
    );
  }
  const latestPayload = (await latestRes.json()) as Partial<LatestClientReleasesDTO>;
  const activeReleases = Array.isArray(latestPayload.releases) ? latestPayload.releases : [];

  const token = await signDeployReleaseToken(options.jwtSecret ?? env.JWT_SECRET, 300);
  const published: ClientReleaseDTO[] = [];
  const skipped: string[] = [];

  for (const item of candidates) {
    const localSha256 = await computeFileSha256(item.fullPath);
    const matching = activeReleases.find(
      (rel) =>
        rel.isActive &&
        rel.platform === item.platform &&
        rel.version === item.version &&
        rel.sha256.toLowerCase() === localSha256,
    );
    if (matching) {
      console.log(`Skip (already published with matching SHA-256): ${item.fileName}`);
      skipped.push(item.fileName);
      continue;
    }

    const form = new FormData();
    form.append("platform", item.platform);
    form.append("channel", options.channel);
    form.append("version", item.version);
    form.append("versionCode", String(options.build));
    form.append("mandatory", options.mandatory ? "true" : "false");
    form.append("releaseNotes", options.notes);
    form.append("file", await fs.openAsBlob(item.fullPath), item.fileName);

    const uploadRes = await fetch(`${options.apiUrl}/api/v1/admin/releases`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
      release?: ClientReleaseDTO;
      error?: string;
    };
    if (!uploadRes.ok || !uploadJson.release) {
      throw new Error(
        `Ошибка публикации ${item.fileName} (${item.platform} v${item.version}): ${uploadJson.error || `HTTP ${uploadRes.status}`}`,
      );
    }

    published.push(uploadJson.release);
    console.log(
      `Published: ${item.fileName} -> ${uploadJson.release.platform} v${uploadJson.release.version} (build ${uploadJson.release.versionCode}, sha256=${uploadJson.release.sha256.slice(0, 12)}...)`,
    );
  }

  return { total: candidates.length, published, skipped };
}

async function main(): Promise<void> {
  const { help, options } = parsePublishArgs(process.argv.slice(2));
  if (help) {
    console.log(HELP_TEXT);
    return;
  }
  const result = await publishLocalReleases(options);
  console.log(
    `Готово: всего=${result.total}, опубликовано=${result.published.length}, пропущено=${result.skipped.length}.`,
  );
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(entry) === fileURLToPath(import.meta.url);
  }
}

if (isDirectExecution()) {
  main().catch((err) => {
    console.error("[publish-local-releases]", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
