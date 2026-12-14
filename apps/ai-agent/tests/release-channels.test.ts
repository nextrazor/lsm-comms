import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDefaultAiRuntimeConfig, type ReleaseFeedRuntimeDTO } from "@lsm/shared/agent";
import {
  generateReleaseEditorial,
  inferScreenshotHintsFromFiles,
  parseEditorialJson,
} from "../src/release-channels/editorial.js";
import {
  detectImageMime,
  type GitHubRepoSnapshot,
  matchesTagPattern,
} from "../src/release-channels/github-source.js";
import { evaluateFeedSchedule } from "../src/release-channels/index.js";

function makeFeed(overrides: Partial<ReleaseFeedRuntimeDTO> = {}): ReleaseFeedRuntimeDTO {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    slug: "comms",
    name: "LSM.Comms",
    description: "",
    enabled: true,
    conversationId: "00000000-0000-4000-8000-000000000002",
    conversationTitle: "LSM.Comms · Обновления",
    repoOwner: "nextrazor",
    repoName: "lsm-comms",
    branch: "main",
    releasesRepo: null,
    tagPattern: "v*",
    triggerMode: "smart",
    digestHourUtc: 15,
    pollIntervalMinutes: 30,
    screenshotMode: "comms_live",
    screenshotUrls: [],
    maxScreenshots: 3,
    autoSubscribeEmployees: true,
    customPrompt: "",
    hasGithubToken: false,
    githubToken: null,
    lastCheckedAt: null,
    lastPublishedAt: null,
    lastPublishedSha: null,
    lastPublishedTag: null,
    lastError: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("ai-agent release-channels watcher, scheduler, and editorial", () => {
  it("matches tag globs safely", () => {
    assert.equal(matchesTagPattern("v0.8.5", "v*"), true);
    assert.equal(matchesTagPattern("release-1.2", "v*"), false);
    assert.equal(matchesTagPattern("release-1.2", "release-*"), true);
  });

  it("detects valid image mime signatures and rejects invalid buffers", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = Buffer.from("RIFF0000WEBPxxxx", "ascii");
    assert.equal(detectImageMime(png, "shot.png"), "image/png");
    assert.equal(detectImageMime(webp, "shot.webp"), "image/webp");
    assert.equal(detectImageMime(Buffer.from("plain text content"), "shot.png"), null);
  });

  it("evaluates smart schedule: baseline first, immediate on release tag, daily digest for commits", () => {
    const fresh = makeFeed();
    const baseDecision = evaluateFeedSchedule(
      fresh,
      { headSha: "aaaa111", latestMatchingTag: "v0.8.5" },
      new Date("2026-12-15T10:00:00.000Z"),
    );
    assert.equal(baseDecision.isBaseline, true);
    assert.equal(baseDecision.shouldRun, false);

    const tracked = makeFeed({
      lastPublishedSha: "aaaa111",
      lastPublishedTag: "v0.8.5",
      lastPublishedAt: "2026-12-14T16:00:00.000Z",
    });

    // New tag triggers immediately even before digestHourUtc
    const releaseDecision = evaluateFeedSchedule(
      tracked,
      { headSha: "bbbb222", latestMatchingTag: "v0.9.0" },
      new Date("2026-12-15T08:00:00.000Z"),
    );
    assert.equal(releaseDecision.shouldRun, true);
    assert.equal(releaseDecision.isReleaseEvent, true);

    // Commits before digestHourUtc wait
    const earlyDigest = evaluateFeedSchedule(
      tracked,
      { headSha: "cccc333", latestMatchingTag: "v0.8.5" },
      new Date("2026-12-15T12:00:00.000Z"),
    );
    assert.equal(earlyDigest.shouldRun, false);

    // Commits at/after digestHourUtc publish
    const dueDigest = evaluateFeedSchedule(
      tracked,
      { headSha: "cccc333", latestMatchingTag: "v0.8.5" },
      new Date("2026-12-15T15:30:00.000Z"),
    );
    assert.equal(dueDigest.shouldRun, true);
    assert.equal(dueDigest.isReleaseEvent, false);

    // Already published today -> skip duplicate daily digest
    const alreadyToday = evaluateFeedSchedule(
      makeFeed({
        lastPublishedSha: "aaaa111",
        lastPublishedTag: "v0.8.5",
        lastPublishedAt: "2026-12-15T15:05:00.000Z",
      }),
      { headSha: "dddd444", latestMatchingTag: "v0.8.5" },
      new Date("2026-12-15T18:00:00.000Z"),
    );
    assert.equal(alreadyToday.shouldRun, false);
  });

  it("infers relevant UI screenshot hints from changed files", () => {
    const hints = inferScreenshotHintsFromFiles([
      "apps/web/src/components/CalendarPanel.tsx",
      "web/components/ChangelogTab.tsx",
      "apps/web/src/components/ChatPanel.tsx",
    ]);
    assert.ok(hints.includes("calendar"));
    assert.ok(hints.includes("changelog"));
    assert.ok(hints.includes("chat"));
  });

  it("generates fallback editorial digest and skips chore-only commits when not forced", async () => {
    const cfg = buildDefaultAiRuntimeConfig({ llmProvider: "local_heuristic" });
    const feed = makeFeed();
    const baseSnapshot: GitHubRepoSnapshot = {
      repoFullName: "nextrazor/lsm-comms",
      branch: "main",
      headSha: "1234567890abcdef",
      headShortSha: "1234567",
      fromSha: "0000000",
      commits: [
        {
          sha: "1234567890abcdef",
          shortSha: "1234567",
          title: "chore: format biome",
          message: "chore: format biome",
          author: "dev",
          date: "2026-12-15T00:00:00Z",
          url: "",
        },
      ],
      changedFiles: [],
      latestRelease: null,
      latestMatchingTag: null,
      releaseDocMarkdown: null,
      compareUrl: "https://github.com/nextrazor/lsm-comms/compare/0000000...1234567",
      repoMedia: [],
    };

    const choreOnly = await generateReleaseEditorial({
      cfg,
      feed,
      snapshot: baseSnapshot,
      isReleaseEvent: false,
      force: false,
    });
    assert.equal(choreOnly.worthPublishing, false);

    const withFeature = await generateReleaseEditorial({
      cfg,
      feed,
      snapshot: {
        ...baseSnapshot,
        commits: [
          ...baseSnapshot.commits,
          {
            sha: "abcdef1234567890",
            shortSha: "abcdef1",
            title: "feat(chat): auto release channels powered by Plushkin",
            message: "feat(chat): auto release channels powered by Plushkin",
            author: "dev",
            date: "2026-12-15T00:10:00Z",
            url: "",
          },
        ],
      },
      isReleaseEvent: false,
      force: false,
    });
    assert.equal(withFeature.worthPublishing, true);
    assert.ok(withFeature.markdown.includes("feat(chat): auto release channels"));
    assert.ok(withFeature.markdown.includes("Новые возможности"));
  });

  it("parses fenced and prose-wrapped editorial JSON and rejects truncated payloads", () => {
    const fenced = parseEditorialJson(
      '```json\n{"worthPublishing":true,"summary":"ok","markdown":"### Test"}\n```',
    );
    assert.equal(fenced?.summary, "ok");
    assert.equal(fenced?.markdown, "### Test");

    const wrapped = parseEditorialJson(
      'Вот готовый ответ:\n{"worthPublishing":true,"summary":"s","markdown":"m"}\nГотово.',
    );
    assert.equal(wrapped?.markdown, "m");

    assert.equal(parseEditorialJson('{"worthPublishing":true,"markdown":"truncated'), null);
  });
});
