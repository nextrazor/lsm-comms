import {
  bytesPerSecToMbps,
  type SystemAnalyticsDTO,
  type SystemLiveSnapshotDTO,
  type SystemLoadPeakDTO,
  type SystemMetricPointDTO,
  type SystemMetricsRange,
  type SystemPeakRecordEntryDTO,
  type SystemPeakRecordsDTO,
  type SystemRoomSnapshotDTO,
} from "@lsm/shared";
import { and, asc, desc, gte, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  systemLoadPeaks,
  systemMetricHourly,
  systemMetricSamples,
} from "../db/schema-system-metrics.js";
import { toIso } from "../lib/serializers.js";
import { getGlobalStorageUsage } from "./quotas.js";
import {
  aggregateTopCallsFromSamples,
  buildPeakRecordSummary,
  resolveEffectiveThresholds,
  type SampleForCallAggregation,
} from "./system-metrics-analyzer.js";
import {
  buildLiveSnapshot,
  collectActiveWorkloadSnapshot,
  collectHostResources,
  queryPostgresDatabaseSizeBytes,
  sampleHostHardware,
} from "./system-metrics-collector.js";
import type { CollectorState } from "./system-metrics-parsers.js";

const RANGE_HOURS: Record<Exclude<SystemMetricsRange, "all">, number> = {
  "1h": 1,
  "24h": 24,
  "7d": 7 * 24,
  "30d": 30 * 24,
  "90d": 90 * 24,
};

function resolveRangeStart(range: SystemMetricsRange): Date | null {
  if (range === "all") return null;
  return new Date(Date.now() - RANGE_HOURS[range] * 3_600_000);
}

interface RawPointRow {
  timestamp: Date;
  sampleCount: number;
  cpuAvgPct: number;
  cpuMaxPct: number;
  ramAvgPct: number;
  ramMaxPct: number;
  ramMaxUsedBytes: number;
  diskAvgPct: number;
  diskMaxPct: number;
  diskMaxUsedBytes: number;
  netRxAvgBps: number;
  netTxAvgBps: number;
  netTotalMaxBps: number;
  onlineUsersMax: number;
  activeRoomsMax: number;
  activeParticipantsMax: number;
  activeVideoTracksMax: number;
  activeScreenSharesMax: number;
  activeRecordingsMax: number;
  activeAiSessionsMax: number;
  peakRooms: SystemRoomSnapshotDTO[];
}

