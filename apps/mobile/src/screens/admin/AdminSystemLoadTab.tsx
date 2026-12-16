import {
  formatNetworkRate,
  formatPeakMetricValue,
  formatSystemBytes,
  formatSystemUptime,
  SYSTEM_PEAK_CAUSE_LABELS,
  SYSTEM_PEAK_METRIC_LABELS,
  type SystemAnalyticsDTO,
  type SystemMetricsRange,
  type SystemPeakMetric,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import {
  buildMobileChartBars,
  filterMobilePeaks,
  resolveLoadTone,
} from "../../lib/systemLoadHelpers";
import { formatShortDateTime, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  ErrorBanner,
  SectionHeader,
} from "../../ui";

const RANGES: ReadonlyArray<{ id: SystemMetricsRange; label: string }> = [
  { id: "1h", label: "1ч" },
  { id: "24h", label: "24ч" },
  { id: "7d", label: "7д" },
  { id: "30d", label: "30д" },
  { id: "90d", label: "90д" },
  { id: "all", label: "Всё" },
];

const CHART_METRICS: ReadonlyArray<{ id: SystemPeakMetric; label: string }> = [
  { id: "cpu", label: "CPU" },
  { id: "ram", label: "RAM" },
  { id: "network", label: "Сеть" },
  { id: "disk", label: "Диск" },
];

const PEAK_FILTERS: ReadonlyArray<{ id: "all" | SystemPeakMetric; label: string }> = [
  { id: "all", label: "Все" },
  { id: "cpu", label: "CPU" },
  { id: "ram", label: "RAM" },
  { id: "network", label: "Сеть" },
  { id: "disk", label: "Диск" },
];

export function AdminSystemLoadTab({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [range, setRange] = useState<SystemMetricsRange>("24h");
  const [chartMetric, setChartMetric] = useState<SystemPeakMetric>("cpu");
  const [peakFilter, setPeakFilter] = useState<"all" | SystemPeakMetric>("all");
  const [recordScope, setRecordScope] = useState<"allTime" | "range">("allTime");
  const [analytics, setAnalytics] = useState<SystemAnalyticsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [sampling, setSampling] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [selectedBarTs, setSelectedBarTs] = useState<string | null>(null);
  const [expandedPeakId, setExpandedPeakId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.getAdminSystemAnalytics(serverUrl, token, range);
      setAnalytics(res.analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить аналитику стенда");
    } finally {
      setLoading(false);
    }
  }, [range, serverUrl, token]);

  useEffect(() => {
    setSelectedBarTs(null);
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleSampleNow = () => {
    setSampling(true);
    setError(null);
    void mobileApi
      .sampleAdminSystemMetricsNow(serverUrl, token)
      .then(() => loadAnalytics())
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Ошибка замера"))
      .finally(() => setSampling(false));
  };

  const handleClear = () => {
    Alert.alert("Очистить историю стенда?", "Все замеры и журнал пиков будут удалены.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Очистить",
        style: "destructive",
        onPress: () => {
          setClearing(true);
          void mobileApi
            .clearAdminSystemMetrics(serverUrl, token)
            .then(() => loadAnalytics())
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : "Ошибка очистки"),
            )
            .finally(() => setClearing(false));
        },
      },
    ]);
  };

  const chartBars = useMemo(
    () => (analytics ? buildMobileChartBars(analytics.series, chartMetric, range, 16) : []),
    [analytics, chartMetric, range],
  );

  const selectedBar = useMemo(() => {
    if (chartBars.length === 0) return null;
    if (selectedBarTs) {
      const found = chartBars.find((b) => b.timestamp === selectedBarTs);
      if (found) return found;
    }
    return chartBars[chartBars.length - 1] ?? null;
  }, [chartBars, selectedBarTs]);

  const filteredPeaks = useMemo(
    () => (analytics ? filterMobilePeaks(analytics.peaks, peakFilter) : []),
    [analytics, peakFilter],
  );

  const toneColor = (tone: "ok" | "warn" | "critical") =>
    tone === "critical" ? colors.danger : tone === "warn" ? colors.warning : colors.primary;

  if (loading && !analytics) {
    return (
      <Card>
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </Card>
    );
  }

  if (!analytics) {
    return <ErrorBanner message={error ?? "Нет данных стенда"} onDismiss={() => setError(null)} />;
  }

  const { host, current, thresholds } = analytics;
  const activeRecords = recordScope === "allTime" ? analytics.allTimeRecords : analytics.records;

  return (
    <View style={s.root}>
      <ChipGroup options={RANGES} value={range} onChange={setRange} />
      <View style={s.actionsRow}>
        <Btn label="Снять замер" size="sm" loading={sampling} onPress={handleSampleNow} />
        <Btn
          label="Обновить"
          size="sm"
          variant="secondary"
          loading={loading}
          onPress={() => void loadAnalytics()}
        />
        <Btn label="Сброс" size="sm" variant="danger" loading={clearing} onPress={handleClear} />
      </View>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {/* Host & Live Capacity */}
      <Card>
        <SectionHeader
          title={`Стенд: ${host.hostname}`}
          subtitle={`${host.cpuCores} ядер · ${formatSystemBytes(host.ramTotalBytes)} RAM · Uptime ${formatSystemUptime(host.hostUptimeSec)}`}
        />
        <View style={s.kpiGrid}>
          <View style={s.kpiBox}>
            <Text style={s.kpiTitle}>CPU</Text>
            <Text style={s.kpiVal}>{current.cpuUsagePct.toFixed(1)}%</Text>
            <View style={s.track}>
              <View
                style={[
                  s.fill,
                  {
                    width: `${Math.min(100, Math.max(3, current.cpuUsagePct))}%`,
                    backgroundColor: toneColor(
                      resolveLoadTone(
                        current.cpuUsagePct,
                        thresholds.cpuWarnPct,
                        thresholds.cpuCritPct,
                      ),
                    ),
                  },
                ]}
              />
            </View>
            <Text style={s.muted}>
              LA {current.loadAvg1m} / {current.loadAvg5m}
            </Text>
          </View>

          <View style={s.kpiBox}>
            <Text style={s.kpiTitle}>RAM</Text>
            <Text style={s.kpiVal}>{current.ramUsagePct.toFixed(1)}%</Text>
            <View style={s.track}>
              <View
                style={[
                  s.fill,
                  {
                    width: `${Math.min(100, Math.max(3, current.ramUsagePct))}%`,
                    backgroundColor: toneColor(
                      resolveLoadTone(
                        current.ramUsagePct,
                        thresholds.ramWarnPct,
                        thresholds.ramCritPct,
                      ),
                    ),
                  },
                ]}
              />
            </View>
            <Text style={s.muted}>Своб. {formatSystemBytes(current.ramAvailableBytes)}</Text>
          </View>

          <View style={s.kpiBox}>
            <Text style={s.kpiTitle}>Диск</Text>
            <Text style={s.kpiVal}>{current.diskUsagePct.toFixed(1)}%</Text>
            <View style={s.track}>
              <View
                style={[
                  s.fill,
                  {
                    width: `${Math.min(100, Math.max(3, current.diskUsagePct))}%`,
                    backgroundColor: toneColor(
                      resolveLoadTone(
                        current.diskUsagePct,
                        thresholds.diskWarnPct,
                        thresholds.diskCritPct,
                      ),
                    ),
                  },
                ]}
              />
            </View>
            <Text style={s.muted}>
              Своб. {formatSystemBytes(current.diskAvailableBytes)} · S3{" "}
              {formatSystemBytes(analytics.storageBreakdown.s3TotalBytes)}
            </Text>
          </View>

          <View style={s.kpiBox}>
            <Text style={s.kpiTitle}>Сеть</Text>
            <Text style={s.kpiVal}>{formatNetworkRate(current.netTotalBytesPerSec)}</Text>
            <Text style={s.muted}>↓ {formatNetworkRate(current.netRxBytesPerSec)}</Text>
            <Text style={s.muted}>↑ {formatNetworkRate(current.netTxBytesPerSec)}</Text>
          </View>
        </View>

        <View style={s.liveBadges}>
          <Badge label={`Онлайн: ${current.onlineUsers}`} tone="neutral" />
          <Badge
            label={`ВКС: ${current.activeRooms} (${current.activeParticipants} уч.)`}
            tone="violet"
          />
          <Badge
            label={`Записи: ${current.activeRecordings}`}
            tone={current.activeRecordings > 0 ? "warning" : "neutral"}
          />
          <Badge
            label={`ИИ: ${current.activeAiSessions}`}
            tone={current.activeAiSessions > 0 ? "success" : "neutral"}
          />
        </View>
      </Card>

      {/* Interactive Timeline Card */}
      <Card>
        <SectionHeader
          title="Динамика загрузки"
          subtitle="Нажмите столбец для детализации момента"
        />
        <ChipGroup options={CHART_METRICS} value={chartMetric} onChange={setChartMetric} />
        {chartBars.length === 0 ? (
          <Text style={s.muted}>Замеры собираются автоматически каждую минуту.</Text>
        ) : (
          <>
            <View style={s.chartWrap}>
              {chartBars.map((bar) => {
                const isSelected = selectedBar?.timestamp === bar.timestamp;
                return (
                  <Pressable
                    key={bar.timestamp}
                    style={s.barCol}
                    onPress={() => setSelectedBarTs(bar.timestamp)}
                  >
                    <View style={s.barTrack}>
                      <View
                        style={[
                          s.barFill,
                          {
                            height: `${bar.heightPct}%`,
                            backgroundColor: isSelected
                              ? colors.violetText
                              : bar.hasCalls
                                ? colors.primary
                                : colors.textMuted,
                          },
                        ]}
                      />
                    </View>
                    <Text style={s.barLabel} numberOfLines={1}>
                      {bar.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {selectedBar ? (
              <View style={s.inspectorBox}>
                <Text style={s.inspectorTitle}>
                  {formatShortDateTime(selectedBar.timestamp)} · {selectedBar.valueLabel}
                </Text>
                <Text style={s.muted}>
                  CPU {selectedBar.point.cpuMaxPct}% · RAM {selectedBar.point.ramMaxPct}% · Сеть{" "}
                  {formatNetworkRate(selectedBar.point.netTotalMaxBps)} · ВКС{" "}
                  {selectedBar.point.activeParticipantsMax} уч.
                </Text>
                {selectedBar.point.peakRooms.length > 0 ? (
                  <Text style={s.callLine}>
                    Созвоны:{" "}
                    {selectedBar.point.peakRooms
                      .slice(0, 3)
                      .map((r) => `${r.title} (${r.participants} уч.)`)
                      .join(", ")}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </Card>

      {/* Peak Records */}
      <Card>
        <View style={s.rowBetween}>
          <SectionHeader title="Рекорды нагрузки" />
          <ChipGroup
            options={[
              { id: "allTime" as const, label: "Всё время" },
              { id: "range" as const, label: "Период" },
            ]}
            value={recordScope}
            onChange={setRecordScope}
          />
        </View>
        {(
          [
            ["Пик CPU", activeRecords.cpu, activeRecords.cpu ? `${activeRecords.cpu.value}%` : "—"],
            ["Пик RAM", activeRecords.ram, activeRecords.ram ? `${activeRecords.ram.value}%` : "—"],
            [
              "Пик сети",
              activeRecords.network,
              activeRecords.network ? formatNetworkRate(activeRecords.network.netTotalBps) : "—",
            ],
            [
              "Макс. в ВКС",
              activeRecords.participants,
              activeRecords.participants ? `${activeRecords.participants.value} уч.` : "—",
            ],
          ] as const
        ).map(([title, entry, val]) => (
          <View key={title} style={s.recordRow}>
            <View style={s.rowBetween}>
              <Text style={s.recordTitle}>{title}</Text>
              <Text style={s.recordVal}>{val}</Text>
            </View>
            {entry ? (
              <Text style={s.muted}>
                {entry.at ? `${formatShortDateTime(entry.at)} · ` : ""}
                {entry.summary}
              </Text>
            ) : (
              <Text style={s.muted}>Нет замеров</Text>
            )}
          </View>
        ))}
      </Card>

      {/* Peaks Log */}
      <Card>
        <SectionHeader title={`Зафиксированные пики (${filteredPeaks.length})`} />
        <ChipGroup options={PEAK_FILTERS} value={peakFilter} onChange={setPeakFilter} />
        {filteredPeaks.length === 0 ? (
          <Text style={s.muted}>За выбранный период критических пиков не зафиксировано.</Text>
        ) : (
          filteredPeaks.slice(0, 20).map((peak) => {
            const expanded = expandedPeakId === peak.id;
            return (
              <Pressable
                key={peak.id}
                onPress={() => setExpandedPeakId(expanded ? null : peak.id)}
                style={s.peakItem}
              >
                <View style={s.rowBetween}>
                  <Badge
                    label={`${SYSTEM_PEAK_METRIC_LABELS[peak.metric]}: ${formatPeakMetricValue(peak.metric, peak.peakValue)}`}
                    tone={peak.severity === "critical" ? "danger" : "warning"}
                  />
                  <Text style={s.muted}>{formatShortDateTime(peak.peakAt)}</Text>
                </View>
                <Text style={s.peakSummary}>{peak.summary}</Text>
                <Text style={s.muted}>{SYSTEM_PEAK_CAUSE_LABELS[peak.causeCategory]}</Text>
                {expanded ? (
                  <View style={s.peakExpanded}>
                    <Text style={s.muted}>
                      CPU {peak.cpuPctAtPeak}% · RAM {peak.ramPctAtPeak}% · Сеть{" "}
                      {formatNetworkRate(peak.netTotalBpsAtPeak)} · Диск {peak.diskPctAtPeak}%
                    </Text>
                    {peak.details.rooms.map((r) => (
                      <Text key={`${peak.id}-${r.roomName}`} style={s.callLine}>
                        • {r.title}: {r.participants} уч., {r.videoTracks} кам., {r.screenShares}{" "}
                        экр.
                      </Text>
                    ))}
                    {peak.details.recommendations[0] ? (
                      <Text style={s.recText}>{peak.details.recommendations[0]}</Text>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })
        )}
      </Card>

      {/* Top Resource-Heavy Calls */}
      {analytics.topCalls.length > 0 ? (
        <Card>
          <SectionHeader title={`Топ ресурсоёмких созвонов (${analytics.topCalls.length})`} />
          {analytics.topCalls.slice(0, 10).map((call) => (
            <View key={call.callSessionId ?? call.roomName} style={s.recordRow}>
              <View style={s.rowBetween}>
                <Text style={s.recordTitle} numberOfLines={1}>
                  {call.title}
                </Text>
                <Text style={s.recordVal}>
                  {call.peakCpuPct}% · {formatNetworkRate(call.peakNetBps)}
                </Text>
              </View>
              <Text style={s.muted}>
                {call.maxParticipants} уч. · {call.maxVideoTracks} кам. · {call.diagnosis}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  center: { paddingVertical: 18, alignItems: "center" },
  actionsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpiBox: {
    width: "48%",
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    padding: 9,
    gap: 4,
  },
  kpiTitle: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  kpiVal: { color: colors.text, fontSize: 16, fontWeight: "700" },
  muted: { color: colors.textMuted, fontSize: 11 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceBorder, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  liveBadges: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  chartWrap: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 108,
    gap: 4,
    paddingTop: 6,
  },
  barCol: { flex: 1, alignItems: "center", height: "100%", justifyContent: "flex-end", gap: 3 },
  barTrack: {
    flex: 1,
    width: "100%",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  barFill: { width: "78%", borderTopLeftRadius: 4, borderTopRightRadius: 4, minHeight: 4 },
  barLabel: { color: colors.textMuted, fontSize: 8.5 },
  inspectorBox: {
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    padding: 9,
    gap: 3,
    marginTop: 6,
  },
  inspectorTitle: { color: colors.text, fontSize: 12, fontWeight: "700" },
  callLine: { color: colors.primary, fontSize: 11 },
  recordRow: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    paddingTop: 8,
    gap: 3,
  },
  recordTitle: { color: colors.text, fontSize: 12.5, fontWeight: "600", flex: 1 },
  recordVal: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  peakItem: {
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    borderRadius: 10,
    padding: 9,
    gap: 4,
  },
  peakSummary: { color: colors.text, fontSize: 12, fontWeight: "600" },
  peakExpanded: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    paddingTop: 6,
    gap: 4,
  },
  recText: { color: colors.textMuted, fontSize: 11, fontStyle: "italic" },
}));
