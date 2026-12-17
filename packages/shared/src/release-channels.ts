import { z } from "zod";

export const RELEASE_FEED_TRIGGER_MODES = [
  "every_update",
  "smart",
  "releases_only",
  "daily_digest",
  "manual",
] as const;
export type ReleaseFeedTriggerMode = (typeof RELEASE_FEED_TRIGGER_MODES)[number];

export const RELEASE_SCREENSHOT_MODES = [
  "none",
  "repo_media",
  "comms_live",
  "reviewer_preview",
  "url_list",
] as const;
export type ReleaseScreenshotMode = (typeof RELEASE_SCREENSHOT_MODES)[number];

export const RELEASE_RUN_TRIGGERS = ["scheduled", "manual", "dry_run", "baseline"] as const;
export type ReleaseRunTrigger = (typeof RELEASE_RUN_TRIGGERS)[number];

export const RELEASE_RUN_STATUSES = ["published", "skipped", "dry_run", "error"] as const;
export type ReleaseRunStatus = (typeof RELEASE_RUN_STATUSES)[number];

export const releaseFeedTriggerModeSchema = z.enum(RELEASE_FEED_TRIGGER_MODES);
export const releaseScreenshotModeSchema = z.enum(RELEASE_SCREENSHOT_MODES);
export const releaseRunTriggerSchema = z.enum(RELEASE_RUN_TRIGGERS);
export const releaseRunStatusSchema = z.enum(RELEASE_RUN_STATUSES);

const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,62}$/;
const RELEASES_REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

export interface ReleaseFeedPublicDTO {
  id: string;
  slug: string;
  name: string;
  description: string;
  enabled: boolean;
  conversationId: string | null;
  conversationTitle: string | null;
  repoOwner: string;
  repoName: string;
  branch: string;
  releasesRepo: string | null;
  tagPattern: string;
  triggerMode: ReleaseFeedTriggerMode;
  digestHourUtc: number;
  pollIntervalMinutes: number;
  screenshotMode: ReleaseScreenshotMode;
  screenshotUrls: string[];
  maxScreenshots: number;
  autoSubscribeEmployees: boolean;
  customPrompt: string;
  hasGithubToken: boolean;
  lastCheckedAt: string | null;
  lastPublishedAt: string | null;
  lastPublishedSha: string | null;
  lastPublishedTag: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReleaseFeedRuntimeDTO extends ReleaseFeedPublicDTO {
  githubToken: string | null;
}

export interface ReleaseRunDTO {
  id: string;
  feedId: string;
  trigger: ReleaseRunTrigger;
  status: ReleaseRunStatus;
  fromSha: string | null;
  toSha: string | null;
  releaseTag: string | null;
  commitCount: number;
  screenshotsCount: number;
  messageId: string | null;
  summary: string;
  previewMarkdown: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ReleaseFeedRunResultDTO {
  ok: boolean;
  status: ReleaseRunStatus;
  runId?: string | null;
  messageId?: string | null;
  fromSha?: string | null;
  toSha?: string | null;
  releaseTag?: string | null;
  commitCount: number;
  screenshotsCount: number;
  summary: string;
  previewMarkdown?: string | null;
  screenshotLabels?: string[];
  error?: string | null;
}

export const createReleaseFeedSchema = z.object({
  slug: z.string().trim().regex(SLUG_RE, "Допустимы строчные латинские буквы, цифры, '-' и '_'"),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(""),
  enabled: z.boolean().optional().default(true),
  conversationId: z.string().uuid().nullable().optional(),
  createChannel: z.boolean().optional().default(true),
  channelTitle: z.string().trim().min(2).max(120).optional(),
  channelDescription: z.string().trim().max(500).optional(),
  repoOwner: z.string().trim().regex(REPO_SEGMENT_RE, "Некорректный владелец репозитория"),
  repoName: z.string().trim().regex(REPO_SEGMENT_RE, "Некорректное имя репозитория"),
  branch: z.string().trim().min(1).max(120).optional().default("main"),
  releasesRepo: z
    .string()
    .trim()
    .regex(RELEASES_REPO_RE, "Ожидается формат owner/repo")
    .nullable()
    .optional(),
  tagPattern: z.string().trim().min(1).max(80).optional().default("v*"),
  triggerMode: releaseFeedTriggerModeSchema.optional().default("smart"),
  digestHourUtc: z.number().int().min(0).max(23).optional().default(15),
  pollIntervalMinutes: z.number().int().min(5).max(1440).optional().default(10),
  screenshotMode: releaseScreenshotModeSchema.optional().default("repo_media"),
  screenshotUrls: z.array(z.string().trim().url().max(500)).max(5).optional().default([]),
  maxScreenshots: z.number().int().min(0).max(5).optional().default(3),
  autoSubscribeEmployees: z.boolean().optional().default(true),
  customPrompt: z.string().trim().max(4000).optional().default(""),
  githubToken: z.string().trim().max(512).nullable().optional(),
});

export type CreateReleaseFeedInput = z.infer<typeof createReleaseFeedSchema>;

export const updateReleaseFeedSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  enabled: z.boolean().optional(),
  conversationId: z.string().uuid().nullable().optional(),
  repoOwner: z.string().trim().regex(REPO_SEGMENT_RE).optional(),
  repoName: z.string().trim().regex(REPO_SEGMENT_RE).optional(),
  branch: z.string().trim().min(1).max(120).optional(),
  releasesRepo: z.string().trim().regex(RELEASES_REPO_RE).nullable().optional(),
  tagPattern: z.string().trim().min(1).max(80).optional(),
  triggerMode: releaseFeedTriggerModeSchema.optional(),
  digestHourUtc: z.number().int().min(0).max(23).optional(),
  pollIntervalMinutes: z.number().int().min(5).max(1440).optional(),
  screenshotMode: releaseScreenshotModeSchema.optional(),
  screenshotUrls: z.array(z.string().trim().url().max(500)).max(5).optional(),
  maxScreenshots: z.number().int().min(0).max(5).optional(),
  autoSubscribeEmployees: z.boolean().optional(),
  customPrompt: z.string().trim().max(4000).optional(),
  githubToken: z.string().trim().max(512).nullable().optional(),
  clearGithubToken: z.boolean().optional(),
  resetCursor: z.boolean().optional(),
});

