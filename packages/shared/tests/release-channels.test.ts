import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  connectorPublishReleasePostSchema,
  createReleaseFeedSchema,
  DEFAULT_RELEASE_FEED_PRESETS,
  updateReleaseFeedSchema,
} from "../src/release-channels.js";

describe("release-channels shared schemas and presets", () => {
  it("defines default presets for Comms, LSM.AI, and LSM AI Reviewer", () => {
    const slugs = DEFAULT_RELEASE_FEED_PRESETS.map((p) => p.slug);
    assert.deepEqual(slugs, ["comms", "lsm-ai", "lsm-reviewer"]);

    const comms = DEFAULT_RELEASE_FEED_PRESETS.find((p) => p.slug === "comms");
    const lsmAi = DEFAULT_RELEASE_FEED_PRESETS.find((p) => p.slug === "lsm-ai");
    const reviewer = DEFAULT_RELEASE_FEED_PRESETS.find((p) => p.slug === "lsm-reviewer");

    assert.equal(comms?.screenshotMode, "comms_live");
    assert.equal(comms?.needsPrivateToken, false);
    assert.equal(lsmAi?.releasesRepo, "nextrazor/lsm-ai-v3-releases");
    assert.equal(lsmAi?.screenshotMode, "repo_media");
    assert.equal(lsmAi?.needsPrivateToken, true);
    assert.equal(reviewer?.screenshotMode, "reviewer_preview");
    assert.equal(reviewer?.needsPrivateToken, true);
  });

  it("validates createReleaseFeedSchema defaults and rejects invalid slugs or repos", () => {
    const valid = createReleaseFeedSchema.parse({
      slug: "my-product",
      name: "My Product",
      repoOwner: "nextrazor",
      repoName: "lsm-comms",
    });
    assert.equal(valid.branch, "main");
    assert.equal(valid.triggerMode, "smart");
    assert.equal(valid.pollIntervalMinutes, 10);
    assert.equal(valid.autoSubscribeEmployees, true);
    assert.equal(valid.maxScreenshots, 3);

    const everyUpdate = createReleaseFeedSchema.parse({
      slug: "fast-feed",
      name: "Fast Feed",
      repoOwner: "nextrazor",
      repoName: "lsm-comms",
      triggerMode: "every_update",
    });
    assert.equal(everyUpdate.triggerMode, "every_update");

    assert.equal(
      createReleaseFeedSchema.safeParse({
        slug: "INVALID SLUG!",
        name: "Bad",
        repoOwner: "nextrazor",
        repoName: "repo",
      }).success,
      false,
    );
    assert.equal(
      createReleaseFeedSchema.safeParse({
        slug: "ok-slug",
        name: "Bad Release Repo",
        repoOwner: "nextrazor",
        repoName: "repo",
        releasesRepo: "not-a-repo-slug",
      }).success,
      false,
    );
  });

  it("validates updateReleaseFeedSchema and connectorPublishReleasePostSchema bounds", () => {
    const upd = updateReleaseFeedSchema.parse({
      digestHourUtc: 14,
      maxScreenshots: 4,
      clearGithubToken: true,
    });
    assert.equal(upd.digestHourUtc, 14);
    assert.equal(upd.clearGithubToken, true);

    assert.equal(updateReleaseFeedSchema.safeParse({ digestHourUtc: 25 }).success, false);

    const pub = connectorPublishReleasePostSchema.parse({
      trigger: "manual",
      content: "### Обновление\n\nДобавлен новый режим",
      summary: "Добавлен новый режим",
      commitCount: 3,
      attachments: [
        {
          fileName: "comms-chat.png",
          mimeType: "image/png",
          base64: Buffer.from("iVBORw0KGgoAAAANSUhEUg==").toString("base64"),
        },
      ],
    });
    assert.equal(pub.attachments.length, 1);
    assert.equal(pub.commitCount, 3);

    assert.equal(
      connectorPublishReleasePostSchema.safeParse({
        content: "test",
        summary: "test",
        attachments: [
          {
            fileName: "bad.svg",
            mimeType: "image/svg+xml",
            base64: "PHN2Zz48L3N2Zz4=",
          },
        ],
      }).success,
      false,
    );
  });
});
