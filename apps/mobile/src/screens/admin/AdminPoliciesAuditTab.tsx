import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { AuditLogDTO, SystemSettingsDTO } from "../../types";
import {
  Badge,
  Btn,
  Card,
  createThemedStyles,
  ErrorBanner,
  FormField,
  SearchBar,
  SectionHeader,
  SwitchRow,
} from "../../ui";

const AUDIT_ACTIONS: ReadonlyArray<[string, string]> = [
  ["all", "Все события"],
  ["auth.login_success", "Успешный вход"],
  ["auth.login_failed", "Неудачный вход"],
  ["admin.user_role_changed", "Смена роли"],
  ["admin.user_blocked", "Блокировка"],
  ["admin.user_password_reset", "Сброс пароля"],
  ["admin.settings_updated", "Квоты/политики"],
  ["admin.agent_created", "ИИ-агент"],
  ["admin.release_published", "Релиз"],
  ["meeting.recording_started", "Запись"],
];

export function AdminPoliciesAuditTab({
  serverUrl,
  token,
  mode,
  onSettingsSaved,
}: {
  serverUrl: string;
  token: string;
  mode: "quotas" | "audit";
  onSettingsSaved?: (settings: SystemSettingsDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  // Quotas & Policies state
  const [maxAtt, setMaxAtt] = useState("50");
  const [userQuota, setUserQuota] = useState("2048");
  const [globalQuota, setGlobalQuota] = useState("100");
  const [allowRec, setAllowRec] = useState(true);
  const [maxRecMin, setMaxRecMin] = useState("180");
  const [updateMaxMbps, setUpdateMaxMbps] = useState("12");
  const [updateCallsMbps, setUpdateCallsMbps] = useState("4");
  const [updateMaxConcurrent, setUpdateMaxConcurrent] = useState("4");
  const [deployMaxCpus, setDeployMaxCpus] = useState("2");
  const [dockerCacheKeepGb, setDockerCacheKeepGb] = useState("8");
  const [qLoading, setQLoading] = useState(false);
  const [qSaving, setQSaving] = useState(false);
  const [qMsg, setQMsg] = useState<string | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);

  // Audit Logs state
  const [logs, setLogs] = useState<AuditLogDTO[]>([]);
  const [totalLogs, setTotalLogs] = useState(0);
  const [auditQuery, setAuditQuery] = useState("");
  const [auditAction, setAuditAction] = useState("all");
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [aLoading, setALoading] = useState(false);
  const [aErr, setAErr] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    setQLoading(true);
    setQErr(null);
    try {
      const res = await mobileApi.getAdminSettings(serverUrl, token);
      const st = res.settings;
      setMaxAtt(String(st.maxAttachmentMb));
      setUserQuota(String(st.defaultUserStorageQuotaMb));
      setGlobalQuota(String(st.globalStorageQuotaGb));
      setAllowRec(st.allowAudioVideoRecording);
      setMaxRecMin(String(st.maxRecordingDurationMinutes));
      setUpdateMaxMbps(String(st.updateDownloadMaxMbps));
      setUpdateCallsMbps(String(st.updateDownloadDuringCallsMaxMbps));
      setUpdateMaxConcurrent(String(st.updateDownloadMaxConcurrent));
      setDeployMaxCpus(String(st.autoDeployBuildMaxCpus));
      setDockerCacheKeepGb(String(st.dockerBuildCacheKeepGb));
    } catch (err) {
      setQErr(err instanceof Error ? err.message : "Не удалось загрузить квоты");
    } finally {
      setQLoading(false);
    }
  }, [serverUrl, token]);

  const loadLogs = useCallback(async () => {
    setALoading(true);
    setAErr(null);
    try {
      const res = await mobileApi.listAuditLogs(serverUrl, token, {
        q: auditQuery.trim() || undefined,
        action: auditAction === "all" ? undefined : auditAction,
        limit: 30,
        offset,
      });
      setLogs(res.logs);
      setTotalLogs(res.total);
    } catch (err) {
      setAErr(err instanceof Error ? err.message : "Не удалось загрузить аудит-лог");
    } finally {
      setALoading(false);
    }
  }, [auditAction, auditQuery, offset, serverUrl, token]);

  useEffect(() => {
    if (mode === "quotas") void loadSettings();
  }, [mode, loadSettings]);

  useEffect(() => {
    if (mode !== "audit") return undefined;
    const t = setTimeout(() => {
      void loadLogs();
    }, 250);
    return () => clearTimeout(t);
  }, [mode, loadLogs]);

  const saveQuotas = async () => {
    setQSaving(true);
    setQMsg(null);
    setQErr(null);
    try {
      const parseNonNeg = (raw: string, fallback: number, max: number) => {
        const parsed = Number.parseInt(raw, 10);
        return Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : fallback;
      };
      const res = await mobileApi.updateAdminSettings(serverUrl, token, {
        maxAttachmentMb: Math.max(1, Number.parseInt(maxAtt, 10) || 50),
        defaultUserStorageQuotaMb: Math.max(10, Number.parseInt(userQuota, 10) || 2048),
        globalStorageQuotaGb: Math.max(1, Number.parseInt(globalQuota, 10) || 100),
        allowAudioVideoRecording: allowRec,
        maxRecordingDurationMinutes: Math.max(5, Number.parseInt(maxRecMin, 10) || 180),
        updateDownloadMaxMbps: parseNonNeg(updateMaxMbps, 12, 1000),
        updateDownloadDuringCallsMaxMbps: parseNonNeg(updateCallsMbps, 4, 1000),
        updateDownloadMaxConcurrent: parseNonNeg(updateMaxConcurrent, 4, 100),
        autoDeployBuildMaxCpus: Math.max(1, Math.min(16, Number.parseInt(deployMaxCpus, 10) || 2)),
        dockerBuildCacheKeepGb: Math.max(
          1,
          Math.min(100, Number.parseInt(dockerCacheKeepGb, 10) || 8),
        ),
      });
      onSettingsSaved?.(res.settings);
      setQMsg("Квоты и политики успешно сохранены.");
    } catch (err) {
      setQErr(err instanceof Error ? err.message : "Не удалось сохранить политики");
    } finally {
      setQSaving(false);
    }
  };

  if (mode === "quotas") {
    return (
      <View style={s.root}>
        <ErrorBanner message={qErr} onDismiss={() => setQErr(null)} />
        {qMsg ? <Text style={s.okTxt}>{qMsg}</Text> : null}
        {qLoading ? (
          <Card>
            <View style={s.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          </Card>
        ) : (
          <Card>
            <SectionHeader title="Лимиты хранилища и запись ВКС" />
            <FormField
              label="Макс. размер вложения (МБ)"
              value={maxAtt}
              onChangeText={setMaxAtt}
              keyboardType="numeric"
            />
            <FormField
              label="Квота на пользователя (МБ)"
              value={userQuota}
              onChangeText={setUserQuota}
              keyboardType="numeric"
            />
            <FormField
              label="Общая квота сервера (ГБ)"
              value={globalQuota}
              onChangeText={setGlobalQuota}
              keyboardType="numeric"
            />
            <SwitchRow
              label="Разрешить аудио/видео запись встреч"
              value={allowRec}
              onValueChange={setAllowRec}
            />
            <FormField
              label="Макс. длительность записи (мин)"
              value={maxRecMin}
              onChangeText={setMaxRecMin}
              keyboardType="numeric"
            />
            <SectionHeader title="Обновления и обслуживание стенда" />
            <Text style={s.muted}>
              Скорость и параллельность скачивания обновлений применяются на лету без перезапуска. 0
              — без ограничения.
            </Text>
            <FormField
              label="Макс. скорость обновлений (Мбит/с)"
              value={updateMaxMbps}
              onChangeText={setUpdateMaxMbps}
              keyboardType="numeric"
            />
            <FormField
              label="Скорость обновлений при встречах (Мбит/с)"
              value={updateCallsMbps}
              onChangeText={setUpdateCallsMbps}
              keyboardType="numeric"
            />
            <FormField
              label="Макс. одновременных загрузок обновлений"
              value={updateMaxConcurrent}
              onChangeText={setUpdateMaxConcurrent}
              keyboardType="numeric"
            />
            <FormField
              label="Лимит vCPU при сборке обновлений (1–16)"
              value={deployMaxCpus}
              onChangeText={setDeployMaxCpus}
              keyboardType="numeric"
            />
            <FormField
              label="Кэш сборки Docker после деплоя (ГБ)"
              value={dockerCacheKeepGb}
              onChangeText={setDockerCacheKeepGb}
              keyboardType="numeric"
            />
            <Btn
              label="Сохранить политики"
              icon="save-outline"
              loading={qSaving}
              onPress={() => {
                void saveQuotas();
              }}
            />
          </Card>
        )}
      </View>
    );
  }

  return (
    <View style={s.root}>
      <SearchBar
        value={auditQuery}
        onChangeText={(t) => {
          setOffset(0);
          setAuditQuery(t);
        }}
        placeholder="Поиск в журнале аудита..."
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
        {AUDIT_ACTIONS.map(([id, label]) => {
          const active = auditAction === id;
          return (
            <Pressable
              key={id}
              onPress={() => {
                setOffset(0);
                setAuditAction(id);
              }}
              style={[s.chip, active && s.chipActive]}
            >
              <Text style={[s.chipTxt, active && s.chipTxtActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <ErrorBanner message={aErr} onDismiss={() => setAErr(null)} />
      {aLoading && logs.length === 0 ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : logs.length === 0 ? (
        <Card>
          <Text style={s.muted}>Записи аудита не найдены.</Text>
        </Card>
      ) : (
        logs.map((log) => (
          <Pressable
            key={log.id}
            onPress={() => setExpandedId((cur) => (cur === log.id ? null : log.id))}
          >
            <Card>
              <View style={s.rowBetween}>
                <Badge label={log.action} tone="violet" />
                <Text style={s.muted}>{formatShortDateTime(log.createdAt)}</Text>
              </View>
              <Text style={s.summary}>{log.summary}</Text>
              <Text style={s.muted}>
                {log.actorName} ({log.actorRole}){log.ipAddress ? ` · ${log.ipAddress}` : ""}
              </Text>
              {expandedId === log.id ? (
                <Text selectable style={s.jsonBox}>
                  {JSON.stringify(log.metadata, null, 2)}
                </Text>
              ) : null}
            </Card>
          </Pressable>
        ))
      )}
      <View style={s.rowBetween}>
        <Btn
          label="Назад"
          size="sm"
          variant="secondary"
          disabled={offset === 0 || aLoading}
          onPress={() => setOffset((o) => Math.max(0, o - 30))}
        />
        <Text style={s.muted}>Всего: {totalLogs}</Text>
        <Btn
          label="Далее"
          size="sm"
          variant="secondary"
          disabled={offset + 30 >= totalLogs || aLoading}
          onPress={() => setOffset((o) => o + 30)}
        />
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  center: { paddingVertical: 24, alignItems: "center" },
  okTxt: { color: colors.successText, fontSize: 12.5, fontWeight: "600" },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  chips: { gap: 6, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  chipTxt: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  chipTxtActive: { color: colors.primary },
  summary: { color: colors.text, fontSize: 13, fontWeight: "600" },
  jsonBox: {
    fontFamily: "monospace",
    fontSize: 11,
    color: colors.textMuted,
    backgroundColor: colors.inputBg,
    padding: 8,
    borderRadius: 8,
  },
}));