export type UpdateReleaseFeedInput = z.infer<typeof updateReleaseFeedSchema>;

export const runReleaseFeedSchema = z.object({
  dryRun: z.boolean().optional().default(false),
  force: z.boolean().optional().default(true),
  includeScreenshots: z.boolean().optional().default(true),
  sinceSha: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{7,40}$/i)
    .optional(),
  maxCommits: z.number().int().min(1).max(50).optional().default(20),
});

export type RunReleaseFeedInput = z.infer<typeof runReleaseFeedSchema>;

export const bootstrapReleaseFeedsSchema = z.object({
  githubToken: z.string().trim().max(512).nullable().optional(),
  digestHourUtc: z.number().int().min(0).max(23).optional().default(15),
  pollIntervalMinutes: z.number().int().min(5).max(1440).optional().default(10),
  autoSubscribeEmployees: z.boolean().optional().default(true),
});

export type BootstrapReleaseFeedsInput = z.infer<typeof bootstrapReleaseFeedsSchema>;

export const releaseAttachmentUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  base64: z
    .string()
    .min(16)
    .max(12 * 1024 * 1024),
  caption: z.string().trim().max(240).optional(),
});

export type ReleaseAttachmentUploadInput = z.infer<typeof releaseAttachmentUploadSchema>;

export const connectorPublishReleasePostSchema = z.object({
  trigger: releaseRunTriggerSchema.default("scheduled"),
  content: z.string().trim().min(1).max(12000),
  summary: z.string().trim().min(1).max(500),
  fromSha: z.string().trim().max(64).nullable().optional(),
  toSha: z.string().trim().max(64).nullable().optional(),
  releaseTag: z.string().trim().max(120).nullable().optional(),
  commitCount: z.number().int().min(0).max(500).default(0),
  attachments: z.array(releaseAttachmentUploadSchema).max(5).optional().default([]),
});

