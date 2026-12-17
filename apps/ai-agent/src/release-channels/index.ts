import type {
  ReleaseFeedRunResultDTO,
  ReleaseFeedRuntimeDTO,
  ReleaseRunTrigger,
  RunReleaseFeedInput,
} from "@lsm/shared/agent";
import { getPlushkinConfig } from "../config-client.js";
import { connectorFetch, getApiBaseUrl } from "../lib/http-client.js";
import { generateReleaseEditorial } from "./editorial.js";
import {
  fetchGitHubRepoSnapshot,
  type GitHubRepoSnapshot,
  type ReleaseTagSource,
} from "./github-source.js";
import { collectScreenshotsForFeed } from "./screenshots.js";

const TICK_INTERVAL_MS = 2 * 60_000;
const DEPLOY_WAIT_MAX_AGE_MS = 45 * 60_000;
const FULL_SHA_RE = /^[0-9a-f]{40}$/i;

export interface ScheduleDecision {
  shouldRun: boolean;
  isBaseline: boolean;
  isReleaseEvent: boolean;
  syncBaselineOnly?: boolean;
  reason: string;
}

function isSameUtcDay(isoA: string | null, now: Date): boolean {
  if (!isoA) return false;
  const d = new Date(isoA);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getUTCFullYear() === now.getUTCFullYear() &&
    d.getUTCMonth() === now.getUTCMonth() &&
    d.getUTCDate() === now.getUTCDate()
  );
}

export function shouldDeferForCommsDeploy(input: {
  deployedRevision: string | null;
  headSha: string;
  headCommitDate: string | null;
  nowMs?: number;
}): boolean {
  const { deployedRevision, headSha, headCommitDate } = input;
  if (!deployedRevision || !FULL_SHA_RE.test(deployedRevision)) return false;
  if (deployedRevision.toLowerCase() === headSha.toLowerCase()) return false;
  if (!headCommitDate) return false;
  const commitMs = Date.parse(headCommitDate);
  if (Number.isNaN(commitMs)) return false;
  const ageMs = (input.nowMs ?? Date.now()) - commitMs;
  return ageMs >= -5 * 60_000 && ageMs <= DEPLOY_WAIT_MAX_AGE_MS;
}

export function appendScreenshotLegend(
  markdown: string,
  screenshots: Array<{ caption: string }>,
): string {
  const captions = screenshots.map((s) => s.caption.trim()).filter((c) => c.length > 0);
  if (captions.length === 0 || /на скриншот/i.test(markdown)) {
    return markdown;
  }
  const block =
    captions.length === 1
      ? `\n\n📸 **На скриншоте:** ${captions[0]}`
      : `\n\n📸 **На скриншотах:**\n${captions.map((c) => `- ${c}`).join("\n")}`;
  return `${markdown.trim()}${block}`.slice(0, 11_900);
}

export function evaluateFeedSchedule(
  feed: ReleaseFeedRuntimeDTO,
  snapshot: Pick<GitHubRepoSnapshot, "headSha" | "latestMatchingTag"> & {
    tagSource?: ReleaseTagSource;
  },
  now = new Date(),
): ScheduleDecision {
  if (!feed.lastPublishedSha && !feed.lastPublishedTag) {
    return {
      shouldRun: false,
      isBaseline: true,
      isReleaseEvent: false,
      reason: "Первичная фиксация baseline репозитория (исторические коммиты не спамятся)",
    };
  }

  const hasNewCommits = Boolean(snapshot.headSha && snapshot.headSha !== feed.lastPublishedSha);
  const tagChanged = Boolean(
    snapshot.latestMatchingTag && snapshot.latestMatchingTag !== feed.lastPublishedTag,
  );

  // One-time silent sync when upgrading a feed that previously had no detected package.json tag
  if (
    snapshot.tagSource === "package_json" &&
    !hasNewCommits &&
    tagChanged &&
    !feed.lastPublishedTag
  ) {
    return {
      shouldRun: false,
      isBaseline: false,
      isReleaseEvent: false,
      syncBaselineOnly: true,
      reason: `Синхронизация текущей версии ${snapshot.latestMatchingTag} без повторной публикации`,
    };
  }

  const hasNewTag =
    snapshot.tagSource === "package_json" ? tagChanged && hasNewCommits : tagChanged;

  if (feed.triggerMode === "every_update") {
    if (hasNewTag || hasNewCommits) {
      return {
        shouldRun: true,
        isBaseline: false,
        isReleaseEvent: hasNewTag,
        reason: hasNewTag
          ? `Новое обновление ${snapshot.latestMatchingTag}`
          : `Новые коммиты в ветке ${feed.branch}`,
      };
    }
    return {
      shouldRun: false,
      isBaseline: false,
      isReleaseEvent: false,
      reason: "Новых изменений нет",
    };
  }

  if (hasNewTag && (feed.triggerMode === "smart" || feed.triggerMode === "releases_only")) {
    return {
      shouldRun: true,
      isBaseline: false,
      isReleaseEvent: true,
      reason:
        snapshot.tagSource === "package_json"
          ? `Новая версия ${snapshot.latestMatchingTag} (package.json)`
          : `Новый релиз/тег ${snapshot.latestMatchingTag}`,
    };
  }

  if (
    hasNewCommits &&
    (feed.triggerMode === "smart" || feed.triggerMode === "daily_digest") &&
    now.getUTCHours() >= feed.digestHourUtc &&
    !isSameUtcDay(feed.lastPublishedAt, now)
  ) {
    return {
      shouldRun: true,
      isBaseline: false,
      isReleaseEvent: false,
      reason: `Суточный дайджест новых коммитов (${feed.branch})`,
    };
  }

  return {
    shouldRun: false,
    isBaseline: false,
    isReleaseEvent: false,
    reason: hasNewCommits
      ? "Новые коммиты ожидают окна суточного дайджеста"
      : "Новых изменений нет",
  };
}

