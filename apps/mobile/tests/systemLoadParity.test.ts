import assert from "node:assert/strict";
import test from "node:test";
import type { SystemLoadPeakDTO, SystemMetricPointDTO } from "@lsm/shared/client";
import {
  buildMobileChartBars,
  filterMobilePeaks,
  formatMobileBucketLabel,
  resolveLoadTone,
} from "../src/lib/systemLoadHelpers.js";

function makePoint(overrides: Partial<SystemMetricPointDTO> = {}): SystemMetricPointDTO {
  return {
    timestamp: "2026-12-16T12:30:00.000Z",
    sampleCount: 1,
    cpuAvgPct: 30,
    cpuMaxPct: 45,
    ramAvgPct: 50,
    ramMaxPct: 55,
    ramMaxUsedBytes: 8 * 1024 ** 3,
    diskAvgPct: 40,
    diskMaxPct: 40,
    diskMaxUsedBytes: 80 * 1024 ** 3,
    netRxAvgBps: 500_000,
    netTxAvgBps: 1_000_000,
    netTotalMaxBps: 2_500_000, // 20 Mbps
    onlineUsersMax: 10,
    activeRoomsMax: 1,
    activeParticipantsMax: 6,
    activeVideoTracksMax: 3,
    activeScreenSharesMax: 1,
    activeRecordingsMax: 0,
    activeAiSessionsMax: 0,
    peakRooms: [],
    ...overrides,
  };
}

test("mobile stand analytics helpers scale bars, format labels, filter peaks, and resolve severity tone", () => {
  const bars = buildMobileChartBars(
    [
      makePoint({ timestamp: "2026-12-16T12:00:00.000Z", cpuMaxPct: 20, activeParticipantsMax: 0 }),
      makePoint({
        timestamp: "2026-12-16T12:15:00.000Z",
        cpuMaxPct: 80,
        activeParticipantsMax: 14,
      }),
    ],
    "cpu",
    "24h",
  );
  assert.equal(bars.length, 2);
  assert.equal(bars[0]?.heightPct, 20);
  assert.equal(bars[0]?.hasCalls, false);
  assert.equal(bars[1]?.heightPct, 80);
  assert.equal(bars[1]?.hasCalls, true);
  assert.equal(bars[1]?.valueLabel, "80%");

  const netBars = buildMobileChartBars([makePoint({ netTotalMaxBps: 5_000_000 })], "network", "7d");
  assert.equal(netBars[0]?.valueLabel, "40.0 Мбит/с");
  assert.match(formatMobileBucketLabel("2026-12-16T12:00:00.000Z", "7d"), /^\d{2}\.\d{2}$/);
  assert.match(formatMobileBucketLabel("2026-12-16T12:00:00.000Z", "1h"), /^\d{2}:\d{2}$/);

  assert.equal(resolveLoadTone(40, 75, 90), "ok");
  assert.equal(resolveLoadTone(78, 75, 90), "warn");
  assert.equal(resolveLoadTone(92, 75, 90), "critical");

  const peaks: SystemLoadPeakDTO[] = [
    {
      id: "p1",
      startedAt: "2026-12-16T12:00:00.000Z",
      endedAt: "2026-12-16T12:05:00.000Z",
      peakAt: "2026-12-16T12:03:00.000Z",
      metric: "cpu",
      severity: "critical",
      peakValue: 92,
      thresholdValue: 90,
      durationSec: 300,
      cpuPctAtPeak: 92,
      ramPctAtPeak: 60,
      diskPctAtPeak: 40,
      netTotalBpsAtPeak: 3_000_000,
      netRxBpsAtPeak: 1_000_000,
      netTxBpsAtPeak: 2_000_000,
      activeRoomsCount: 1,
      activeParticipantsCount: 30,
      activeVideoTracksCount: 10,
      activeScreenSharesCount: 1,
      activeRecordingsCount: 0,
      activeAiSessionsCount: 0,
      onlineUsersCount: 40,
      causeCategory: "many_participants",
      summary: "CPU peak",
      details: { rooms: [], factors: [], recommendations: [] },
    },
    {
      id: "p2",
      startedAt: "2026-12-16T13:00:00.000Z",
      endedAt: "2026-12-16T13:02:00.000Z",
      peakAt: "2026-12-16T13:01:00.000Z",
      metric: "network",
      severity: "warning",
      peakValue: 55,
      thresholdValue: 40,
      durationSec: 120,
      cpuPctAtPeak: 40,
      ramPctAtPeak: 50,
      diskPctAtPeak: 40,
      netTotalBpsAtPeak: 6_875_000,
      netRxBpsAtPeak: 2_000_000,
      netTxBpsAtPeak: 4_875_000,
      activeRoomsCount: 1,
      activeParticipantsCount: 12,
      activeVideoTracksCount: 6,
      activeScreenSharesCount: 2,
      activeRecordingsCount: 0,
      activeAiSessionsCount: 0,
      onlineUsersCount: 25,
      causeCategory: "high_network_call",
      summary: "Net peak",
      details: { rooms: [], factors: [], recommendations: [] },
    },
  ];
  assert.equal(filterMobilePeaks(peaks, "all").length, 2);
  assert.equal(filterMobilePeaks(peaks, "network").length, 1);
  assert.equal(filterMobilePeaks(peaks, "network")[0]?.id, "p2");
});
