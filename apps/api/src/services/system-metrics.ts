import type { SystemAnalyticsDTO, SystemLiveSnapshotDTO, SystemMetricsRange } from "@lsm/shared";
import { and, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  systemLoadPeaks,
  systemMetricHourly,
  systemMetricSamples,
} from "../db/schema-system-metrics.js";
import { env } from "../env.js";
import {
  evaluateSamplePeaks,
  resolveEffectiveThresholds,
  sortRoomsByImpact,
} from "./system-metrics-analyzer.js";
import {
  buildLiveSnapshot,
  collectActiveWorkloadSnapshot,
  collectHostResources,
  sampleHostHardware,
} from "./system-metrics-collector.js";
import { createCollectorState } from "./system-metrics-parsers.js";
import { clearSystemMetricsHistory, querySystemAnalytics } from "./system-metrics-query.js";

const FAST_TICK_MS = 15_000;
const RETENTION_CLEANUP_INTERVAL_MS = 60 * 60_000;

const collectorState = createCollectorState();
let fastTimer: ReturnType<typeof setInterval> | null = null;
let persistTimer: ReturnType<typeof setInterval> | null = null;
let fastInFlight = false;
let persistInFlight = false;
let intraMinuteCpuPeak = 0;
let intraMinuteNetPeak = 0;
let latestSnapshot: SystemLiveSnapshotDTO | null = null;
let cachedNetLinkSpeedMbps: number | null = null;
let lastRetentionCleanupAt = 0;