function downsampleSeries(rows: RawPointRow[], maxPoints: number): SystemMetricPointDTO[] {
  if (rows.length === 0) return [];
  const groupSize = Math.max(1, Math.ceil(rows.length / maxPoints));
  const points: SystemMetricPointDTO[] = [];

  for (let i = 0; i < rows.length; i += groupSize) {
    const chunk = rows.slice(i, i + groupSize);
    const first = chunk[0];
    if (!first) continue;

    let sampleCount = 0;
    let cpuSum = 0;
    let ramSum = 0;
    let diskSum = 0;
    let rxSum = 0;
    let txSum = 0;
    let cpuMax = 0;
    let ramMax = 0;
    let ramMaxUsed = 0;
    let diskMax = 0;
    let diskMaxUsed = 0;
    let netTotalMax = 0;
    let onlineMax = 0;
    let roomsMax = 0;
    let partMax = 0;
    let vidMax = 0;
    let scrMax = 0;
    let recMax = 0;
    let aiMax = 0;
    let bestRoomScore = -1;
    let peakRooms: SystemRoomSnapshotDTO[] = [];

    for (const r of chunk) {
      const w = Math.max(1, r.sampleCount);
      sampleCount += w;
      cpuSum += r.cpuAvgPct * w;
      ramSum += r.ramAvgPct * w;
      diskSum += r.diskAvgPct * w;
      rxSum += r.netRxAvgBps * w;
      txSum += r.netTxAvgBps * w;
      cpuMax = Math.max(cpuMax, r.cpuMaxPct);
      ramMax = Math.max(ramMax, r.ramMaxPct);
      ramMaxUsed = Math.max(ramMaxUsed, r.ramMaxUsedBytes);
      diskMax = Math.max(diskMax, r.diskMaxPct);
      diskMaxUsed = Math.max(diskMaxUsed, r.diskMaxUsedBytes);
      netTotalMax = Math.max(netTotalMax, r.netTotalMaxBps);
      onlineMax = Math.max(onlineMax, r.onlineUsersMax);
      roomsMax = Math.max(roomsMax, r.activeRoomsMax);
      partMax = Math.max(partMax, r.activeParticipantsMax);
      vidMax = Math.max(vidMax, r.activeVideoTracksMax);
      scrMax = Math.max(scrMax, r.activeScreenSharesMax);
      recMax = Math.max(recMax, r.activeRecordingsMax);
      aiMax = Math.max(aiMax, r.activeAiSessionsMax);

      const score = r.cpuMaxPct + bytesPerSecToMbps(r.netTotalMaxBps) + r.activeParticipantsMax * 2;
      if (score > bestRoomScore && Array.isArray(r.peakRooms) && r.peakRooms.length > 0) {
        bestRoomScore = score;
        peakRooms = r.peakRooms;
      }
    }

    const denom = Math.max(1, sampleCount);
    points.push({
      timestamp: first.timestamp.toISOString(),
      sampleCount,
      cpuAvgPct: Number((cpuSum / denom).toFixed(1)),
      cpuMaxPct: Number(cpuMax.toFixed(1)),
      ramAvgPct: Number((ramSum / denom).toFixed(1)),
      ramMaxPct: Number(ramMax.toFixed(1)),
      ramMaxUsedBytes: Math.round(ramMaxUsed),
      diskAvgPct: Number((diskSum / denom).toFixed(1)),
      diskMaxPct: Number(diskMax.toFixed(1)),
      diskMaxUsedBytes: Math.round(diskMaxUsed),
      netRxAvgBps: Math.round(rxSum / denom),
      netTxAvgBps: Math.round(txSum / denom),
      netTotalMaxBps: Math.round(netTotalMax),
      onlineUsersMax: onlineMax,
      activeRoomsMax: roomsMax,
      activeParticipantsMax: partMax,
      activeVideoTracksMax: vidMax,
      activeScreenSharesMax: scrMax,
      activeRecordingsMax: recMax,
      activeAiSessionsMax: aiMax,
      peakRooms,
    });
  }
  return points;
}

function buildPeakRecordFromRow(
  metric: "cpu" | "ram" | "disk" | "network" | "participants",
  row: RawPointRow | undefined,
  diskTotalBytes: number,
): SystemPeakRecordEntryDTO | null {
  if (!row) return null;
  const value =
    metric === "cpu"
      ? row.cpuMaxPct
      : metric === "ram"
        ? row.ramMaxPct
        : metric === "disk"
          ? row.diskMaxPct
          : metric === "network"
            ? bytesPerSecToMbps(row.netTotalMaxBps)
            : row.activeParticipantsMax;

  return {
    value: Number(value.toFixed(metric === "participants" ? 0 : 1)),
    at: row.timestamp.toISOString(),
    cpuPct: Number(row.cpuMaxPct.toFixed(1)),
    ramPct: Number(row.ramMaxPct.toFixed(1)),
    diskPct: Number(row.diskMaxPct.toFixed(1)),
    netTotalBps: Math.round(row.netTotalMaxBps),
    netRxBps: Math.round(row.netRxAvgBps),
    netTxBps: Math.round(row.netTxAvgBps),
    activeRooms: row.activeRoomsMax,
    activeParticipants: row.activeParticipantsMax,
    activeVideoTracks: row.activeVideoTracksMax,
    activeScreenShares: row.activeScreenSharesMax,
    activeRecordings: row.activeRecordingsMax,
    activeAiSessions: row.activeAiSessionsMax,
    rooms: Array.isArray(row.peakRooms) ? row.peakRooms : [],
    summary: buildPeakRecordSummary(metric, {
      activeRooms: row.activeRoomsMax,
      activeParticipants: row.activeParticipantsMax,
      activeVideoTracks: row.activeVideoTracksMax,
      activeScreenShares: row.activeScreenSharesMax,
      activeRecordings: row.activeRecordingsMax,
      activeAiSessions: row.activeAiSessionsMax,
      rooms: Array.isArray(row.peakRooms) ? row.peakRooms : [],
      diskUsedBytes: row.diskMaxUsedBytes,
      diskTotalBytes,
    }),
  };
}

