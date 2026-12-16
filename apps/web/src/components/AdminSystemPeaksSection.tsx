import {
  formatNetworkRate,
  formatPeakMetricValue,
  SYSTEM_PEAK_CAUSE_LABELS,
  SYSTEM_PEAK_METRIC_LABELS,
  type SystemLoadPeakDTO,
  type SystemPeakMetric,
  type SystemPeakRecordsDTO,
  type SystemTopCallLoadDTO,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronUp,
  Cpu,
  Flame,
  HardDrive,
  Info,
  MemoryStick,
  Network,
  Radio,
  Users,
  Video,
} from "lucide-react";
import { useState } from "react";
import { ADMIN_CLS, formatDateTime } from "./adminPanelUtils";

interface AdminSystemPeaksSectionProps {
  records: SystemPeakRecordsDTO;
  allTimeRecords: SystemPeakRecordsDTO;
  peaks: SystemLoadPeakDTO[];
  topCalls: SystemTopCallLoadDTO[];
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${sec} сек`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} мин`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} ч ${remMins} м` : `${hours} ч`;
}

const METRIC_BADGE_CLS: Record<SystemPeakMetric, string> = {
  cpu: "border-sky-400/30 bg-sky-500/15 text-sky-200",
  ram: "border-violet-400/30 bg-violet-500/15 text-violet-200",
  network: "border-emerald-400/30 bg-emerald-500/15 text-emerald-200",
  disk: "border-amber-400/30 bg-amber-500/15 text-amber-200",
};

const BOTTLENECK_BADGE: Record<SystemPeakMetric | "balanced", { label: string; cls: string }> = {
  network: { label: "Сеть", cls: "bg-emerald-500/20 text-emerald-200" },
  cpu: { label: "CPU", cls: "bg-sky-500/20 text-sky-200" },
  ram: { label: "RAM", cls: "bg-violet-500/20 text-violet-200" },
  disk: { label: "Диск", cls: "bg-amber-500/20 text-amber-200" },
  balanced: { label: "Штатно", cls: "bg-white/10 text-slate-300" },
};

export function AdminSystemPeaksSection({
  records,
  allTimeRecords,
  peaks,
  topCalls,
}: AdminSystemPeaksSectionProps) {
  const [recordScope, setRecordScope] = useState<"range" | "allTime">("allTime");
  const [metricFilter, setMetricFilter] = useState<"all" | SystemPeakMetric>("all");
  const [expandedPeakId, setExpandedPeakId] = useState<string | null>(null);

  const activeRecords = recordScope === "allTime" ? allTimeRecords : records;
  const filteredPeaks =
    metricFilter === "all" ? peaks : peaks.filter((p) => p.metric === metricFilter);

  const recordCards = [
    {
      key: "cpu",
      label: "Пик CPU",
      icon: <Cpu className="h-3.5 w-3.5 text-sky-400" />,
      entry: activeRecords.cpu,
      formattedVal: activeRecords.cpu ? `${activeRecords.cpu.value.toFixed(1)}%` : "—",
    },
    {
      key: "ram",
      label: "Пик RAM",
      icon: <MemoryStick className="h-3.5 w-3.5 text-violet-400" />,
      entry: activeRecords.ram,
      formattedVal: activeRecords.ram ? `${activeRecords.ram.value.toFixed(1)}%` : "—",
    },
    {
      key: "network",
      label: "Пик сети",
      icon: <Network className="h-3.5 w-3.5 text-emerald-400" />,
      entry: activeRecords.network,
      formattedVal: activeRecords.network
        ? formatNetworkRate(activeRecords.network.netTotalBps)
        : "—",
    },
    {
      key: "disk",
      label: "Пик диска",
      icon: <HardDrive className="h-3.5 w-3.5 text-amber-400" />,
      entry: activeRecords.disk,
      formattedVal: activeRecords.disk ? `${activeRecords.disk.value.toFixed(1)}%` : "—",
    },
    {
      key: "participants",
      label: "Макс. в ВКС",
      icon: <Users className="h-3.5 w-3.5 text-rose-400" />,
      entry: activeRecords.participants,
      formattedVal: activeRecords.participants ? `${activeRecords.participants.value} уч.` : "—",
    },
  ];

  return (
    <div className="space-y-4">
      {/* Absolute Peak Records */}
      <section data-testid="admin-stand-records" className={`${ADMIN_CLS.card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-amber-400" />
            <h4 className="text-xs font-semibold text-white">
              Зафиксированные максимумы нагрузки с контекстом
            </h4>
          </div>
          <div className="inline-flex rounded-lg border border-white/10 bg-slate-900/70 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setRecordScope("allTime")}
              className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${recordScope === "allTime" ? "bg-violet-500/25 text-violet-100" : "text-slate-400 hover:text-slate-200"}`}
            >
              За всё время
            </button>
            <button
              type="button"
              onClick={() => setRecordScope("range")}
              className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${recordScope === "range" ? "bg-violet-500/25 text-violet-100" : "text-slate-400 hover:text-slate-200"}`}
            >
              За период
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {recordCards.map((c) => (
            <div
              key={c.key}
              className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{c.label}</span>
                {c.icon}
              </div>
              <div className="text-lg font-semibold text-white tabular-nums">{c.formattedVal}</div>
              {c.entry ? (
                <>
                  <div className="text-[10px] text-slate-400">{formatDateTime(c.entry.at)}</div>
                  <div className="text-[11px] leading-snug text-slate-300">{c.entry.summary}</div>
                </>
              ) : (
                <div className="text-[11px] text-slate-500">Нет замеров</div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Recorded Peak Incidents with Root-Cause Attribution */}
      <section data-testid="admin-stand-peaks-log" className={`${ADMIN_CLS.card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-400" />
            <h4 className="text-xs font-semibold text-white">
              Журнал зафиксированных пиков и причин ({filteredPeaks.length})
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", "Все"],
                ["cpu", "CPU"],
                ["ram", "RAM"],
                ["network", "Сеть"],
                ["disk", "Диск"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMetricFilter(id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${metricFilter === id ? "bg-violet-500/25 text-violet-100 border border-violet-400/30" : "border border-white/10 text-slate-400 hover:text-slate-200"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredPeaks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-xs text-slate-400">
            За выбранный период критических или предупреждающих пиков нагрузки не зафиксировано —
            стенд работал в штатных пределах. Все будущие перегрузки CPU, RAM, диска или сети будут
            автоматически сохранены здесь с привязкой к созвонам и причинам.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredPeaks.map((peak) => {
              const expanded = expandedPeakId === peak.id;
              const isCrit = peak.severity === "critical";
              return (
                <div
                  key={peak.id}
                  data-testid={`admin-stand-peak-${peak.id}`}
                  className={`rounded-xl border p-3 transition ${
                    isCrit
                      ? "border-rose-500/35 bg-rose-500/[0.05]"
                      : "border-amber-500/25 bg-amber-500/[0.03]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedPeakId(expanded ? null : peak.id)}
                    className="flex w-full items-start justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${isCrit ? "bg-rose-500/25 text-rose-200" : "bg-amber-500/25 text-amber-200"}`}
                        >
                          {isCrit ? "Критично" : "Пик"}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${METRIC_BADGE_CLS[peak.metric]}`}
                        >
                          {SYSTEM_PEAK_METRIC_LABELS[peak.metric]}:{" "}
                          {formatPeakMetricValue(peak.metric, peak.peakValue)}
                        </span>
                        <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-slate-300">
                          {SYSTEM_PEAK_CAUSE_LABELS[peak.causeCategory]}
                        </span>
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {formatDateTime(peak.peakAt)} · длит. {formatDuration(peak.durationSec)}
                        </span>
                      </div>
                      <p className="text-xs font-medium text-white">{peak.summary}</p>
                    </div>
                    <span className="mt-1 shrink-0 text-slate-400">
                      {expanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </span>
                  </button>

                  {expanded && (
                    <div className="mt-3 space-y-2.5 border-t border-white/[0.08] pt-3 text-xs">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px] tabular-nums">
                        <div className="rounded-lg bg-slate-900/60 px-2.5 py-1.5">
                          <span className="text-slate-400">CPU в пике: </span>
                          <strong className="text-white">{peak.cpuPctAtPeak}%</strong>
                        </div>
                        <div className="rounded-lg bg-slate-900/60 px-2.5 py-1.5">
                          <span className="text-slate-400">RAM в пике: </span>
                          <strong className="text-white">{peak.ramPctAtPeak}%</strong>
                        </div>
                        <div className="rounded-lg bg-slate-900/60 px-2.5 py-1.5">
                          <span className="text-slate-400">Сеть в пике: </span>
                          <strong className="text-emerald-300">
                            {formatNetworkRate(peak.netTotalBpsAtPeak)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-slate-900/60 px-2.5 py-1.5">
                          <span className="text-slate-400">Диск / Онлайн: </span>
                          <strong className="text-white">
                            {peak.diskPctAtPeak}% / {peak.onlineUsersCount}
                          </strong>
                        </div>
                      </div>

                      {peak.details.rooms.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-medium text-slate-300">
                            Активные созвоны в момент пика:
                          </div>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {peak.details.rooms.map((r) => (
                              <div
                                key={`${peak.id}-${r.roomName}`}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-slate-900/50 px-2.5 py-1.5 text-[11px]"
                              >
                                <span className="font-medium text-slate-100 truncate">
                                  {r.title}
                                </span>
                                <div className="flex items-center gap-1.5 text-[10px] text-slate-300">
                                  <span>{r.participants} уч.</span>
                                  {r.videoTracks > 0 && (
                                    <span className="text-sky-300">{r.videoTracks} кам.</span>
                                  )}
                                  {r.screenShares > 0 && (
                                    <span className="text-amber-300">{r.screenShares} экр.</span>
                                  )}
                                  {r.recording && (
                                    <span className="inline-flex items-center gap-0.5 text-rose-300">
                                      <Radio className="h-3 w-3" /> Запись
                                    </span>
                                  )}
                                  {r.aiSessions > 0 && (
                                    <span className="inline-flex items-center gap-0.5 text-emerald-300">
                                      <Bot className="h-3 w-3" /> ИИ
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {peak.details.factors.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {peak.details.factors.map((f) => (
                            <span
                              key={f}
                              className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-slate-300"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      )}

                      {peak.details.recommendations.length > 0 && (
                        <div className="flex items-start gap-2 rounded-lg border border-sky-500/20 bg-sky-500/[0.06] px-2.5 py-2 text-[11px] text-sky-100">
                          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
                          <div className="space-y-0.5">
                            {peak.details.recommendations.map((rec) => (
                              <p key={rec}>{rec}</p>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Top Resource-Heavy Calls Table */}
      <section data-testid="admin-stand-top-calls" className={`${ADMIN_CLS.card} p-4 space-y-3`}>
        <div className="flex items-center gap-2">
          <Video className="h-4 w-4 text-violet-400" />
          <h4 className="text-xs font-semibold text-white">
            Топ ресурсоёмких созвонов и встреч ({topCalls.length})
          </h4>
        </div>

        {topCalls.length === 0 ? (
          <p className="text-xs text-slate-400">
            За выбранный период активных ВКС-созвонов в истории телеметрии ещё не зафиксировано.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className={ADMIN_CLS.th}>
                <tr>
                  <th className="px-2.5 py-2">Созвон / Встреча</th>
                  <th className="px-2.5 py-2 text-right">Макс. уч.</th>
                  <th className="px-2.5 py-2 text-right">Кам / Экр</th>
                  <th className="px-2.5 py-2 text-right">Пик CPU</th>
                  <th className="px-2.5 py-2 text-right">Пик сети</th>
                  <th className="px-2.5 py-2 text-right">Пик RAM</th>
                  <th className="px-2.5 py-2">Профиль нагрузки</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {topCalls.map((call) => {
                  const badge = BOTTLENECK_BADGE[call.primaryBottleneck];
                  return (
                    <tr
                      key={`${call.callSessionId ?? call.roomName}`}
                      className="hover:bg-white/[0.02]"
                    >
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-white truncate max-w-[240px]">
                          {call.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                          <span>{formatDateTime(call.firstSeenAt)}</span>
                          {call.hadRecording && (
                            <span className="rounded bg-rose-500/20 px-1 text-rose-200">
                              Запись
                            </span>
                          )}
                          {call.hadAiAgent && (
                            <span className="rounded bg-emerald-500/20 px-1 text-emerald-200">
                              Плюшкин
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums text-slate-200">
                        {call.maxParticipants}
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums text-slate-300">
                        {call.maxVideoTracks} / {call.maxScreenShares}
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums font-medium text-sky-200">
                        {call.peakCpuPct}%
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums font-medium text-emerald-200">
                        {formatNetworkRate(call.peakNetBps)}
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums text-violet-200">
                        {call.peakRamPct}%
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span
                            className="text-[11px] text-slate-300 truncate max-w-[260px]"
                            title={call.diagnosis}
                          >
                            {call.diagnosis}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
