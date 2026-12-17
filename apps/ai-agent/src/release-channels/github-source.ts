import type { ReleaseFeedRuntimeDTO } from "@lsm/shared/agent";

const GITHUB_API_BASE = "https://api.github.com";
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;
const TRUSTED_IMAGE_HOST_RE =
  /^https:\/\/(raw\.githubusercontent\.com|github\.com|user-images\.githubusercontent\.com|private-user-images\.githubusercontent\.com)\//i;

interface RepoCommitSummary {
  sha: string;
  shortSha: string;
  message: string;
  title: string;
  author: string;
  date: string;
  url: string;
}

interface RepoChangedFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

interface RepoReleaseInfo {
  tagName: string;
  name: string;
  body: string;
  publishedAt: string | null;
  htmlUrl: string;
  repoFullName: string;
}

export interface RepoImageAsset {
  fileName: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  buffer: Buffer;
  caption: string;
}

export type ReleaseTagSource = "github_release" | "git_tag" | "package_json" | null;

export interface GitHubRepoSnapshot {
  repoFullName: string;
  branch: string;
  headSha: string;
  headShortSha: string;
  headCommitDate: string | null;
  fromSha: string | null;
  commits: RepoCommitSummary[];
  changedFiles: RepoChangedFile[];
  latestRelease: RepoReleaseInfo | null;
  latestMatchingTag: string | null;
  tagSource: ReleaseTagSource;
  releaseDocMarkdown: string | null;
  compareUrl: string | null;
  repoMedia: RepoImageAsset[];
}

export function formatPackageVersionTag(rawVersion: string, tagPattern: string): string | null {
  const clean = rawVersion.trim().replace(/^v/i, "");
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(clean)) return null;
  const trimmedPattern = tagPattern.trim() || "v*";
  const prefixed =
    trimmedPattern.startsWith("v") || trimmedPattern.startsWith("V") ? `v${clean}` : clean;
  if (matchesTagPattern(prefixed, trimmedPattern)) return prefixed;
  if (matchesTagPattern(clean, trimmedPattern)) return clean;
  return null;
}

export function extractRelativeMarkdownImagePaths(
  markdown: string,
  baseDocPath: string | null,
): Array<{ repoPath: string; alt: string }> {
  if (!markdown) return [];
  const baseDir = baseDocPath?.includes("/")
    ? baseDocPath.slice(0, baseDocPath.lastIndexOf("/"))
    : "";
  const matches = Array.from(markdown.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g));
  const out: Array<{ repoPath: string; alt: string }> = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const alt = (m[1] || "").trim();
    const rawTarget = (m[2] || "").trim().split(/[?#]/)[0] || "";
    if (!rawTarget || /^https?:\/\//i.test(rawTarget) || rawTarget.startsWith("data:")) continue;
    if (!ALLOWED_IMAGE_EXT_RE.test(rawTarget)) continue;
    const rawJoined = rawTarget.startsWith("/")
      ? rawTarget.replace(/^\/+/, "")
      : baseDir
        ? `${baseDir}/${rawTarget}`
        : rawTarget;
    const parts: string[] = [];
    for (const seg of rawJoined.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") {
        parts.pop();
      } else {
        parts.push(seg);
      }
    }
    const repoPath = parts.join("/");
    if (!repoPath || seen.has(repoPath)) continue;
    seen.add(repoPath);
    out.push({ repoPath, alt });
  }
  return out;
}

export function matchesTagPattern(tag: string, pattern: string): boolean {
  const cleanPattern = pattern.trim() || "v*";
  const escaped = cleanPattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(tag);
}

export function detectImageMime(
  buf: Buffer,
  fileName: string,
): "image/png" | "image/jpeg" | "image/webp" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (/\.png$/i.test(fileName)) return null;
  return null;
}

