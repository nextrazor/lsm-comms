import {
  bytesPerSecToMbps,
  formatNetworkRate,
  type SystemLoadPeakDTO,
  type SystemMetricPointDTO,
  type SystemMetricsRange,
  type SystemPeakMetric,
} from "@lsm/shared/client";

export interface MobileChartBarItem {
  timestamp: string;
  label: string;
  avgVal: number;
  maxVal: number;
  heightPct: number;
  valueLabel: string;
  hasCalls: boolean;
  point: SystemMetricPointDTO;
}

export function formatMobileBucketLabel(iso: string, range: SystemMetricsRange): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (range === "1h" || range === "24h") {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function buildMobileChartBars(
  series: SystemMetricPointDTO[],
  metric: SystemPeakMetric,
  range: SystemMetricsRange,
  maxBars = 18,
): MobileChartBarItem[] {
  const slice = series.length > maxBars ? series.slice(-maxBars) : series;
  if (slice.length === 0) return [];

  const rawMax = slice.map((p) => {
    if (metric === "cpu") return p.cpuMaxPct;
    if (metric === "ram") return p.ramMaxPct;
    if (metric === "disk") return p.diskMaxPct;
    return bytesPerSecToMbps(p.netTotalMaxBps);
  });

  const scaleMax = metric === "network" ? Math.max(10, ...rawMax) : 100;

  return slice.map((point, idx) => {
    const maxVal = rawMax[idx] ?? 0;
    const avgVal =
      metric === "cpu"
        ? point.cpuAvgPct
        : metric === "ram"
          ? point.ramAvgPct
          : metric === "disk"
            ? point.diskAvgPct
            : bytesPerSecToMbps(point.netRxAvgBps + point.netTxAvgBps);

    const heightPct = Math.max(6, Math.min(100, Math.round((maxVal / scaleMax) * 100)));
    const valueLabel =
      metric === "network" ? formatNetworkRate(point.netTotalMaxBps) : `${maxVal.toFixed(0)}%`;

    return {
      timestamp: point.timestamp,
      label: formatMobileBucketLabel(point.timestamp, range),
      avgVal,
      maxVal,
      heightPct,
      valueLabel,
      hasCalls: point.activeParticipantsMax > 0,
      point,
    };
  });
}

export function filterMobilePeaks(
  peaks: SystemLoadPeakDTO[],
  metric: "all" | SystemPeakMetric,
): SystemLoadPeakDTO[] {
  if (metric === "all") return peaks;
  return peaks.filter((p) => p.metric === metric);
}

export function resolveLoadTone(
  pct: number,
  warn: number,
  crit: number,
): "ok" | "warn" | "critical" {
  if (pct >= crit) return "critical";
  if (pct >= warn) return "warn";
  return "ok";
}
