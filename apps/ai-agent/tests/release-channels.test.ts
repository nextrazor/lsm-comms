import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDefaultAiRuntimeConfig, type ReleaseFeedRuntimeDTO } from "@lsm/shared/agent";
import {
  generateReleaseEditorial,
  inferScreenshotHintsFromFiles,
  parseEditorialJson,
  parseVisionVerificationJson,
} from "../src/release-channels/editorial.js";
import {
  detectImageMime,
  extractRelativeMarkdownImagePaths,
  formatPackageVersionTag,
  type GitHubRepoSnapshot,
  matchesTagPattern,
} from "../src/release-channels/github-source.js";
import {
  appendScreenshotLegend,
  evaluateFeedSchedule,
  shouldDeferForCommsDeploy,
} from "../src/release-channels/index.js";
import {
  buildScreenshotCatalogPrompt,
  inferScreenshotPlansFromDiff,
  normalizeScreenshotPlan,
  sanitizeTestId,
} from "../src/release-channels/screenshot-scenarios.js";
import {
  collectScreenshotsForFeed,
  deduplicateImageAssets,
} from "../src/release-channels/screenshots.js";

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
    pollIntervalMinutes: 10,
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

function makeSnapshot(overrides: Partial<GitHubRepoSnapshot> = {}): GitHubRepoSnapshot {
  return {
    repoFullName: "nextrazor/lsm-comms",
    branch: "main",
    headSha: "1234567890abcdef1234567890abcdef12345678",
    headShortSha: "1234567",
    headCommitDate: "2026-12-17T12:00:00.000Z",
    fromSha: "0000000000000000000000000000000000000000",
    commits: [
      {
        sha: "1234567890abcdef1234567890abcdef12345678",
        shortSha: "1234567",
        title: "chore: format biome",
        message: "chore: format biome",
        author: "dev",
        date: "2026-12-17T12:00:00Z",
        url: "",
      },
    ],
    changedFiles: [],
    latestRelease: null,
    latestMatchingTag: null,
    tagSource: null,
    releaseDocMarkdown: null,
    compareUrl: "https://github.com/nextrazor/lsm-comms/compare/0000000...1234567",
    repoMedia: [],
    ...overrides,
  };
}

