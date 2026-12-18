import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import type { SystemAnalyticsDTO, SystemLiveSnapshotDTO } from "@lsm/shared";
import { eq, inArray, sql } from "drizzle-orm";
import Fastify from "fastify";
import { ensureSystemMetricsTables } from "../src/db/ensure-system-metrics.js";
import { db, pool } from "../src/db/index.js";
import { users } from "../src/db/schema.js";
import {
  systemLoadPeaks,
  systemMetricHourly,
  systemMetricSamples,
} from "../src/db/schema-system-metrics.js";
import { registerApiErrorHandler } from "../src/index.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerSystemMetricsRoutes } from "../src/routes/system-metrics.js";
import { signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";
import {
  persistSystemSnapshot,
  stopSystemMetricsCollector,
} from "../src/services/system-metrics.js";
import {
  aggregateTopCallsFromSamples,
  DEFAULT_SYSTEM_THRESHOLDS,
  evaluateSamplePeaks,
  resolveEffectiveThresholds,
} from "../src/services/system-metrics-analyzer.js";
import {
  computeCpuUsagePct,
  parseDarwinNetstat,
  parseProcMeminfo,
  parseProcNetDev,
  parseProcStatCpu,
} from "../src/services/system-metrics-parsers.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds = new Set<string>();
const testSampleMarkerRoom = `test-stand-room-${randomUUID().slice(0, 8)}`;
const testBucketDates: Date[] = [];

after(async () => {
  try {
    if (!pgUnavailable) {
      await db
        .delete(systemMetricSamples)
        .where(sql`${systemMetricSamples.roomsSnapshot}::text LIKE ${`%${testSampleMarkerRoom}%`}`)
        .catch(() => undefined);
      await db
        .delete(systemLoadPeaks)
        .where(sql`${systemLoadPeaks.details}::text LIKE ${`%${testSampleMarkerRoom}%`}`)
        .catch(() => undefined);
      if (testBucketDates.length > 0) {
        await db
          .delete(systemMetricHourly)
          .where(inArray(systemMetricHourly.bucketHour, testBucketDates))
          .catch(() => undefined);
      }
      if (createdUserIds.size > 0) {
        await db.delete(users).where(inArray(users.id, [...createdUserIds]));
      }
    }
  } finally {
    stopSystemMetricsCollector();
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

function makeSnapshot(overrides: Partial<SystemLiveSnapshotDTO> = {}): SystemLiveSnapshotDTO {
  return {
    sampledAt: new Date("2026-12-16T10:00:00.000Z").toISOString(),
    cpuUsagePct: 22,
    cpuPeakPct: 25,
    loadAvg1m: 1.1,
    loadAvg5m: 0.9,
    loadAvg15m: 0.7,
    ramUsedBytes: 4 * 1024 ** 3,
    ramAvailableBytes: 12 * 1024 ** 3,
    ramTotalBytes: 16 * 1024 ** 3,
    ramUsagePct: 25,
    swapUsedBytes: 0,
    swapTotalBytes: 0,
    diskUsedBytes: 40 * 1024 ** 3,
    diskAvailableBytes: 160 * 1024 ** 3,
    diskTotalBytes: 200 * 1024 ** 3,
    diskUsagePct: 20,
    netRxBytesPerSec: 100_000,
    netTxBytesPerSec: 150_000,
    netTotalBytesPerSec: 250_000,
    netPeakBytesPerSec: 250_000,
    apiRssBytes: 128 * 1024 ** 2,
    apiHeapUsedBytes: 64 * 1024 ** 2,
    onlineUsers: 12,
    activeSockets: 16,
    activeRooms: 0,
    activeParticipants: 0,
    activeVideoTracks: 0,
    activeScreenShares: 0,
    activeRecordings: 0,
    activeAiSessions: 0,
    livekitReachable: true,
    rooms: [],
    ...overrides,
  };
}

test("system-metrics parsers accurately decode Linux /proc and macOS netstat", () => {
  const prevCpu = parseProcStatCpu("cpu  1000 0 500 8000 500 0 0 0 0 0\ncpu0 500 0 250 4000");
  const currCpu = parseProcStatCpu("cpu  1700 0 800 8100 500 0 0 0 0 0\n");
  assert.ok(prevCpu && currCpu);
  // deltaTotal = 1100, deltaIdle = 100 => busy = 1000/1100 = 90.9%
  assert.equal(computeCpuUsagePct(prevCpu, currCpu), 90.9);

  const mem = parseProcMeminfo(
    [
      "MemTotal:       16384000 kB",
      "MemFree:         2000000 kB",
      "MemAvailable:    6144000 kB",
      "SwapTotal:       2097152 kB",
      "SwapFree:        1048576 kB",
    ].join("\n"),
  );
  assert.ok(mem);
  assert.equal(mem.totalBytes, 16_384_000 * 1024);
  assert.equal(mem.availableBytes, 6_144_000 * 1024);
  assert.equal(mem.usedBytes, (16_384_000 - 6_144_000) * 1024);
  assert.equal(mem.swapUsedBytes, 1_048_576 * 1024);

  const netDev = parseProcNetDev(
    [
      "Inter-|   Receive                                                |  Transmit",
      " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
      "    lo: 9999999 100 0 0 0 0 0 0 9999999 100 0 0 0 0 0 0",
      "docker0: 500000 100 0 0 0 0 0 0 500000 100 0 0 0 0 0 0",
      "veth9ab12: 300000 100 0 0 0 0 0 0 300000 100 0 0 0 0 0 0",
      "  ens3: 12000000 1000 0 0 0 0 0 0 24000000 2000 0 0 0 0 0 0",
    ].join("\n"),
  );
  assert.deepEqual(netDev.interfaces, ["ens3"]);
  assert.equal(netDev.rxBytes, 12_000_000);
  assert.equal(netDev.txBytes, 24_000_000);

  const darwin = parseDarwinNetstat(
    [
      "Name  Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll",
      "lo0   16384 <Link#1>                         10000     0    5000000    10000     0    5000000     0",
      "en0   1500  <Link#6>      aa:bb:cc:dd:ee:ff  50000     0   40000000    60000     0   90000000     0",
      "en0   1500  192.168.1     192.168.1.5        50000     0   40000000    60000     0   90000000     0",
      "gif0* 1280  <Link#8>                             0     0          0        0     0          0     0",
      "utun0 1380  <Link#10>                          100     0      10000      100     0      10000     0",
    ].join("\n"),
  );
  assert.deepEqual(darwin.interfaces, ["en0"]);
  assert.equal(darwin.rxBytes, 40_000_000);
  assert.equal(darwin.txBytes, 90_000_000);
});

test("peak analyzer attributes network-heavy calls, high-participant CPU spikes, recordings, AI, and idle spikes", () => {
  const netSnap = makeSnapshot({
    netRxBytesPerSec: 3_000_000,
    netTxBytesPerSec: 8_000_000,
    netTotalBytesPerSec: 11_000_000,
    netPeakBytesPerSec: 11_000_000, // 88 Mbps (> 40 Mbps warn)
    activeRooms: 1,
    activeParticipants: 18,
    activeVideoTracks: 10,
    activeScreenShares: 2,
    rooms: [
      {
        callSessionId: "call-net-1",
        roomName: "meeting-demo",
        title: "Демонстрация релиза Q4",
        kind: "meeting",
        participants: 18,
        videoTracks: 10,
        screenShares: 2,
        recording: false,
        aiSessions: 0,
      },
    ],
  });
  const netPeaks = evaluateSamplePeaks(netSnap, DEFAULT_SYSTEM_THRESHOLDS);
  assert.equal(netPeaks.length, 1);
  assert.equal(netPeaks[0]?.metric, "network");
  assert.equal(netPeaks[0]?.severity, "warning");
  assert.equal(netPeaks[0]?.causeCategory, "high_video_screenshare");
  assert.match(netPeaks[0]?.summary ?? "", /Демонстрация релиза Q4/);

  const cpuSnap = makeSnapshot({
    cpuUsagePct: 91,
    cpuPeakPct: 94.5,
    activeRooms: 2,
    activeParticipants: 42,
    activeVideoTracks: 4,
    rooms: [
      {
        callSessionId: "call-big-1",
        roomName: "meeting-allhands",
        title: "Общий All-Hands",
        kind: "meeting",
        participants: 36,
        videoTracks: 3,
        screenShares: 0,
        recording: false,
        aiSessions: 0,
      },
      {
        callSessionId: "call-small-2",
        roomName: "meeting-sync",
        title: "Синк",
        kind: "meeting",
        participants: 6,
        videoTracks: 1,
        screenShares: 0,
        recording: false,
        aiSessions: 0,
      },
    ],
  });
  const cpuPeaks = evaluateSamplePeaks(cpuSnap, DEFAULT_SYSTEM_THRESHOLDS);
  assert.equal(cpuPeaks[0]?.metric, "cpu");
  assert.equal(cpuPeaks[0]?.severity, "critical");
  assert.equal(cpuPeaks[0]?.causeCategory, "many_participants");
  assert.match(cpuPeaks[0]?.summary ?? "", /Общий All-Hands/);
  assert.match(cpuPeaks[0]?.summary ?? "", /42 уч/);

  const egressSnap = makeSnapshot({
    cpuPeakPct: 82,
    ramUsagePct: 86,
    activeRooms: 1,
    activeParticipants: 5,
    activeRecordings: 1,
    rooms: [
      {
        callSessionId: "call-rec",
        roomName: "meeting-rec",
        title: "Интервью",
        kind: "meeting",
        participants: 5,
        videoTracks: 2,
        screenShares: 0,
        recording: true,
        aiSessions: 0,
      },
    ],
  });
  const egressPeaks = evaluateSamplePeaks(egressSnap, DEFAULT_SYSTEM_THRESHOLDS);
  assert.equal(egressPeaks.length, 2);
  assert.equal(egressPeaks.find((p) => p.metric === "cpu")?.causeCategory, "recording_egress");
  assert.equal(egressPeaks.find((p) => p.metric === "ram")?.causeCategory, "recording_egress");

  const idleDiskSnap = makeSnapshot({ diskUsagePct: 93, cpuPeakPct: 80 });
  const idlePeaks = evaluateSamplePeaks(idleDiskSnap, DEFAULT_SYSTEM_THRESHOLDS);
  assert.equal(idlePeaks.find((p) => p.metric === "disk")?.causeCategory, "storage_growth");
  assert.equal(idlePeaks.find((p) => p.metric === "cpu")?.causeCategory, "background_or_external");

  const scaled100Mbps = resolveEffectiveThresholds(100);
  assert.equal(scaled100Mbps.netWarnMbps, 50);
  assert.equal(scaled100Mbps.netCritMbps, 80);
});

test("aggregateTopCallsFromSamples ranks heavy meetings and identifies primary bottleneck", () => {
  const top = aggregateTopCallsFromSamples([
    {
      sampledAt: new Date("2026-12-16T10:00:00.000Z"),
      cpuPeakPct: 35,
      ramUsagePct: 40,
      netPeakBytesPerSec: 15_000_000, // 120 Mbps
      roomsSnapshot: [
        {
          callSessionId: "c-net",
          roomName: "r-net",
          title: "Стрим экрана 4K",
          kind: "meeting",
          participants: 12,
          videoTracks: 6,
          screenShares: 2,
          recording: false,
          aiSessions: 0,
        },
      ],
    },
    {
      sampledAt: new Date("2026-12-16T10:05:00.000Z"),
      cpuPeakPct: 88,
      ramUsagePct: 50,
      netPeakBytesPerSec: 2_000_000,
      roomsSnapshot: [
        {
          callSessionId: "c-cpu",
          roomName: "r-cpu",
          title: "Большая планерка",
          kind: "meeting",
          participants: 30,
          videoTracks: 2,
          screenShares: 0,
          recording: true,
          aiSessions: 1,
        },
      ],
    },
  ]);

  assert.equal(top.length, 2);
  const netCall = top.find((c) => c.callSessionId === "c-net");
  const cpuCall = top.find((c) => c.callSessionId === "c-cpu");
  assert.equal(netCall?.primaryBottleneck, "network");
  assert.equal(cpuCall?.primaryBottleneck, "cpu");
  assert.equal(cpuCall?.hadRecording, true);
  assert.equal(cpuCall?.hadAiAgent, true);
});

if (!pgUnavailable) {
  test("PostgreSQL + Fastify integration: admin auth, persistence, episode coalescing, and analytics query", async () => {
    await ensureSystemMetricsTables();
    const app = Fastify();
    registerApiErrorHandler(app);
    await registerSystemMetricsRoutes(app);

    const suffix = randomUUID().slice(0, 8);
    const [adminRow] = await db
      .insert(users)
      .values({
        email: `stand-admin-${suffix}@example.local`,
        passwordHash: "hash",
        displayName: "Stand Admin",
        role: "admin",
      })
      .returning();
    const [empRow] = await db
      .insert(users)
      .values({
        email: `stand-emp-${suffix}@example.local`,
        passwordHash: "hash",
        displayName: "Stand Employee",
        role: "employee",
      })
      .returning();
    createdUserIds.add(adminRow!.id);
    createdUserIds.add(empRow!.id);

    const adminToken = await signUserToken({
      id: adminRow!.id,
      displayName: adminRow!.displayName,
      role: "admin",
    });
    const empToken = await signUserToken({
      id: empRow!.id,
      displayName: empRow!.displayName,
      role: "employee",
    });

    // Non-admin must be rejected with 403
    const forbiddenRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system-metrics?range=24h",
      headers: { authorization: `Bearer ${empToken}` },
    });
    assert.equal(forbiddenRes.statusCode, 403);

    // Invalid range must return 400
    const badRangeRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system-metrics?range=invalid",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badRangeRes.statusCode, 400);

    // Persist two consecutive high-CPU + high-network samples in a synthetic isolated future hour
    // so they never collide with live buckets and stay within the top-100 peaks DESC limit.
    const t1 = new Date("2036-06-15T14:10:00.000Z");
    const t2 = new Date("2036-06-15T14:11:00.000Z");
    const bucketHour = new Date("2036-06-15T14:00:00.000Z");
    testBucketDates.push(bucketHour);

    const testRoom = {
      callSessionId: null,
      roomName: testSampleMarkerRoom,
      title: "Нагрузочный созвон отдела",
      kind: "meeting" as const,
      participants: 24,
      videoTracks: 12,
      screenShares: 1,
      recording: true,
      aiSessions: 0,
    };

    await persistSystemSnapshot(
      makeSnapshot({
        sampledAt: t1.toISOString(),
        cpuUsagePct: 80,
        cpuPeakPct: 82,
        netPeakBytesPerSec: 9_000_000,
        netTotalBytesPerSec: 9_000_000,
        activeRooms: 1,
        activeParticipants: 24,
        activeVideoTracks: 12,
        activeScreenShares: 1,
        activeRecordings: 1,
        rooms: [testRoom],
      }),
    );

    await persistSystemSnapshot(
      makeSnapshot({
        sampledAt: t2.toISOString(),
        cpuUsagePct: 90,
        cpuPeakPct: 93,
        netPeakBytesPerSec: 12_000_000,
        netTotalBytesPerSec: 12_000_000,
        activeRooms: 1,
        activeParticipants: 28,
        activeVideoTracks: 14,
        activeScreenShares: 2,
        activeRecordings: 1,
        rooms: [{ ...testRoom, participants: 28, videoTracks: 14, screenShares: 2 }],
      }),
    );

    const [hourlyRow] = await db
      .select()
      .from(systemMetricHourly)
      .where(eq(systemMetricHourly.bucketHour, bucketHour))
      .limit(1);
    assert.ok(hourlyRow);
    assert.equal(hourlyRow.sampleCount, 2);
    assert.equal(hourlyRow.cpuMaxPct, 93);
    assert.equal(hourlyRow.activeParticipantsMax, 28);

    // Fetch all-time analytics via Fastify route
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system-metrics?range=all",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.statusCode, 200);
    const body = res.json<{ analytics: SystemAnalyticsDTO }>();
    assert.equal(body.analytics.range, "all");
    assert.ok(body.analytics.host.cpuCores >= 1);
    assert.ok(body.analytics.host.ramTotalBytes > 0);
    assert.ok(body.analytics.series.length >= 1);

    // Verify peak episodes coalesced (1 cpu episode updated to critical 93%, 1 network episode)
    const matchingPeaks = body.analytics.peaks.filter((p) =>
      p.details.rooms.some((r) => r.roomName === testSampleMarkerRoom),
    );
    const cpuPeak = matchingPeaks.find((p) => p.metric === "cpu");
    const netPeak = matchingPeaks.find((p) => p.metric === "network");
    assert.ok(cpuPeak, "Expected coalesced CPU peak incident");
    assert.equal(cpuPeak.severity, "critical");
    assert.equal(cpuPeak.peakValue, 93);
    assert.equal(cpuPeak.durationSec, 120);
    assert.match(cpuPeak.summary, /Нагрузочный созвон отдела/);
    assert.ok(netPeak, "Expected coalesced Network peak incident");

    const topCall = body.analytics.topCalls.find((c) => c.roomName === testSampleMarkerRoom);
    assert.ok(topCall, "Expected test call in topCalls");
    assert.equal(topCall.maxParticipants, 28);
    assert.equal(topCall.hadRecording, true);

    // Live on-demand sampling endpoint must succeed for admin and reject employee
    const empSampleRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/system-metrics/sample",
      headers: { authorization: `Bearer ${empToken}` },
    });
    assert.equal(empSampleRes.statusCode, 403);

    const sampleRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/system-metrics/sample",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sampleRes.statusCode, 200);
    const sampleBody = sampleRes.json<{ ok: boolean; snapshot: SystemLiveSnapshotDTO }>();
    assert.equal(sampleBody.ok, true);
    assert.ok(sampleBody.snapshot.ramTotalBytes > 0);
    assert.ok(sampleBody.snapshot.diskTotalBytes > 0);
    const liveTs = new Date(sampleBody.snapshot.sampledAt);
    await db
      .delete(systemMetricSamples)
      .where(eq(systemMetricSamples.sampledAt, liveTs))
      .catch(() => undefined);

    await app.close();
  });
}
