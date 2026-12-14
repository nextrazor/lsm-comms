import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { ClientReleaseDTO } from "../../types";
import {
  Badge,
  Btn,
  Card,
  copyText,
  createThemedStyles,
  ErrorBanner,
  SectionHeader,
} from "../../ui";

const fmtMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;

export function AdminReleasesTab({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [releases, setReleases] = useState<ClientReleaseDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.listAdminReleases(serverUrl, token);
      setReleases(res.releases);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить релизы");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = useMemo(() => {
    const platforms = new Set(releases.map((r) => r.platform));
    return {
      total: releases.length,
      active: releases.filter((r) => r.isActive).length,
      mandatory: releases.filter((r) => r.mandatory).length,
      platforms: platforms.size,
    };
  }, [releases]);

  const toggleField = async (
    rel: ClientReleaseDTO,
    patch: { isActive?: boolean; mandatory?: boolean },
  ) => {
    setBusyId(rel.id);
    setError(null);
    try {
      const res = await mobileApi.updateAdminRelease(serverUrl, token, rel.id, patch);
      setReleases((prev) => prev.map((r) => (r.id === rel.id ? res.release : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить релиз");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (rel: ClientReleaseDTO) => {
    Alert.alert(
      "Удалить релиз?",
      `${rel.platform} v${rel.version} (${rel.fileName}) будет удалён.`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить",
          style: "destructive",
          onPress: () => {
            setBusyId(rel.id);
            void mobileApi
              .deleteAdminRelease(serverUrl, token, rel.id)
              .then(() => setReleases((prev) => prev.filter((r) => r.id !== rel.id)))
              .catch((err: unknown) =>
                setError(err instanceof Error ? err.message : "Ошибка удаления"),
              )
              .finally(() => setBusyId(null));
          },
        },
      ],
    );
  };

  return (
    <View style={s.root}>
      <View style={s.rowBetween}>
        <SectionHeader title="Релизы клиентов" />
        <Pressable
          onPress={() => {
            void load();
          }}
          hitSlop={8}
        >
          <Ionicons name="refresh" size={18} color={colors.primary} />
        </Pressable>
      </View>

      <Card>
        <View style={s.statsRow}>
          <View style={s.statBox}>
            <Text style={s.statVal}>{summary.total}</Text>
            <Text style={s.muted}>Всего</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statVal}>{summary.active}</Text>
            <Text style={s.muted}>Активных</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statVal}>{summary.mandatory}</Text>
            <Text style={s.muted}>Обяз.</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statVal}>{summary.platforms}</Text>
            <Text style={s.muted}>Платформ</Text>
          </View>
        </View>
      </Card>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {loading && releases.length === 0 ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : releases.length === 0 ? (
        <Card>
          <Text style={s.muted}>Опубликованных клиентских сборок пока нет.</Text>
        </Card>
      ) : (
        releases.map((rel) => (
          <Card key={rel.id}>
            <View style={s.rowBetween}>
              <Text style={s.title}>
                v{rel.version} (build {rel.versionCode})
              </Text>
              <View style={s.badgeRow}>
                <Badge label={rel.platform} tone="accent" />
                <Badge label={rel.channel} tone="neutral" />
              </View>
            </View>
            <Text style={s.muted} numberOfLines={1}>
              {rel.fileName} · {fmtMb(rel.sizeBytes)} · {formatShortDateTime(rel.createdAt)}
            </Text>
            <View style={s.shaRow}>
              <Text style={s.shaTxt} numberOfLines={1} ellipsizeMode="middle">
                SHA-256: {rel.sha256}
              </Text>
              <Pressable
                onPress={() => {
                  void copyText(rel.sha256).then((ok) => {
                    if (!ok) return;
                    setCopiedId(rel.id);
                    setTimeout(() => setCopiedId((c) => (c === rel.id ? null : c)), 1600);
                  });
                }}
              >
                <Ionicons
                  name={copiedId === rel.id ? "checkmark" : "copy-outline"}
                  size={15}
                  color={copiedId === rel.id ? colors.success : colors.primary}
                />
              </Pressable>
            </View>
            {rel.releaseNotes ? (
              <Text style={s.notes} numberOfLines={3}>
                {rel.releaseNotes}
              </Text>
            ) : null}
            <View style={s.btnRow}>
              <Btn
                label={rel.isActive ? "Активен" : "Отключён"}
                size="sm"
                variant={rel.isActive ? "secondary" : "primary"}
                loading={busyId === rel.id}
                onPress={() => {
                  void toggleField(rel, { isActive: !rel.isActive });
                }}
              />
              <Btn
                label={rel.mandatory ? "Обязат." : "Опционал."}
                size="sm"
                variant="secondary"
                disabled={busyId === rel.id}
                onPress={() => {
                  void toggleField(rel, { mandatory: !rel.mandatory });
                }}
              />
              <Btn
                label="Удалить"
                size="sm"
                variant="danger"
                disabled={busyId === rel.id}
                onPress={() => confirmDelete(rel)}
              />
            </View>
          </Card>
        ))
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  center: { paddingVertical: 24, alignItems: "center" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  statsRow: { flexDirection: "row", justifyContent: "space-around" },
  statBox: { alignItems: "center" },
  statVal: { color: colors.text, fontSize: 16, fontWeight: "700" },
  title: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  badgeRow: { flexDirection: "row", gap: 4 },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  shaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    padding: 6,
    borderRadius: 8,
  },
  shaTxt: { flex: 1, fontFamily: "monospace", fontSize: 11, color: colors.textMuted },
  notes: { color: colors.text, fontSize: 12, lineHeight: 17 },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 2 },
}));
