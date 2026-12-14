import {
  type BootstrapReleaseFeedsInput,
  type CreateReleaseFeedInput,
  DEFAULT_RELEASE_FEED_PRESETS,
  type ReleaseFeedPublicDTO,
  type ReleaseFeedRuntimeDTO,
  type ReleaseRunDTO,
  type UpdateReleaseFeedInput,
} from "@lsm/shared";
import { decryptSecret, encryptSecret } from "@lsm/shared/crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  aiReleaseFeeds,
  aiReleaseRuns,
  conversationMembers,
  conversations,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { notifyConversationMembers } from "../routes/messenger.js";
import { ensurePlushkinBotUser } from "../routes/plushkin-chat.js";
import { toReleaseRunDto } from "./release-channels-publisher.js";

export {
  issueScreenshotPreviewToken,
  isValidImageMagic,
  publishReleasePostFromConnector,
  recordReleaseRunFromConnector,
} from "./release-channels-publisher.js";

const getEncryptionKey = () =>
  env.AI_CONFIG_ENCRYPTION_KEY ?? env.EXCHANGE_ENCRYPTION_KEY ?? env.JWT_SECRET;

export function encryptFeedToken(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return encryptSecret(trimmed, getEncryptionKey());
}

export function decryptFeedToken(ciphertext: string | null | undefined): string | null {
  if (!ciphertext) return null;
  try {
    return decryptSecret(ciphertext, getEncryptionKey());
  } catch {
    return null;
  }
}

function toFeedPublicDto(
  row: typeof aiReleaseFeeds.$inferSelect,
  conversationTitle: string | null,
): ReleaseFeedPublicDTO {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    enabled: row.enabled,
    conversationId: row.conversationId,
    conversationTitle,
    repoOwner: row.repoOwner,
    repoName: row.repoName,
    branch: row.branch,
    releasesRepo: row.releasesRepo,
    tagPattern: row.tagPattern,
    triggerMode: row.triggerMode,
    digestHourUtc: row.digestHourUtc,
    pollIntervalMinutes: row.pollIntervalMinutes,
    screenshotMode: row.screenshotMode,
    screenshotUrls: row.screenshotUrls ?? [],
    maxScreenshots: row.maxScreenshots,
    autoSubscribeEmployees: row.autoSubscribeEmployees,
    customPrompt: row.customPrompt,
    hasGithubToken: Boolean(row.encryptedGithubToken),
    lastCheckedAt: toIsoOrNull(row.lastCheckedAt),
    lastPublishedAt: toIsoOrNull(row.lastPublishedAt),
    lastPublishedSha: row.lastPublishedSha,
    lastPublishedTag: row.lastPublishedTag,
    lastError: row.lastError,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function listReleaseFeedsPublic(): Promise<{
  feeds: ReleaseFeedPublicDTO[];
  runs: ReleaseRunDTO[];
}> {
  const [feedRows, runRows] = await Promise.all([
    db
      .select({
        feed: aiReleaseFeeds,
        conversationTitle: conversations.title,
      })
      .from(aiReleaseFeeds)
      .leftJoin(conversations, eq(aiReleaseFeeds.conversationId, conversations.id))
      .orderBy(aiReleaseFeeds.createdAt),
    db.select().from(aiReleaseRuns).orderBy(desc(aiReleaseRuns.createdAt)).limit(60),
  ]);
  return {
    feeds: feedRows.map((r) => toFeedPublicDto(r.feed, r.conversationTitle ?? null)),
    runs: runRows.map(toReleaseRunDto),
  };
}

export async function listReleaseFeedsRuntime(feedId?: string): Promise<ReleaseFeedRuntimeDTO[]> {
  const baseQuery = db
    .select({
      feed: aiReleaseFeeds,
      conversationTitle: conversations.title,
    })
    .from(aiReleaseFeeds)
    .leftJoin(conversations, eq(aiReleaseFeeds.conversationId, conversations.id));

  const rows = feedId
    ? await baseQuery.where(eq(aiReleaseFeeds.id, feedId)).limit(1)
    : await baseQuery.orderBy(aiReleaseFeeds.createdAt);

  return rows.map((r) => ({
    ...toFeedPublicDto(r.feed, r.conversationTitle ?? null),
    githubToken: decryptFeedToken(r.feed.encryptedGithubToken),
  }));
}

async function ensureChannelForReleaseFeed(input: {
  title: string;
  description: string;
  ownerId: string | null;
  tags: string[];
}): Promise<{ conversationId: string; created: boolean }> {
  const [existing] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.type, "channel"), eq(conversations.title, input.title)))
    .limit(1);
  if (existing) {
    return { conversationId: existing.id, created: false };
  }
  const bot = await ensurePlushkinBotUser();
  const [created] = await db
    .insert(conversations)
    .values({
      type: "channel",
      title: input.title,
      description: input.description,
      tags: input.tags,
      isBroadcast: true,
      isPublic: true,
      commentsEnabled: true,
      isExternalAllowed: false,
      createdById: input.ownerId ?? bot.id,
    })
    .returning();
  if (!created) throw new HttpError(500, "Не удалось создать канал для автопубликаций");
  const initialMembers: Array<{
    conversationId: string;
    userId: string;
    role: "owner" | "admin";
  }> = [{ conversationId: created.id, userId: bot.id, role: "admin" }];
  if (input.ownerId && input.ownerId !== bot.id) {
    initialMembers.push({ conversationId: created.id, userId: input.ownerId, role: "owner" });
  }
  await db.insert(conversationMembers).values(initialMembers).onConflictDoNothing();
  return { conversationId: created.id, created: true };
}