function toHourFloor(date: Date): Date {
  const d = new Date(date.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d;
}

export async function persistSystemSnapshot(snapshot: SystemLiveSnapshotDTO): Promise<void> {
  const sampledAt = new Date(snapshot.sampledAt);
  const bucketHour = toHourFloor(sampledAt);
  const sortedRooms = sortRoomsByImpact(snapshot.rooms).slice(0, 12);

  await db.insert(systemMetricSamples).values({
    sampledAt,
    cpuUsagePct: snapshot.cpuUsagePct,
    cpuPeakPct: snapshot.cpuPeakPct,
    loadAvg1m: snapshot.loadAvg1m,
    loadAvg5m: snapshot.loadAvg5m,
    loadAvg15m: snapshot.loadAvg15m,
    ramTotalBytes: snapshot.ramTotalBytes,
    ramUsedBytes: snapshot.ramUsedBytes,
    ramUsagePct: snapshot.ramUsagePct,
    swapTotalBytes: snapshot.swapTotalBytes,
    swapUsedBytes: snapshot.swapUsedBytes,
    diskTotalBytes: snapshot.diskTotalBytes,
    diskUsedBytes: snapshot.diskUsedBytes,
    diskUsagePct: snapshot.diskUsagePct,
    netRxBytesPerSec: snapshot.netRxBytesPerSec,
    netTxBytesPerSec: snapshot.netTxBytesPerSec,
    netTotalBytesPerSec: snapshot.netTotalBytesPerSec,
    netPeakBytesPerSec: snapshot.netPeakBytesPerSec,
    onlineUsers: snapshot.onlineUsers,
    activeSockets: snapshot.activeSockets,
    activeRooms: snapshot.activeRooms,
    activeParticipants: snapshot.activeParticipants,
    activeVideoTracks: snapshot.activeVideoTracks,
    activeScreenShares: snapshot.activeScreenShares,
    activeRecordings: snapshot.activeRecordings,
    activeAiSessions: snapshot.activeAiSessions,
    roomsSnapshot: sortedRooms,
  });

  const roomsJson = JSON.stringify(sortedRooms);
  await db
    .insert(systemMetricHourly)
    .values({
      bucketHour,
      sampleCount: 1,
      cpuAvgPct: snapshot.cpuUsagePct,
      cpuMaxPct: snapshot.cpuPeakPct,
      loadAvg1mMax: snapshot.loadAvg1m,
      ramTotalBytes: snapshot.ramTotalBytes,
      ramAvgPct: snapshot.ramUsagePct,
      ramMaxPct: snapshot.ramUsagePct,
      ramMaxUsedBytes: snapshot.ramUsedBytes,
      diskTotalBytes: snapshot.diskTotalBytes,
      diskAvgPct: snapshot.diskUsagePct,
      diskMaxPct: snapshot.diskUsagePct,
      diskMaxUsedBytes: snapshot.diskUsedBytes,
      netRxAvgBps: snapshot.netRxBytesPerSec,
      netRxMaxBps: snapshot.netRxBytesPerSec,
      netTxAvgBps: snapshot.netTxBytesPerSec,
      netTxMaxBps: snapshot.netTxBytesPerSec,
      netTotalMaxBps: snapshot.netPeakBytesPerSec,
      onlineUsersMax: snapshot.onlineUsers,
      activeRoomsMax: snapshot.activeRooms,
      activeParticipantsMax: snapshot.activeParticipants,
      activeVideoTracksMax: snapshot.activeVideoTracks,
      activeScreenSharesMax: snapshot.activeScreenShares,
      activeRecordingsMax: snapshot.activeRecordings,
      activeAiSessionsMax: snapshot.activeAiSessions,
      peakRooms: sortedRooms,
    })
    .onConflictDoUpdate({
      target: systemMetricHourly.bucketHour,
      set: {
        sampleCount: sql`${systemMetricHourly.sampleCount} + 1`,
        cpuAvgPct: sql`((${systemMetricHourly.cpuAvgPct} * ${systemMetricHourly.sampleCount}) + ${snapshot.cpuUsagePct}) / (${systemMetricHourly.sampleCount} + 1)`,
        cpuMaxPct: sql`GREATEST(${systemMetricHourly.cpuMaxPct}, ${snapshot.cpuPeakPct})`,
        loadAvg1mMax: sql`GREATEST(${systemMetricHourly.loadAvg1mMax}, ${snapshot.loadAvg1m})`,
        ramTotalBytes: snapshot.ramTotalBytes,
        ramAvgPct: sql`((${systemMetricHourly.ramAvgPct} * ${systemMetricHourly.sampleCount}) + ${snapshot.ramUsagePct}) / (${systemMetricHourly.sampleCount} + 1)`,
        ramMaxPct: sql`GREATEST(${systemMetricHourly.ramMaxPct}, ${snapshot.ramUsagePct})`,
        ramMaxUsedBytes: sql`GREATEST(${systemMetricHourly.ramMaxUsedBytes}, ${snapshot.ramUsedBytes})`,
        diskTotalBytes: snapshot.diskTotalBytes,
        diskAvgPct: sql`((${systemMetricHourly.diskAvgPct} * ${systemMetricHourly.sampleCount}) + ${snapshot.diskUsagePct}) / (${systemMetricHourly.sampleCount} + 1)`,
        diskMaxPct: sql`GREATEST(${systemMetricHourly.diskMaxPct}, ${snapshot.diskUsagePct})`,
        diskMaxUsedBytes: sql`GREATEST(${systemMetricHourly.diskMaxUsedBytes}, ${snapshot.diskUsedBytes})`,
        netRxAvgBps: sql`ROUND(((${systemMetricHourly.netRxAvgBps}::double precision * ${systemMetricHourly.sampleCount}) + ${snapshot.netRxBytesPerSec}) / (${systemMetricHourly.sampleCount} + 1))::bigint`,
        netRxMaxBps: sql`GREATEST(${systemMetricHourly.netRxMaxBps}, ${snapshot.netRxBytesPerSec})`,
        netTxAvgBps: sql`ROUND(((${systemMetricHourly.netTxAvgBps}::double precision * ${systemMetricHourly.sampleCount}) + ${snapshot.netTxBytesPerSec}) / (${systemMetricHourly.sampleCount} + 1))::bigint`,
        netTxMaxBps: sql`GREATEST(${systemMetricHourly.netTxMaxBps}, ${snapshot.netTxBytesPerSec})`,
        netTotalMaxBps: sql`GREATEST(${systemMetricHourly.netTotalMaxBps}, ${snapshot.netPeakBytesPerSec})`,
        onlineUsersMax: sql`GREATEST(${systemMetricHourly.onlineUsersMax}, ${snapshot.onlineUsers})`,
        activeRoomsMax: sql`GREATEST(${systemMetricHourly.activeRoomsMax}, ${snapshot.activeRooms})`,
        activeParticipantsMax: sql`GREATEST(${systemMetricHourly.activeParticipantsMax}, ${snapshot.activeParticipants})`,
        activeVideoTracksMax: sql`GREATEST(${systemMetricHourly.activeVideoTracksMax}, ${snapshot.activeVideoTracks})`,
        activeScreenSharesMax: sql`GREATEST(${systemMetricHourly.activeScreenSharesMax}, ${snapshot.activeScreenShares})`,
        activeRecordingsMax: sql`GREATEST(${systemMetricHourly.activeRecordingsMax}, ${snapshot.activeRecordings})`,
        activeAiSessionsMax: sql`GREATEST(${systemMetricHourly.activeAiSessionsMax}, ${snapshot.activeAiSessions})`,
        peakRooms: sql`CASE WHEN ${snapshot.cpuPeakPct} >= ${systemMetricHourly.cpuMaxPct} OR ${snapshot.netPeakBytesPerSec} >= ${systemMetricHourly.netTotalMaxBps} OR ${snapshot.activeParticipants} >= ${systemMetricHourly.activeParticipantsMax} THEN ${roomsJson}::jsonb ELSE ${systemMetricHourly.peakRooms} END`,
      },
    });

  const thresholds = resolveEffectiveThresholds(cachedNetLinkSpeedMbps);
  const candidates = evaluateSamplePeaks(snapshot, thresholds);
  const episodeWindowMs = Math.max(180_000, env.METRICS_SAMPLE_INTERVAL_SEC * 3_500);
  const episodeCutoff = new Date(sampledAt.getTime() - episodeWindowMs);

  for (const cand of candidates) {
    const [openEpisode] = await db
      .select()
      .from(systemLoadPeaks)
      .where(
        and(
          eq(systemLoadPeaks.metric, cand.metric),
          gte(systemLoadPeaks.endedAt, episodeCutoff),
          lte(systemLoadPeaks.endedAt, sampledAt),
          lte(systemLoadPeaks.startedAt, sampledAt),
        ),
      )
      .orderBy(desc(systemLoadPeaks.endedAt))
      .limit(1);

    if (openEpisode) {
      const nextDurationSec = Math.max(
        env.METRICS_SAMPLE_INTERVAL_SEC,
        Math.round((sampledAt.getTime() - openEpisode.startedAt.getTime()) / 1000) +
          env.METRICS_SAMPLE_INTERVAL_SEC,
      );
      const isNewPeak = cand.peakValue >= openEpisode.peakValue;
      const nextSeverity =
        openEpisode.severity === "critical" || cand.severity === "critical"
          ? "critical"
          : "warning";
      await db
        .update(systemLoadPeaks)
        .set({
          endedAt: sampledAt,
          durationSec: nextDurationSec,
          severity: nextSeverity,
          ...(isNewPeak
            ? {
                peakAt: sampledAt,
                peakValue: cand.peakValue,
                thresholdValue: cand.thresholdValue,
                cpuPctAtPeak: snapshot.cpuPeakPct,
                ramPctAtPeak: snapshot.ramUsagePct,
                diskPctAtPeak: snapshot.diskUsagePct,
                netTotalBpsAtPeak: snapshot.netPeakBytesPerSec,
                netRxBpsAtPeak: snapshot.netRxBytesPerSec,
                netTxBpsAtPeak: snapshot.netTxBytesPerSec,
                activeRoomsCount: snapshot.activeRooms,
                activeParticipantsCount: snapshot.activeParticipants,
                activeVideoTracksCount: snapshot.activeVideoTracks,
                activeScreenSharesCount: snapshot.activeScreenShares,
                activeRecordingsCount: snapshot.activeRecordings,
                activeAiSessionsCount: snapshot.activeAiSessions,
                onlineUsersCount: snapshot.onlineUsers,
                causeCategory: cand.causeCategory,
                summary: cand.summary,
                details: cand.details,
              }
            : {}),
        })
        .where(eq(systemLoadPeaks.id, openEpisode.id));
    } else {
      await db.insert(systemLoadPeaks).values({
        startedAt: sampledAt,
        endedAt: sampledAt,
        peakAt: sampledAt,
        metric: cand.metric,
        severity: cand.severity,
        peakValue: cand.peakValue,
        thresholdValue: cand.thresholdValue,
        durationSec: env.METRICS_SAMPLE_INTERVAL_SEC,
        cpuPctAtPeak: snapshot.cpuPeakPct,
        ramPctAtPeak: snapshot.ramUsagePct,
        diskPctAtPeak: snapshot.diskUsagePct,
        netTotalBpsAtPeak: snapshot.netPeakBytesPerSec,
        netRxBpsAtPeak: snapshot.netRxBytesPerSec,
        netTxBpsAtPeak: snapshot.netTxBytesPerSec,
        activeRoomsCount: snapshot.activeRooms,
        activeParticipantsCount: snapshot.activeParticipants,
        activeVideoTracksCount: snapshot.activeVideoTracks,
        activeScreenSharesCount: snapshot.activeScreenShares,
        activeRecordingsCount: snapshot.activeRecordings,
        activeAiSessionsCount: snapshot.activeAiSessions,
        onlineUsersCount: snapshot.onlineUsers,
        causeCategory: cand.causeCategory,
        summary: cand.summary,
        details: cand.details,
      });
    }
  }
}

async function runFastTick(): Promise<void> {
  if (fastInFlight) return;
  fastInFlight = true;
  try {
    const hw = await sampleHostHardware(collectorState);
    intraMinuteCpuPeak = Math.max(intraMinuteCpuPeak, hw.cpuUsagePct);
    intraMinuteNetPeak = Math.max(intraMinuteNetPeak, hw.netTotalBytesPerSec);
  } catch (err) {
    console.warn("[system-metrics] fast tick failed:", err);
  } finally {
    fastInFlight = false;
  }
}

export async function collectSystemMetricsNow(): Promise<SystemLiveSnapshotDTO> {
  const [hw, workload] = await Promise.all([
    sampleHostHardware(collectorState),
    collectActiveWorkloadSnapshot(),
  ]);
  const snapshot = buildLiveSnapshot(hw, workload, {
    cpuPeakPct: Math.max(hw.cpuUsagePct, intraMinuteCpuPeak),
    netPeakBytesPerSec: Math.max(hw.netTotalBytesPerSec, intraMinuteNetPeak),
  });
  intraMinuteCpuPeak = 0;
  intraMinuteNetPeak = 0;
  latestSnapshot = snapshot;
  await persistSystemSnapshot(snapshot);
  return snapshot;
}

async function runPersistTick(): Promise<void> {
  if (persistInFlight) return;
  persistInFlight = true;
  try {
    await collectSystemMetricsNow();
    const nowMs = Date.now();
    if (nowMs - lastRetentionCleanupAt >= RETENTION_CLEANUP_INTERVAL_MS) {
      lastRetentionCleanupAt = nowMs;
      const cutoff = new Date(nowMs - env.METRICS_RAW_RETENTION_DAYS * 86_400_000);
      await db.delete(systemMetricSamples).where(lt(systemMetricSamples.sampledAt, cutoff));
    }
  } catch (err) {
    console.warn("[system-metrics] persist tick failed:", err);
  } finally {
    persistInFlight = false;
  }
}

export function startSystemMetricsCollector(): void {
  if (fastTimer || persistTimer) return;
  void collectHostResources()
    .then((res) => {
      cachedNetLinkSpeedMbps = res.netLinkSpeedMbps;
    })
    .catch(() => {
      cachedNetLinkSpeedMbps = null;
    });

  void runFastTick();
  const initialDelay = setTimeout(() => {
    void runPersistTick();
  }, 6_000);
  initialDelay.unref?.();

  fastTimer = setInterval(() => void runFastTick(), FAST_TICK_MS);
  fastTimer.unref?.();

  persistTimer = setInterval(() => void runPersistTick(), env.METRICS_SAMPLE_INTERVAL_SEC * 1000);
  persistTimer.unref?.();
}

export function stopSystemMetricsCollector(): void {
  if (fastTimer) {
    clearInterval(fastTimer);
    fastTimer = null;
  }
  if (persistTimer) {
    clearInterval(persistTimer);
    persistTimer = null;
  }
}

export async function getSystemAnalytics(
  range: SystemMetricsRange = "24h",
): Promise<SystemAnalyticsDTO> {
  return querySystemAnalytics(range, {
    collectorState,
    intraMinuteCpuPeak,
    intraMinuteNetPeak,
    latestSnapshot,
    onNetLinkSpeed: (speed) => {
      cachedNetLinkSpeedMbps = speed;
    },
  });
}

export { clearSystemMetricsHistory };
