import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { AdminAgentDTO, AgentCapability, AgentMode, WebhookDeliveryDTO } from "../../types";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  ErrorBanner,
  FormField,
  SectionHeader,
} from "../../ui";

const CAPABILITIES: ReadonlyArray<{ id: AgentCapability; label: string }> = [
  { id: "voice_listen", label: "Слушать голос" },
  { id: "voice_speak", label: "Говорить" },
  { id: "chat_read", label: "Читать чат" },
  { id: "chat_write", label: "Писать в чат" },
  { id: "recording_read", label: "Читать записи" },
  { id: "room_control", label: "Управлять комнатой" },
];
const MODES: ReadonlyArray<{ id: AgentMode; label: string }> = [
  { id: "passive_notetaker", label: "Постобработка" },
  { id: "active_voice", label: "Активный голос" },
];
const WH_FILTERS = [
  { id: "all", label: "Все" },
  { id: "delivered", label: "Доставлено" },
  { id: "failed", label: "Ошибки" },
  { id: "pending", label: "Ожидает" },
] as const;

export function AdminAgentsWebhooksTab({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [agents, setAgents] = useState<AdminAgentDTO[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookDeliveryDTO[]>([]);
  const [whStatus, setWhStatus] = useState<"all" | "delivered" | "failed" | "pending">("all");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminAgentDTO | null>(null);
  const [slug, setSlug] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [defaultMode, setDefaultMode] = useState<AgentMode>("passive_notetaker");
  const [caps, setCaps] = useState<AgentCapability[]>(["voice_listen", "chat_read", "chat_write"]);
  const [savingAgent, setSavingAgent] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agRes, whRes] = await Promise.all([
        mobileApi.listAdminAgents(serverUrl, token),
        mobileApi.listAdminWebhooks(serverUrl, token, {
          status: whStatus === "all" ? undefined : whStatus,
          limit: 40,
        }),
      ]);
      setAgents(agRes.agents);
      setWebhooks(whRes.deliveries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить агентов и вебхуки");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token, whStatus]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setSlug("");
    setDisplayName("");
    setWebhookUrl("");
    setWebhookSecret("");
    setDefaultMode("passive_notetaker");
    setCaps(["voice_listen", "chat_read", "chat_write"]);
    setModalOpen(true);
  };

  const openEdit = (ag: AdminAgentDTO) => {
    setEditing(ag);
    setSlug(ag.slug);
    setDisplayName(ag.displayName);
    setWebhookUrl(ag.webhookUrl);
    setWebhookSecret("");
    setDefaultMode(ag.defaultMode);
    setCaps([...ag.capabilities]);
    setModalOpen(true);
  };

  const toggleCap = (c: AgentCapability) =>
    setCaps((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  const saveAgent = async () => {
    if (
      !displayName.trim() ||
      !webhookUrl.trim() ||
      (!editing && (!slug.trim() || !webhookSecret.trim()))
    ) {
      Alert.alert("Проверьте поля", "Укажите имя, slug, webhook URL и секрет.");
      return;
    }
    setSavingAgent(true);
    setError(null);
    try {
      if (editing) {
        const res = await mobileApi.updateAdminAgent(serverUrl, token, editing.id, {
          displayName: displayName.trim(),
          webhookUrl: webhookUrl.trim(),
          ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
          capabilities: caps,
          defaultMode,
        });
        setAgents((prev) => prev.map((a) => (a.id === editing.id ? res.agent : a)));
        setNotice(`Агент «${res.agent.displayName}» обновлён.`);
      } else {
        const res = await mobileApi.registerAdminAgent(serverUrl, token, {
          slug: slug.trim(),
          displayName: displayName.trim(),
          webhookUrl: webhookUrl.trim(),
          webhookSecret: webhookSecret.trim(),
          capabilities: caps,
          defaultMode,
        });
        setAgents((prev) => [res.agent, ...prev]);
        setNotice(`Агент «${res.agent.displayName}» зарегистрирован.`);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить агента");
    } finally {
      setSavingAgent(false);
    }
  };

  const toggleEnabled = async (ag: AdminAgentDTO) => {
    setBusyId(ag.id);
    try {
      const res = await mobileApi.updateAdminAgent(serverUrl, token, ag.id, {
        enabled: !ag.enabled,
      });
      setAgents((prev) => prev.map((a) => (a.id === ag.id ? res.agent : a)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка изменения статуса");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (ag: AdminAgentDTO) => {
    Alert.alert("Удалить агента?", `«${ag.displayName}» будет удалён.`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          setBusyId(ag.id);
          void mobileApi
            .deleteAdminAgent(serverUrl, token, ag.id)
            .then(() => setAgents((prev) => prev.filter((a) => a.id !== ag.id)))
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : "Ошибка удаления"),
            )
            .finally(() => setBusyId(null));
        },
      },
    ]);
  };

  const retryWebhook = async (wh: WebhookDeliveryDTO) => {
    setBusyId(wh.id);
    setError(null);
    try {
      const res = await mobileApi.retryAdminWebhook(serverUrl, token, wh.id);
      setNotice(
        res.ok
          ? `Вебхук #${wh.event} доставлен (${res.status}).`
          : `Повтор: ${res.error || res.status}`,
      );
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка повтора вебхука");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={s.root}>
      {notice ? <Text style={s.okTxt}>{notice}</Text> : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <View style={s.rowBetween}>
        <SectionHeader title={`ИИ-агенты (${agents.length})`} />
        <Btn label="Добавить" icon="add" size="sm" onPress={openCreate} />
      </View>

      {loading && agents.length === 0 ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        agents.map((ag) => (
          <Card key={ag.id}>
            <View style={s.rowBetween}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.title} numberOfLines={1}>
                  {ag.displayName}
                </Text>
                <Text style={s.muted} numberOfLines={1}>
                  slug: {ag.slug} · {ag.webhookUrl}
                </Text>
              </View>
              <Badge
                label={ag.enabled ? "Активен" : "Выключен"}
                tone={ag.enabled ? "success" : "neutral"}
              />
            </View>
            <View style={s.capRow}>
              {ag.capabilities.map((c) => (
                <Badge key={c} label={c} tone="violet" />
              ))}
            </View>
            <View style={s.btnRow}>
              <Btn label="Изм." size="sm" variant="secondary" onPress={() => openEdit(ag)} />
              <Btn
                label={ag.enabled ? "Выкл." : "Вкл."}
                size="sm"
                variant="secondary"
                loading={busyId === ag.id}
                onPress={() => {
                  void toggleEnabled(ag);
                }}
              />
              <Btn
                label="Удалить"
                size="sm"
                variant="danger"
                disabled={busyId === ag.id}
                onPress={() => confirmDelete(ag)}
              />
            </View>
          </Card>
        ))
      )}

      <SectionHeader title={`Доставки Webhook (${webhooks.length})`} />
      <ChipGroup options={WH_FILTERS} value={whStatus} onChange={setWhStatus} />
      {webhooks.map((wh) => (
        <Card key={wh.id}>
          <View style={s.rowBetween}>
            <Text style={s.title} numberOfLines={1}>
              {wh.agentName} · {wh.event}
            </Text>
            <Badge
              label={wh.status}
              tone={
                wh.status === "delivered"
                  ? "success"
                  : wh.status === "failed"
                    ? "danger"
                    : "warning"
              }
            />
          </View>
          <Text style={s.muted}>
            Попытки: {wh.attempts}/{wh.maxAttempts} · HTTP {wh.lastStatusCode ?? "—"} ·{" "}
            {formatShortDateTime(wh.createdAt)}
          </Text>
          {wh.lastError ? (
            <Text style={s.errMini} numberOfLines={2}>
              {wh.lastError}
            </Text>
          ) : null}
          {wh.status !== "delivered" ? (
            <Btn
              label="Повторить отправку"
              size="sm"
              variant="secondary"
              loading={busyId === wh.id}
              onPress={() => {
                void retryWebhook(wh);
              }}
            />
          ) : null}
        </Card>
      ))}

      <Modal
        visible={modalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setModalOpen(false)}
      >
        <View style={s.modalBg}>
          <Card>
            <SectionHeader title={editing ? "Редактировать агента" : "Регистрация ИИ-агента"} />
            {!editing ? (
              <FormField
                label="Slug"
                value={slug}
                onChangeText={setSlug}
                autoCapitalize="none"
                placeholder="custom-agent"
              />
            ) : null}
            <FormField
              label="Название"
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Ассистент"
            />
            <FormField
              label="Webhook URL"
              value={webhookUrl}
              onChangeText={setWebhookUrl}
              autoCapitalize="none"
              placeholder="http://localhost:4100/webhook"
            />
            <FormField
              label={editing ? "Новый Secret (опц.)" : "Webhook Secret"}
              value={webhookSecret}
              onChangeText={setWebhookSecret}
              secureTextEntry
              autoCapitalize="none"
            />
            <Text style={s.muted}>Режим по умолчанию</Text>
            <ChipGroup options={MODES} value={defaultMode} onChange={setDefaultMode} />
            <Text style={s.muted}>Права (Capabilities)</Text>
            <View style={s.capRow}>
              {CAPABILITIES.map((c) => {
                const active = caps.includes(c.id);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => toggleCap(c.id)}
                    style={[s.capBtn, active && s.capBtnActive]}
                  >
                    <Text style={[s.capTxt, active && s.capTxtActive]}>{c.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={s.btnRow}>
              <Btn
                label="Отмена"
                variant="secondary"
                onPress={() => setModalOpen(false)}
                style={{ flex: 1 }}
              />
              <Btn
                label="Сохранить"
                loading={savingAgent}
                onPress={() => {
                  void saveAgent();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>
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
  title: { color: colors.text, fontSize: 13.5, fontWeight: "700", flexShrink: 1 },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  okTxt: { color: colors.successText, fontSize: 12.5, fontWeight: "600" },
  errMini: { color: colors.dangerText, fontSize: 11.5 },
  capRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  capBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  capBtnActive: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  capTxt: { color: colors.textMuted, fontSize: 11 },
  capTxtActive: { color: colors.primary, fontWeight: "700" },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "center", padding: 16 },
}));