export async function syncEmployeesToReleaseChannel(conversationId: string): Promise<number> {
  const bot = await ensurePlushkinBotUser();
  const activeEmployees = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(inArray(users.role, ["admin", "employee"]), eq(users.isBlocked, false)));

  const values: Array<{
    conversationId: string;
    userId: string;
    role: "admin" | "member";
  }> = [{ conversationId, userId: bot.id, role: "admin" }];
  for (const u of activeEmployees) {
    values.push({
      conversationId,
      userId: u.id,
      role: u.role === "admin" ? "admin" : "member",
    });
  }
  if (values.length === 0) return 0;
  const inserted = await db
    .insert(conversationMembers)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: conversationMembers.id });
  if (inserted.length > 0) {
    await notifyConversationMembers(conversationId, { membersUpdated: true });
  }
  return inserted.length;
}

export async function autoSubscribeUserToReleaseChannels(userId: string): Promise<number> {
  try {
    const feeds = await db
      .select({ conversationId: aiReleaseFeeds.conversationId })
      .from(aiReleaseFeeds)
      .where(
        and(eq(aiReleaseFeeds.enabled, true), eq(aiReleaseFeeds.autoSubscribeEmployees, true)),
      );

    const convIds = Array.from(
      new Set(feeds.map((f) => f.conversationId).filter((id): id is string => Boolean(id))),
    );
    if (convIds.length === 0) return 0;

    const inserted = await db
      .insert(conversationMembers)
      .values(
        convIds.map((conversationId) => ({ conversationId, userId, role: "member" as const })),
      )
      .onConflictDoNothing()
      .returning({ conversationId: conversationMembers.conversationId });
    for (const row of inserted) {
      void notifyConversationMembers(row.conversationId, {
        membersUpdated: true,
        action: "joined",
        userIds: [userId],
      }).catch(() => {});
    }
    return inserted.length;
  } catch {
    return 0;
  }
}