export type ConnectorPublishReleasePostInput = z.infer<typeof connectorPublishReleasePostSchema>;

export const connectorReportReleaseRunSchema = z.object({
  trigger: releaseRunTriggerSchema.default("scheduled"),
  status: releaseRunStatusSchema,
  fromSha: z.string().trim().max(64).nullable().optional(),
  toSha: z.string().trim().max(64).nullable().optional(),
  releaseTag: z.string().trim().max(120).nullable().optional(),
  commitCount: z.number().int().min(0).max(500).default(0),
  screenshotsCount: z.number().int().min(0).max(5).default(0),
  summary: z.string().trim().max(500).default(""),
  previewMarkdown: z.string().max(12000).nullable().optional(),
  error: z.string().max(2000).nullable().optional(),
  updateBaseline: z.boolean().optional().default(false),
});

export type ConnectorReportReleaseRunInput = z.infer<typeof connectorReportReleaseRunSchema>;

export interface DefaultReleaseFeedPreset {
  slug: string;
  name: string;
  channelTitle: string;
  channelDescription: string;
  description: string;
  repoOwner: string;
  repoName: string;
  branch: string;
  releasesRepo: string | null;
  tagPattern: string;
  screenshotMode: ReleaseScreenshotMode;
  needsPrivateToken: boolean;
  customPrompt: string;
}

export const DEFAULT_RELEASE_FEED_PRESETS: readonly DefaultReleaseFeedPreset[] = [
  {
    slug: "comms",
    name: "LSM.Comms",
    channelTitle: "LSM.Comms · Обновления",
    channelDescription:
      "Автоматические дайджесты и релизы платформы коммуникаций LSM.Comms от Плюшкина: ВКС, мессенджер, почта, Плюшкин и клиенты.",
    description: "Отслеживание обновлений корпоративной платформы LSM.Comms",
    repoOwner: "nextrazor",
    repoName: "lsm-comms",
    branch: "main",
    releasesRepo: null,
    tagPattern: "v*",
    screenshotMode: "comms_live",
    needsPrivateToken: false,
    customPrompt:
      "Пиши для всех сотрудников компании: подчёркивай практическую пользу новых функций ВКС, чатов, почты, Плюшкина и десктоп/мобильных клиентов.",
  },
  {
    slug: "lsm-ai",
    name: "LSM.AI",
    channelTitle: "LSM.AI · Обновления",
    channelDescription:
      "Автоматические анонсы релизов и новых возможностей десктоп-приложения LSM.AI от Плюшкина.",
    description: "Отслеживание релизов и изменений в репозитории LSM.AI v3",
    repoOwner: "nextrazor",
    repoName: "lsm-ai-v3",
    branch: "main",
    releasesRepo: "nextrazor/lsm-ai-v3-releases",
    tagPattern: "v*",
    screenshotMode: "repo_media",
    needsPrivateToken: true,
    customPrompt:
      "Пиши для аналитиков и разработчиков LSM: рассказывай о новых возможностях редактора документации, макетов OpenPencil, Jira, DLP и интеграции с Reviewer.",
  },
  {
    slug: "lsm-reviewer",
    name: "LSM AI Reviewer",
    channelTitle: "LSM AI Reviewer · Обновления",
    channelDescription:
      "Автоматические обновления AI код-ревьюера LSM AI Reviewer: качество ревью, инкрементальные раунды, чейнджлоги и веб-панель.",
    description: "Отслеживание обновлений в репозитории LSM AI Reviewer",
    repoOwner: "nextrazor",
    repoName: "lsm-reviewer",
    branch: "main",
    releasesRepo: null,
    tagPattern: "v*",
    screenshotMode: "reviewer_preview",
    needsPrivateToken: true,
    customPrompt:
      "Пиши для инженеров и техлидов: фокусируйся на улучшениях качества AI-ревью, инкрементальной дельте раундов, контурах поставки, Confluence-чейнджлоге и Web UI.",
  },
];
