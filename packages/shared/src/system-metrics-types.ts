import { z } from "zod";

export const SYSTEM_METRICS_RANGES = ["1h", "24h", "7d", "30d", "90d", "all"] as const;
export type SystemMetricsRange = (typeof SYSTEM_METRICS_RANGES)[number];

export const SYSTEM_PEAK_METRICS = ["cpu", "ram", "disk", "network"] as const;
export type SystemPeakMetric = (typeof SYSTEM_PEAK_METRICS)[number];

export const SYSTEM_PEAK_SEVERITIES = ["warning", "critical"] as const;
export type SystemPeakSeverity = (typeof SYSTEM_PEAK_SEVERITIES)[number];

export const SYSTEM_PEAK_CAUSES = [
  "many_participants",
  "high_video_screenshare",
  "recording_egress",
  "ai_agent_load",
  "high_network_call",
  "storage_growth",
  "background_or_external",
] as const;
export type SystemPeakCauseCategory = (typeof SYSTEM_PEAK_CAUSES)[number];

export type SystemTelemetrySource = "host_proc" | "host_sys" | "container_proc" | "os_fallback";

export const systemMetricsRangeSchema = z.enum(SYSTEM_METRICS_RANGES);

export interface SystemRoomSnapshotDTO {
  callSessionId: string | null;
  roomName: string;
  title: string;
  kind: "meeting" | "direct_call" | "group_call" | "unknown";
  participants: number;
  videoTracks: number;
  screenShares: number;
  recording: boolean;
  aiSessions: number;
}

export interface SystemHostResourcesDTO {
  hostname: string;
  platform: string;
  arch: string;
  osRelease: string;
  cpuModel: string;
  cpuCores: number;
  ramTotalBytes: number;
  swapTotalBytes: number;
  diskTotalBytes: number;
  diskMountPath: string;
  netInterfaces: string[];
  netLinkSpeedMbps: number | null;
  hostUptimeSec: number;
  apiUptimeSec: number;
  telemetrySource: {
    cpuRam: SystemTelemetrySource;
    network: SystemTelemetrySource;
    disk: SystemTelemetrySource;
  };
  sampleIntervalSec: number;
  rawRetentionDays: number;
  runningInContainer: boolean;
}

