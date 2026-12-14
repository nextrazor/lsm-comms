import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { AiAgentUsageStatsDTO, AiUsageRange } from "../../types";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  ErrorBanner,
  SectionHeader,
} from "../../ui";

const RANGES: ReadonlyArray<{ id: AiUsageRange; label: string }> = [
  { id: "24h", label: "24ч" },
  { id: "7d", label: "7д" },
  { id: "30d", label: "30д" },
  { id: "all", label: "Всё" },
];
const fmtUsd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;
const fmtNum = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${(n / 1000).toFixed(1)}K`
      : String(Math.round(n));

export function AdminAiUsageSection({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [range, setRange] = useState<AiUsageRange>("7d");
  const [stats, setStats] = useState<AiAgentUsageStatsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.getAdminAiUsageStats(serverUrl, token, range);
      setStats(res.stats);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить статистику ИИ");
    } finally {
      setLoading(false);
    }
  }, [range, serverUrl, token]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleClear = () => {
    Alert.alert("Очистить статистику ИИ?", "Вся история расходов и запросов будет удалена.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Очистить",
        style: "destructive",
        onPress: () => {
          setClearing(true);
          void mobileApi
            .clearAdminAiUsageStats(serverUrl, token)
            .then(() => loadStats())
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : "Ошибка очистки"),
            )
            .finally(() => setClearing(false));
        },
      },
    ]);
  };

  const maxDayCost = Math.max(0.0001, ...(stats?.byDay.map((d) => d.costUsd) ?? [0]));
  const maxOpReq = Math.max(1, ...(stats?.byOperation.map((o) => o.requests) ?? [1]));

  return (
    <View style={s.root}>
      <View style={s.rowBetween}>
        <ChipGroup options={RANGES} value={range} onChange={setRange} />
        <Btn label="Сброс" size="sm" variant="danger" loading={clearing} onPress={handleClear} />
      </View>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {loading && !stats ? (
        <Card>
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        </Card>
      ) : stats ? (
        <>
          <Card>
            <SectionHeader title="Сводка за период" />
            <View style={s.kpiGrid}>
              <View style={s.kpiBox}>
                <Text style={s.kpiVal}>{fmtUsd(stats.totals.totalCostUsd)}</Text>
                <Text style={s.muted}>
                  LLM {fmtUsd(stats.totals.llmCostUsd)} · STT {fmtUsd(stats.totals.sttCostUsd)} ·
                  TTS {fmtUsd(stats.totals.ttsCostUsd)}
                </Text>
              </View>
              <View style={s.kpiBox}>
                <Text style={s.kpiVal}>{stats.totals.totalRequests} запр.</Text>
                <Text style={s.muted}>
                  Ошибок: {stats.totals.errorRequests} · Ср.:{" "}
                  {Math.round(stats.totals.avgLatencyMs)} мс
                </Text>
              </View>
              <View style={s.kpiBox}>
                <Text style={s.kpiVal}>{fmtNum(stats.totals.totalTokens)} ток.</Text>
                <Text style={s.muted}>
                  Вх: {fmtNum(stats.totals.inputTokens)} · Исх: {fmtNum(stats.totals.outputTokens)}{" "}
                  · Кэш: {fmtNum(stats.totals.cachedTokens)}
                </Text>
              </View>
              <View style={s.kpiBox}>
                <Text style={s.kpiVal}>{Math.round(stats.totals.totalAudioSec)}с аудио</Text>
                <Text style={s.muted}>TTS: {fmtNum(stats.totals.totalTtsChars)} симв.</Text>
              </View>
            </View>
          </Card>

          {stats.byDay.length > 0 ? (
            <Card>
              <SectionHeader title="По дням" />
              {stats.byDay.slice(-10).map((d) => (
                <View key={d.date} style={s.barRow}>
                  <Text style={s.dayLabel}>{d.date.slice(5)}</Text>
                  <View style={s.track}>
                    <View
                      style={[
                        s.fill,
                        { width: `${Math.max(4, Math.min(100, (d.costUsd / maxDayCost) * 100))}%` },
                      ]}
                    />
                  </View>
                  <Text style={s.barMeta}>
                    {d.requests} · {fmtUsd(d.costUsd)}
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}

          {stats.byOperation.length > 0 ? (
            <Card>
              <SectionHeader title="По операциям" />
              {stats.byOperation.map((op) => (
                <View key={op.operation} style={s.barRow}>
                  <Text style={s.opLabel} numberOfLines={1}>
                    {op.operation}
                  </Text>
                  <View style={s.track}>
                    <View
                      style={[
                        s.fill,
                        {
                          width: `${Math.max(4, Math.min(100, (op.requests / maxOpReq) * 100))}%`,
                          backgroundColor: colors.violetText,
                        },
                      ]}
                    />
                  </View>
                  <Text style={s.barMeta}>
                    {op.requests} ({fmtUsd(op.costUsd)})
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}

          {stats.byModel.length > 0 ? (
            <Card>
              <SectionHeader title="Модели и провайдеры" />
              {stats.byModel.map((m) => (
                <View key={`${m.serviceType}-${m.provider}-${m.model}`} style={s.listItem}>
                  <View style={s.rowBetween}>
                    <Text style={s.itemTitle} numberOfLines={1}>
                      {m.model}
                    </Text>
                    <Badge label={m.serviceType.toUpperCase()} tone="accent" />
                  </View>
                  <Text style={s.muted}>
                    {m.provider} · {m.requests} запр. (ош: {m.errorRequests}) ·{" "}
                    {fmtNum(m.totalTokens)} ток. · {fmtUsd(m.costUsd)} ·{" "}
                    {Math.round(m.avgLatencyMs)}мс
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}

          {stats.topMeetings.length > 0 ? (
            <Card>
              <SectionHeader title="Топ встреч" />
              {stats.topMeetings.slice(0, 6).map((mtg) => (
                <View key={mtg.callSessionId} style={s.listItem}>
                  <View style={s.rowBetween}>
                    <Text style={s.itemTitle} numberOfLines={1}>
                      {mtg.title || mtg.callSessionId}
                    </Text>
                    <Text style={s.barMeta}>{fmtUsd(mtg.costUsd)}</Text>
                  </View>
                  <Text style={s.muted}>
                    {mtg.requests} запр. · {fmtNum(mtg.totalTokens)} ток. ·{" "}
                    {formatShortDateTime(mtg.lastAt)}
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}

          {stats.recent.length > 0 ? (
            <Card>
              <SectionHeader title="Последние вызовы" />
              {stats.recent.slice(0, 20).map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => setExpandedId((cur) => (cur === item.id ? null : item.id))}
                  style={s.listItem}
                >
                  <View style={s.rowBetween}>
                    <Text style={s.itemTitle} numberOfLines={1}>
                      {item.operation} · {item.model}
                    </Text>
                    <Badge label={item.status} tone={item.status === "ok" ? "success" : "danger"} />
                  </View>
                  <Text style={s.muted}>
                    {item.provider} · {item.latencyMs}мс · {fmtUsd(item.costUsd)} ·{" "}
                    {formatShortDateTime(item.createdAt)}
                  </Text>
                  {expandedId === item.id ? (
                    <Text style={s.detailBox}>
                      Токены: {item.inputTokens}/{item.outputTokens} (всего {item.totalTokens}) ·
                      Аудио: {Math.round(item.audioDurationMs / 1000)}с · TTS:{" "}
                      {item.charactersCount} симв. · Источник цены: {item.costSource}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  center: { paddingVertical: 20, alignItems: "center" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  kpiGrid: { gap: 8 },
  kpiBox: { backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: 9, gap: 2 },
  kpiVal: { color: colors.text, fontSize: 15, fontWeight: "700" },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dayLabel: { width: 44, fontSize: 11, color: colors.textMuted },
  opLabel: { width: 92, fontSize: 11, color: colors.text },
  track: {
    flex: 1,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.inputBg,
    overflow: "hidden",
  },
  fill: { height: 7, borderRadius: 4, backgroundColor: colors.primary },
  barMeta: { fontSize: 11, fontWeight: "600", color: colors.textMuted },
  listItem: { paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.surfaceBorder, gap: 2 },
  itemTitle: { flex: 1, color: colors.text, fontSize: 12.5, fontWeight: "700" },
  detailBox: {
    fontSize: 11,
    color: colors.textMuted,
    backgroundColor: colors.inputBg,
    padding: 6,
    borderRadius: 6,
    marginTop: 4,
  },
}));
