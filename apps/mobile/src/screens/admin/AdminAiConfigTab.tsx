import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { MobileAgentAudioPlayer } from "../../agentAudio";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import type {
  AgentPoolStatusDTO,
  AgentToolExecutionDTO,
  AiAgentPublicConfigDTO,
  OAuthPresetDTO,
  ScaleAgentPoolInput,
  TtsEngine,
} from "../../types";
import {
  Btn,
  Card,
  createThemedStyles,
  ErrorBanner,
  FormField,
  SectionHeader,
  SegmentedTabs,
  SwitchRow,
  TtsVoicePicker,
} from "../../ui";
import {
  AdminAiGlossaryCard,
  AdminAiIntegrationsCard,
  AdminAiSttCard,
  AdminAiToolLogsCard,
} from "./AdminAiExtraSections";
import { AdminAiLlmCard, AdminAiPoolCard, type AiDraft } from "./AdminAiSections";
import { AdminAiUsageSection } from "./AdminAiUsageSection";
import { AdminReleaseChannelsTab } from "./AdminReleaseChannelsTab";

export function AdminAiConfigTab({ serverUrl, token }: { serverUrl: string; token: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [subTab, setSubTab] = useState<"config" | "channels" | "usage" | "logs">("config");
  const [config, setConfig] = useState<AiAgentPublicConfigDTO | null>(null);
  const [oauthPresets, setOauthPresets] = useState<OAuthPresetDTO[]>([]);
  const [draft, setDraft] = useState<AiDraft>({});
  const [dirty, setDirty] = useState(false);
  const [pool, setPool] = useState<AgentPoolStatusDTO | null>(null);
  const [toolLogs, setToolLogs] = useState<AgentToolExecutionDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [poolBusy, setPoolBusy] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsMsg, setTtsMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const playerRef = useRef<MobileAgentAudioPlayer | null>(null);

  useEffect(
    () => () => {
      playerRef.current?.stop();
      playerRef.current = null;
    },
    [],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfgRes, poolRes, logsRes] = await Promise.all([
        mobileApi.getAdminAiConfig(serverUrl, token),
        mobileApi.getAdminAiPool(serverUrl, token).catch(() => null),
        mobileApi.getAdminAiToolLogs(serverUrl, token).catch(() => ({ logs: [] })),
      ]);
      setConfig(cfgRes.config);
      setOauthPresets(cfgRes.oauthPresets);
      setDraft({ ...cfgRes.config });
      setDirty(false);
      setPool(poolRes?.pool ?? null);
      setToolLogs(logsRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить конфигурацию ИИ");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const patchDraft = (patch: Partial<AiDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setNotice(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await mobileApi.updateAdminAiConfig(serverUrl, token, draft);
      setConfig(res.config);
      setDraft({ ...res.config });
      setDirty(false);
      setNotice("Конфигурация Плюшкина сохранена.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения конфигурации ИИ");
    } finally {
      setSaving(false);
    }
  };

  const handleScale = async (input: ScaleAgentPoolInput) => {
    setPoolBusy(true);
    setError(null);
    try {
      const res = await mobileApi.scaleAdminAiPool(serverUrl, token, input);
      setPool(res.pool);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка масштабирования пула");
    } finally {
      setPoolBusy(false);
    }
  };

  const handlePreviewTts = async () => {
    setTtsBusy(true);
    setTtsMsg("Синтез...");
    try {
      const res = await mobileApi.testAdminAiTts(
        serverUrl,
        token,
        draft as Record<string, unknown>,
      );
      if (!res.ok) return setTtsMsg(res.error || "Ошибка синтеза TTS");
      if (!playerRef.current) playerRef.current = new MobileAgentAudioPlayer();
      playerRef.current.play({
        meetingId: "admin-preview",
        sessionId: "admin-preview",
        speechId: `preview-${Date.now()}`,
        agentName: draft.agentName || "Плюшкин",
        text: res.spokenText || "Привет! Я Плюшкин. Голос настроен и работает без задержек.",
        priority: "direct",
        chatMessageId: null,
        replyToSpeaker: null,
        ttsEngine: (res.ttsEngine ?? draft.ttsEngine ?? "auto") as TtsEngine,
        audioBase64: res.audioBase64 ?? null,
        audioMimeType: res.audioMimeType ?? null,
        createdAt: new Date().toISOString(),
      });
      setTtsMsg(
        `OK (${res.ttsEngine || draft.ttsEngine} · ${res.voiceUsed || res.voice || draft.ttsVoice} · ${res.latencyMs ?? 0}мс)`,
      );
    } catch (err) {
      setTtsMsg(err instanceof Error ? err.message : "Ошибка предпрослушивания");
    } finally {
      setTtsBusy(false);
    }
  };

  return (
    <View style={s.root}>
      <SegmentedTabs
        value={subTab}
        onChange={setSubTab}
        options={[
          { id: "config", label: "Настройки" },
          { id: "channels", label: "Автоканалы" },
          { id: "usage", label: "Использование" },
          { id: "logs", label: "Логи ИИ", badge: toolLogs.length },
        ]}
      />
      {notice ? <Text style={s.okTxt}>{notice}</Text> : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {subTab === "channels" ? (
        <AdminReleaseChannelsTab serverUrl={serverUrl} token={token} />
      ) : subTab === "usage" ? (
        <AdminAiUsageSection serverUrl={serverUrl} token={token} />
      ) : subTab === "logs" ? (
        <AdminAiToolLogsCard
          logs={toolLogs}
          onRefresh={() => {
            void mobileApi
              .getAdminAiToolLogs(serverUrl, token)
              .then((r) => setToolLogs(r.logs))
              .catch(() => {});
          }}
        />
      ) : loading && !config ? (
        <Card>
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        </Card>
      ) : config ? (
        <>
          <AdminAiPoolCard
            pool={pool}
            draft={draft}
            onPatch={patchDraft}
            onScale={(a) => {
              void handleScale(a);
            }}
            poolBusy={poolBusy}
          />

          <AdminAiLlmCard
            serverUrl={serverUrl}
            token={token}
            draft={draft}
            secretsMeta={{
              hasLlmApiKey: config.hasLlmApiKey,
              hasModelProxyApiKey: config.hasModelProxyApiKey,
              hasOauthClientSecret: config.hasOauthClientSecret,
              oauthConnected: config.oauthConnected,
              oauthExpiresAt: config.oauthExpiresAt,
            }}
            oauthPresets={oauthPresets}
            onPatch={patchDraft}
            onConfigReplaced={(next) => {
              setDraft((p) => ({ ...p, ...next }));
              void loadAll();
            }}
          />

          <Card>
            <SectionHeader title="Персона и проактивность" />
            <FormField
              label="Имя агента"
              value={draft.agentName ?? ""}
              onChangeText={(v) => patchDraft({ agentName: v })}
            />
            <FormField
              label="Wake words (через запятую)"
              value={(draft.wakeWords ?? []).join(", ")}
              onChangeText={(v) =>
                patchDraft({
                  wakeWords: v
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
            <FormField
              label="Системный промпт (дополнительно)"
              value={draft.systemPromptExtra ?? ""}
              onChangeText={(v) => patchDraft({ systemPromptExtra: v })}
              multiline
              numberOfLines={3}
            />
            <View style={s.twoCol}>
              <FormField
                label="Heartbeat (сек)"
                value={String(draft.heartbeatIntervalSec ?? 25)}
                onChangeText={(v) =>
                  patchDraft({ heartbeatIntervalSec: Number.parseInt(v, 10) || 25 })
                }
                keyboardType="numeric"
                containerStyle={s.half}
              />
              <FormField
                label="Порог уверенности"
                value={String(draft.proactiveConfidenceThreshold ?? 0.72)}
                onChangeText={(v) =>
                  patchDraft({ proactiveConfidenceThreshold: Number.parseFloat(v) || 0.72 })
                }
                keyboardType="decimal-pad"
                containerStyle={s.half}
              />
            </View>
            <View style={s.twoCol}>
              <FormField
                label="Пауза тишины (мс)"
                value={String(draft.silenceWaitMs ?? 1200)}
                onChangeText={(v) => patchDraft({ silenceWaitMs: Number.parseInt(v, 10) || 1200 })}
                keyboardType="numeric"
                containerStyle={s.half}
              />
              <FormField
                label="Макс. ожидание (мс)"
                value={String(draft.maxSilenceWaitMs ?? 6000)}
                onChangeText={(v) =>
                  patchDraft({ maxSilenceWaitMs: Number.parseInt(v, 10) || 6000 })
                }
                keyboardType="numeric"
                containerStyle={s.half}
              />
            </View>
            <SwitchRow
              label="Постобработка только при наличии записи"
              value={Boolean(draft.postProcessOnlyIfRecorded)}
              onValueChange={(v) => patchDraft({ postProcessOnlyIfRecorded: v })}
            />
          </Card>

          <Card>
            <SectionHeader title="Голос и синтез речи (TTS)" />
            <TtsVoicePicker
              engine={(draft.ttsEngine as TtsEngine) || "auto"}
              voice={draft.ttsVoice || ""}
              ttsSpeed={draft.ttsSpeed ?? 1.0}
              onChangeSpeed={(ttsSpeed) => patchDraft({ ttsSpeed })}
              ttsApiUrl={draft.ttsApiUrl ?? ""}
              onChangeApiUrl={(ttsApiUrl) => patchDraft({ ttsApiUrl })}
              ttsModel={draft.ttsModel ?? ""}
              onChangeModel={(ttsModel) => patchDraft({ ttsModel })}
              ttsApiKey={draft.ttsApiKey ?? ""}
              onChangeApiKey={(v) => patchDraft({ ttsApiKey: v || null })}
              hasTtsApiKey={config.hasTtsApiKey}
              piperModelPath={draft.piperModelPath ?? ""}
              onChangePiperModelPath={(piperModelPath) => patchDraft({ piperModelPath })}
              onSelect={(ttsEngine, ttsVoice) => patchDraft({ ttsEngine, ttsVoice })}
              onPreviewVoice={() => {
                void handlePreviewTts();
              }}
              previewBusy={ttsBusy}
            />
            {ttsMsg ? <Text style={s.muted}>{ttsMsg}</Text> : null}
          </Card>

          <AdminAiSttCard
            serverUrl={serverUrl}
            token={token}
            draft={draft}
            hasServerSttApiKey={config.hasServerSttApiKey}
            onPatch={patchDraft}
          />

          <AdminAiGlossaryCard
            entries={draft.glossary ?? []}
            onChange={(glossary) => patchDraft({ glossary })}
          />

          <AdminAiIntegrationsCard
            serverUrl={serverUrl}
            token={token}
            draft={draft}
            secretsMeta={{
              hasJiraToken: config.hasJiraToken,
              hasConfluenceToken: config.hasConfluenceToken,
              hasWebSearchApiKey: config.hasWebSearchApiKey,
            }}
            onPatch={patchDraft}
          />

          {dirty ? (
            <View style={s.saveDock}>
              <Btn
                label="Сбросить"
                variant="secondary"
                disabled={saving}
                onPress={() => {
                  setDraft({ ...config });
                  setDirty(false);
                }}
              />
              <Btn
                label="Сохранить конфигурацию ИИ"
                icon="save-outline"
                loading={saving}
                onPress={() => {
                  void handleSave();
                }}
                style={{ flex: 1 }}
              />
            </View>
          ) : (
            <Btn
              label="Сохранить конфигурацию ИИ"
              icon="save-outline"
              variant="secondary"
              loading={saving}
              onPress={() => {
                void handleSave();
              }}
            />
          )}
        </>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  center: { paddingVertical: 20, alignItems: "center" },
  okTxt: { color: colors.successText, fontSize: 12.5, fontWeight: "600" },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  twoCol: { flexDirection: "row", gap: 8 },
  half: { flex: 1 },
  saveDock: {
    flexDirection: "row",
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.primary,
  },
}));
