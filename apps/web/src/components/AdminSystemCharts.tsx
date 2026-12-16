import {
  bytesPerSecToMbps,
  type SystemAnalyticsThresholdsDTO,
  type SystemMetricPointDTO,
  type SystemMetricsRange,
  type SystemStorageBreakdownDTO,
} from "@lsm/shared/client";
import { Cpu, HardDrive, MemoryStick, Network } from "lucide-react";
import { useMemo } from "react";
import { AdminSystemPointInspector } from "./AdminSystemPointInspector";
import { ADMIN_CLS } from "./adminPanelUtils";

interface AdminSystemChartsProps {
  series: SystemMetricPointDTO[];
  range: SystemMetricsRange;
  thresholds: SystemAnalyticsThresholdsDTO;
  storageBreakdown: SystemStorageBreakdownDTO;
  selectedIdx: number | null;
  onSelectIdx: (idx: number | null) => void;
}

const CHART_W = 560;
const CHART_H = 140;
const PAD_L = 38;
const PAD_R = 10;
const PAD_T = 10;
const PAD_B = 22;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

function formatAxisTime(iso: string, range: SystemMetricsRange): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (range === "1h" || range === "24h") {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

function buildPolylinePoints(values: number[], maxY: number): string {
  if (values.length === 0) return "";
  const safeMax = Math.max(0.001, maxY);
  return values
    .map((v, idx) => {
      const x =
        values.length === 1 ? PAD_L + PLOT_W / 2 : PAD_L + (idx / (values.length - 1)) * PLOT_W;
      const y = PAD_T + PLOT_H - (Math.min(safeMax, Math.max(0, v)) / safeMax) * PLOT_H;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function buildAreaPath(values: number[], maxY: number): string {
  if (values.length === 0) return "";
  const pts = buildPolylinePoints(values, maxY);
  const firstX = values.length === 1 ? PAD_L + PLOT_W / 2 : PAD_L;
  const lastX = values.length === 1 ? PAD_L + PLOT_W / 2 : PAD_L + PLOT_W;
  const baseY = PAD_T + PLOT_H;
  return `M ${firstX.toFixed(1)},${baseY.toFixed(1)} L ${pts.replaceAll(" ", " L ")} L ${lastX.toFixed(1)},${baseY.toFixed(1)} Z`;
}

interface MetricChartCardProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  unit: string;
  series: SystemMetricPointDTO[];
  range: SystemMetricsRange;
  avgValues: number[];
  peakValues: number[];
  secondaryValues?: number[];
  secondaryLabel?: string;
  maxY: number;
  warnThreshold?: number;
  critThreshold?: number;
  avgColor: string;
  peakColor: string;
  secondaryColor?: string;
  selectedIdx: number | null;
  onSelectIdx: (idx: number) => void;
  testId: string;
}

function MetricChartCard({
  title,
  subtitle,
  icon,
  unit,
  series,
  range,
  avgValues,
  peakValues,
  secondaryValues,
  secondaryLabel,
  maxY,
  warnThreshold,
  critThreshold,
  avgColor,
  peakColor,
  secondaryColor,
  selectedIdx,
  onSelectIdx,
  testId,
}: MetricChartCardProps) {
  const safeMax = Math.max(1, maxY);
  const avgPoints = useMemo(() => buildPolylinePoints(avgValues, safeMax), [avgValues, safeMax]);
  const avgArea = useMemo(() => buildAreaPath(avgValues, safeMax), [avgValues, safeMax]);
  const peakPoints = useMemo(() => buildPolylinePoints(peakValues, safeMax), [peakValues, safeMax]);
  const secPoints = useMemo(
    () => (secondaryValues ? buildPolylinePoints(secondaryValues, safeMax) : ""),
    [secondaryValues, safeMax],
  );

  const yTicks = [0, 0.5, 1];
  const labelIndices =
    series.length <= 1
      ? [0]
      : series.length <= 4
        ? series.map((_, i) => i)
        : [
            0,
            Math.floor(series.length / 3),
            Math.floor((series.length * 2) / 3),
            series.length - 1,
          ];

  const getX = (idx: number) =>
    series.length <= 1 ? PAD_L + PLOT_W / 2 : PAD_L + (idx / (series.length - 1)) * PLOT_W;

  const yForValue = (val: number) =>
    PAD_T + PLOT_H - (Math.min(safeMax, Math.max(0, val)) / safeMax) * PLOT_H;

  const lastAvg = avgValues[avgValues.length - 1] ?? 0;
  const maxPeak = peakValues.length > 0 ? Math.max(...peakValues) : 0;

  const handlePointerPick = (clientX: number, rect: DOMRect) => {
    if (series.length === 0 || rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * CHART_W;
    const ratio = Math.max(0, Math.min(1, (relX - PAD_L) / PLOT_W));
    const idx = Math.round(ratio * Math.max(0, series.length - 1));
    onSelectIdx(idx);
  };

  return (
    <div data-testid={testId} className={`${ADMIN_CLS.card} p-3.5 space-y-2 min-w-0`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{title}</div>
            <div className="text-[10px] text-slate-400 truncate">{subtitle}</div>
          </div>
        </div>
        <div className="flex items-center gap-3 text-[11px] tabular-nums">
          <span className="text-slate-300">
            Посл.: <strong className="text-white">{lastAvg.toFixed(1)}</strong> {unit}
          </span>
          <span className="text-slate-400">
            Пик: <strong style={{ color: peakColor }}>{maxPeak.toFixed(1)}</strong> {unit}
          </span>
        </div>
      </div>

      {series.length === 0 ? (
        <div className="flex h-[132px] items-center justify-center rounded-lg border border-dashed border-white/10 text-xs text-slate-500">
          Недостаточно данных — замеры собираются автоматически каждую минуту
        </div>
      ) : (
        <div className="w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            className="h-[148px] w-full select-none cursor-crosshair"
            role="img"
            aria-label={title}
            onMouseMove={(e) =>
              handlePointerPick(e.clientX, e.currentTarget.getBoundingClientRect())
            }
          >
            <title>{title}</title>
            {yTicks.map((ratio) => {
              const y = PAD_T + PLOT_H * (1 - ratio);
              const val = Math.round(safeMax * ratio);
              return (
                <g key={ratio}>
                  <line
                    x1={PAD_L}
                    y1={y}
                    x2={PAD_L + PLOT_W}
                    y2={y}
                    stroke="rgba(148,163,184,0.14)"
                    strokeWidth="1"
                  />
                  <text
                    x={PAD_L - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9"
                    fill="rgba(148,163,184,0.75)"
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {warnThreshold !== undefined && warnThreshold <= safeMax && (
              <line
                x1={PAD_L}
                y1={yForValue(warnThreshold)}
                x2={PAD_L + PLOT_W}
                y2={yForValue(warnThreshold)}
                stroke="rgba(251,191,36,0.45)"
                strokeWidth="1"
                strokeDasharray="4 3"
              />
            )}
            {critThreshold !== undefined && critThreshold <= safeMax && (
              <line
                x1={PAD_L}
                y1={yForValue(critThreshold)}
                x2={PAD_L + PLOT_W}
                y2={yForValue(critThreshold)}
                stroke="rgba(244,63,94,0.5)"
                strokeWidth="1"
                strokeDasharray="4 3"
              />
            )}

            <path d={avgArea} fill={avgColor} fillOpacity="0.16" />
            <polyline
              fill="none"
              stroke={avgColor}
              strokeWidth="1.8"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={avgPoints}
            />
            {secPoints && secondaryColor && (
              <polyline
                fill="none"
                stroke={secondaryColor}
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={secPoints}
              />
            )}
            <polyline
              fill="none"
              stroke={peakColor}
              strokeWidth="1.4"
              strokeDasharray="3 2"
              strokeLinejoin="round"
              points={peakPoints}
            />

            {series.map((pt, idx) =>
              pt.activeParticipantsMax > 0 ? (
                <circle
                  key={`call-${pt.timestamp}`}
                  cx={getX(idx)}
                  cy={PAD_T + PLOT_H - 2}
                  r={Math.min(3.5, 1.5 + pt.activeParticipantsMax * 0.15)}
                  fill="rgba(167,139,250,0.85)"
                />
              ) : null,
            )}

            {selectedIdx !== null && selectedIdx >= 0 && selectedIdx < series.length && (
              <g>
                <line
                  x1={getX(selectedIdx)}
                  y1={PAD_T}
                  x2={getX(selectedIdx)}
                  y2={PAD_T + PLOT_H}
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="1"
                />
                <circle
                  cx={getX(selectedIdx)}
                  cy={yForValue(peakValues[selectedIdx] ?? 0)}
                  r="3.5"
                  fill={peakColor}
                  stroke="#0f172a"
                  strokeWidth="1.2"
                />
              </g>
            )}

            {labelIndices.map((idx) => {
              const pt = series[idx];
              if (!pt) return null;
              return (
                <text
                  key={`x-${pt.timestamp}`}
                  x={getX(idx)}
                  y={CHART_H - 5}
                  textAnchor={idx === 0 ? "start" : idx === series.length - 1 ? "end" : "middle"}
                  fontSize="9"
                  fill="rgba(148,163,184,0.75)"
                >
                  {formatAxisTime(pt.timestamp, range)}
                </text>
              );
            })}
          </svg>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: avgColor }} />
          Среднее
        </span>
        {secondaryLabel && secondaryColor && (
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: secondaryColor }} />
            {secondaryLabel}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 border-t border-dashed" style={{ borderColor: peakColor }} />
          Пик
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-violet-400/85" />
          Активные созвоны
        </span>
      </div>
    </div>
  );
}

export function AdminSystemCharts({
  series,
  range,
  thresholds,
  storageBreakdown,
  selectedIdx,
  onSelectIdx,
}: AdminSystemChartsProps) {
  const cpuAvg = useMemo(() => series.map((p) => p.cpuAvgPct), [series]);
  const cpuPeak = useMemo(() => series.map((p) => p.cpuMaxPct), [series]);
  const ramAvg = useMemo(() => series.map((p) => p.ramAvgPct), [series]);
  const ramPeak = useMemo(() => series.map((p) => p.ramMaxPct), [series]);
  const diskAvg = useMemo(() => series.map((p) => p.diskAvgPct), [series]);
  const diskPeak = useMemo(() => series.map((p) => p.diskMaxPct), [series]);
  const netRxMbps = useMemo(() => series.map((p) => bytesPerSecToMbps(p.netRxAvgBps)), [series]);
  const netTxMbps = useMemo(() => series.map((p) => bytesPerSecToMbps(p.netTxAvgBps)), [series]);
  const netPeakMbps = useMemo(
    () => series.map((p) => bytesPerSecToMbps(p.netTotalMaxBps)),
    [series],
  );

  const maxNetY = useMemo(() => {
    const rawMax = Math.max(
      10,
      thresholds.netWarnMbps * 1.15,
      ...netPeakMbps,
      ...netRxMbps,
      ...netTxMbps,
    );
    return Math.ceil(rawMax / 10) * 10;
  }, [netPeakMbps, netRxMbps, netTxMbps, thresholds.netWarnMbps]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <MetricChartCard
          testId="admin-stand-chart-cpu"
          title="Загрузка процессора (CPU)"
          subtitle={`Пороги: ${thresholds.cpuWarnPct}% / ${thresholds.cpuCritPct}%`}
          icon={<Cpu className="h-4 w-4 shrink-0 text-sky-400" />}
          unit="%"
          series={series}
          range={range}
          avgValues={cpuAvg}
          peakValues={cpuPeak}
          maxY={100}
          warnThreshold={thresholds.cpuWarnPct}
          critThreshold={thresholds.cpuCritPct}
          avgColor="#38bdf8"
          peakColor="#f97316"
          selectedIdx={selectedIdx}
          onSelectIdx={onSelectIdx}
        />

        <MetricChartCard
          testId="admin-stand-chart-ram"
          title="Оперативная память (RAM)"
          subtitle={`Пороги: ${thresholds.ramWarnPct}% / ${thresholds.ramCritPct}%`}
          icon={<MemoryStick className="h-4 w-4 shrink-0 text-violet-400" />}
          unit="%"
          series={series}
          range={range}
          avgValues={ramAvg}
          peakValues={ramPeak}
          maxY={100}
          warnThreshold={thresholds.ramWarnPct}
          critThreshold={thresholds.ramCritPct}
          avgColor="#a78bfa"
          peakColor="#f43f5e"
          selectedIdx={selectedIdx}
          onSelectIdx={onSelectIdx}
        />

        <MetricChartCard
          testId="admin-stand-chart-network"
          title="Сетевая нагрузка (RX / TX / Пик)"
          subtitle={`Пороги: ${thresholds.netWarnMbps} / ${thresholds.netCritMbps} Мбит/с`}
          icon={<Network className="h-4 w-4 shrink-0 text-emerald-400" />}
          unit="Мбит/с"
          series={series}
          range={range}
          avgValues={netTxMbps}
          secondaryValues={netRxMbps}
          secondaryLabel="Входящий (RX)"
          peakValues={netPeakMbps}
          maxY={maxNetY}
          warnThreshold={thresholds.netWarnMbps}
          critThreshold={thresholds.netCritMbps}
          avgColor="#34d399"
          secondaryColor="#38bdf8"
          peakColor="#fbbf24"
          selectedIdx={selectedIdx}
          onSelectIdx={onSelectIdx}
        />

        <MetricChartCard
          testId="admin-stand-chart-disk"
          title="Заполнение диска"
          subtitle={`Пороги: ${thresholds.diskWarnPct}% / ${thresholds.diskCritPct}%`}
          icon={<HardDrive className="h-4 w-4 shrink-0 text-amber-400" />}
          unit="%"
          series={series}
          range={range}
          avgValues={diskAvg}
          peakValues={diskPeak}
          maxY={100}
          warnThreshold={thresholds.diskWarnPct}
          critThreshold={thresholds.diskCritPct}
          avgColor="#fbbf24"
          peakColor="#fb7185"
          selectedIdx={selectedIdx}
          onSelectIdx={onSelectIdx}
        />
      </div>

      <AdminSystemPointInspector
        series={series}
        selectedIdx={selectedIdx}
        onSelectIdx={onSelectIdx}
        storageBreakdown={storageBreakdown}
      />
    </div>
  );
}