function computeRecordsFromRows(rows: RawPointRow[], diskTotalBytes: number): SystemPeakRecordsDTO {
  if (rows.length === 0) {
    return { cpu: null, ram: null, disk: null, network: null, participants: null };
  }
  let bestCpu = rows[0];
  let bestRam = rows[0];
  let bestDisk = rows[0];
  let bestNet = rows[0];
  let bestPart = rows[0];

  for (const r of rows) {
    if (bestCpu && r.cpuMaxPct > bestCpu.cpuMaxPct) bestCpu = r;
    if (bestRam && r.ramMaxPct > bestRam.ramMaxPct) bestRam = r;
    if (bestDisk && r.diskMaxPct > bestDisk.diskMaxPct) bestDisk = r;
    if (bestNet && r.netTotalMaxBps > bestNet.netTotalMaxBps) bestNet = r;
    if (bestPart && r.activeParticipantsMax > bestPart.activeParticipantsMax) bestPart = r;
  }

  return {
    cpu: buildPeakRecordFromRow("cpu", bestCpu, diskTotalBytes),
    ram: buildPeakRecordFromRow("ram", bestRam, diskTotalBytes),
    disk: buildPeakRecordFromRow("disk", bestDisk, diskTotalBytes),
    network: buildPeakRecordFromRow("network", bestNet, diskTotalBytes),
    participants: buildPeakRecordFromRow("participants", bestPart, diskTotalBytes),
  };
}

function mapHourlyRow(h: typeof systemMetricHourly.$inferSelect): RawPointRow {
  return {
    timestamp: h.bucketHour,
    sampleCount: h.sampleCount,
    cpuAvgPct: h.cpuAvgPct,
    cpuMaxPct: h.cpuMaxPct,
    ramAvgPct: h.ramAvgPct,
    ramMaxPct: h.ramMaxPct,
    ramMaxUsedBytes: h.ramMaxUsedBytes,
    diskAvgPct: h.diskAvgPct,
    diskMaxPct: h.diskMaxPct,
    diskMaxUsedBytes: h.diskMaxUsedBytes,
    netRxAvgBps: h.netRxAvgBps,
    netTxAvgBps: h.netTxAvgBps,
    netTotalMaxBps: h.netTotalMaxBps,
    onlineUsersMax: h.onlineUsersMax,
    activeRoomsMax: h.activeRoomsMax,
    activeParticipantsMax: h.activeParticipantsMax,
    activeVideoTracksMax: h.activeVideoTracksMax,
    activeScreenSharesMax: h.activeScreenSharesMax,
    activeRecordingsMax: h.activeRecordingsMax,
    activeAiSessionsMax: h.activeAiSessionsMax,
    peakRooms: Array.isArray(h.peakRooms) ? h.peakRooms : [],
  };
}

function mapSampleRow(s: typeof systemMetricSamples.$inferSelect): RawPointRow {
  return {
    timestamp: s.sampledAt,
    sampleCount: 1,
    cpuAvgPct: s.cpuUsagePct,
    cpuMaxPct: s.cpuPeakPct,
    ramAvgPct: s.ramUsagePct,
    ramMaxPct: s.ramUsagePct,
    ramMaxUsedBytes: s.ramUsedBytes,
    diskAvgPct: s.diskUsagePct,
    diskMaxPct: s.diskUsagePct,
    diskMaxUsedBytes: s.diskUsedBytes,
    netRxAvgBps: s.netRxBytesPerSec,
    netTxAvgBps: s.netTxBytesPerSec,
    netTotalMaxBps: s.netPeakBytesPerSec,
    onlineUsersMax: s.onlineUsers,
    activeRoomsMax: s.activeRooms,
    activeParticipantsMax: s.activeParticipants,
    activeVideoTracksMax: s.activeVideoTracks,
    activeScreenSharesMax: s.activeScreenShares,
    activeRecordingsMax: s.activeRecordings,
    activeAiSessionsMax: s.activeAiSessions,
    peakRooms: Array.isArray(s.roomsSnapshot) ? s.roomsSnapshot : [],
  };
}