async function fetchDeployedApiRevision(): Promise<string | null> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/health`, {
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { revision?: unknown };
    return typeof data.revision === "string" && data.revision.trim() ? data.revision.trim() : null;
  } catch {
    return null;
  }
}

export class PlushkinReleaseChannelsScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly inFlightFeeds = new Set<string>();
  private stopped = false;

  start(): void {
    if (this.timer || process.env.NODE_ENV === "test") return;
    this.stopped = false;
    this.timer = setInterval(() => {
      void this.tickDueFeeds().catch((err) => {
        console.warn(
          "[plushkin:release-channels] tick failed:",
          err instanceof Error ? err.message : String(err),
        );
      });
    }, TICK_INTERVAL_MS);
    this.timer.unref?.();
    // Initial non-blocking poll 25s after startup (checks newly deployed comms revision immediately)
    const initial = setTimeout(() => {
      if (!this.stopped) {
        void this.tickDueFeeds({ ignorePollIntervalForDeployed: true }).catch(() => {});
      }
    }, 25_000);
    initial.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async fetchRuntimeFeeds(feedId?: string): Promise<ReleaseFeedRuntimeDTO[]> {
    const qs = feedId ? `?feedId=${encodeURIComponent(feedId)}` : "";
    const res = await connectorFetch(`/release-channels/feeds${qs}`, { timeoutMs: 10_000 });
    if (!res.ok) {
      throw new Error(`Connector feeds HTTP ${res.status}`);
    }
    const data = (await res.json()) as { feeds?: ReleaseFeedRuntimeDTO[] };
    return data.feeds ?? [];
  }

  private async reportRun(
    feedId: string,
    payload: {
      trigger: ReleaseRunTrigger;
      status: "skipped" | "dry_run" | "error";
      fromSha?: string | null;
      toSha?: string | null;
      releaseTag?: string | null;
      commitCount?: number;
      screenshotsCount?: number;
      summary?: string;
      previewMarkdown?: string | null;
      error?: string | null;
      updateBaseline?: boolean;
    },
  ): Promise<string | null> {
    const res = await connectorFetch(`/release-channels/${feedId}/report-run`, {
      method: "POST",
      body: {
        commitCount: 0,
        screenshotsCount: 0,
        summary: "",
        ...payload,
      },
      timeoutMs: 10_000,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { run?: { id?: string } };
    return data.run?.id ?? null;
  }

  async tickDueFeeds(opts?: {
    ignorePollIntervalForDeployed?: boolean;
    forceDueSlug?: string;
  }): Promise<void> {
    if (this.stopped) return;
    const feeds = await this.fetchRuntimeFeeds();
    const deployedRevision = feeds.some((f) => f.screenshotMode === "comms_live")
      ? await fetchDeployedApiRevision()
      : null;
    const nowMs = Date.now();
    for (const feed of feeds) {
      if (!feed.enabled || feed.triggerMode === "manual") continue;
      if (this.inFlightFeeds.has(feed.id)) continue;
      if (opts?.forceDueSlug && feed.slug !== opts.forceDueSlug) continue;

      const isFreshCommsDeploy =
        Boolean(opts?.ignorePollIntervalForDeployed) &&
        feed.screenshotMode === "comms_live" &&
        Boolean(deployedRevision && FULL_SHA_RE.test(deployedRevision)) &&
        deployedRevision !== feed.lastPublishedSha;

      const lastMs = feed.lastCheckedAt ? Date.parse(feed.lastCheckedAt) : 0;
      const dueMs = feed.pollIntervalMinutes * 60_000;
      if (!opts?.forceDueSlug && !isFreshCommsDeploy && lastMs > 0 && nowMs - lastMs < dueMs) {
        continue;
      }
      await this.executeFeed(feed, {
        trigger: "scheduled",
        dryRun: false,
        force: false,
        includeScreenshots: true,
        maxCommits: 25,
        deployedRevision,
      }).catch(() => {});
    }
  }

  async runFeedById(
    feedId: string,
    input: Partial<RunReleaseFeedInput>,
  ): Promise<ReleaseFeedRunResultDTO> {
    const feeds = await this.fetchRuntimeFeeds(feedId);
    const feed = feeds[0];
    if (!feed) {
      return {
        ok: false,
        status: "error",
        commitCount: 0,
        screenshotsCount: 0,
        summary: "Автоканал не найден",
        error: "Автоканал не найден",
      };
    }
    return this.executeFeed(feed, {
      trigger: input.dryRun ? "dry_run" : "manual",
      dryRun: Boolean(input.dryRun),
      force: input.force !== false,
      includeScreenshots: input.includeScreenshots !== false,
      sinceSha: input.sinceSha,
      maxCommits: input.maxCommits ?? 20,
    });
  }

  async executeFeed(
    feed: ReleaseFeedRuntimeDTO,
    opts: {
      trigger: ReleaseRunTrigger;
      dryRun: boolean;
      force: boolean;
      includeScreenshots: boolean;
      sinceSha?: string;
      maxCommits: number;
      deployedRevision?: string | null;
    },
  ): Promise<ReleaseFeedRunResultDTO> {
    if (this.inFlightFeeds.has(feed.id)) {
      return {
        ok: false,
        status: "skipped",
        commitCount: 0,
        screenshotsCount: 0,
        summary: "Для этого автоканала уже выполняется проверка",
      };
    }
    this.inFlightFeeds.add(feed.id);
    try {
      const snapshot = await fetchGitHubRepoSnapshot(feed, {
        sinceSha: opts.sinceSha ?? null,
        maxCommits: opts.maxCommits,
        collectMedia: opts.includeScreenshots,
      });

      let isReleaseEvent = Boolean(
        snapshot.latestMatchingTag && snapshot.latestMatchingTag !== feed.lastPublishedTag,
      );

      if (!opts.force && !opts.dryRun) {
        const decision = evaluateFeedSchedule(feed, snapshot);
        if (decision.isBaseline || decision.syncBaselineOnly) {
          const runId = await this.reportRun(feed.id, {
            trigger: decision.isBaseline ? "baseline" : opts.trigger,
            status: "skipped",
            toSha: snapshot.headSha,
            releaseTag: snapshot.latestMatchingTag,
            summary: decision.reason,
            updateBaseline: true,
          });
          return {
            ok: true,
            status: "skipped",
            runId,
            toSha: snapshot.headSha,
            releaseTag: snapshot.latestMatchingTag,
            commitCount: 0,
            screenshotsCount: 0,
            summary: decision.reason,
          };
        }
        if (!decision.shouldRun) {
          const runId = await this.reportRun(feed.id, {
            trigger: opts.trigger,
            status: "skipped",
            fromSha: snapshot.fromSha,
            toSha: snapshot.headSha,
            releaseTag: snapshot.latestMatchingTag,
            summary: decision.reason,
          });
          return {
            ok: true,
            status: "skipped",
            runId,
            fromSha: snapshot.fromSha,
            toSha: snapshot.headSha,
            releaseTag: snapshot.latestMatchingTag,
            commitCount: snapshot.commits.length,
            screenshotsCount: 0,
            summary: decision.reason,
          };
        }
        isReleaseEvent = decision.isReleaseEvent;

        if (feed.screenshotMode === "comms_live") {
          const deployedRev =
            opts.deployedRevision !== undefined
              ? opts.deployedRevision
              : await fetchDeployedApiRevision();
          if (
            shouldDeferForCommsDeploy({
              deployedRevision: deployedRev,
              headSha: snapshot.headSha,
              headCommitDate: snapshot.headCommitDate,
            })
          ) {
            const summary =
              "Ожидание завершения автодеплоя новой версии на сервер для актуальных скриншотов";
            const runId = await this.reportRun(feed.id, {
              trigger: opts.trigger,
              status: "skipped",
              fromSha: snapshot.fromSha,
              toSha: snapshot.headSha,
              releaseTag: snapshot.latestMatchingTag,
              commitCount: snapshot.commits.length,
              summary,
            });
            return {
              ok: true,
              status: "skipped",
              runId,
              fromSha: snapshot.fromSha,
              toSha: snapshot.headSha,
              releaseTag: snapshot.latestMatchingTag,
              commitCount: snapshot.commits.length,
              screenshotsCount: 0,
              summary,
            };
          }
        }
      }

      const cfg = await getPlushkinConfig();
      const editorial = await generateReleaseEditorial({
        cfg,
        feed,
        snapshot,
        isReleaseEvent,
        force: opts.force || opts.dryRun,
      });

      if (!editorial.worthPublishing && !opts.force && !opts.dryRun) {
        const summary = "Только технические коммиты без пользовательских изменений — пропущено";
        const runId = await this.reportRun(feed.id, {
          trigger: opts.trigger,
          status: "skipped",
          fromSha: snapshot.fromSha,
          toSha: snapshot.headSha,
          releaseTag: snapshot.latestMatchingTag,
          commitCount: snapshot.commits.length,
          summary,
          updateBaseline: true,
        });
        return {
          ok: true,
          status: "skipped",
          runId,
          fromSha: snapshot.fromSha,
          toSha: snapshot.headSha,
          releaseTag: snapshot.latestMatchingTag,
          commitCount: snapshot.commits.length,
          screenshotsCount: 0,
          summary,
        };
      }

      const screenshots = opts.includeScreenshots
        ? await collectScreenshotsForFeed({
            feed,
            snapshot,
            hints: editorial.screenshotHints,
            plan: editorial.screenshotPlan,
            headline: editorial.headline,
            summary: editorial.summary,
            cfg,
          })
        : [];

      const finalMarkdown = appendScreenshotLegend(editorial.markdown, screenshots);

      if (opts.dryRun) {
        const runId = await this.reportRun(feed.id, {
          trigger: "dry_run",
          status: "dry_run",
          fromSha: snapshot.fromSha,
          toSha: snapshot.headSha,
          releaseTag: snapshot.latestMatchingTag,
          commitCount: snapshot.commits.length,
          screenshotsCount: screenshots.length,
          summary: editorial.summary,
          previewMarkdown: finalMarkdown,
        });
        return {
          ok: true,
          status: "dry_run",
          runId,
          fromSha: snapshot.fromSha,
          toSha: snapshot.headSha,
          releaseTag: snapshot.latestMatchingTag,
          commitCount: snapshot.commits.length,
          screenshotsCount: screenshots.length,
          summary: editorial.summary,
          previewMarkdown: finalMarkdown,
          screenshotLabels: screenshots.map((s) => `${s.fileName} — ${s.caption}`),
        };
      }

      const pubRes = await connectorFetch(`/release-channels/${feed.id}/publish`, {
        method: "POST",
        timeoutMs: 60_000,
        body: {
          trigger: opts.trigger,
          content: finalMarkdown,
          summary: editorial.summary,
          fromSha: snapshot.fromSha,
          toSha: snapshot.headSha,
          releaseTag: snapshot.latestMatchingTag,
          commitCount: snapshot.commits.length,
          attachments: screenshots.map((s) => ({
            fileName: s.fileName,
            mimeType: s.mimeType,
            base64: s.buffer.toString("base64"),
            caption: s.caption,
          })),
        },
      });
      if (!pubRes.ok) {
        const errData = (await pubRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Publish HTTP ${pubRes.status}`);
      }
      const pub = (await pubRes.json()) as {
        messageId?: string;
        run?: { id?: string };
        attachmentsCount?: number;
      };
      return {
        ok: true,
        status: "published",
        runId: pub.run?.id ?? null,
        messageId: pub.messageId ?? null,
        fromSha: snapshot.fromSha,
        toSha: snapshot.headSha,
        releaseTag: snapshot.latestMatchingTag,
        commitCount: snapshot.commits.length,
        screenshotsCount: pub.attachmentsCount ?? screenshots.length,
        summary: editorial.summary,
        previewMarkdown: finalMarkdown,
        screenshotLabels: screenshots.map((s) => `${s.fileName} — ${s.caption}`),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const runId = await this.reportRun(feed.id, {
        trigger: opts.trigger,
        status: "error",
        summary: "Ошибка при сборе обновлений",
        error: msg.slice(0, 1500),
      }).catch(() => null);
      return {
        ok: false,
        status: "error",
        runId,
        commitCount: 0,
        screenshotsCount: 0,
        summary: "Ошибка при сборе обновлений",
        error: msg,
      };
    } finally {
      this.inFlightFeeds.delete(feed.id);
    }
  }
}