export async function createReleaseFeed(
  input: CreateReleaseFeedInput,
  actorId: string,
): Promise<ReleaseFeedPublicDTO> {
  const [dup] = await db
    .select({ id: aiReleaseFeeds.id })
    .from(aiReleaseFeeds)
    .where(eq(aiReleaseFeeds.slug, input.slug))
    .limit(1);
  if (dup) throw new HttpError(409, `Автоканал со slug "${input.slug}" уже существует`);

  let conversationId = input.conversationId ?? null;
  if (!conversationId && input.createChannel) {
    const res = await ensureChannelForReleaseFeed({
      title: input.channelTitle || `${input.name} · Обновления`,
      description:
        input.channelDescription ||
        input.description ||
        `Автоматические обновления ${input.name} от Плюшкина`,
      ownerId: actorId,
      tags: ["релизы", "плюшкин", input.slug],
    });
    conversationId = res.conversationId;
  }

  const [created] = await db
    .insert(aiReleaseFeeds)
    .values({
      slug: input.slug,
      name: input.name,
      description: input.description,
      enabled: input.enabled,
      conversationId,
      repoOwner: input.repoOwner,
      repoName: input.repoName,
      branch: input.branch,
      releasesRepo: input.releasesRepo ?? null,
      tagPattern: input.tagPattern,
      triggerMode: input.triggerMode,
      digestHourUtc: input.digestHourUtc,
      pollIntervalMinutes: input.pollIntervalMinutes,
      screenshotMode: input.screenshotMode,
      screenshotUrls: input.screenshotUrls,
      maxScreenshots: input.maxScreenshots,
      autoSubscribeEmployees: input.autoSubscribeEmployees,
      customPrompt: input.customPrompt,
      encryptedGithubToken: encryptFeedToken(input.githubToken),
      createdById: actorId,
    })
    .returning();
  if (!created) throw new HttpError(500, "Не удалось создать автоканал");

  if (conversationId && input.autoSubscribeEmployees) {
    await syncEmployeesToReleaseChannel(conversationId);
  }
  const title = conversationId
    ? ((
        await db
          .select({ title: conversations.title })
          .from(conversations)
          .where(eq(conversations.id, conversationId))
          .limit(1)
      )[0]?.title ?? null)
    : null;
  return toFeedPublicDto(created, title);
}

export async function updateReleaseFeed(
  id: string,
  input: UpdateReleaseFeedInput,
): Promise<ReleaseFeedPublicDTO> {
  const [existing] = await db
    .select()
    .from(aiReleaseFeeds)
    .where(eq(aiReleaseFeeds.id, id))
    .limit(1);
  if (!existing) throw new HttpError(404, "Автоканал не найден");

  const patch: Partial<typeof aiReleaseFeeds.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.enabled !== undefined) patch.enabled = input.enabled;
  if (input.conversationId !== undefined) patch.conversationId = input.conversationId;
  if (input.repoOwner !== undefined) patch.repoOwner = input.repoOwner;
  if (input.repoName !== undefined) patch.repoName = input.repoName;
  if (input.branch !== undefined) patch.branch = input.branch;
  if (input.releasesRepo !== undefined) patch.releasesRepo = input.releasesRepo;
  if (input.tagPattern !== undefined) patch.tagPattern = input.tagPattern;
  if (input.triggerMode !== undefined) patch.triggerMode = input.triggerMode;
  if (input.digestHourUtc !== undefined) patch.digestHourUtc = input.digestHourUtc;
  if (input.pollIntervalMinutes !== undefined)
    patch.pollIntervalMinutes = input.pollIntervalMinutes;
  if (input.screenshotMode !== undefined) patch.screenshotMode = input.screenshotMode;
  if (input.screenshotUrls !== undefined) patch.screenshotUrls = input.screenshotUrls;
  if (input.maxScreenshots !== undefined) patch.maxScreenshots = input.maxScreenshots;
  if (input.autoSubscribeEmployees !== undefined)
    patch.autoSubscribeEmployees = input.autoSubscribeEmployees;
  if (input.customPrompt !== undefined) patch.customPrompt = input.customPrompt;
  if (input.clearGithubToken) {
    patch.encryptedGithubToken = null;
  } else if (typeof input.githubToken === "string" && input.githubToken.trim()) {
    patch.encryptedGithubToken = encryptFeedToken(input.githubToken);
  }
  if (input.resetCursor) {
    patch.lastPublishedSha = null;
    patch.lastPublishedTag = null;
    patch.lastError = null;
  }

  const [updated] = await db
    .update(aiReleaseFeeds)
    .set(patch)
    .where(eq(aiReleaseFeeds.id, id))
    .returning();
  if (!updated) throw new HttpError(404, "Автоканал не найден");

  if (updated.conversationId && updated.autoSubscribeEmployees) {
    await syncEmployeesToReleaseChannel(updated.conversationId);
  }

  const title = updated.conversationId
    ? ((
        await db
          .select({ title: conversations.title })
          .from(conversations)
          .where(eq(conversations.id, updated.conversationId))
          .limit(1)
      )[0]?.title ?? null)
    : null;
  return toFeedPublicDto(updated, title);
}

