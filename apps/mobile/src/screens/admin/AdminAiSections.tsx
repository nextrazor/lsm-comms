import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import type {
  AgentPoolMode,
  AgentPoolStatusDTO,
  LlmProviderType,
  OAuthPresetDTO,
  ScaleAgentPoolInput,
  UpdateAiAgentConfigInput,
} from "../../types";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  FormField,
  SectionHeader,
} from "../../ui";
import { AdminAiOAuthCard } from "./AdminAiOAuthCard";

const LLM_PROVIDERS: ReadonlyArray<{ id: LlmProviderType; label: string }> = [
  { id: "openai_compatible", label: "OpenAI-comp" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "modelproxy", label: "ModelProxy" },
  { id: "oauth_subscription", label: "OAuth" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Gemini" },
  { id: "local_heuristic", label: "Локально" },
];
const POOL_MODES: ReadonlyArray<{ id: AgentPoolMode; label: string }> = [
  { id: "auto", label: "Авто" },
  { id: "manual", label: "Ручной" },
];

export type AiDraft = UpdateAiAgentConfigInput;
export type AiPatchFn = (patch: Partial<AiDraft>) => void;

export function AdminAiPoolCard({
  pool,
  draft,
  onPatch,
  onScale,
  poolBusy,
}: {
  pool: AgentPoolStatusDTO | null;
  draft: AiDraft;
  onPatch: AiPatchFn;
  onScale: (action: ScaleAgentPoolInput) => void;
  poolBusy: boolean;
}) {
  const s = useStyles();
  return (
    <Card>
      <View style={s.rowBetween}>
        <SectionHeader title="Пул воркеров ИИ" />
        <Badge
          label={pool?.available ? `${pool.activeWorkers} ворк.` : "Недоступен"}
          tone={pool?.available ? "success" : "warning"}
        />
      </View>
      {pool?.available ? (
        <>
          <Text style={s.muted}>
            Сессий: {pool.totalActiveSessions}/{pool.totalCapacity} ({pool.utilizationPct}%) ·
            Постобработка: {pool.activePostProcessJobs} · RAM: {pool.totalMemoryRssMb} МБ
          </Text>
          <View style={s.btnRow}>
            <Btn
              label="−1"
              size="sm"
              variant="secondary"
              disabled={poolBusy}
              onPress={() => onScale({ action: "scale_down" })}
            />
            <Btn
              label="+1"
              size="sm"
              variant="secondary"
              disabled={poolBusy}
              onPress={() => onScale({ action: "scale_up" })}
            />
          </View>
          {pool.workers.map((w) => (
            <View key={w.workerId} style={s.workerRow}>
              <Text style={s.muted} numberOfLines={1}>
                {w.workerId} · {w.activeSessions}/{w.maxSessions} · {w.status}
              </Text>
              {w.status === "ready" ? (
                <Pressable
                  onPress={() => onScale({ action: "drain_worker", workerId: w.workerId })}
                >
                  <Text style={s.link}>Drain</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </>
      ) : null}
      <Text style={s.label}>Режим масштабирования</Text>
      <ChipGroup
        options={POOL_MODES}
        value={draft.poolMode ?? "auto"}
        onChange={(v) => onPatch({ poolMode: v })}
      />
      <View style={s.twoCol}>
        <FormField
          label="Мин"
          value={String(draft.poolMinWorkers ?? 1)}
          onChangeText={(v) => onPatch({ poolMinWorkers: Number.parseInt(v, 10) || 1 })}
          keyboardType="numeric"
          containerStyle={s.half}
        />
        <FormField
          label="Макс"
          value={String(draft.poolMaxWorkers ?? 4)}
          onChangeText={(v) => onPatch({ poolMaxWorkers: Number.parseInt(v, 10) || 4 })}
          keyboardType="numeric"
          containerStyle={s.half}
        />
      </View>
      <View style={s.twoCol}>
        <FormField
          label="Желаемое"
          value={String(draft.poolDesiredWorkers ?? 1)}
          onChangeText={(v) => onPatch({ poolDesiredWorkers: Number.parseInt(v, 10) || 1 })}
          keyboardType="numeric"
          containerStyle={s.half}
        />
        <FormField
          label="Сессий/ворк"
          value={String(draft.poolMaxSessionsPerWorker ?? 4)}
          onChangeText={(v) => onPatch({ poolMaxSessionsPerWorker: Number.parseInt(v, 10) || 4 })}
          keyboardType="numeric"
          containerStyle={s.half}
        />
      </View>
      <View style={s.twoCol}>
        <FormField
          label="Scale up %"
          value={String(draft.poolScaleUpUtilizationPct ?? 75)}
          onChangeText={(v) => onPatch({ poolScaleUpUtilizationPct: Number.parseInt(v, 10) || 75 })}
          keyboardType="numeric"
          containerStyle={s.half}
        />
        <FormField
          label="Idle сек"
          value={String(draft.poolScaleDownIdleSec ?? 180)}
          onChangeText={(v) => onPatch({ poolScaleDownIdleSec: Number.parseInt(v, 10) || 180 })}
          keyboardType="numeric"
          containerStyle={s.half}
        />
      </View>
      <FormField
        label="Макс. задач постобработки"
        value={String(draft.poolMaxConcurrentPostProcess ?? 2)}
        onChangeText={(v) => onPatch({ poolMaxConcurrentPostProcess: Number.parseInt(v, 10) || 2 })}
        keyboardType="numeric"
      />
    </Card>
  );
}

export function AdminAiLlmCard({
  serverUrl,
  token,
  draft,
  secretsMeta,
  oauthPresets,
  onPatch,
  onConfigReplaced,
}: {
  serverUrl: string;
  token: string;
  draft: AiDraft;
  secretsMeta: {
    hasLlmApiKey: boolean;
    hasModelProxyApiKey: boolean;
    hasOauthClientSecret: boolean;
    oauthConnected: boolean;
    oauthExpiresAt: string | null;
  };
  oauthPresets: OAuthPresetDTO[];
  onPatch: AiPatchFn;
  onConfigReplaced: (next: AiDraft) => void;
}) {
  const s = useStyles();
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [proxyModels, setProxyModels] = useState<Array<{ id: string; name: string }>>([]);
  const [proxyBusy, setProxyBusy] = useState(false);

  const prov = draft.llmProvider ?? "openai_compatible";

  const handleTestLlm = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const res = await mobileApi.testAdminAiLlm(
        serverUrl,
        token,
        draft as Record<string, unknown>,
      );
      setTestMsg(
        res.ok
          ? `OK (${res.provider ?? prov} · ${res.model ?? draft.llmModel}): ${res.detail || "ответ получен"}`
          : `Ошибка: ${res.error || "нет ответа"}`,
      );
    } catch (err) {
      setTestMsg(err instanceof Error ? err.message : "Ошибка теста LLM");
    } finally {
      setTesting(false);
    }
  };

  const handleFetchProxyModels = async () => {
    setProxyBusy(true);
    try {
      const res = await mobileApi.fetchModelProxyModels(
        serverUrl,
        token,
        draft.modelProxyApiKey ?? undefined,
      );
      setProxyModels(res.models.slice(0, 20));
    } catch (err) {
      setTestMsg(err instanceof Error ? err.message : "Не удалось загрузить модели ModelProxy");
    } finally {
      setProxyBusy(false);
    }
  };

  return (
    <Card>
      <SectionHeader title="LLM Провайдер и модели" />
      <ChipGroup
        options={LLM_PROVIDERS}
        value={prov}
        onChange={(v) => onPatch({ llmProvider: v })}
      />
      <FormField
        label="Основная модель"
        value={draft.llmModel ?? ""}
        onChangeText={(v) => onPatch({ llmModel: v })}
        autoCapitalize="none"
      />
      <FormField
        label="Быстрая модель (Fast)"
        value={draft.llmFastModel ?? ""}
        onChangeText={(v) => onPatch({ llmFastModel: v })}
        autoCapitalize="none"
      />
      <FormField
        label="Fallback модели (через запятую)"
        value={(draft.llmFallbackModels ?? []).join(", ")}
        onChangeText={(v) =>
          onPatch({
            llmFallbackModels: v
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
          })
        }
        autoCapitalize="none"
      />
      <FormField
        label="Температура (0.0–1.5)"
        value={String(draft.llmTemperature ?? 0.3)}
        onChangeText={(v) => onPatch({ llmTemperature: Number.parseFloat(v) || 0.3 })}
        keyboardType="decimal-pad"
      />

      {prov !== "local_heuristic" && prov !== "modelproxy" && prov !== "oauth_subscription" ? (
        <>
          <FormField
            label="Base URL (для OpenAI-compatible)"
            value={draft.llmBaseUrl ?? ""}
            onChangeText={(v) => onPatch({ llmBaseUrl: v })}
            autoCapitalize="none"
          />
          <FormField
            label="LLM API Key"
            value={draft.llmApiKey ?? ""}
            onChangeText={(v) => onPatch({ llmApiKey: v || null })}
            secureTextEntry
            autoCapitalize="none"
            placeholder={secretsMeta.hasLlmApiKey ? "Сохранён (пусто = без изменений)" : "sk-..."}
          />
        </>
      ) : null}

      {prov === "openrouter" ? (
        <View style={s.twoCol}>
          <FormField
            label="Site URL"
            value={draft.openRouterSiteUrl ?? ""}
            onChangeText={(v) => onPatch({ openRouterSiteUrl: v })}
            autoCapitalize="none"
            containerStyle={s.half}
          />
          <FormField
            label="App Name"
            value={draft.openRouterAppName ?? ""}
            onChangeText={(v) => onPatch({ openRouterAppName: v })}
            autoCapitalize="none"
            containerStyle={s.half}
          />
        </View>
      ) : null}

      {prov === "modelproxy" ? (
        <View style={s.subBox}>
          <FormField
            label="ModelProxy URL"
            value={draft.modelProxyUrl ?? ""}
            onChangeText={(v) => onPatch({ modelProxyUrl: v })}
            autoCapitalize="none"
          />
          <View style={s.twoCol}>
            <FormField
              label="Profile"
              value={draft.modelProxyProfile ?? ""}
              onChangeText={(v) => onPatch({ modelProxyProfile: v })}
              autoCapitalize="none"
              containerStyle={s.half}
            />
            <FormField
              label="Provider Header"
              value={draft.modelProxyProviderHeader ?? ""}
              onChangeText={(v) => onPatch({ modelProxyProviderHeader: v })}
              autoCapitalize="none"
              containerStyle={s.half}
            />
          </View>
          <FormField
            label="ModelProxy API Key"
            value={draft.modelProxyApiKey ?? ""}
            onChangeText={(v) => onPatch({ modelProxyApiKey: v || null })}
            secureTextEntry
            autoCapitalize="none"
            placeholder={secretsMeta.hasModelProxyApiKey ? "Сохранён" : "API key"}
          />
          <Btn
            label="Загрузить список моделей"
            size="sm"
            variant="secondary"
            loading={proxyBusy}
            onPress={() => {
              void handleFetchProxyModels();
            }}
          />
          {proxyModels.length > 0 ? (
            <View style={s.wrap}>
              {proxyModels.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => onPatch({ llmModel: m.id })}
                  style={[s.pill, draft.llmModel === m.id && s.pillActive]}
                >
                  <Text style={s.pillTxt}>{m.name || m.id}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {prov === "oauth_subscription" ? (
        <AdminAiOAuthCard
          serverUrl={serverUrl}
          token={token}
          draft={draft}
          oauthPresets={oauthPresets}
          hasOauthClientSecret={secretsMeta.hasOauthClientSecret}
          oauthConnected={secretsMeta.oauthConnected}
          onPatch={onPatch}
          onConfigReplaced={onConfigReplaced}
          onStatusMsg={setTestMsg}
        />
      ) : null}

      <Btn
        label="Тест LLM"
        icon="flash-outline"
        size="sm"
        variant="secondary"
        loading={testing}
        onPress={() => {
          void handleTestLlm();
        }}
      />
      {testMsg ? <Text style={s.muted}>{testMsg}</Text> : null}
    </Card>
  );
}

const useStyles = createThemedStyles((colors) => ({
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  btnRow: { flexDirection: "row", gap: 8 },
  workerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 4,
  },
  link: { color: colors.danger, fontSize: 11.5, fontWeight: "700" },
  twoCol: { flexDirection: "row", gap: 8 },
  half: { flex: 1 },
  subBox: {
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pillActive: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  pillTxt: { color: colors.text, fontSize: 11 },
}));