function toPeakDto(p: typeof systemLoadPeaks.$inferSelect): SystemLoadPeakDTO {
  return {
    id: p.id,
    startedAt: toIso(p.startedAt),
    endedAt: toIso(p.endedAt),
    peakAt: toIso(p.peakAt),
    metric: p.metric,
    severity: p.severity,
    peakValue: Number(p.peakValue.toFixed(1)),
    thresholdValue: p.thresholdValue,
    durationSec: p.durationSec,
    cpuPctAtPeak: Number(p.cpuPctAtPeak.toFixed(1)),
    ramPctAtPeak: Number(p.ramPctAtPeak.toFixed(1)),
    diskPctAtPeak: Number(p.diskPctAtPeak.toFixed(1)),
    netTotalBpsAtPeak: p.netTotalBpsAtPeak,
    netRxBpsAtPeak: p.netRxBpsAtPeak,
    netTxBpsAtPeak: p.netTxBpsAtPeak,
    activeRoomsCount: p.activeRoomsCount,
    activeParticipantsCount: p.activeParticipantsCount,
    activeVideoTracksCount: p.activeVideoTracksCount,
    activeScreenSharesCount: p.activeScreenSharesCount,
    activeRecordingsCount: p.activeRecordingsCount,
    activeAiSessionsCount: p.activeAiSessionsCount,
    onlineUsersCount: p.onlineUsersCount,
    causeCategory: p.causeCategory,
    summary: p.summary,
    details: p.details ?? { rooms: [], factors: [], recommendations: [] },
  };
}