function buildGitHubHeaders(token: string | null, accept = "application/vnd.github+json") {
  const headers: Record<string, string> = {
    accept,
    "user-agent": "LSM-Comms-Plushkin-Release-Watcher/1.0",
    "x-github-api-version": "2022-11-28",
  };
  if (token?.trim()) {
    headers.authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

async function githubJson<T>(
  apiPath: string,
  token: string | null,
  timeoutMs = 20_000,
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const url = apiPath.startsWith("https://") ? apiPath : `${GITHUB_API_BASE}${apiPath}`;
  const res = await fetch(url, {
    headers: buildGitHubHeaders(token),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { message?: string };
    return {
      ok: false,
      status: res.status,
      data: null,
      error: errBody.message
        ? `GitHub HTTP ${res.status}: ${errBody.message}`
        : `GitHub HTTP ${res.status}`,
    };
  }
  const data = (await res.json()) as T;
  return { ok: true, status: res.status, data };
}

function mapRawCommit(raw: {
  sha: string;
  html_url?: string;
  commit?: {
    message?: string;
    author?: { name?: string; date?: string };
  };
  author?: { login?: string };
}): RepoCommitSummary {
  const message = (raw.commit?.message ?? "").trim();
  const title = message.split("\n")[0]?.trim() || raw.sha.slice(0, 7);
  return {
    sha: raw.sha,
    shortSha: raw.sha.slice(0, 7),
    message: message.slice(0, 800),
    title: title.slice(0, 180),
    author: raw.author?.login || raw.commit?.author?.name || "dev",
    date: raw.commit?.author?.date || new Date().toISOString(),
    url: raw.html_url || "",
  };
}

async function fetchRepoFileText(
  repoFullName: string,
  filePath: string,
  ref: string,
  token: string | null,
): Promise<string | null> {
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(
    `${GITHUB_API_BASE}/repos/${repoFullName}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    {
      headers: buildGitHubHeaders(token, "application/vnd.github.raw+json"),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!res.ok) return null;
  const text = await res.text();
  return text.slice(0, 16_000);
}

async function fetchRepoImageBuffer(
  repoFullName: string,
  filePath: string,
  ref: string,
  token: string | null,
): Promise<RepoImageAsset | null> {
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(
    `${GITHUB_API_BASE}/repos/${repoFullName}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    {
      headers: buildGitHubHeaders(token, "application/vnd.github.raw+json"),
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!res.ok) return null;
  const arr = new Uint8Array(await res.arrayBuffer());
  if (arr.length === 0 || arr.length > MAX_MEDIA_BYTES) return null;
  const buffer = Buffer.from(arr);
  const fileName = filePath.split("/").pop() || "screenshot.png";
  const mimeType = detectImageMime(buffer, fileName);
  if (!mimeType) return null;
  return {
    fileName,
    mimeType,
    buffer,
    caption: `Скриншот из репозитория (${filePath})`,
  };
}

async function fetchMarkdownImageUrls(
  markdown: string,
  token: string | null,
  maxImages: number,
): Promise<RepoImageAsset[]> {
  if (maxImages <= 0 || !markdown) return [];
  const matches = Array.from(markdown.matchAll(/!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)/g));
  const out: RepoImageAsset[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    if (out.length >= maxImages) break;
    const alt = (m[1] || "").trim();
    const url = (m[2] || "").trim();
    if (!url || seen.has(url) || !TRUSTED_IMAGE_HOST_RE.test(url)) continue;
    seen.add(url);
    try {
      const res = await fetch(url, {
        headers: buildGitHubHeaders(token, "*/*"),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) continue;
      const arr = new Uint8Array(await res.arrayBuffer());
      if (arr.length === 0 || arr.length > MAX_MEDIA_BYTES) continue;
      const buffer = Buffer.from(arr);
      const fileName = url.split("/").pop()?.split("?")[0] || `release-${out.length + 1}.png`;
      const mimeType = detectImageMime(buffer, fileName);
      if (!mimeType) continue;
      out.push({
        fileName,
        mimeType,
        buffer,
        caption: alt || `Скриншот из описания релиза`,
      });
    } catch {
      /* ignore individual image fetch errors */
    }
  }
  return out;
}

export async function fetchGitHubRepoSnapshot(
  feed: ReleaseFeedRuntimeDTO,
  opts: { sinceSha?: string | null; maxCommits?: number; collectMedia?: boolean } = {},
): Promise<GitHubRepoSnapshot> {
  const repoFullName = `${feed.repoOwner}/${feed.repoName}`;
  const releasesRepo = feed.releasesRepo?.trim() || repoFullName;
  const maxCommits = Math.max(1, Math.min(50, opts.maxCommits ?? 20));
  const token = feed.githubToken;

  // 1. Fetch HEAD commit of tracked branch & latest GitHub Releases
  const headRes = await githubJson<{
    sha: string;
    html_url?: string;
    commit?: { message?: string; author?: { name?: string; date?: string } };
    author?: { login?: string };
  }>(`/repos/${repoFullName}/commits/${encodeURIComponent(feed.branch)}`, token);

  let latestRelease: RepoReleaseInfo | null = null;
  let latestMatchingTag: string | null = null;
  let tagSource: ReleaseTagSource = null;

  const relRes = await githubJson<
    Array<{
      tag_name: string;
      name?: string;
      body?: string;
      draft?: boolean;
      prerelease?: boolean;
      published_at?: string | null;
      html_url?: string;
    }>
  >(`/repos/${releasesRepo}/releases?per_page=10`, token);

  if (relRes.ok && Array.isArray(relRes.data)) {
    const match = relRes.data.find(
      (r) => !r.draft && !r.prerelease && matchesTagPattern(r.tag_name, feed.tagPattern),
    );
    if (match) {
      latestRelease = {
        tagName: match.tag_name,
        name: match.name?.trim() || match.tag_name,
        body: (match.body ?? "").slice(0, 14_000),
        publishedAt: match.published_at ?? null,
        htmlUrl:
          match.html_url || `https://github.com/${releasesRepo}/releases/tag/${match.tag_name}`,
        repoFullName: releasesRepo,
      };
      latestMatchingTag = match.tag_name;
      tagSource = "github_release";
    }
  }

  if (!headRes.ok || !headRes.data?.sha) {
    if (latestRelease && feed.releasesRepo && feed.releasesRepo !== repoFullName) {
      const shaMatch = latestRelease.body.match(/Source revision:\s*`([0-9a-f]{7,40})`/i);
      const pseudoSha = shaMatch?.[1] || latestRelease.tagName;
      const repoMedia =
        opts.collectMedia !== false && feed.maxScreenshots > 0
          ? await fetchMarkdownImageUrls(latestRelease.body, token, feed.maxScreenshots)
          : [];
      return {
        repoFullName: releasesRepo,
        branch: feed.branch,
        headSha: pseudoSha,
        headShortSha: pseudoSha.slice(0, 7),
        headCommitDate: latestRelease.publishedAt,
        fromSha: opts.sinceSha ?? feed.lastPublishedSha ?? null,
        commits: [],
        changedFiles: [],
        latestRelease,
        latestMatchingTag,
        tagSource,
        releaseDocMarkdown: null,
        compareUrl: latestRelease.htmlUrl,
        repoMedia,
      };
    }
    throw new Error(headRes.error || `Не удалось прочитать ветку ${feed.branch} в ${repoFullName}`);
  }
  const headSha = headRes.data.sha;
  const headCommitDate = headRes.data.commit?.author?.date ?? null;

  if (!latestMatchingTag) {
    const tagsRes = await githubJson<Array<{ name: string }>>(
      `/repos/${repoFullName}/tags?per_page=15`,
      token,
    );
    if (tagsRes.ok && Array.isArray(tagsRes.data)) {
      const matched = tagsRes.data.find((t) => matchesTagPattern(t.name, feed.tagPattern));
      if (matched) {
        latestMatchingTag = matched.name;
        tagSource = "git_tag";
      }
    }
  }

  if (!latestMatchingTag) {
    const pkgRaw = await fetchRepoFileText(repoFullName, "package.json", headSha, token);
    if (pkgRaw) {
      try {
        const parsedPkg = JSON.parse(pkgRaw) as { version?: unknown };
        if (typeof parsedPkg.version === "string") {
          const formatted = formatPackageVersionTag(parsedPkg.version, feed.tagPattern);
          if (formatted) {
            latestMatchingTag = formatted;
            tagSource = "package_json";
          }
        }
      } catch {
        /* ignore invalid package.json */
      }
    }
  }

  // 3. Collect commits & changed files
  const fromSha = opts.sinceSha ?? feed.lastPublishedSha ?? null;
  let commits: RepoCommitSummary[] = [];
  let changedFiles: RepoChangedFile[] = [];
  let compareUrl: string | null = null;

  if (fromSha && fromSha !== headSha) {
    const cmpRes = await githubJson<{
      html_url?: string;
      commits?: Array<{
        sha: string;
        html_url?: string;
        commit?: { message?: string; author?: { name?: string; date?: string } };
        author?: { login?: string };
      }>;
      files?: Array<{
        filename: string;
        status: string;
        additions?: number;
        deletions?: number;
        patch?: string;
      }>;
    }>(
      `/repos/${repoFullName}/compare/${encodeURIComponent(fromSha)}...${encodeURIComponent(headSha)}`,
      token,
    );

    if (cmpRes.ok && cmpRes.data) {
      compareUrl = cmpRes.data.html_url ?? null;
      commits = (cmpRes.data.commits ?? []).slice(-maxCommits).map(mapRawCommit);
      changedFiles = (cmpRes.data.files ?? []).slice(0, 80).map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
        patch: f.patch ? f.patch.slice(0, 1200) : undefined,
      }));
    }
  }

  if (commits.length === 0) {
    const listRes = await githubJson<
      Array<{
        sha: string;
        html_url?: string;
        commit?: { message?: string; author?: { name?: string; date?: string } };
        author?: { login?: string };
      }>
    >(
      `/repos/${repoFullName}/commits?sha=${encodeURIComponent(feed.branch)}&per_page=${Math.min(maxCommits, 12)}`,
      token,
    );
    if (listRes.ok && Array.isArray(listRes.data)) {
      commits = listRes.data.map(mapRawCommit).reverse();
    } else {
      commits = [mapRawCommit(headRes.data)];
    }

    // Fetch files for the latest commit when compare wasn't used
    const latestDetail = await githubJson<{
      files?: Array<{
        filename: string;
        status: string;
        additions?: number;
        deletions?: number;
        patch?: string;
      }>;
    }>(`/repos/${repoFullName}/commits/${encodeURIComponent(headSha)}`, token);
    if (latestDetail.ok && latestDetail.data?.files) {
      changedFiles = latestDetail.data.files.slice(0, 60).map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
        patch: f.patch ? f.patch.slice(0, 1000) : undefined,
      }));
    }
  }

  // 4. Load release doc markdown if present (e.g. docs/releases/0.8.5.md or CHANGELOG.md)
  let releaseDocMarkdown: string | null = null;
  let releaseDocPath: string | null = null;
  const changedReleaseDoc = changedFiles.find((f) =>
    /^(docs\/releases\/[^/]+\.md|CHANGELOG\.md)$/i.test(f.filename),
  );
  if (changedReleaseDoc && changedReleaseDoc.status !== "removed") {
    releaseDocPath = changedReleaseDoc.filename;
    releaseDocMarkdown = await fetchRepoFileText(
      repoFullName,
      changedReleaseDoc.filename,
      headSha,
      token,
    );
  } else if (latestMatchingTag) {
    const stripped = latestMatchingTag.replace(/^v/i, "");
    const candidatePath = `docs/releases/${stripped}.md`;
    releaseDocMarkdown =
      (await fetchRepoFileText(repoFullName, candidatePath, headSha, token)) ?? null;
    if (releaseDocMarkdown) releaseDocPath = candidatePath;
  }

  // 5. Collect real media from changed files & release notes (no fake mocks)
  const repoMedia: RepoImageAsset[] = [];
  if (opts.collectMedia !== false && feed.maxScreenshots > 0) {
    const seenRepoPaths = new Set<string>();
    const imgFiles = changedFiles
      .filter(
        (f) =>
          f.status !== "removed" &&
          ALLOWED_IMAGE_EXT_RE.test(f.filename) &&
          !f.filename.includes("favicon") &&
          !f.filename.includes("icon-"),
      )
      .slice(0, feed.maxScreenshots);
    for (const imgFile of imgFiles) {
      const asset = await fetchRepoImageBuffer(repoFullName, imgFile.filename, headSha, token);
      if (asset) {
        seenRepoPaths.add(imgFile.filename);
        repoMedia.push(asset);
      }
    }
    if (repoMedia.length < feed.maxScreenshots && releaseDocMarkdown) {
      const relPaths = extractRelativeMarkdownImagePaths(releaseDocMarkdown, releaseDocPath);
      for (const rel of relPaths) {
        if (repoMedia.length >= feed.maxScreenshots) break;
        if (seenRepoPaths.has(rel.repoPath)) continue;
        const asset = await fetchRepoImageBuffer(repoFullName, rel.repoPath, headSha, token);
        if (asset) {
          seenRepoPaths.add(rel.repoPath);
          repoMedia.push({
            ...asset,
            caption: rel.alt || asset.caption,
          });
        }
      }
      if (repoMedia.length < feed.maxScreenshots) {
        const docExtra = await fetchMarkdownImageUrls(
          releaseDocMarkdown,
          token,
          feed.maxScreenshots - repoMedia.length,
        );
        repoMedia.push(...docExtra);
      }
    }
    if (repoMedia.length < feed.maxScreenshots && latestRelease?.body) {
      const extra = await fetchMarkdownImageUrls(
        latestRelease.body,
        token,
        feed.maxScreenshots - repoMedia.length,
      );
      repoMedia.push(...extra);
    }
  }

  return {
    repoFullName,
    branch: feed.branch,
    headSha,
    headShortSha: headSha.slice(0, 7),
    headCommitDate,
    fromSha,
    commits,
    changedFiles,
    latestRelease,
    latestMatchingTag,
    tagSource,
    releaseDocMarkdown,
    compareUrl,
    repoMedia,
  };
}
