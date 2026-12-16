import {
  type AdminFeedbackOverviewDTO,
  FEEDBACK_STATUS_META,
  type FeedbackProduct,
  PROVIDER_SEVERITY_LABELS,
  type ProviderIncidentSeverity,
} from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  Card,
  copyText,
  createThemedStyles,
  ErrorBanner,
  FormField,
  SectionHeader,
  SwitchRow,
} from "../../ui";

export function AdminFeedbackTab({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [data, setData] = useState<AdminFeedbackOverviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{ product: FeedbackProduct; apiToken: string } | null>(
    null,
  );
  const [incProvider, setIncProvider] = useState("modelproxy");
  const [incProviderName, setIncProviderName] = useState("ModelProxy");
  const [incTitle, setIncTitle] = useState("");
  const [incUserMessage, setIncUserMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await mobileApi.getAdminFeedbackOverview(serverUrl, token));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить обратную связь");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, fn: () => Promise<void>, fallbackErr: string) => {
    setBusyKey(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : fallbackErr);
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && !data) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!data) return <ErrorBanner message={error} onDismiss={() => setError(null)} />;

  return (
    <View style={s.wrap}>
      {notice ? <Text style={s.okTxt}>{notice}</Text> : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {revealed ? (
        <Card>
          <SectionHeader
            title={`Новый API-ключ (${revealed.product})`}
            subtitle="Показывается один раз · X-Feedback-Token"
          />
          <Text selectable style={s.mono}>
            {revealed.apiToken}
          </Text>
          <View style={s.row}>
            <Btn
              label="Копировать"
              variant="secondary"
              size="sm"
              onPress={() => {
                void copyText(revealed.apiToken);
                setNotice("API-ключ скопирован");
              }}
            />
            <Btn label="Скрыть" variant="ghost" size="sm" onPress={() => setRevealed(null)} />
          </View>
        </Card>
      ) : null}

      {data.bots.map((bot) => (
        <Card key={bot.id}>
          <View style={s.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>{bot.botDisplayName}</Text>
              <Text style={s.muted}>
                @{bot.botUsername} · {bot.channelTitle ?? "канал не задан"}
              </Text>
            </View>
            <Badge label={`${bot.openTicketsCount}/${bot.totalTicketsCount}`} tone="violet" />
          </View>
          <SwitchRow
            label="Приём обращений включён"
            value={bot.isEnabled}
            onValueChange={(v) =>
              void run(
                `en:${bot.product}`,
                async () => {
                  await mobileApi.updateAdminFeedbackBot(serverUrl, token, bot.product, {
                    isEnabled: v,
                  });
                  setNotice("Настройка бота сохранена");
                },
                "Ошибка обновления бота",
              )
            }
          />
          <SwitchRow
            label="Первая линия (L1 по провайдерам)"
            value={bot.autoTriageEnabled}
            onValueChange={(v) =>
              void run(
                `tr:${bot.product}`,
                async () => {
                  await mobileApi.updateAdminFeedbackBot(serverUrl, token, bot.product, {
                    autoTriageEnabled: v,
                  });
                  setNotice("Первая линия обновлена");
                },
                "Ошибка обновления L1",
              )
            }
          />
          <View style={s.rowBetween}>
            <Text style={s.muted}>
              Ключ: {bot.ingestTokenPrefix ? `${bot.ingestTokenPrefix}…` : "не выпущен"}
            </Text>
            <Btn
              label={bot.hasIngestToken ? "Перевыпустить ключ" : "Выпустить ключ"}
              variant="secondary"
              size="sm"
              loading={busyKey === `rot:${bot.product}`}
              onPress={() =>
                void run(
                  `rot:${bot.product}`,
                  async () => {
                    const res = await mobileApi.rotateAdminFeedbackBotToken(
                      serverUrl,
                      token,
                      bot.product,
                    );
                    setRevealed({ product: bot.product, apiToken: res.apiToken });
                    setNotice(`Выпущен ключ для ${bot.product}`);
                  },
                  "Ошибка выпуска ключа",
                )
              }
            />
          </View>
        </Card>
      ))}

      <Card>
        <View style={s.rowBetween}>
          <SectionHeader title="Первая линия (провайдеры)" subtitle="Мониторинг и инциденты API" />
          <Btn
            label="Проверить"
            variant="secondary"
            size="sm"
            loading={busyKey === "poll"}
            onPress={() =>
              void run(
                "poll",
                async () => {
                  await mobileApi.pollAdminProviderHealth(serverUrl, token);
                  setNotice("Статус провайдеров обновлён");
                },
                "Ошибка проверки провайдеров",
              )
            }
          />
        </View>
        {data.providers.map((p) => (
          <View key={p.provider} style={s.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={s.itemTitle}>{p.providerName}</Text>
              <Text style={s.muted} numberOfLines={1}>
                {p.summary || "—"}
              </Text>
            </View>
            <Badge
              label={p.status}
              tone={
                p.status === "operational"
                  ? "success"
                  : p.status === "outage"
                    ? "danger"
                    : "warning"
              }
            />
          </View>
        ))}

        <FormField label="Код провайдера" value={incProvider} onChangeText={setIncProvider} />
        <FormField
          label="Название провайдера"
          value={incProviderName}
          onChangeText={setIncProviderName}
        />
        <FormField
          label="Заголовок инцидента"
          value={incTitle}
          onChangeText={setIncTitle}
          placeholder="Перегрузка пула Claude"
        />
        <FormField
          label="Сообщение для пользователей"
          value={incUserMessage}
          onChangeText={setIncUserMessage}
          placeholder="Проблема на стороне провайдера..."
        />
        <Btn
          label="Объявить инцидент провайдера"
          variant="primary"
          size="sm"
          loading={busyKey === "create-inc"}
          onPress={() => {
            if (!incTitle.trim() || !incUserMessage.trim()) {
              setError("Заполните заголовок и сообщение для пользователей");
              return;
            }
            const severity: ProviderIncidentSeverity = "degraded";
            void run(
              "create-inc",
              async () => {
                await mobileApi.createAdminProviderIncident(serverUrl, token, {
                  provider: incProvider.trim().toLowerCase(),
                  providerName: incProviderName.trim() || incProvider.trim(),
                  products: ["lsm_ai", "comms"],
                  severity,
                  status: "active",
                  title: incTitle.trim(),
                  description: incUserMessage.trim(),
                  userMessage: incUserMessage.trim(),
                  affectedComponents: [],
                  keywords: [incProvider.trim().toLowerCase()],
                });
                setIncTitle("");
                setIncUserMessage("");
                setNotice("Инцидент провайдера опубликован");
              },
              "Не удалось создать инцидент",
            );
          }}
        />

        {data.incidents.map((inc) => (
          <View key={inc.id} style={s.incCard}>
            <View style={s.rowBetween}>
              <Text style={s.itemTitle}>
                {inc.providerName} · {PROVIDER_SEVERITY_LABELS[inc.severity]}
              </Text>
              <Badge label={inc.status} tone={inc.status === "resolved" ? "success" : "warning"} />
            </View>
            <Text style={s.body}>{inc.title}</Text>
            <Text style={s.muted}>{inc.userMessage}</Text>
            <View style={s.row}>
              {inc.status !== "resolved" ? (
                <Btn
                  label="Решено"
                  variant="secondary"
                  size="sm"
                  loading={busyKey === `res:${inc.id}`}
                  onPress={() =>
                    void run(
                      `res:${inc.id}`,
                      async () => {
                        await mobileApi.updateAdminProviderIncident(serverUrl, token, inc.id, {
                          status: "resolved",
                        });
                        setNotice("Инцидент закрыт");
                      },
                      "Ошибка закрытия инцидента",
                    )
                  }
                />
              ) : null}
              <Btn
                label="Удалить"
                variant="danger"
                size="sm"
                loading={busyKey === `del:${inc.id}`}
                onPress={() =>
                  void run(
                    `del:${inc.id}`,
                    async () => {
                      await mobileApi.deleteAdminProviderIncident(serverUrl, token, inc.id);
                      setNotice("Инцидент удалён");
                    },
                    "Ошибка удаления инцидента",
                  )
                }
              />
            </View>
          </View>
        ))}
      </Card>

      <Card>
        <SectionHeader
          title={`Последние обращения (${data.recentTickets.length})`}
          subtitle="Бот DM и внешний API"
        />
        {data.recentTickets.slice(0, 15).map((t) => {
          const st = FEEDBACK_STATUS_META[t.status];
          return (
            <View key={t.id} style={s.ticketRow}>
              <View style={s.rowBetween}>
                <Text style={s.itemTitle}>
                  {t.ticketCode} · {st.emoji} {st.label}
                </Text>
                <Text style={s.muted}>{formatShortDateTime(t.lastActivityAt)}</Text>
              </View>
              <Text style={s.muted} numberOfLines={2}>
                {t.authorName} ({t.source === "api" ? "API" : "Бот"}): {t.summary}
              </Text>
            </View>
          );
        })}
      </Card>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: { gap: 12 },
  center: { paddingVertical: 20, alignItems: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  title: { color: c.text, fontSize: 14, fontWeight: "700" },
  itemTitle: { color: c.text, fontSize: 13, fontWeight: "600" },
  body: { color: c.text, fontSize: 12.5 },
  muted: { color: c.textMuted, fontSize: 11.5 },
  mono: {
    color: c.text,
    fontSize: 11.5,
    fontFamily: "monospace",
    backgroundColor: c.surfaceSubtle,
    padding: 8,
    borderRadius: 8,
  },
  okTxt: { color: c.success, fontSize: 12.5, fontWeight: "600" },
  incCard: {
    gap: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  ticketRow: {
    gap: 2,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
}));
