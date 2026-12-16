import {
  formatNetworkRate,
  formatSystemBytes,
  formatSystemUptime,
  type SystemAnalyticsDTO,
  type SystemMetricsRange,
  type SystemTelemetrySource,
} from "@lsm/shared/client";
import {
  Activity,
  Bot,
  Cpu,
  HardDrive,
  Loader2,
  MemoryStick,
  Network,
  Play,
  Radio,
  RefreshCw,
  Server,
  Trash2,
  Users,
  Video,
  Wifi,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { AdminSystemCharts } from "./AdminSystemCharts";
import { AdminSystemPeaksSection } from "./AdminSystemPeaksSection";
import { ADMIN_CLS, formatDateTime } from "./adminPanelUtils";

interface AdminSystemLoadTabProps {
  token: string;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

const RANGE_OPTIONS: Array<{ value: SystemMetricsRange; label: string }> = [
  { value: "1h", label: "1 час" },
  { value: "24h", label: "24 часа" },
  { value: "7d", label: "7 дней" },
  { value: "30d", label: "30 дней" },
  { value: "90d", label: "90 дней" },
  { value: "all", label: "Всё время" },
];

const SOURCE_LABELS: Record<SystemTelemetrySource, string> = {
  host_proc: "Хост (/proc)",
  host_sys: "Хост (/sys)",
  container_proc: "Контейнер",
  os_fallback: "ОС локально",
};

function barColorClass(pct: number, warn: number, crit: number, base: string): string {
  if (pct >= crit) return "bg-rose-500";
  if (pct >= warn) return "bg-amber-400";
  return base;
}

export function AdminSystemLoadTab({ token, onNotice, onError }: AdminSystemLoadTabProps) {
  const [range, setRange] = useState<SystemMetricsRange>("24h");
  const [analytics, setAnalytics] = useState<SystemAnalyticsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [sampling, setSampling] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const mountedRef = useRef(true);

  const loadAnalytics = useCallback(
    async (targetRange: SystemMetricsRange, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await api.getAdminSystemAnalytics(token, targetRange);
        if (mountedRef.current) {
          setAnalytics(res.analytics);
        }
      } catch (err) {
        if (mountedRef.current) {
          onError(err instanceof Error ? err.message : "Не удалось загрузить аналитику стенда");
        }
      } finally {
        if (mountedRef.current && !silent) setLoading(false);
      }
    },
    [onError, token],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSelectedIdx(null);
    void loadAnalytics(range);
  }, [loadAnalytics, range]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void loadAnalytics(range, true);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadAnalytics, range]);

  const handleSampleNow = async () => {
    setSampling(true);
    try {
      await api.sampleAdminSystemMetricsNow(token);
      onNotice("Свежий замер стенда записан в историю");
      await loadAnalytics(range, true);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось снять замер стенда");
    } finally {
      setSampling(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      const res = await api.clearAdminSystemMetrics(token);
      setConfirmClear(false);
      onNotice(
        `История очищена (замеров: ${res.deletedSamples}, часов: ${res.deletedHourly}, пиков: ${res.deletedPeaks})`,
      );
      await loadAnalytics(range);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось очистить историю стенда");
    } finally {
      setClearing(false);
    }
  };

  if (loading && !analytics) {
    return (
      <div className="flex items-center justify-center py-12 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Загрузка аналитики ресурсов стенда...
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className={`${ADMIN_CLS.card} p-6 text-center text-xs text-slate-400`}>
        Не удалось получить данные о загрузке стенда.
      </div>
    );
  }

  const { host, current, thresholds } = analytics;
  const swapPct =
    current.swapTotalBytes > 0
      ? Math.round((current.swapUsedBytes / current.swapTotalBytes) * 100)
      : 0;
  const netUtilPct =
    host.netLinkSpeedMbps && host.netLinkSpeedMbps > 0
      ? Math.min(
          100,
          Math.round(
            ((current.netTotalBytesPerSec * 8) / (host.netLinkSpeedMbps * 1_000_000)) * 100,
          ),
        )
      : Math.min(
          100,
          Math.round(
            ((current.netTotalBytesPerSec * 8) / (thresholds.netCritMbps * 1_000_000)) * 100,
          ),
        );

  return (
    <div data-testid="admin-stand-tab" className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-xl border border-white/10 bg-slate-900/80 p-0.5">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                data-testid={`admin-stand-range-${opt.value}`}
                onClick={() => setRange(opt.value)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  range === opt.value
                    ? "bg-violet-500/25 text-violet-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {analytics.firstSampleAt && (
            <span className="text-[11px] text-slate-400">
              Сбор с {formatDateTime(analytics.firstSampleAt)} · замеров за период:{" "}
              <strong className="text-slate-200">{analytics.totalSamplesInRange}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition cursor-pointer ${
              autoRefresh
                ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                : "border-white/10 bg-white/5 text-slate-400 hover:text-slate-200"
            }`}
            title="Автообновление каждые 15 секунд"
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Авто 15с</span>
          </button>
          <button
            type="button"
            data-testid="admin-stand-sample-now"
            disabled={sampling}
            onClick={() => void handleSampleNow()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2.5 text-xs text-sky-100 hover:bg-sky-500/25 disabled:opacity-40 cursor-pointer"
          >
            <Play className={`h-3.5 w-3.5 ${sampling ? "animate-pulse" : ""}`} />
            <span>Снять замер</span>
          </button>
          <button
            type="button"
            data-testid="admin-stand-refresh"
            disabled={loading}
            onClick={() => void loadAnalytics(range)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
            title="Обновить аналитику"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          {!confirmClear ? (
            <button
              type="button"
              data-testid="admin-stand-clear-btn"
              disabled={clearing || analytics.totalSamplesInRange === 0}
              onClick={() => setConfirmClear(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-400/25 bg-rose-500/10 px-2.5 text-xs text-rose-200 hover:bg-rose-500/20 disabled:opacity-40 cursor-pointer"
              title="Очистить историю метрик стенда"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : (
            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2 py-1 text-[11px] text-rose-100">
              <span>Сбросить историю?</span>
              <button
                type="button"
                data-testid="admin-stand-clear-confirm"
                disabled={clearing}
                onClick={() => void handleClear()}
                className="rounded bg-rose-600 px-2 py-0.5 font-medium text-white hover:bg-rose-500 cursor-pointer"
              >
                {clearing ? "..." : "Да"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded bg-white/10 px-2 py-0.5 text-slate-200 hover:bg-white/20 cursor-pointer"
              >
                Нет
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Live Host Resources & Available Capacity Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div data-testid="admin-stand-card-cpu" className={`${ADMIN_CLS.card} p-3.5 space-y-1.5`}>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Процессор (CPU)</span>
            <Cpu className="h-4 w-4 text-sky-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-semibold text-white tabular-nums">
              {current.cpuUsagePct.toFixed(1)}%
            </span>
            <span className="text-[11px] text-slate-400 tabular-nums">
              {host.cpuCores} ядер · LA {current.loadAvg1m} / {current.loadAvg5m}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all ${barColorClass(current.cpuUsagePct, thresholds.cpuWarnPct, thresholds.cpuCritPct, "bg-sky-400")}`}
              style={{ width: `${Math.min(100, Math.max(2, current.cpuUsagePct))}%` }}
            />
          </div>
          <div className="text-[10.5px] text-slate-400 truncate" title={host.cpuModel}>
            {host.cpuModel}
          </div>
        </div>

        <div data-testid="admin-stand-card-ram" className={`${ADMIN_CLS.card} p-3.5 space-y-1.5`}>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Оперативная память</span>
            <MemoryStick className="h-4 w-4 text-violet-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-semibold text-white tabular-nums">
              {current.ramUsagePct.toFixed(1)}%
            </span>
            <span className="text-[11px] text-emerald-300 tabular-nums">
              своб. {formatSystemBytes(current.ramAvailableBytes)}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all ${barColorClass(current.ramUsagePct, thresholds.ramWarnPct, thresholds.ramCritPct, "bg-violet-400")}`}
              style={{ width: `${Math.min(100, Math.max(2, current.ramUsagePct))}%` }}
            />
          </div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            {formatSystemBytes(current.ramUsedBytes)} / {formatSystemBytes(current.ramTotalBytes)}
            {current.swapTotalBytes > 0 ? ` · Swap ${swapPct}%` : ""} · API{" "}
            {formatSystemBytes(current.apiRssBytes)}
          </div>
        </div>

        <div data-testid="admin-stand-card-disk" className={`${ADMIN_CLS.card} p-3.5 space-y-1.5`}>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Диск ({host.diskMountPath})</span>
            <HardDrive className="h-4 w-4 text-amber-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-semibold text-white tabular-nums">
              {current.diskUsagePct.toFixed(1)}%
            </span>
            <span className="text-[11px] text-emerald-300 tabular-nums">
              своб. {formatSystemBytes(current.diskAvailableBytes)}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all ${barColorClass(current.diskUsagePct, thresholds.diskWarnPct, thresholds.diskCritPct, "bg-amber-400")}`}
              style={{ width: `${Math.min(100, Math.max(2, current.diskUsagePct))}%` }}
            />
          </div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            {formatSystemBytes(current.diskUsedBytes)} / {formatSystemBytes(current.diskTotalBytes)}{" "}
            · S3 {formatSystemBytes(analytics.storageBreakdown.s3TotalBytes)}
          </div>
        </div>

        <div
          data-testid="admin-stand-card-network"
          className={`${ADMIN_CLS.card} p-3.5 space-y-1.5`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Сеть ({host.netInterfaces.slice(0, 2).join(", ") || "—"})</span>
            <Network className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-semibold text-white tabular-nums">
              {formatNetworkRate(current.netTotalBytesPerSec)}
            </span>
            <span className="text-[10.5px] text-slate-400 tabular-nums">
              {host.netLinkSpeedMbps
                ? `линк ${host.netLinkSpeedMbps} Мбит/с`
                : SOURCE_LABELS[host.telemetrySource.network]}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-emerald-400 transition-all"
              style={{ width: `${Math.max(2, netUtilPct)}%` }}
            />
          </div>
          <div className="text-[10.5px] text-slate-400 tabular-nums">
            ↓ {formatNetworkRate(current.netRxBytesPerSec)} · ↑{" "}
            {formatNetworkRate(current.netTxBytesPerSec)}
          </div>
        </div>
      </div>

      {/* Host Passport & Live Workload Strip */}
      <div className={`${ADMIN_CLS.card} p-3.5 space-y-2.5`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-200">
            <Server className="h-4 w-4 text-violet-400" />
            <span className="font-semibold text-white">{host.hostname}</span>
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-slate-300">
              {host.platform}/{host.arch} ({host.osRelease})
            </span>
            <span className="text-[11px] text-slate-400">
              Uptime хоста:{" "}
              <strong className="text-slate-200">{formatSystemUptime(host.hostUptimeSec)}</strong> ·
              API:{" "}
              <strong className="text-slate-200">{formatSystemUptime(host.apiUptimeSec)}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${current.livekitReachable ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/20 text-rose-200"}`}
            >
              <Wifi className="h-3 w-3" />
              LiveKit {current.livekitReachable ? "онлайн" : "недоступен"}
            </span>
            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-slate-300">
              Сеть: {SOURCE_LABELS[host.telemetrySource.network]}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300 tabular-nums">
          <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1">
            <Users className="h-3.5 w-3.5 text-sky-300" />
            Онлайн: <strong className="text-white">{current.onlineUsers}</strong> (
            {current.activeSockets} сок.)
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1">
            <Video className="h-3.5 w-3.5 text-violet-300" />
            Активные ВКС: <strong className="text-white">{current.activeRooms}</strong> (
            {current.activeParticipants} уч., {current.activeVideoTracks} кам.,{" "}
            {current.activeScreenShares} экр.)
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1">
            <Radio className="h-3.5 w-3.5 text-rose-300" />
            Записи Egress: <strong className="text-white">{current.activeRecordings}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1">
            <Bot className="h-3.5 w-3.5 text-emerald-300" />
            ИИ-сессии: <strong className="text-white">{current.activeAiSessions}</strong>
          </span>
        </div>

        {current.rooms.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.06]">
            <span className="text-[11px] text-slate-400">Идут прямо сейчас:</span>
            {current.rooms.map((r) => (
              <span
                key={r.roomName}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/25 bg-violet-500/10 px-2 py-0.5 text-[11px] text-violet-100"
              >
                <span className="font-medium">{r.title}</span>
                <span className="text-slate-300">{r.participants} уч.</span>
                {r.videoTracks > 0 && <span className="text-sky-300">{r.videoTracks} кам.</span>}
                {r.screenShares > 0 && (
                  <span className="text-amber-300">{r.screenShares} экр.</span>
                )}
                {r.recording && <span className="text-rose-300">REC</span>}
              </span>
            ))}
          </div>
        )}
      </div>

      <AdminSystemCharts
        series={analytics.series}
        range={range}
        thresholds={analytics.thresholds}
        storageBreakdown={analytics.storageBreakdown}
        selectedIdx={selectedIdx}
        onSelectIdx={setSelectedIdx}
      />

      <AdminSystemPeaksSection
        records={analytics.records}
        allTimeRecords={analytics.allTimeRecords}
        peaks={analytics.peaks}
        topCalls={analytics.topCalls}
      />
    </div>
  );
}