export async function querySystemAnalytics(
  range: SystemMetricsRange,
  ctx: {
    collectorState: CollectorState;
    intraMinuteCpuPeak: number;
    intraMinuteNetPeak: number;
    latestSnapshot: SystemLiveSnapshotDTO | null;
    onNetLinkSpeed: (speedMbps: number | null) => void;
  },
): Promise<SystemAnalyticsDTO> {
  const fromDate = resolveRangeStart(range);
  const useRawSeries = range === "1h" || range === "24h";

  const [host, liveHw, liveWorkload, s3Usage, pgDbBytes, firstHourlyRow, firstSampleRow] =
    await Promise.all([
      collectHostResources(),
      sampleHostHardware(ctx.collectorState),
      collectActiveWorkloadSnapshot(),
      getGlobalStorageUsage(),
      queryPostgresDatabaseSizeBytes(),
      db
        .select({ at: systemMetricHourly.bucketHour })
        .from(systemMetricHourly)
        .orderBy(asc(systemMetricHourly.bucketHour))
        .limit(1),
      db
        .select({ at: systemMetricSamples.sampledAt })
        .from(systemMetricSamples)
        .orderBy(asc(systemMetricSamples.sampledAt))
        .limit(1),
    ]);

  ctx.onNetLinkSpeed(host.netLinkSpeedMbps);
  const thresholds = resolveEffectiveThresholds(host.netLinkSpeedMbps);
  const current = buildLiveSnapshot(liveHw, liveWorkload, {
    cpuPeakPct: Math.max(
      liveHw.cpuUsagePct,
      ctx.intraMinuteCpuPeak,
      ctx.latestSnapshot?.cpuPeakPct ?? 0,
    ),
    netPeakBytesPerSec: Math.max(liveHw.netTotalBytesPerSec, ctx.intraMinuteNetPeak),
  });

  const [rangeRows, allTimeHourlyRows, peakRows, callSampleRows] = await Promise.all([
    useRawSeries
      ? db
          .select()
          .from(systemMetricSamples)
          .where(fromDate ? gte(systemMetricSamples.sampledAt, fromDate) : undefined)
          .orderBy(asc(systemMetricSamples.sampledAt))
          .limit(3_000)
          .then((rows) => rows.map(mapSampleRow))
      : db
          .select()
          .from(systemMetricHourly)
          .where(fromDate ? gte(systemMetricHourly.bucketHour, fromDate) : undefined)
          .orderBy(asc(systemMetricHourly.bucketHour))
          .then((rows) => rows.map(mapHourlyRow)),
    db.select().from(systemMetricHourly).orderBy(asc(systemMetricHourly.bucketHour)),
    db
      .select()
      .from(systemLoadPeaks)
      .where(fromDate ? gte(systemLoadPeaks.endedAt, fromDate) : undefined)
      .orderBy(desc(systemLoadPeaks.peakAt))
      .limit(100),
    db
      .select({
        sampledAt: systemMetricSamples.sampledAt,
        cpuPeakPct: systemMetricSamples.cpuPeakPct,
        ramUsagePct: systemMetricSamples.ramUsagePct,
        netPeakBytesPerSec: systemMetricSamples.netPeakBytesPerSec,
        roomsSnapshot: systemMetricSamples.roomsSnapshot,
      })
      .from(systemMetricSamples)
      .where(
        and(
          fromDate ? gte(systemMetricSamples.sampledAt, fromDate) : undefined,
          sql`jsonb_array_length(${systemMetricSamples.roomsSnapshot}) > 0`,
        ),
      )
      .orderBy(desc(systemMetricSamples.sampledAt))
      .limit(5_000),
  ]);

  const allTimeMapped = allTimeHourlyRows.map(mapHourlyRow);
  const effectiveRangeRows = rangeRows.length > 0 ? rangeRows : allTimeMapped;
  const maxChartPoints = range === "1h" ? 60 : range === "24h" ? 96 : 120;
  const series = downsampleSeries(effectiveRangeRows, maxChartPoints);

  const callSamples: SampleForCallAggregation[] = callSampleRows.map((r) => ({
    sampledAt: r.sampledAt,
    cpuPeakPct: r.cpuPeakPct,
    ramUsagePct: r.ramUsagePct,
    netPeakBytesPerSec: r.netPeakBytesPerSec,
    roomsSnapshot: Array.isArray(r.roomsSnapshot) ? r.roomsSnapshot : [],
  }));

  if (!useRawSeries && callSamples.length < 50) {
    for (const h of effectiveRangeRows) {
      if (h.peakRooms.length > 0) {
        callSamples.push({
          sampledAt: h.timestamp,
          cpuPeakPct: h.cpuMaxPct,
          ramUsagePct: h.ramMaxPct,
          netPeakBytesPerSec: h.netTotalMaxBps,
          roomsSnapshot: h.peakRooms,
        });
      }
    }
  }

  const firstSampleMs = firstSampleRow[0]?.at?.getTime() ?? null;
  const firstHourlyMs = firstHourlyRow[0]?.at?.getTime() ?? null;
  const earliestMs =
    firstSampleMs !== null && firstHourlyMs !== null
      ? Math.min(firstSampleMs, firstHourlyMs)
      : (firstSampleMs ?? firstHourlyMs);
  const firstSampleAt = earliestMs !== null ? new Date(earliestMs).toISOString() : null;

  const totalSamplesInRange = effectiveRangeRows.reduce((sum, r) => sum + r.sampleCount, 0);

  return {
    range,
    generatedAt: new Date().toISOString(),
    firstSampleAt,
    totalSamplesInRange,
    host,
    current,
    records: computeRecordsFromRows(effectiveRangeRows, host.diskTotalBytes),
    allTimeRecords: computeRecordsFromRows(
      allTimeMapped.length > 0 ? allTimeMapped : effectiveRangeRows,
      host.diskTotalBytes,
    ),
    series,
    peaks: peakRows.map(toPeakDto),
    topCalls: aggregateTopCallsFromSamples(callSamples, thresholds, 15),
    storageBreakdown: {
      diskTotalBytes: current.diskTotalBytes,
      diskUsedBytes: current.diskUsedBytes,
      diskAvailableBytes: current.diskAvailableBytes,
      s3AttachmentsBytes: s3Usage.attachmentsBytes,
      s3RecordingsBytes: s3Usage.recordingsBytes,
      s3TotalBytes: s3Usage.totalBytes,
      postgresDbBytes: pgDbBytes,
    },
    thresholds,
  };
}

export async function clearSystemMetricsHistory(): Promise<{
  deletedSamples: number;
  deletedHourly: number;
  deletedPeaks: number;
}> {
  const [samplesRes, hourlyRes, peaksRes] = await Promise.all([
    db.delete(systemMetricSamples).where(sql`true`),
    db.delete(systemMetricHourly).where(sql`true`),
    db.delete(systemLoadPeaks).where(sql`true`),
  ]);
  return {
    deletedSamples: samplesRes.rowCount ?? 0,
    deletedHourly: hourlyRes.rowCount ?? 0,
    deletedPeaks: peaksRes.rowCount ?? 0,
  };
}
