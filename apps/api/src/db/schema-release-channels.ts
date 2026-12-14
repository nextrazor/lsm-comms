import type {
  ReleaseFeedTriggerMode,
  ReleaseRunStatus,
  ReleaseRunTrigger,
  ReleaseScreenshotMode,
} from "@lsm/shared";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { conversations, messages, users } from "./schema.js";

export const aiReleaseFeeds = pgTable(
  "ai_release_feeds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    enabled: boolean("enabled").notNull().default(true),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    branch: text("branch").notNull().default("main"),
    releasesRepo: text("releases_repo"),
    tagPattern: text("tag_pattern").notNull().default("v*"),
    triggerMode: text("trigger_mode").$type<ReleaseFeedTriggerMode>().notNull().default("smart"),
    digestHourUtc: integer("digest_hour_utc").notNull().default(15),
    pollIntervalMinutes: integer("poll_interval_minutes").notNull().default(30),
    screenshotMode: text("screenshot_mode")
      .$type<ReleaseScreenshotMode>()
      .notNull()
      .default("repo_media"),
    screenshotUrls: jsonb("screenshot_urls").$type<string[]>().notNull().default([]),
    maxScreenshots: integer("max_screenshots").notNull().default(3),
    autoSubscribeEmployees: boolean("auto_subscribe_employees").notNull().default(true),
    customPrompt: text("custom_prompt").notNull().default(""),
    encryptedGithubToken: text("encrypted_github_token"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastPublishedAt: timestamp("last_published_at", { withTimezone: true }),
    lastPublishedSha: text("last_published_sha"),
    lastPublishedTag: text("last_published_tag"),
    lastError: text("last_error"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("ai_release_feeds_slug_unique").on(t.slug),
    index("ai_release_feeds_enabled_idx").on(t.enabled),
    index("ai_release_feeds_conv_idx").on(t.conversationId),
  ],
);

export const aiReleaseRuns = pgTable(
  "ai_release_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    feedId: uuid("feed_id")
      .notNull()
      .references(() => aiReleaseFeeds.id, { onDelete: "cascade" }),
    trigger: text("trigger").$type<ReleaseRunTrigger>().notNull().default("scheduled"),
    status: text("status").$type<ReleaseRunStatus>().notNull(),
    fromSha: text("from_sha"),
    toSha: text("to_sha"),
    releaseTag: text("release_tag"),
    commitCount: integer("commit_count").notNull().default(0),
    screenshotsCount: integer("screenshots_count").notNull().default(0),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    summary: text("summary").notNull().default(""),
    previewMarkdown: text("preview_markdown"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("ai_release_runs_feed_created_idx").on(t.feedId, t.createdAt),
    index("ai_release_runs_created_idx").on(t.createdAt),
  ],
);