export async function deleteReleaseFeed(id: string): Promise<void> {
  const deleted = await db
    .delete(aiReleaseFeeds)
    .where(eq(aiReleaseFeeds.id, id))
    .returning({ id: aiReleaseFeeds.id });
  if (deleted.length === 0) throw new HttpError(404, "Автоканал не найден");
}

export async function bootstrapDefaultReleaseFeeds(
  input: BootstrapReleaseFeedsInput,
  actorId: string,
): Promise<{
  feeds: ReleaseFeedPublicDTO[];
  createdChannels: number;
  createdFeeds: number;
  subscribedMembers: number;
}> {
  let createdChannels = 0;
  let createdFeeds = 0;
  let subscribedMembers = 0;
  const encryptedPat = encryptFeedToken(input.githubToken);

  for (const preset of DEFAULT_RELEASE_FEED_PRESETS) {
    const ch = await ensureChannelForReleaseFeed({
      title: preset.channelTitle,
      description: preset.channelDescription,
      ownerId: actorId,
      tags: ["релизы", "плюшкин", preset.slug],
    });
    if (ch.created) createdChannels += 1;

    if (input.autoSubscribeEmployees) {
      subscribedMembers += await syncEmployeesToReleaseChannel(ch.conversationId);
    }

    const [existing] = await db
      .select()
      .from(aiReleaseFeeds)
      .where(eq(aiReleaseFeeds.slug, preset.slug))
      .limit(1);

    if (!existing) {
      await db.insert(aiReleaseFeeds).values({
        slug: preset.slug,
        name: preset.name,
        description: preset.description,
        enabled: true,
        conversationId: ch.conversationId,
        repoOwner: preset.repoOwner,
        repoName: preset.repoName,
        branch: preset.branch,
        releasesRepo: preset.releasesRepo,
        tagPattern: preset.tagPattern,
        triggerMode: "smart",
        digestHourUtc: input.digestHourUtc,
        pollIntervalMinutes: input.pollIntervalMinutes,
        screenshotMode: preset.screenshotMode,
        screenshotUrls: [],
        maxScreenshots: 3,
        autoSubscribeEmployees: input.autoSubscribeEmployees,
        customPrompt: preset.customPrompt,
        encryptedGithubToken: preset.needsPrivateToken ? encryptedPat : null,
        createdById: actorId,
      });
      createdFeeds += 1;
    } else if (encryptedPat && preset.needsPrivateToken && !existing.encryptedGithubToken) {
      await db
        .update(aiReleaseFeeds)
        .set({
          encryptedGithubToken: encryptedPat,
          conversationId: existing.conversationId ?? ch.conversationId,
          updatedAt: new Date(),
        })
        .where(eq(aiReleaseFeeds.id, existing.id));
    }
  }

  const { feeds } = await listReleaseFeedsPublic();
  return { feeds, createdChannels, createdFeeds, subscribedMembers };
}
