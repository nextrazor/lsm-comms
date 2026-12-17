import type {
  ReleaseFeedPublicDTO,
  ReleaseFeedTriggerMode,
  ReleaseRunDTO,
} from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  Card,
  createThemedStyles,
  ErrorBanner,
  FormField,
  SectionHeader,
} from "../../ui";

const TRIGGER_LABELS: Record<ReleaseFeedTriggerMode, string> = {
  every_update: "Каждое обновление",
  smart: "Умный (релизы/версии сразу)",
  releases_only: "Только релизы/версии",
  daily_digest: "Раз в день",
  manual: "Вручную",
};

export function AdminReleaseChannelsTab({
  serverUrl,
  token,
}: {
  serverUrl: string;
  token: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [feeds, setFeeds] = useState<ReleaseFeedPublicDTO[]>([]);
  const [runs, setRuns] = useState<ReleaseRunDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [githubToken, setGithubToken] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.listAdminReleaseChannels(serverUrl, token);
      setFeeds(res.feeds);
      setRuns(res.runs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить автоканалы");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleBootstrap = async () => {
    setBootstrapping(true);
    setError(null);
    try {
      const res = await mobileApi.bootstrapAdminReleaseChannels(serverUrl, token, {
        githubToken: githubToken.trim() || null,
        autoSubscribeEmployees: true,
      });
      setGithubToken("");
      setNotice(
        `Создано каналов: ${res.createdChannels}, лент: ${res.createdFeeds}, подписок: ${res.subscribedMembers}`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка инициализации");
    } finally {
      setBootstrapping(false);
    }
  };

  const handleRun = async (feed: ReleaseFeedPublicDTO, dryRun: boolean) => {
    setBusyId(feed.id);
    setError(null);
    try {
      const res = await mobileApi.runAdminReleaseChannel(serverUrl, token, feed.id, {
        dryRun,
        force: true,
        includeScreenshots: true,
      });
      if (dryRun) {
        Alert.alert(
          `Предпросмотр: ${feed.name}`,
          (res.previewMarkdown || res.summary).slice(0, 1400),
        );
      } else if (res.ok) {
        setNotice(`Опубликовано в «${feed.conversationTitle ?? feed.name}»`);
      } else {
        setError(res.error || res.summary);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка выполнения автоканала");
    } finally {
      setBusyId(null);
    }
  };

  const handleSync = async (feed: ReleaseFeedPublicDTO) => {
    setBusyId(feed.id);
    setError(null);
    try {
      const res = await mobileApi.syncAdminReleaseChannelMembers(serverUrl, token, feed.id);
      setNotice(`Подписано сотрудников в «${feed.name}»: ${res.subscribedCount}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка синхронизации");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={s.wrap}>
      {notice ? <Text style={s.okTxt}>{notice}</Text> : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <Card>
        <SectionHeader
          title="Автоканалы Плюшкина"
          subtitle="Comms, LSM.AI и LSM AI Reviewer · чейнджлоги и скриншоты"
        />
        <FormField
          label="GitHub Fine-grained PAT (read-only Contents)"
          value={githubToken}
          onChangeText={setGithubToken}
          placeholder="github_pat_... (для приватных репо)"
          secureTextEntry
        />
        <View style={s.row}>
          <Btn
            label={bootstrapping ? "Настройка..." : "Создать 3 автоканала"}
            onPress={() => void handleBootstrap()}
            disabled={bootstrapping}
          />
          <Btn label="Обновить" variant="ghost" onPress={() => void loadAll()} disabled={loading} />
        </View>
      </Card>

      {loading && feeds.length === 0 ? (
        <Card>
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        </Card>
      ) : (
        feeds.map((feed) => {
          const busy = busyId === feed.id;
          return (
            <Card key={feed.id}>
              <View style={s.headRow}>
                <Text style={s.title}>{feed.name}</Text>
                <Badge
                  label={feed.enabled ? "Активен" : "Пауза"}
                  tone={feed.enabled ? "success" : "neutral"}
                />
              </View>
              <Text style={s.meta}>
                {feed.repoOwner}/{feed.repoName} ({feed.branch}) ·{" "}
                {feed.conversationTitle ?? "Без канала"}
              </Text>
              <Text style={s.meta}>
                Режим: {TRIGGER_LABELS[feed.triggerMode]} · опрос {feed.pollIntervalMinutes} мин
              </Text>
              <Text style={s.meta}>
                Релиз/SHA: {feed.lastPublishedTag || feed.lastPublishedSha?.slice(0, 7) || "—"}
                {feed.lastPublishedAt ? ` · ${formatShortDateTime(feed.lastPublishedAt)}` : ""}
              </Text>
              {feed.lastError ? <Text style={s.errTxt}>{feed.lastError}</Text> : null}
              <View style={s.row}>
                <Btn
                  label="Предпросмотр"
                  variant="ghost"
                  onPress={() => void handleRun(feed, true)}
                  disabled={busy}
                />
                <Btn
                  label="Опубликовать"
                  onPress={() => void handleRun(feed, false)}
                  disabled={busy}
                />
                <Btn
                  label="Подписать"
                  variant="ghost"
                  onPress={() => void handleSync(feed)}
                  disabled={busy}
                />
              </View>
            </Card>
          );
        })
      )}

      {runs.length > 0 ? (
        <Card>
          <SectionHeader title="Последние запуски" subtitle={`${runs.length} записей`} />
          {runs.slice(0, 8).map((r) => (
            <View key={r.id} style={s.runRow}>
              <Text style={s.runHead}>
                {r.status} · {r.releaseTag || r.toSha?.slice(0, 7) || "—"} · комм. {r.commitCount} ·
                скр. {r.screenshotsCount}
              </Text>
              <Text style={s.meta}>{r.error || r.summary}</Text>
            </View>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: { gap: 12 },
  center: { padding: 24, alignItems: "center" },
  headRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  title: { color: c.text, fontSize: 15, fontWeight: "700" },
  meta: { color: c.textMuted, fontSize: 12, marginTop: 2 },
  okTxt: { color: c.success, fontSize: 12, fontWeight: "600" },
  errTxt: { color: c.danger, fontSize: 12, marginTop: 4 },
  runRow: { paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.border },
  runHead: { color: c.text, fontSize: 12, fontWeight: "600" },
}));