describe("ai-agent release-channels watcher, scheduler, and editorial", () => {
  it("matches tag globs and formats package.json versions safely", () => {
    assert.equal(matchesTagPattern("v0.8.5", "v*"), true);
    assert.equal(matchesTagPattern("release-1.2", "v*"), false);
    assert.equal(matchesTagPattern("release-1.2", "release-*"), true);

    assert.equal(formatPackageVersionTag("0.2.12", "v*"), "v0.2.12");
    assert.equal(formatPackageVersionTag("0.2.12", "*"), "0.2.12");
    assert.equal(formatPackageVersionTag("not-a-semver", "v*"), null);
  });

  it("extracts relative markdown image paths from release docs", () => {
    const md = [
      "![Новый пикер](./screens/emoji-picker.png)",
      "![External](https://raw.githubusercontent.com/org/repo/main/a.png)",
      "![Parent](../assets/call-zoom.webp)",
      "![Ignored](data:image/png;base64,AAA)",
    ].join("\n");
    const rels = extractRelativeMarkdownImagePaths(md, "docs/releases/0.2.13.md");
    assert.deepEqual(rels, [
      { repoPath: "docs/releases/screens/emoji-picker.png", alt: "Новый пикер" },
      { repoPath: "docs/assets/call-zoom.webp", alt: "Parent" },
    ]);
  });

  it("detects valid image mime signatures and rejects invalid buffers", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = Buffer.from("RIFF0000WEBPxxxx", "ascii");
    assert.equal(detectImageMime(png, "shot.png"), "image/png");
    assert.equal(detectImageMime(webp, "shot.webp"), "image/webp");
    assert.equal(detectImageMime(Buffer.from("plain text content"), "shot.png"), null);
  });

  it("evaluates smart schedule: baseline, git tags, package.json bumps, and daily digest", () => {
    const fresh = makeFeed();
    const baseDecision = evaluateFeedSchedule(
      fresh,
      { headSha: "aaaa111", latestMatchingTag: "v0.8.5", tagSource: "git_tag" },
      new Date("2026-12-15T10:00:00.000Z"),
    );
    assert.equal(baseDecision.isBaseline, true);
    assert.equal(baseDecision.shouldRun, false);

    const tracked = makeFeed({
      lastPublishedSha: "aaaa111",
      lastPublishedTag: "v0.8.5",
      lastPublishedAt: "2026-12-14T16:00:00.000Z",
    });

    // New git tag triggers immediately even before digestHourUtc
    const releaseDecision = evaluateFeedSchedule(
      tracked,
      { headSha: "bbbb222", latestMatchingTag: "v0.9.0", tagSource: "github_release" },
      new Date("2026-12-15T08:00:00.000Z"),
    );
    assert.equal(releaseDecision.shouldRun, true);
    assert.equal(releaseDecision.isReleaseEvent, true);

    // package.json version bump triggers immediately even on the same UTC day & before digestHourUtc
    const sameDayPkgBump = evaluateFeedSchedule(
      makeFeed({
        lastPublishedSha: "aaaa111",
        lastPublishedTag: "v0.2.11",
        lastPublishedAt: "2026-12-17T06:35:00.000Z",
      }),
      { headSha: "bbbb222", latestMatchingTag: "v0.2.12", tagSource: "package_json" },
      new Date("2026-12-17T08:00:00.000Z"),
    );
    assert.equal(sameDayPkgBump.shouldRun, true);
    assert.equal(sameDayPkgBump.isReleaseEvent, true);

    // Upgrade migration: already-published SHA with null lastPublishedTag silently syncs tag
    const silentSync = evaluateFeedSchedule(
      makeFeed({
        lastPublishedSha: "aaaa111",
        lastPublishedTag: null,
        lastPublishedAt: "2026-12-17T15:34:00.000Z",
      }),
      { headSha: "aaaa111", latestMatchingTag: "v0.2.12", tagSource: "package_json" },
      new Date("2026-12-17T16:00:00.000Z"),
    );
    assert.equal(silentSync.shouldRun, false);
    assert.equal(silentSync.syncBaselineOnly, true);

    // Commits without version bump wait for digestHourUtc
    const earlyDigest = evaluateFeedSchedule(
      tracked,
      { headSha: "cccc333", latestMatchingTag: "v0.8.5", tagSource: "package_json" },
      new Date("2026-12-15T12:00:00.000Z"),
    );
    assert.equal(earlyDigest.shouldRun, false);

    // Commits at/after digestHourUtc publish
    const dueDigest = evaluateFeedSchedule(
      tracked,
      { headSha: "cccc333", latestMatchingTag: "v0.8.5", tagSource: "package_json" },
      new Date("2026-12-15T15:30:00.000Z"),
    );
    assert.equal(dueDigest.shouldRun, true);
    assert.equal(dueDigest.isReleaseEvent, false);

    // Already published today -> skip duplicate daily digest when version didn't change
    const alreadyToday = evaluateFeedSchedule(
      makeFeed({
        lastPublishedSha: "aaaa111",
        lastPublishedTag: "v0.8.5",
        lastPublishedAt: "2026-12-15T15:05:00.000Z",
      }),
      { headSha: "dddd444", latestMatchingTag: "v0.8.5", tagSource: "package_json" },
      new Date("2026-12-15T18:00:00.000Z"),
    );
    assert.equal(alreadyToday.shouldRun, false);
  });

  it("evaluates every_update trigger mode immediately on any commit or version change", () => {
    const everyFeed = makeFeed({
      triggerMode: "every_update",
      lastPublishedSha: "aaaa111",
      lastPublishedTag: "v0.2.12",
      lastPublishedAt: "2026-12-17T15:05:00.000Z",
    });

    const newCommit = evaluateFeedSchedule(
      everyFeed,
      { headSha: "bbbb222", latestMatchingTag: "v0.2.12", tagSource: "package_json" },
      new Date("2026-12-17T15:20:00.000Z"),
    );
    assert.equal(newCommit.shouldRun, true);
    assert.equal(newCommit.isReleaseEvent, false);

    const noChange = evaluateFeedSchedule(
      everyFeed,
      { headSha: "aaaa111", latestMatchingTag: "v0.2.12", tagSource: "package_json" },
      new Date("2026-12-17T15:20:00.000Z"),
    );
    assert.equal(noChange.shouldRun, false);
  });

  it("defers comms_live scheduled capture while fresh commit is still deploying", () => {
    const nowMs = Date.parse("2026-12-17T15:10:00.000Z");
    const deployedSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const freshHeadSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    assert.equal(
      shouldDeferForCommsDeploy({
        deployedRevision: deployedSha,
        headSha: freshHeadSha,
        headCommitDate: "2026-12-17T15:05:00.000Z",
        nowMs,
      }),
      true,
    );
    assert.equal(
      shouldDeferForCommsDeploy({
        deployedRevision: freshHeadSha,
        headSha: freshHeadSha,
        headCommitDate: "2026-12-17T15:05:00.000Z",
        nowMs,
      }),
      false,
    );
    assert.equal(
      shouldDeferForCommsDeploy({
        deployedRevision: deployedSha,
        headSha: freshHeadSha,
        headCommitDate: "2026-12-17T13:00:00.000Z",
        nowMs,
      }),
      false,
    );
    assert.equal(
      shouldDeferForCommsDeploy({
        deployedRevision: "manual-20261217",
        headSha: freshHeadSha,
        headCommitDate: "2026-12-17T15:05:00.000Z",
        nowMs,
      }),
      false,
    );
  });

  it("targets only UI scenarios actually touched by the diff and returns empty for backend/mobile-only diffs", () => {
    const uiPlans = inferScreenshotPlansFromDiff(
      [
        "apps/web/src/components/EmojiStickerGifPicker.tsx",
        "apps/web/src/components/AudioVideoSettingsModal.tsx",
      ],
      "comms_live",
      3,
    );
    assert.deepEqual(
      uiPlans.map((p) => p.target),
      ["chat_composer_media", "settings_media"],
    );

    const backendOnly = inferScreenshotPlansFromDiff(
      [
        "apps/api/src/services/meeting-join.ts",
        "apps/mobile/src/screens/ChatScreen.tsx",
        "infra/deploy/autodeploy.sh",
      ],
      "comms_live",
      3,
    );
    assert.deepEqual(backendOnly, []);

    const hints = inferScreenshotHintsFromFiles([
      "apps/web/src/components/CalendarPanel.tsx",
      "web/components/ChangelogTab.tsx",
      "apps/web/src/components/ChatPanel.tsx",
    ]);
    assert.ok(hints.includes("calendar"));
    assert.ok(hints.includes("changelog"));
    assert.ok(hints.includes("chat"));
  });

  it("normalizes screenshotPlan, sanitizes clickTestId, and never pads empty plans", async () => {
    assert.equal(sanitizeTestId("meeting-modal-tab-assistant"), "meeting-modal-tab-assistant");
    assert.equal(sanitizeTestId('bad"] selector'), undefined);

    const plan = normalizeScreenshotPlan(
      [
        {
          target: "settings_media",
          caption: "Выбор гарнитуры",
          expectedVisual: "Список микрофонов и динамиков",
          clickTestId: "settings-hub-tab-media",
        },
        {
          target: "nonexistent_target",
          caption: "Ignored",
        },
        {
          target: "settings_media",
          caption: "Duplicate target ignored",
        },
      ],
      "comms_live",
      3,
    );
    assert.equal(plan.length, 1);
    assert.equal(plan[0]?.target, "settings_media");
    assert.equal(plan[0]?.clickTestId, "settings-hub-tab-media");

    const prompt = buildScreenshotCatalogPrompt("comms_live", 3);
    assert.ok(prompt.includes("chat_composer_media"));
    assert.ok(prompt.includes("screenshotPlan: []"));

    // Empty plan + no repoMedia => zero screenshots (no filler!)
    const cfg = buildDefaultAiRuntimeConfig({ llmProvider: "local_heuristic" });
    const shots = await collectScreenshotsForFeed({
      feed: makeFeed({ screenshotMode: "comms_live", maxScreenshots: 3 }),
      snapshot: makeSnapshot(),
      plan: [],
      cfg,
    });
    assert.deepEqual(shots, []);
  });

  it("deduplicates identical image buffers and appends clean screenshot legends", () => {
    const pngA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
    const pngB = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6, 5, 4, 3, 2]);
    const deduped = deduplicateImageAssets([
      { fileName: "a.png", mimeType: "image/png", buffer: pngA, caption: "A" },
      { fileName: "a-dup.png", mimeType: "image/png", buffer: Buffer.from(pngA), caption: "A dup" },
      { fileName: "b.png", mimeType: "image/png", buffer: pngB, caption: "B" },
    ]);
    assert.deepEqual(
      deduped.map((x) => x.fileName),
      ["a.png", "b.png"],
    );

    const single = appendScreenshotLegend("### Обновление", [{ caption: "Новые настройки звука" }]);
    assert.ok(single.includes("📸 **На скриншоте:** Новые настройки звука"));
    const multi = appendScreenshotLegend("### Обновление", [
      { caption: "Пикер эмодзи" },
      { caption: "Модалка встречи" },
    ]);
    assert.ok(multi.includes("📸 **На скриншотах:**\n- Пикер эмодзи\n- Модалка встречи"));
    assert.equal(appendScreenshotLegend(single, [{ caption: "Дубль" }]), single);
  });

  it("generates fallback editorial digest and skips chore-only commits when not forced", async () => {
    const cfg = buildDefaultAiRuntimeConfig({ llmProvider: "local_heuristic" });
    const feed = makeFeed();
    const baseSnapshot = makeSnapshot();

    const choreOnly = await generateReleaseEditorial({
      cfg,
      feed,
      snapshot: baseSnapshot,
      isReleaseEvent: false,
      force: false,
    });
    assert.equal(choreOnly.worthPublishing, false);
    assert.deepEqual(choreOnly.screenshotPlan, []);

    const withFeature = await generateReleaseEditorial({
      cfg,
      feed,
      snapshot: makeSnapshot({
        commits: [
          ...baseSnapshot.commits,
          {
            sha: "abcdef1234567890",
            shortSha: "abcdef1",
            title: "feat(chat): auto release channels powered by Plushkin",
            message: "feat(chat): auto release channels powered by Plushkin",
            author: "dev",
            date: "2026-12-17T12:10:00Z",
            url: "",
          },
        ],
        changedFiles: [
          {
            filename: "apps/web/src/components/MeetingModal.tsx",
            status: "modified",
            additions: 40,
            deletions: 5,
          },
        ],
      }),
      isReleaseEvent: false,
      force: false,
    });
    assert.equal(withFeature.worthPublishing, true);
    assert.ok(withFeature.markdown.includes("feat(chat): auto release channels"));
    assert.ok(withFeature.markdown.includes("Новые возможности"));
    assert.deepEqual(
      withFeature.screenshotPlan.map((p) => p.target),
      ["meeting_create_modal"],
    );
  });

  it("parses fenced editorial JSON and vision relevance decisions safely", () => {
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

    const vision = parseVisionVerificationJson(
      '{"decisions":[{"index":0,"keep":true,"caption":"Пикер стикеров"},{"index":1,"keep":false}]}',
    );
    assert.deepEqual(vision, [
      { index: 0, keep: true, caption: "Пикер стикеров" },
      { index: 1, keep: false, caption: undefined },
    ]);
  });
});
