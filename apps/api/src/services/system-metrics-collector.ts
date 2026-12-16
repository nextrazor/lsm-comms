import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  SystemHostResourcesDTO,
  SystemLiveSnapshotDTO,
  SystemRoomSnapshotDTO,
  SystemTelemetrySource,
} from "@lsm/shared";
import { and, gt, inArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { aiAgentSessions, callSessions, recordings } from "../db/schema.js";
import { env } from "../env.js";
import { getSocketMetrics } from "../realtime/socket.js";
import { ACTIVE_AI_SESSION_STATUSES } from "./deploy-readiness.js";
import {
  type LivekitRoomSummary,
  listLivekitParticipantsStrict,
  listLivekitRoomsStrict,
} from "./livekit.js";
import {
  type CollectorState,
  computeCpuUsagePct,
  parseDarwinNetstat,
  parseProcMeminfo,
  parseProcNetDev,
  parseProcStatCpu,
  readOsCpuCounters,
  VIRTUAL_LINUX_IFACE_RE,
} from "./system-metrics-parsers.js";

const execFileAsync = promisify(execFile);

const ACTIVE_RECORDING_WINDOW_MS = 6 * 60 * 60_000;
const ACTIVE_AI_SESSION_WINDOW_MS = 6 * 60 * 60_000;
const MAX_ROOMS_FOR_PARTICIPANT_INSPECTION = 15;

interface NetCountersSample {
  rxBytes: number;
  txBytes: number;
  interfaces: string[];
  source: SystemTelemetrySource;
  linkSpeedMbps: number | null;
}

function resolveHostProcPath(): { path: string; isHostMount: boolean } | null {
  const configured = env.METRICS_HOST_PROC_PATH?.trim();
  if (configured && existsSync(path.join(configured, "stat"))) {
    return { path: configured, isHostMount: configured !== "/proc" };
  }
  if (existsSync("/host/proc/stat")) return { path: "/host/proc", isHostMount: true };
  if (existsSync("/proc/stat")) return { path: "/proc", isHostMount: false };
  return null;
}

function resolveHostSysPath(): { path: string; isHostMount: boolean } | null {
  const configured = env.METRICS_HOST_SYS_PATH?.trim();
  if (configured && existsSync(path.join(configured, "class/net"))) {
    return { path: configured, isHostMount: configured !== "/sys" };
  }
  if (existsSync("/host/sys/class/net")) return { path: "/host/sys", isHostMount: true };
  if (existsSync("/sys/class/net")) return { path: "/sys", isHostMount: false };
  return null;
}

function resolveDiskPath(): { path: string; source: SystemTelemetrySource } {
  const configured = env.METRICS_DISK_PATH?.trim();
  if (configured && existsSync(configured)) {
    return {
      path: configured,
      source: configured.startsWith("/host") ? "host_sys" : "os_fallback",
    };
  }
  if (existsSync("/host/rootfs")) return { path: "/host/rootfs", source: "host_sys" };
  return { path: "/", source: existsSync("/.dockerenv") ? "container_proc" : "os_fallback" };
}

async function readTextSafe(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

async function readSysClassNetCounters(
  sysRoot: string,
  source: SystemTelemetrySource,
): Promise<NetCountersSample | null> {
  try {
    const netDir = path.join(sysRoot, "class/net");
    const entries = await fs.readdir(netDir);
    const nonLo = entries.filter((name) => name !== "lo");
    const physical = nonLo.filter((name) => !VIRTUAL_LINUX_IFACE_RE.test(name));
    const chosen = physical.length > 0 ? physical : nonLo;
    if (chosen.length === 0) return null;

    let rxBytes = 0;
    let txBytes = 0;
    let maxSpeedMbps: number | null = null;
    const validIfaces: string[] = [];

    for (const iface of chosen) {
      const [rxStr, txStr, speedStr] = await Promise.all([
        readTextSafe(path.join(netDir, iface, "statistics/rx_bytes")),
        readTextSafe(path.join(netDir, iface, "statistics/tx_bytes")),
        readTextSafe(path.join(netDir, iface, "speed")),
      ]);
      const rx = rxStr ? Number.parseInt(rxStr.trim(), 10) : Number.NaN;
      const tx = txStr ? Number.parseInt(txStr.trim(), 10) : Number.NaN;
      if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue;
      rxBytes += rx;
      txBytes += tx;
      validIfaces.push(iface);
      const speed = speedStr ? Number.parseInt(speedStr.trim(), 10) : Number.NaN;
      if (Number.isFinite(speed) && speed > 0 && speed <= 400_000) {
        maxSpeedMbps = maxSpeedMbps === null ? speed : Math.max(maxSpeedMbps, speed);
      }
    }
    if (validIfaces.length === 0) return null;
    return { rxBytes, txBytes, interfaces: validIfaces, source, linkSpeedMbps: maxSpeedMbps };
  } catch {
    return null;
  }
}

async function readLinkSpeedForInterfaces(
  sysRoot: string | null,
  interfaces: string[],
): Promise<number | null> {
  if (!sysRoot || interfaces.length === 0) return null;
  let maxSpeed: number | null = null;
  for (const iface of interfaces) {
    const raw = await readTextSafe(path.join(sysRoot, "class/net", iface, "speed"));
    const speed = raw ? Number.parseInt(raw.trim(), 10) : Number.NaN;
    if (Number.isFinite(speed) && speed > 0 && speed <= 400_000) {
      maxSpeed = maxSpeed === null ? speed : Math.max(maxSpeed, speed);
    }
  }
  return maxSpeed;
}

async function readNetworkCounters(): Promise<NetCountersSample> {
  const procInfo = resolveHostProcPath();
  const sysInfo = resolveHostSysPath();
  const inContainer = existsSync("/.dockerenv");

  if (procInfo?.isHostMount) {
    const hostNetDev = await readTextSafe(path.join(procInfo.path, "1/net/dev"));
    if (hostNetDev) {
      const parsed = parseProcNetDev(hostNetDev);
      if (parsed.interfaces.length > 0) {
        const linkSpeedMbps = await readLinkSpeedForInterfaces(
          sysInfo?.path ?? null,
          parsed.interfaces,
        );
        return { ...parsed, source: "host_proc", linkSpeedMbps };
      }
    }
  }

  if (sysInfo?.isHostMount) {
    const fromHostSys = await readSysClassNetCounters(sysInfo.path, "host_sys");
    if (fromHostSys) return fromHostSys;
  }

  if (procInfo) {
    const localNetDev = await readTextSafe(path.join(procInfo.path, "net/dev"));
    if (localNetDev) {
      const parsed = parseProcNetDev(localNetDev);
      const linkSpeedMbps = await readLinkSpeedForInterfaces(
        sysInfo?.path ?? null,
        parsed.interfaces,
      );
      return {
        ...parsed,
        source: inContainer ? "container_proc" : "host_proc",
        linkSpeedMbps,
      };
    }
  }

  if (process.platform === "darwin") {
    try {
      const { stdout } = await execFileAsync("netstat", ["-ibn"], { timeout: 2_000 });
      const parsed = parseDarwinNetstat(stdout);
      return { ...parsed, source: "os_fallback", linkSpeedMbps: null };
    } catch {
      return { rxBytes: 0, txBytes: 0, interfaces: [], source: "os_fallback", linkSpeedMbps: null };
    }
  }

  return { rxBytes: 0, txBytes: 0, interfaces: [], source: "os_fallback", linkSpeedMbps: null };
}

async function readDiskUsage(): Promise<{
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usagePct: number;
  mountPath: string;
  source: SystemTelemetrySource;
}> {
  const target = resolveDiskPath();
  try {
    const stat = await fs.statfs(target.path);
    const blockSize = Number(stat.bsize);
    const totalBytes = Math.max(0, Number(stat.blocks) * blockSize);
    const availableBytes = Math.max(0, Number(stat.bavail) * blockSize);
    const freeBytes = Math.max(0, Number(stat.bfree) * blockSize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usagePct = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
    return {
      totalBytes,
      usedBytes,
      availableBytes,
      usagePct,
      mountPath: target.path,
      source: target.source,
    };
  } catch {
    return {
      totalBytes: 0,
      usedBytes: 0,
      availableBytes: 0,
      usagePct: 0,
      mountPath: target.path,
      source: "os_fallback",
    };
  }
}

export async function collectHostResources(): Promise<SystemHostResourcesDTO> {
  const procInfo = resolveHostProcPath();
  const inContainer = existsSync("/.dockerenv");
  const [hostnameRaw, meminfoRaw, uptimeRaw, disk, net] = await Promise.all([
    procInfo
      ? readTextSafe(path.join(procInfo.path, "sys/kernel/hostname"))
      : Promise.resolve(null),
    procInfo ? readTextSafe(path.join(procInfo.path, "meminfo")) : Promise.resolve(null),
    procInfo ? readTextSafe(path.join(procInfo.path, "uptime")) : Promise.resolve(null),
    readDiskUsage(),
    readNetworkCounters(),
  ]);

  const meminfo = meminfoRaw ? parseProcMeminfo(meminfoRaw) : null;
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model?.trim() || `${os.platform()} ${os.arch()}`;
  const parsedUptime = uptimeRaw
    ? Number.parseFloat(uptimeRaw.trim().split(/\s+/)[0] ?? "")
    : Number.NaN;
  const hostUptimeSec =
    Number.isFinite(parsedUptime) && parsedUptime > 0
      ? Math.floor(parsedUptime)
      : Math.floor(os.uptime());

  const cpuRamSource: SystemTelemetrySource = procInfo
    ? procInfo.isHostMount || !inContainer
      ? "host_proc"
      : "container_proc"
    : "os_fallback";

  return {
    hostname: hostnameRaw?.trim() || os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    osRelease: os.release(),
    cpuModel,
    cpuCores: Math.max(1, cpus.length),
    ramTotalBytes: meminfo?.totalBytes ?? os.totalmem(),
    swapTotalBytes: meminfo?.swapTotalBytes ?? 0,
    diskTotalBytes: disk.totalBytes,
    diskMountPath: disk.mountPath,
    netInterfaces: net.interfaces,
    netLinkSpeedMbps: net.linkSpeedMbps,
    hostUptimeSec,
    apiUptimeSec: Math.floor(process.uptime()),
    telemetrySource: { cpuRam: cpuRamSource, network: net.source, disk: disk.source },
    sampleIntervalSec: env.METRICS_SAMPLE_INTERVAL_SEC,
    rawRetentionDays: env.METRICS_RAW_RETENTION_DAYS,
    runningInContainer: inContainer,
  };
}

export interface HardwareMeasurement {
  sampledAt: Date;
  cpuUsagePct: number;
  loadAvg1m: number;
  loadAvg5m: number;
  loadAvg15m: number;
  ramTotalBytes: number;
  ramUsedBytes: number;
  ramAvailableBytes: number;
  ramUsagePct: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskAvailableBytes: number;
  diskUsagePct: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  netTotalBytesPerSec: number;
  apiRssBytes: number;
  apiHeapUsedBytes: number;
}

export async function sampleHostHardware(state: CollectorState): Promise<HardwareMeasurement> {
  const now = new Date();
  const nowMs = now.getTime();
  const procInfo = resolveHostProcPath();

  const [statRaw, meminfoRaw, loadavgRaw, disk, net] = await Promise.all([
    procInfo ? readTextSafe(path.join(procInfo.path, "stat")) : Promise.resolve(null),
    procInfo ? readTextSafe(path.join(procInfo.path, "meminfo")) : Promise.resolve(null),
    procInfo ? readTextSafe(path.join(procInfo.path, "loadavg")) : Promise.resolve(null),
    readDiskUsage(),
    readNetworkCounters(),
  ]);

  const cpuCounters = (statRaw ? parseProcStatCpu(statRaw) : null) ?? readOsCpuCounters();
  const cpuUsagePct = computeCpuUsagePct(state.prevCpu, cpuCounters);
  state.prevCpu = cpuCounters;

  const meminfo = meminfoRaw ? parseProcMeminfo(meminfoRaw) : null;
  const ramTotalBytes = meminfo?.totalBytes ?? os.totalmem();
  const ramAvailableBytes = meminfo?.availableBytes ?? os.freemem();
  const ramUsedBytes = meminfo?.usedBytes ?? Math.max(0, ramTotalBytes - ramAvailableBytes);
  const ramUsagePct =
    ramTotalBytes > 0 ? Number(((ramUsedBytes / ramTotalBytes) * 100).toFixed(1)) : 0;

  let [loadAvg1m, loadAvg5m, loadAvg15m] = os.loadavg();
  if (loadavgRaw) {
    const parts = loadavgRaw.trim().split(/\s+/).map(Number.parseFloat);
    if (parts.length >= 3 && parts.every((v) => Number.isFinite(v))) {
      loadAvg1m = parts[0] ?? loadAvg1m;
      loadAvg5m = parts[1] ?? loadAvg5m;
      loadAvg15m = parts[2] ?? loadAvg15m;
    }
  }

  let netRxBytesPerSec = 0;
  let netTxBytesPerSec = 0;
  if (state.prevNet) {
    const elapsedSec = (nowMs - state.prevNet.atMs) / 1000;
    if (elapsedSec >= 0.5) {
      const rxDelta = net.rxBytes - state.prevNet.rxBytes;
      const txDelta = net.txBytes - state.prevNet.txBytes;
      if (rxDelta >= 0) netRxBytesPerSec = Math.round(rxDelta / elapsedSec);
      if (txDelta >= 0) netTxBytesPerSec = Math.round(txDelta / elapsedSec);
    }
  }
  state.prevNet = { rxBytes: net.rxBytes, txBytes: net.txBytes, atMs: nowMs };

  const procMem = process.memoryUsage();
  return {
    sampledAt: now,
    cpuUsagePct,
    loadAvg1m: Number((loadAvg1m ?? 0).toFixed(2)),
    loadAvg5m: Number((loadAvg5m ?? 0).toFixed(2)),
    loadAvg15m: Number((loadAvg15m ?? 0).toFixed(2)),
    ramTotalBytes,
    ramUsedBytes,
    ramAvailableBytes,
    ramUsagePct,
    swapTotalBytes: meminfo?.swapTotalBytes ?? 0,
    swapUsedBytes: meminfo?.swapUsedBytes ?? 0,
    diskTotalBytes: disk.totalBytes,
    diskUsedBytes: disk.usedBytes,
    diskAvailableBytes: disk.availableBytes,
    diskUsagePct: disk.usagePct,
    netRxBytesPerSec,
    netTxBytesPerSec,
    netTotalBytesPerSec: netRxBytesPerSec + netTxBytesPerSec,
    apiRssBytes: procMem.rss,
    apiHeapUsedBytes: procMem.heapUsed,
  };
}

export interface ActiveWorkloadSnapshot {
  onlineUsers: number;
  activeSockets: number;
  activeRooms: number;
  activeParticipants: number;
  activeVideoTracks: number;
  activeScreenShares: number;
  activeRecordings: number;
  activeAiSessions: number;
  livekitReachable: boolean;
  rooms: SystemRoomSnapshotDTO[];
}

function mapCallKind(kind: string | undefined): SystemRoomSnapshotDTO["kind"] {
  if (kind === "meeting") return "meeting";
  if (kind === "direct") return "direct_call";
  if (kind === "group") return "group_call";
  return "unknown";
}

export async function collectActiveWorkloadSnapshot(): Promise<ActiveWorkloadSnapshot> {
  const socketMetrics = getSocketMetrics();
  const now = new Date();
  const recCutoff = new Date(now.getTime() - ACTIVE_RECORDING_WINDOW_MS);
  const aiCutoff = new Date(now.getTime() - ACTIVE_AI_SESSION_WINDOW_MS);

  let livekitReachable = true;
  const [lkRooms, activeRecRows, activeAiRows] = await Promise.all([
    listLivekitRoomsStrict().catch((): LivekitRoomSummary[] => {
      livekitReachable = false;
      return [];
    }),
    db
      .select({ callSessionId: recordings.callSessionId })
      .from(recordings)
      .where(
        and(
          inArray(recordings.status, ["starting", "active"]),
          gt(recordings.createdAt, recCutoff),
        ),
      )
      .catch(() => [] as Array<{ callSessionId: string }>),
    db
      .select({ callSessionId: aiAgentSessions.callSessionId })
      .from(aiAgentSessions)
      .where(
        and(
          inArray(aiAgentSessions.status, [...ACTIVE_AI_SESSION_STATUSES]),
          gt(aiAgentSessions.createdAt, aiCutoff),
        ),
      )
      .catch(() => [] as Array<{ callSessionId: string }>),
  ]);

  const recBySession = new Map<string, number>();
  for (const r of activeRecRows) {
    recBySession.set(r.callSessionId, (recBySession.get(r.callSessionId) ?? 0) + 1);
  }
  const aiBySession = new Map<string, number>();
  for (const a of activeAiRows) {
    aiBySession.set(a.callSessionId, (aiBySession.get(a.callSessionId) ?? 0) + 1);
  }

  const busyRooms = lkRooms.filter((r) => r.numParticipants > 0 || r.activeRecording);
  const roomNames = busyRooms.map((r) => r.name);

  const sessionMap = new Map<string, { id: string; title: string; kind: string }>();
  if (roomNames.length > 0) {
    const rows = await db
      .select({
        id: callSessions.id,
        livekitRoomName: callSessions.livekitRoomName,
        title: callSessions.title,
        kind: callSessions.kind,
      })
      .from(callSessions)
      .where(inArray(callSessions.livekitRoomName, roomNames))
      .catch(() => []);
    for (const row of rows) {
      sessionMap.set(row.livekitRoomName, { id: row.id, title: row.title, kind: row.kind });
    }
  }

  const roomsToInspect = busyRooms
    .slice()
    .sort((a, b) => b.numParticipants - a.numParticipants)
    .slice(0, MAX_ROOMS_FOR_PARTICIPANT_INSPECTION);

  const inspected = await Promise.all(
    roomsToInspect.map(async (room): Promise<SystemRoomSnapshotDTO> => {
      const session = sessionMap.get(room.name);
      const participantsRes = await listLivekitParticipantsStrict(room.name).catch(() => ({
        exists: true,
        participants: [],
      }));
      const participants = participantsRes.participants;
      const videoTracks = participants.filter((p) => p.hasVideoTrack && !p.videoMuted).length;
      const screenShares = participants.filter((p) => p.hasScreenShare).length;
      const aiParticipants = participants.filter((p) => p.isAiAgent).length;
      const dbAiCount = session ? (aiBySession.get(session.id) ?? 0) : 0;
      const dbRecCount = session ? (recBySession.get(session.id) ?? 0) : 0;
      return {
        callSessionId: session?.id ?? null,
        roomName: room.name,
        title:
          session?.title ||
          (room.name.startsWith("call-") ? "Прямой звонок" : `Комната ${room.name.slice(0, 18)}`),
        kind: mapCallKind(session?.kind),
        participants: Math.max(room.numParticipants, participants.length),
        videoTracks,
        screenShares,
        recording: room.activeRecording || dbRecCount > 0,
        aiSessions: Math.max(aiParticipants, dbAiCount),
      };
    }),
  );

  const inspectedNames = new Set(inspected.map((r) => r.roomName));
  for (const room of busyRooms) {
    if (inspectedNames.has(room.name)) continue;
    const session = sessionMap.get(room.name);
    inspected.push({
      callSessionId: session?.id ?? null,
      roomName: room.name,
      title: session?.title || `Комната ${room.name.slice(0, 18)}`,
      kind: mapCallKind(session?.kind),
      participants: room.numParticipants,
      videoTracks: 0,
      screenShares: 0,
      recording: room.activeRecording || Boolean(session && recBySession.has(session.id)),
      aiSessions: session ? (aiBySession.get(session.id) ?? 0) : 0,
    });
  }

  const activeParticipants = inspected.reduce((sum, r) => sum + r.participants, 0);
  const activeVideoTracks = inspected.reduce((sum, r) => sum + r.videoTracks, 0);
  const activeScreenShares = inspected.reduce((sum, r) => sum + r.screenShares, 0);
  const livekitRecordings = inspected.filter((r) => r.recording).length;

  return {
    onlineUsers: socketMetrics.onlineUsers,
    activeSockets: socketMetrics.activeSockets,
    activeRooms: inspected.length,
    activeParticipants,
    activeVideoTracks,
    activeScreenShares,
    activeRecordings: Math.max(livekitRecordings, activeRecRows.length),
    activeAiSessions: Math.max(
      inspected.reduce((sum, r) => sum + r.aiSessions, 0),
      activeAiRows.length,
    ),
    livekitReachable,
    rooms: inspected,
  };
}

export async function queryPostgresDatabaseSizeBytes(): Promise<number> {
  try {
    const [row] = await db
      .select({ sizeBytes: sql<number>`pg_database_size(current_database())::bigint` })
      .from(sql`(select 1) as _dummy`);
    return Number(row?.sizeBytes ?? 0);
  } catch {
    return 0;
  }
}

export function buildLiveSnapshot(
  hw: HardwareMeasurement,
  workload: ActiveWorkloadSnapshot,
  intraMinutePeaks?: { cpuPeakPct: number; netPeakBytesPerSec: number },
): SystemLiveSnapshotDTO {
  return {
    sampledAt: hw.sampledAt.toISOString(),
    cpuUsagePct: hw.cpuUsagePct,
    cpuPeakPct: Math.max(hw.cpuUsagePct, intraMinutePeaks?.cpuPeakPct ?? hw.cpuUsagePct),
    loadAvg1m: hw.loadAvg1m,
    loadAvg5m: hw.loadAvg5m,
    loadAvg15m: hw.loadAvg15m,
    ramUsedBytes: hw.ramUsedBytes,
    ramAvailableBytes: hw.ramAvailableBytes,
    ramTotalBytes: hw.ramTotalBytes,
    ramUsagePct: hw.ramUsagePct,
    swapUsedBytes: hw.swapUsedBytes,
    swapTotalBytes: hw.swapTotalBytes,
    diskUsedBytes: hw.diskUsedBytes,
    diskAvailableBytes: hw.diskAvailableBytes,
    diskTotalBytes: hw.diskTotalBytes,
    diskUsagePct: hw.diskUsagePct,
    netRxBytesPerSec: hw.netRxBytesPerSec,
    netTxBytesPerSec: hw.netTxBytesPerSec,
    netTotalBytesPerSec: hw.netTotalBytesPerSec,
    netPeakBytesPerSec: Math.max(
      hw.netTotalBytesPerSec,
      intraMinutePeaks?.netPeakBytesPerSec ?? hw.netTotalBytesPerSec,
    ),
    apiRssBytes: hw.apiRssBytes,
    apiHeapUsedBytes: hw.apiHeapUsedBytes,
    onlineUsers: workload.onlineUsers,
    activeSockets: workload.activeSockets,
    activeRooms: workload.activeRooms,
    activeParticipants: workload.activeParticipants,
    activeVideoTracks: workload.activeVideoTracks,
    activeScreenShares: workload.activeScreenShares,
    activeRecordings: workload.activeRecordings,
    activeAiSessions: workload.activeAiSessions,
    livekitReachable: workload.livekitReachable,
    rooms: workload.rooms,
  };
}