export interface SystemLiveSnapshotDTO {
  sampledAt: string;
  cpuUsagePct: number;
  cpuPeakPct: number;
  loadAvg1m: number;
  loadAvg5m: number;
  loadAvg15m: number;
  ramUsedBytes: number;
  ramAvailableBytes: number;
  ramTotalBytes: number;
  ramUsagePct: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
  diskUsedBytes: number;
  diskAvailableBytes: number;
  diskTotalBytes: number;
  diskUsagePct: number;
  netRxBytesPerSec: number;
  netTxBytesPerSec: number;
  netTotalBytesPerSec: number;
  netPeakBytesPerSec: number;
  apiRssBytes: number;
  apiHeapUsedBytes: number;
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

export interface SystemMetricPointDTO {
  timestamp: string;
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

export interface SystemPeakRecordEntryDTO {
  value: number;
  at: string | null;
  cpuPct: number;
  ramPct: number;
  diskPct: number;
  netTotalBps: number;
  netRxBps: number;
  netTxBps: number;
  activeRooms: number;
  activeParticipants: number;
  activeVideoTracks: number;
  activeScreenShares: number;
  activeRecordings: number;
  activeAiSessions: number;
  rooms: SystemRoomSnapshotDTO[];
  summary: string;
}

export interface SystemPeakRecordsDTO {
  cpu: SystemPeakRecordEntryDTO | null;
  ram: SystemPeakRecordEntryDTO | null;
  disk: SystemPeakRecordEntryDTO | null;
  network: SystemPeakRecordEntryDTO | null;
  participants: SystemPeakRecordEntryDTO | null;
}

export interface SystemPeakDetailsDTO {
  rooms: SystemRoomSnapshotDTO[];
  factors: string[];
  recommendations: string[];
}

export interface SystemLoadPeakDTO {
  id: string;
  startedAt: string;
  endedAt: string;
  peakAt: string;
  metric: SystemPeakMetric;
  severity: SystemPeakSeverity;
  peakValue: number;
  thresholdValue: number;
  durationSec: number;
  cpuPctAtPeak: number;
  ramPctAtPeak: number;
  diskPctAtPeak: number;
  netTotalBpsAtPeak: number;
  netRxBpsAtPeak: number;
  netTxBpsAtPeak: number;
  activeRoomsCount: number;
  activeParticipantsCount: number;
  activeVideoTracksCount: number;
  activeScreenSharesCount: number;
  activeRecordingsCount: number;
  activeAiSessionsCount: number;
  onlineUsersCount: number;
  causeCategory: SystemPeakCauseCategory;
  summary: string;
  details: SystemPeakDetailsDTO;
}

export interface SystemTopCallLoadDTO {
  callSessionId: string | null;
  roomName: string;
  title: string;
  kind: "meeting" | "direct_call" | "group_call" | "unknown";
  samplesCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  maxParticipants: number;
  maxVideoTracks: number;
  maxScreenShares: number;
  hadRecording: boolean;
  hadAiAgent: boolean;
  peakCpuPct: number;
  avgCpuPct: number;
  peakRamPct: number;
  peakNetBps: number;
  avgNetBps: number;
  primaryBottleneck: SystemPeakMetric | "balanced";
  diagnosis: string;
}

export interface SystemStorageBreakdownDTO {
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskAvailableBytes: number;
  s3AttachmentsBytes: number;
  s3RecordingsBytes: number;
  s3TotalBytes: number;
  postgresDbBytes: number;
}

export interface SystemAnalyticsThresholdsDTO {
  cpuWarnPct: number;
  cpuCritPct: number;
  ramWarnPct: number;
  ramCritPct: number;
  diskWarnPct: number;
  diskCritPct: number;
  netWarnMbps: number;
  netCritMbps: number;
}

export interface SystemAnalyticsDTO {
  range: SystemMetricsRange;
  generatedAt: string;
  firstSampleAt: string | null;
  totalSamplesInRange: number;
  host: SystemHostResourcesDTO;
  current: SystemLiveSnapshotDTO;
  records: SystemPeakRecordsDTO;
  allTimeRecords: SystemPeakRecordsDTO;
  series: SystemMetricPointDTO[];
  peaks: SystemLoadPeakDTO[];
  topCalls: SystemTopCallLoadDTO[];
  storageBreakdown: SystemStorageBreakdownDTO;
  thresholds: SystemAnalyticsThresholdsDTO;
}

export const SYSTEM_PEAK_METRIC_LABELS: Record<SystemPeakMetric, string> = {
  cpu: "Процессор (CPU)",
  ram: "Оперативная память",
  disk: "Диск",
  network: "Сеть",
};

export const SYSTEM_PEAK_CAUSE_LABELS: Record<SystemPeakCauseCategory, string> = {
  many_participants: "Много участников в ВКС",
  high_video_screenshare: "Много видеопотоков / экранов",
  recording_egress: "Серверная запись (Egress)",
  ai_agent_load: "Нагрузка ИИ-агента «Плюшкин»",
  high_network_call: "Высокий сетевой трафик созвона",
  storage_growth: "Заполнение дискового пространства",
  background_or_external: "Фоновая / внешняя нагрузка хоста",
};

export function bytesPerSecToMbps(bytesPerSec: number): number {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return 0;
  return Number(((bytesPerSec * 8) / 1_000_000).toFixed(2));
}

export function formatNetworkRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 Кбит/с";
  const bitsPerSec = bytesPerSec * 8;
  if (bitsPerSec >= 1_000_000_000) return `${(bitsPerSec / 1_000_000_000).toFixed(2)} Гбит/с`;
  if (bitsPerSec >= 1_000_000) {
    const mbps = bitsPerSec / 1_000_000;
    return `${mbps >= 100 ? Math.round(mbps) : mbps.toFixed(1)} Мбит/с`;
  }
  if (bitsPerSec >= 1_000) return `${Math.round(bitsPerSec / 1_000)} Кбит/с`;
  return `${Math.round(bitsPerSec)} бит/с`;
}

export function formatSystemBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx] ?? "Б"}`;
}

export function formatSystemUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 м";
  const totalSec = Math.floor(seconds);
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  if (days > 0) return `${days}д ${hours}ч`;
  if (hours > 0) return `${hours}ч ${mins}м`;
  return `${Math.max(1, mins)}м`;
}

export function formatPeakMetricValue(metric: SystemPeakMetric, peakValue: number): string {
  if (!Number.isFinite(peakValue)) return "—";
  if (metric === "network") {
    return peakValue >= 1000
      ? `${(peakValue / 1000).toFixed(2)} Гбит/с`
      : `${peakValue >= 100 ? Math.round(peakValue) : peakValue.toFixed(1)} Мбит/с`;
  }
  return `${peakValue.toFixed(1)}%`;
}
