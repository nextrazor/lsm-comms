import {
  type AgentPoolMode,
  type AgentPoolStatusDTO,
  type AgentToolExecutionDTO,
  type AiAgentPublicConfigDTO,
  type AtlassianAuthType,
  type AtlassianDeployment,
  type ClientSttMode,
  findTtsVoicePreset,
  type GlossaryEntryDTO,
  getDefaultVoiceForEngine,
  inferTtsEngineFromVoice,
  type LlmProviderType,
  type OAuthApiProtocol,
  type OAuthProviderPreset,
  type ServerSttEngine,
  TTS_VOICE_CATALOG,
  type TtsEngine,
  type UpdateAiAgentConfigInput,
  type WebSearchProvider,
} from "@lsm/shared/client";
import {
  Activity,
  BookOpen,
  Bot,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FlaskConical,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Mic,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  Trash2,
  Unplug,
  Volume2,
  Wrench,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type OAuthPresetDTO } from "../api";
import { getDesktopBridge, type LsmDesktopInfo } from "../lib/desktopBridge";
import { isSafeHttpUrl } from "../lib/uiHelpers";
import { AdminAiUsageSection } from "./AdminAiUsageSection";

interface AdminAiConfigTabProps {
  token: string;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}
interface ModelProxyModelOption {
  id: string;
  name: string;
  provider: string;
}
interface GlossaryDraftRow {
  id: string;
  term: string;
  aliasesText: string;
  spokenForm: string;
  description: string;
}

const LLM_PROVIDER_OPTIONS: Array<{ value: LlmProviderType; label: string; hint: string }> = [
  {
    value: "openai_compatible",
    label: "Universal OpenAI-compatible (Ollama / vLLM / llama.cpp / OpenAI)",
    hint: "Любой локальный или облачный сервер с /v1/chat/completions",
  },
  {
    value: "openrouter",
    label: "OpenRouter",
    hint: "Единый шлюз OpenRouter с поддержкой цепочки fallback-моделей",
  },
  {
    value: "modelproxy",
    label: "ModelProxy (modelproxy.org — GPT, Claude, GLM)",
    hint: "Один API-ключ ModelProxy (mp-...) и выбор модели — без лишних настроек",
  },
  {
    value: "oauth_subscription",
    label: "OAuth 2.0 подписка (OpenAI / Claude / Gemini / Custom)",
    hint: "Подключение по OAuth 2.0 + PKCE с автообновлением refresh_token",
  },
  {
    value: "anthropic",
    label: "Anthropic Claude (нативный API)",
    hint: "Прямой Anthropic Messages API с tool calling",
  },
  {
    value: "gemini",
    label: "Google Gemini (нативный API)",
    hint: "Прямой Generative Language API с function calling",
  },
  {
    value: "local_heuristic",
    label: "Локальный эвристический (без внешнего LLM)",
    hint: "Встроенный оффлайн-движок для тестов и стендов без API-ключа",
  },
];
const DEFAULT_MODELPROXY_MODELS: ModelProxyModelOption[] = (
  [
    ["gpt-5.6-luna", "GPT-5.6-Luna (быстрая, рекомендуемая)", "OpenAI"],
    ["gpt-5.6-sol", "GPT-5.6-Sol", "OpenAI"],
    ["gpt-5.6-terra", "GPT-5.6-Terra", "OpenAI"],
    ["gpt-6-luna", "GPT-6-Luna", "OpenAI"],
    ["gpt-6-sol", "GPT-6-Sol", "OpenAI"],
    ["gpt-6-astra", "GPT-6-Astra", "OpenAI"],
    ["gpt-6.1-terra", "GPT-6.1 Terra", "OpenAI"],
    ["gpt-6.1-sol", "GPT-6.1-Sol", "OpenAI"],
    ["gpt-6.2-sol", "GPT-6.2-Sol", "OpenAI"],
    ["gpt-6.2-astra", "GPT-6.2-Astra", "OpenAI"],
    ["claude-sonnet-4-6", "Claude Sonnet 4.6", "Anthropic"],
    ["claude-sonnet-5", "Claude Sonnet 5", "Anthropic"],
    ["claude-sonnet-5-5", "Claude Sonnet 5.5", "Anthropic"],
    ["claude-haiku-4-5", "Claude Haiku 4.5", "Anthropic"],
    ["claude-haiku-5-5", "Claude Haiku 5.5", "Anthropic"],
    ["claude-opus-4-6", "Claude Opus 4.6", "Anthropic"],
    ["claude-opus-4-8", "Claude Opus 4.8", "Anthropic"],
    ["claude-opus-5", "Claude Opus 5", "Anthropic"],
    ["claude-opus-5-5", "Claude Opus 5.5", "Anthropic"],
    ["claude-fable-5", "Claude Fable 5", "Anthropic"],
    ["claude-fable-5-2", "Claude Fable 5.2", "Anthropic"],
    ["glm-5", "GLM-5", "Z.AI"],
    ["glm-5-turbo", "GLM-5 Turbo", "Z.AI"],
    ["glm-5.3-flash", "GLM-5.3 Flash", "Z.AI"],
    ["glm-5.4", "GLM-5.4", "Z.AI"],
  ] as const
).map(([id, name, provider]) => ({ id, name, provider }));
const STT_MODEL_PRESETS = [
  { id: "gigaam-v3-e2e-ctc", label: "GigaAM v3 E2E (CPU, RU · рекомендуемый)" },
  { id: "gigaam-v2-ctc", label: "GigaAM v2 CTC (CPU, RU)" },
  { id: "Systran/faster-whisper-small", label: "faster-whisper small (API)" },
  { id: "whisper-large-v3-turbo", label: "whisper-large-v3-turbo (API / GPU)" },
];
const TTS_VOICE_GROUPS: Array<{ engine: TtsEngine; label: string }> = [
  { engine: "teratts_v2", label: "TeraTTSv2 (44.1 кГц · ONNX · Open RAIL-M)" },
  { engine: "silero_v5", label: "Silero TTS v5 (48 кГц · ~100 мс · CC-BY-NC)" },
  { engine: "piper", label: "Piper TTS (22 кГц · MIT)" },
  { engine: "edge_neural", label: "Edge Neural (облако)" },
];
const SEC_NAV = [
  { id: "ai-sec-pool", label: "Пул воркеров" },
  { id: "ai-sec-usage", label: "Расходы" },
  { id: "ai-sec-llm", label: "Модель (LLM)" },
  { id: "ai-sec-behavior", label: "Голос и поведение" },
  { id: "ai-sec-speech", label: "Речь (TTS / STT)" },
  { id: "ai-sec-glossary", label: "Глоссарий" },
  { id: "ai-sec-integrations", label: "Jira / Confluence / Поиск" },
  { id: "ai-sec-logs", label: "Логи" },
];
const PLAIN_SAVE_KEYS = [
  "agentName",
  "postProcessOnlyIfRecorded",
  "systemPromptExtra",
  "llmProvider",
  "llmBaseUrl",
  "llmModel",
  "openRouterSiteUrl",
  "openRouterAppName",
  "modelProxyUrl",
  "modelProxyProfile",
  "modelProxyProviderHeader",
  "oauthPreset",
  "oauthApiProtocol",
  "oauthAuthorizeUrl",
  "oauthTokenUrl",
  "oauthApiBaseUrl",
  "oauthClientId",
  "oauthScopes",
  "oauthAccountLabel",
  "clientSttDefault",
  "clientWhisperModel",
  "serverSttEngine",
  "serverSttUrl",
  "serverSttModel",
  "whisperCppBinPath",
  "whisperCppModelPath",
  "ttsEngine",
  "piperBinPath",
  "piperModelPath",
  "ttsApiUrl",
  "ttsVoice",
  "jiraEnabled",
  "jiraDeployment",
  "jiraBaseUrl",
  "jiraAuthType",
  "jiraEmailOrUsername",
  "jiraDefaultProjectKey",
  "jiraDefaultIssueType",
  "jiraAllowSelfSignedTls",
  "confluenceEnabled",
  "confluenceDeployment",
  "confluenceBaseUrl",
  "confluenceAuthType",
  "confluenceEmailOrUsername",
  "confluenceDefaultSpaceKey",
  "confluenceAllowSelfSignedTls",
  "webSearchEnabled",
  "webFetchEnabled",
  "webSearchProvider",
  "webSearchBaseUrl",
  "poolMode",
] as const satisfies ReadonlyArray<keyof AiAgentPublicConfigDTO & keyof UpdateAiAgentConfigInput>;
const NUM_SAVE_KEYS = [
  "heartbeatIntervalSec",
  "proactiveConfidenceThreshold",
  "silenceWaitMs",
  "maxSilenceWaitMs",
  "llmTemperature",
  "ttsSpeed",
  "webSearchMaxResults",
  "poolMinWorkers",
  "poolMaxWorkers",
  "poolDesiredWorkers",
  "poolMaxSessionsPerWorker",
  "poolScaleUpUtilizationPct",
  "poolScaleDownIdleSec",
  "poolMaxConcurrentPostProcess",
] as const satisfies ReadonlyArray<keyof AiAgentPublicConfigDTO & keyof UpdateAiAgentConfigInput>;
const EMPTY_SECRETS = {
  llmApiKey: "",
  modelProxyApiKey: "",
  oauthClientSecret: "",
  serverSttApiKey: "",
  ttsApiKey: "",
  jiraToken: "",
  confluenceToken: "",
  webSearchApiKey: "",
};
const CTRL =
  "h-9 w-full min-w-0 rounded-xl border border-white/10 bg-slate-900/90 px-3 text-xs text-white placeholder:text-slate-500 transition focus:border-violet-400/60 focus:outline-none focus:ring-1 focus:ring-violet-400/30";
const TEXTAREA =
  "w-full min-w-0 rounded-xl border border-white/10 bg-slate-900/90 px-3 py-2 text-xs text-white placeholder:text-slate-500 transition focus:border-violet-400/60 focus:outline-none focus:ring-1 focus:ring-violet-400/30";
const BTN_SEC =
  "inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer transition";

function SavedBadge({ saved, optional = false }: { saved: boolean; optional?: boolean }) {
  return saved ? (
    <span className="inline-flex items-center rounded-md border border-emerald-400/25 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
      Сохранён
    </span>
  ) : optional ? (
    <span className="text-[10px] text-slate-500">опц.</span>
  ) : null;
}
function Field({
  label,
  badge,
  action,
  className = "",
  children,
}: {
  label: string;
  badge?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const header = (
    <span className="flex items-center justify-between gap-2 min-w-0 leading-snug text-slate-300">
      <span className="min-w-0 break-words">{label}</span>
      {badge != null && <span className="shrink-0">{badge}</span>}
      {action != null && <span className="shrink-0">{action}</span>}
    </span>
  );
  return (
    <div className={`flex flex-col justify-end gap-1.5 min-w-0 text-xs ${className}`}>
      {header}
      {children}
    </div>
  );
}
function SwitchToggle({
  testId,
  checked,
  onChange,
}: {
  testId: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="relative inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
      />
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition ${checked ? "border-emerald-400/50 bg-emerald-500/30" : "border-white/15 bg-slate-800"}`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${checked ? "translate-x-4 bg-emerald-300" : "translate-x-1 bg-slate-400"}`}
        />
      </span>
      <span className={checked ? "text-emerald-200 font-medium" : "text-slate-400"}>
        {checked ? "Вкл" : "Выкл"}
      </span>
    </label>
  );
}
function SectionCard({
  id,
  testId,
  icon,
  title,
  subtitle,
  headerRight,
  bodyClassName = "space-y-4",
  children,
}: {
  id: string;
  testId?: string;
  icon: ReactNode;
  title: string;
  subtitle: string;
  headerRight?: ReactNode;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      data-testid={testId}
      className="scroll-mt-4 rounded-2xl border border-white/[0.08] bg-surface p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-white min-w-0">
          {icon}
          {title}
        </div>
        {headerRight}
      </div>
      <p className="text-xs text-slate-400 -mt-2">{subtitle}</p>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

const toGlossaryDrafts = (entries?: GlossaryEntryDTO[]): GlossaryDraftRow[] =>
  Array.isArray(entries)
    ? entries.map((e, i) => ({
        id: `glossary-${i}-${e.term}`,
        term: e.term ?? "",
        aliasesText: Array.isArray(e.aliases) ? e.aliases.join(", ") : "",
        spokenForm: e.spokenForm ?? "",
        description: e.description ?? "",
      }))
    : [];
const toGlossaryEntries = (drafts: GlossaryDraftRow[]): GlossaryEntryDTO[] =>
  drafts
    .map((r): GlossaryEntryDTO | null => {
      const term = r.term.trim();
      if (!term) return null;
      const aliases = r.aliasesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);
      const sf = r.spokenForm.trim();
      const desc = r.description.trim();
      return {
        term,
        aliases,
        ...(sf ? { spokenForm: sf } : {}),
        ...(desc ? { description: desc } : {}),
      };
    })
    .filter((item): item is GlossaryEntryDTO => item !== null)
    .slice(0, 100);
const tryOrigin = (rawUrl?: string | null): string | null => {
  if (!rawUrl?.trim()) return null;
  try {
    return new URL(rawUrl.trim(), window.location.origin).origin;
  } catch {
    return null;
  }
};

export function AdminAiConfigTab({ token, onNotice, onError }: AdminAiConfigTabProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [config, setConfig] = useState<AiAgentPublicConfigDTO | null>(null);
  const [presets, setPresets] = useState<OAuthPresetDTO[]>([]);
  const [toolLogs, setToolLogs] = useState<AgentToolExecutionDTO[]>([]);
  const [pool, setPool] = useState<AgentPoolStatusDTO | null>(null);
  const [poolScaling, setPoolScaling] = useState(false);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);
  const [modelProxyModels, setModelProxyModels] =
    useState<ModelProxyModelOption[]>(DEFAULT_MODELPROXY_MODELS);
  const [loadingMpModels, setLoadingMpModels] = useState(false);
  const [ttsPreviewInfo, setTtsPreviewInfo] = useState<{
    engine: string;
    voice: string;
    latencyMs: number;
  } | null>(null);
  const [sttTestInfo, setSttTestInfo] = useState<{
    engine: string;
    model: string;
    latencyMs: number;
    detail: string;
  } | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [secrets, setSecrets] = useState(EMPTY_SECRETS);
  const [wakeWordsText, setWakeWordsText] = useState("");
  const [fallbackModelsText, setFallbackModelsText] = useState("");
  const [glossaryDrafts, setGlossaryDrafts] = useState<GlossaryDraftRow[]>([]);
  const [directOAuthToken, setDirectOAuthToken] = useState("");
  const [directOAuthRefresh, setDirectOAuthRefresh] = useState("");
  const [oauthLabel, setOauthLabel] = useState("");
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const oauthExpectedOriginRef = useRef<string | null>(null);
  const desktopServerOriginRef = useRef<string | null>(null);

  const setSecret = (k: keyof typeof EMPTY_SECRETS, v: string) =>
    setSecrets((p) => ({ ...p, [k]: v }));
  const serializeDraft = useCallback(
    (
      cfg: AiAgentPublicConfigDTO | null,
      wakeText: string,
      fbText: string,
      rows: GlossaryDraftRow[],
    ) =>
      cfg
        ? JSON.stringify({
            cfg,
            wakeText,
            fbText,
            rows: rows.map(({ term, aliasesText, spokenForm, description }) => ({
              term,
              aliasesText,
              spokenForm,
              description,
            })),
          })
        : "",
    [],
  );
  const applyConfigState = useCallback(
    (cfg: AiAgentPublicConfigDTO) => {
      const wake = cfg.wakeWords.join(", ");
      const fb = cfg.llmFallbackModels.join(", ");
      const gl = toGlossaryDrafts(cfg.glossary);
      setConfig(cfg);
      setWakeWordsText(wake);
      setFallbackModelsText(fb);
      setGlossaryDrafts(gl);
      setSavedSnapshot(serializeDraft(cfg, wake, fb, gl));
    },
    [serializeDraft],
  );
  const refreshPool = useCallback(async () => {
    try {
      setPool((await api.getAdminAiPool(token)).pool);
    } catch {
      /* transient */
    }
  }, [token]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, logsRes, poolRes] = await Promise.all([
        api.getAdminAiConfig(token),
        api.getAdminAiToolLogs(token),
        api.getAdminAiPool(token).catch(() => ({ pool: null })),
      ]);
      applyConfigState(cfgRes.config);
      setPresets(cfgRes.oauthPresets);
      setOauthLabel(cfgRes.config.oauthAccountLabel || "");
      setToolLogs(logsRes.logs);
      setPool(poolRes.pool);
      setUsageRefreshKey((k) => k + 1);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось загрузить настройки ИИ-агента");
    } finally {
      setLoading(false);
    }
  }, [token, onError, applyConfigState]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);
  useEffect(() => {
    let id: number | null = null;
    const syncTimer = () => {
      if (document.hidden) {
        if (id !== null) {
          window.clearInterval(id);
          id = null;
        }
      } else {
        void refreshPool();
        if (id === null) id = window.setInterval(() => void refreshPool(), 5_000);
      }
    };
    syncTimer();
    document.addEventListener("visibilitychange", syncTimer);
    return () => {
      document.removeEventListener("visibilitychange", syncTimer);
      if (id !== null) window.clearInterval(id);
    };
  }, [refreshPool]);
  useEffect(() => {
    getDesktopBridge()
      ?.getInfo()
      .then((info: LsmDesktopInfo) => {
        desktopServerOriginRef.current = tryOrigin(info?.serverUrl);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const allowed = new Set<string>([window.location.origin]);
      for (const u of [
        oauthExpectedOriginRef.current,
        desktopServerOriginRef.current,
        tryOrigin(
          (import.meta.env.VITE_API_PUBLIC_URL as string | undefined) ||
            (import.meta.env.VITE_API_URL as string | undefined),
        ),
      ])
        if (u) allowed.add(u);
      if (
        allowed.has(ev.origin) &&
        ev.data &&
        typeof ev.data === "object" &&
        ev.data.type === "lsm:ai-oauth-connected"
      ) {
        onNotice("OAuth-подписка успешно подключена!");
        void loadAll();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [loadAll, onNotice]);
  useEffect(
    () => () => {
      if (previewAudioRef.current) {
        try {
          previewAudioRef.current.pause();
          previewAudioRef.current.removeAttribute("src");
        } catch {}
        previewAudioRef.current = null;
      }
    },
    [],
  );

  const isDirty = useMemo(
    () =>
      Boolean(config && savedSnapshot) &&
      (Object.values(secrets).some((v) => v.trim().length > 0) ||
        serializeDraft(config, wakeWordsText, fallbackModelsText, glossaryDrafts) !==
          savedSnapshot),
    [
      config,
      savedSnapshot,
      wakeWordsText,
      fallbackModelsText,
      glossaryDrafts,
      secrets,
      serializeDraft,
    ],
  );
  useEffect(() => {
    if (!isDirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [isDirty]);

  const patchLocal = <K extends keyof AiAgentPublicConfigDTO>(
    key: K,
    val: AiAgentPublicConfigDTO[K],
  ) => setConfig((p) => (p ? { ...p, [key]: val } : p));
  const patchGlossaryRow = (id: string, patch: Partial<GlossaryDraftRow>) =>
    setGlossaryDrafts((p) => p.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const handleSelectOAuthPreset = (presetId: OAuthProviderPreset) => {
    const p = presets.find((item) => item.id === presetId);
    setConfig((prev) =>
      prev
        ? {
            ...prev,
            oauthPreset: presetId,
            ...(p && presetId !== "custom"
              ? {
                  oauthApiProtocol: p.apiProtocol,
                  oauthAuthorizeUrl: p.authorizeUrl,
                  oauthTokenUrl: p.tokenUrl,
                  oauthApiBaseUrl: p.apiBaseUrl,
                  oauthScopes: p.defaultScopes,
                  llmModel: p.defaultModel || prev.llmModel,
                }
              : {}),
          }
        : prev,
    );
  };

  if (loading || !config)
    return (
      <div className="flex items-center justify-center py-16 text-sm text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Загрузка настроек «Плюшкина»...
      </div>
    );

  const handleSave = async () => {
    if (
      glossaryDrafts.some(
        (r) =>
          !r.term.trim() &&
          Boolean(r.aliasesText.trim() || r.spokenForm.trim() || r.description.trim()),
      )
    ) {
      onError("Укажите основной термин для всех заполненных строк корпоративного глоссария");
      return;
    }
    setSaving(true);
    try {
      const wakeWords = wakeWordsText
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const payload: UpdateAiAgentConfigInput = {
        ...Object.fromEntries(PLAIN_SAVE_KEYS.map((k) => [k, config[k]])),
        ...Object.fromEntries(NUM_SAVE_KEYS.map((k) => [k, Number(config[k])])),
        wakeWords: wakeWords.length > 0 ? wakeWords : ["плюшкин"],
        llmFallbackModels: fallbackModelsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        llmFastModel: config.llmFastModel.trim(),
        ttsModel: config.ttsModel.trim(),
        glossary: toGlossaryEntries(glossaryDrafts),
        ...Object.fromEntries(
          Object.entries(secrets)
            .filter(([, v]) => v.trim())
            .map(([k, v]) => [k, v.trim()]),
        ),
      };
      const res = await api.updateAdminAiConfig(token, payload);
      applyConfigState(res.config);
      setSecrets(EMPTY_SECRETS);
      onNotice("Настройки ИИ-агента «Плюшкин» сохранены (секреты зашифрованы AES-256-GCM)");
      window.setTimeout(() => void refreshPool(), 500);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка сохранения конфигурации ИИ");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (kind: "llm" | "jira" | "confluence" | "web") => {
    setTesting(kind);
    try {
      const res =
        kind === "llm"
          ? await api.testAdminAiLlm(token, {
              llmProvider: config.llmProvider,
              llmBaseUrl: config.llmBaseUrl,
              llmModel: config.llmModel,
              apiKey:
                (config.llmProvider === "modelproxy"
                  ? secrets.modelProxyApiKey
                  : secrets.llmApiKey
                ).trim() || undefined,
              llmApiKey: secrets.llmApiKey.trim() || undefined,
              llmCustomHeaders: config.llmCustomHeaders,
              openRouterSiteUrl: config.openRouterSiteUrl,
              openRouterAppName: config.openRouterAppName,
              modelProxyUrl: config.modelProxyUrl,
              modelProxyApiKey: secrets.modelProxyApiKey.trim() || undefined,
              oauthPreset: config.oauthPreset,
              oauthApiProtocol: config.oauthApiProtocol,
              oauthApiBaseUrl: config.oauthApiBaseUrl,
            })
          : kind === "jira"
            ? await api.testAdminAiJira(token, {
                jiraDeployment: config.jiraDeployment,
                jiraBaseUrl: config.jiraBaseUrl,
                jiraAuthType: config.jiraAuthType,
                jiraEmailOrUsername: config.jiraEmailOrUsername,
                jiraToken: secrets.jiraToken.trim() || undefined,
                jiraAllowSelfSignedTls: config.jiraAllowSelfSignedTls,
              })
            : kind === "web"
              ? await api.testAdminAiWeb(token, {
                  webSearchProvider: config.webSearchProvider,
                  webSearchBaseUrl: config.webSearchBaseUrl,
                  webSearchApiKey: secrets.webSearchApiKey.trim() || undefined,
                })
              : await api.testAdminAiConfluence(token, {
                  confluenceDeployment: config.confluenceDeployment,
                  confluenceBaseUrl: config.confluenceBaseUrl,
                  confluenceAuthType: config.confluenceAuthType,
                  confluenceEmailOrUsername: config.confluenceEmailOrUsername,
                  confluenceToken: secrets.confluenceToken.trim() || undefined,
                  confluenceAllowSelfSignedTls: config.confluenceAllowSelfSignedTls,
                });
      if (res.ok) onNotice(res.detail || "Проверка соединения успешна");
      else onError(res.error || "Проверка соединения не пройдена");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка проверки соединения");
    } finally {
      setTesting(null);
    }
  };

  const handleTestTts = async () => {
    setTesting("tts");
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.removeAttribute("src");
      } catch {}
      previewAudioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    try {
      const res = await api.testAdminAiTts(token, {
        ttsEngine: config.ttsEngine,
        ttsVoice: config.ttsVoice,
        ttsSpeed: Number(config.ttsSpeed),
        ttsApiUrl: config.ttsApiUrl,
        ttsApiKey: secrets.ttsApiKey.trim() || undefined,
        ttsModel: config.ttsModel,
        piperModelPath: config.piperModelPath,
      });
      if (!res.ok) {
        onError(res.error || "Ошибка синтеза тестовой фразы TTS");
        return;
      }
      const engineUsed = res.ttsEngine || config.ttsEngine;
      const voiceUsed = res.voiceUsed || (res as { voice?: string }).voice || config.ttsVoice;
      const latencyMs = res.latencyMs ?? 0;
      setTtsPreviewInfo({ engine: engineUsed, voice: voiceUsed, latencyMs });
      if (res.audioBase64 && res.audioMimeType) {
        const audio = new Audio(`data:${res.audioMimeType};base64,${res.audioBase64}`);
        previewAudioRef.current = audio;
        await audio.play().catch(() => {});
      } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(
          "Привет! Я Плюшкин, ваш корпоративный ИИ-ассистент.",
        );
        u.lang = "ru-RU";
        u.rate = Math.min(2, Math.max(0.5, Number(config.ttsSpeed) || 1));
        window.speechSynthesis.speak(u);
      }
      onNotice(`TTS OK · движок: ${engineUsed} · голос: ${voiceUsed} · ${latencyMs} мс`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка тестирования TTS");
    } finally {
      setTesting(null);
    }
  };

  const handleTestStt = async () => {
    setTesting("stt");
    setSttTestInfo(null);
    try {
      const res = await api.testAdminAiStt(token, {
        serverSttEngine: config.serverSttEngine,
        serverSttUrl: config.serverSttUrl,
        serverSttApiKey: secrets.serverSttApiKey.trim() || undefined,
        serverSttModel: config.serverSttModel,
        whisperCppModelPath: config.whisperCppModelPath,
      });
      if (!res.ok) {
        onError(res.error || res.detail || "Серверный STT не прошёл проверку");
        return;
      }
      const engineUsed = res.engine || config.serverSttEngine;
      const modelUsed = res.model || config.serverSttModel;
      const latencyMs = res.latencyMs ?? 0;
      const detail = res.detail || `Серверный STT OK · ${engineUsed} · ${modelUsed}`;
      setSttTestInfo({ engine: engineUsed, model: modelUsed, latencyMs, detail });
      onNotice(`${detail} (${latencyMs} мс)`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка тестирования STT");
    } finally {
      setTesting(null);
    }
  };

  const runSimpleAction = async (fn: () => Promise<void>, fallbackErr: string) => {
    try {
      await fn();
    } catch (err) {
      onError(err instanceof Error ? err.message : fallbackErr);
    }
  };
  const handleRefreshModelProxyModels = async () => {
    setLoadingMpModels(true);
    await runSimpleAction(async () => {
      const res = await api.fetchModelProxyModels(
        token,
        secrets.modelProxyApiKey.trim() || undefined,
      );
      if (res.models?.length) {
        setModelProxyModels(res.models);
        onNotice(`Загружено моделей ModelProxy: ${res.models.length} (${res.source})`);
      }
    }, "Не удалось обновить список моделей ModelProxy");
    setLoadingMpModels(false);
  };
  const handlePoolScale = async (
    action: "scale_up" | "scale_down" | "set_desired" | "drain_worker",
    extra?: { desiredWorkers?: number; workerId?: string },
  ) => {
    setPoolScaling(true);
    await runSimpleAction(async () => {
      const res = await api.scaleAdminAiPool(token, { action, ...extra });
      setPool(res.pool);
      setConfig((p) => (p ? { ...p, poolDesiredWorkers: res.pool.desiredWorkers } : p));
      onNotice(`Пул «Плюшкин» обновлён: активных воркеров ${res.pool.activeWorkers}`);
    }, "Не удалось масштабировать пул воркеров");
    setPoolScaling(false);
  };

  const activeProviderMeta = LLM_PROVIDER_OPTIONS.find((opt) => opt.value === config.llmProvider);
  const selectedTtsPreset = findTtsVoicePreset(config.ttsVoice);
  const wakeWordsCount = wakeWordsText
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length >= 2).length;

  const renderAtlassian = (kind: "jira" | "confluence") => {
    const isJira = kind === "jira";
    const enabled = isJira ? config.jiraEnabled : config.confluenceEnabled;
    const baseUrl = isJira ? config.jiraBaseUrl : config.confluenceBaseUrl;
    const hasTok = isJira ? config.hasJiraToken : config.hasConfluenceToken;
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <BookOpen className={`h-4 w-4 ${isJira ? "text-blue-400" : "text-cyan-400"}`} />
            {isJira ? "Jira (задачи и тикеты)" : "Confluence (база знаний и поиск)"}
          </div>
          <div className="flex items-center gap-2">
            <SwitchToggle
              testId={`admin-ai-${kind}-enabled`}
              checked={enabled}
              onChange={(v) => patchLocal(isJira ? "jiraEnabled" : "confluenceEnabled", v)}
            />
            <button
              type="button"
              onClick={() => void handleTest(kind)}
              aria-label={isJira ? "Проверить Jira" : "Проверить Confluence"}
              disabled={testing !== null || !baseUrl.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
            >
              {testing === kind ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3 w-3" />
              )}
              Проверить
            </button>
          </div>
        </div>
        <div
          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 transition-opacity ${enabled ? "opacity-100" : "opacity-65 hover:opacity-100"}`}
        >
          <Field label="Развёртывание">
            <select
              value={isJira ? config.jiraDeployment : config.confluenceDeployment}
              onChange={(e) =>
                patchLocal(
                  isJira ? "jiraDeployment" : "confluenceDeployment",
                  e.target.value as AtlassianDeployment,
                )
              }
              className={CTRL}
            >
              <option value="server_dc">On-Premise Server / Data Center</option>
              <option value="cloud">Atlassian Cloud</option>
            </select>
          </Field>
          <Field label="Авторизация">
            <select
              value={isJira ? config.jiraAuthType : config.confluenceAuthType}
              onChange={(e) =>
                patchLocal(
                  isJira ? "jiraAuthType" : "confluenceAuthType",
                  e.target.value as AtlassianAuthType,
                )
              }
              className={CTRL}
            >
              <option value="pat">Personal Access Token (PAT)</option>
              <option value="basic">Basic (Логин + Пароль)</option>
              <option value="cloud_api_token">Cloud API Token (Email + Token)</option>
            </select>
          </Field>
          <Field label="Base URL" className="sm:col-span-2">
            <input
              type="text"
              data-testid={`admin-ai-${kind}-url`}
              value={baseUrl}
              onChange={(e) =>
                patchLocal(isJira ? "jiraBaseUrl" : "confluenceBaseUrl", e.target.value)
              }
              placeholder={
                isJira
                  ? "https://jira.company.local или https://company.atlassian.net"
                  : "https://confluence.company.local или https://company.atlassian.net/wiki"
              }
              className={CTRL}
            />
          </Field>
          <Field label="Email / Логин">
            <input
              type="text"
              value={isJira ? config.jiraEmailOrUsername : config.confluenceEmailOrUsername}
              onChange={(e) =>
                patchLocal(
                  isJira ? "jiraEmailOrUsername" : "confluenceEmailOrUsername",
                  e.target.value,
                )
              }
              placeholder="bot@company.local"
              className={CTRL}
            />
          </Field>
          <Field label="PAT / API Token" badge={<SavedBadge saved={hasTok} />}>
            <input
              type="password"
              value={isJira ? secrets.jiraToken : secrets.confluenceToken}
              onChange={(e) => setSecret(isJira ? "jiraToken" : "confluenceToken", e.target.value)}
              placeholder={hasTok ? "••••••••" : "Токен"}
              className={CTRL}
            />
          </Field>
          {isJira ? (
            <>
              <Field label="Проект по умолчанию">
                <input
                  type="text"
                  value={config.jiraDefaultProjectKey}
                  onChange={(e) => patchLocal("jiraDefaultProjectKey", e.target.value)}
                  placeholder="LSM"
                  className={CTRL}
                />
              </Field>
              <Field label="Тип задачи">
                <input
                  type="text"
                  value={config.jiraDefaultIssueType}
                  onChange={(e) => patchLocal("jiraDefaultIssueType", e.target.value)}
                  placeholder="Task"
                  className={CTRL}
                />
              </Field>
            </>
          ) : (
            <Field label="Пространство по умолчанию (Space Key)" className="sm:col-span-2">
              <input
                type="text"
                value={config.confluenceDefaultSpaceKey}
                onChange={(e) => patchLocal("confluenceDefaultSpaceKey", e.target.value)}
                placeholder="ENG"
                className={CTRL}
              />
            </Field>
          )}
        </div>
        <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={isJira ? config.jiraAllowSelfSignedTls : config.confluenceAllowSelfSignedTls}
            onChange={(e) =>
              patchLocal(
                isJira ? "jiraAllowSelfSignedTls" : "confluenceAllowSelfSignedTls",
                e.target.checked,
              )
            }
            className="mt-0.5 rounded border-white/20 bg-slate-900"
          />
          <span>Разрешить self-signed TLS (внутренний корпоративный CA)</span>
        </label>
      </div>
    );
  };

  return (
    <div data-testid="admin-ai-config-tab" className="space-y-5 min-w-0">
      <div className="rounded-2xl border border-violet-500/25 bg-gradient-to-r from-violet-950/60 via-surface to-indigo-950/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/20 text-violet-300 ring-1 ring-violet-400/30">
              <Bot className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-white">
                  ИИ-агент «{config.agentName.trim() || "Плюшкин"}»
                </h2>
                {isDirty ? (
                  <span
                    data-testid="admin-ai-dirty-badge"
                    className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200"
                  >
                    Есть несохранённые изменения
                  </span>
                ) : (
                  <span className="rounded-full border border-emerald-400/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    Синхронизировано
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Голосовой участник встреч + ассистент чатов. Провайдер:{" "}
                <span className="text-slate-200 font-medium">
                  {activeProviderMeta?.label.split(" (")[0] ?? config.llmProvider}
                </span>
                {config.llmModel ? (
                  <>
                    {" "}
                    · <code className="text-violet-300">{config.llmModel}</code>
                  </>
                ) : null}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" onClick={() => void loadAll()} className={BTN_SEC}>
              <RefreshCw className="h-3.5 w-3.5" />
              Обновить
            </button>
            <button
              type="button"
              data-testid="admin-ai-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50 transition ${isDirty ? "bg-violet-600 hover:bg-violet-500 shadow-lg shadow-violet-600/25 ring-1 ring-violet-400/50" : "bg-violet-600/80 hover:bg-violet-500"}`}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? "Сохранение..." : "Сохранить всё"}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 border-t border-white/[0.06] pt-2.5">
          {SEC_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() =>
                document
                  .getElementById(item.id)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
              className="shrink-0 whitespace-nowrap rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300 hover:border-violet-400/35 hover:bg-violet-500/15 hover:text-white transition cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <SectionCard
        id="ai-sec-pool"
        testId="admin-ai-pool-section"
        icon={<Server className="h-4 w-4 text-emerald-400" />}
        title="Пул воркеров «Плюшкина» и масштабирование"
        subtitle="Автоматическое и ручное масштабирование процессов для одновременной работы в десятках встреч и быстрой постобработки STT."
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${pool?.available ? "border border-emerald-400/30 bg-emerald-500/15 text-emerald-200" : "border border-rose-400/30 bg-rose-500/15 text-rose-200"}`}
            >
              <Activity className="h-3 w-3" />
              {pool?.available
                ? `Онлайн · ${pool.activeWorkers} ворк. · ${pool.totalMemoryRssMb} МБ RAM`
                : `Оффлайн${pool?.error ? ` · ${pool.error}` : ""}`}
            </span>
            <button
              type="button"
              data-testid="admin-ai-pool-scale-down"
              disabled={poolScaling || !pool?.available || pool.activeWorkers <= pool.minWorkers}
              onClick={() => void handlePoolScale("scale_down")}
              title="Уменьшить пул на 1 воркер"
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
            >
              <Minus className="h-3 w-3" />
              -1 воркер
            </button>
            <button
              type="button"
              data-testid="admin-ai-pool-scale-up"
              disabled={poolScaling || !pool?.available || pool.activeWorkers >= pool.maxWorkers}
              onClick={() => void handlePoolScale("scale_up")}
              title="Добавить 1 воркер в пул"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              +1 воркер
            </button>
          </div>
        }
      >
        {pool?.available && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="text-[11px] text-slate-400">Активные воркеры</div>
              <div
                data-testid="admin-ai-pool-workers-count"
                className="mt-1 text-lg font-bold text-white"
              >
                {pool.activeWorkers}{" "}
                <span className="text-xs font-normal text-slate-400">/ {pool.maxWorkers} макс</span>
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="text-[11px] text-slate-400">Активных встреч / слотов</div>
              <div
                data-testid="admin-ai-pool-sessions-count"
                className="mt-1 text-lg font-bold text-violet-200"
              >
                {pool.totalActiveSessions}{" "}
                <span className="text-xs font-normal text-slate-400">
                  / {pool.totalCapacity} слотов
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Утилизация</span>
                <span>{pool.utilizationPct}%</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${pool.utilizationPct >= pool.scaleUpUtilizationPct ? "bg-amber-400" : "bg-emerald-400"}`}
                  style={{ width: `${Math.min(100, pool.utilizationPct)}%` }}
                />
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="text-[11px] text-slate-400">Память / Пост-STT</div>
              <div className="mt-1 text-lg font-bold text-sky-200">
                {pool.totalMemoryRssMb} МБ · {pool.activePostProcessJobs} STT
              </div>
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Режим масштабирования">
            <select
              data-testid="admin-ai-pool-mode"
              value={config.poolMode}
              onChange={(e) => patchLocal("poolMode", e.target.value as AgentPoolMode)}
              className={CTRL}
            >
              <option value="auto">Авто под загрузку (Autoscaling)</option>
              <option value="manual">Ручное (фиксированное число)</option>
            </select>
          </Field>
          {(
            [
              ["Мин. воркеров (1–16)", "poolMinWorkers", 1, 16],
              ["Макс. воркеров (1–32)", "poolMaxWorkers", 1, 32],
              ["Встреч на 1 воркера", "poolMaxSessionsPerWorker", 1, 32],
              ["Порог авто-роста (%)", "poolScaleUpUtilizationPct", 30, 95],
              ["Простой до сжатия (сек)", "poolScaleDownIdleSec", 15, 3600],
            ] as const
          ).map(([lbl, key, min, max]) => (
            <Field key={key} label={lbl}>
              <input
                type="number"
                min={min}
                max={max}
                value={config[key]}
                onChange={(e) => patchLocal(key, Number(e.target.value))}
                className={CTRL}
              />
            </Field>
          ))}
          <Field
            label="Целевое число воркеров"
            badge={
              <span className="text-[10px] text-slate-500">
                {config.poolMode === "manual" ? "manual" : "авто"}
              </span>
            }
          >
            <input
              type="number"
              min={1}
              max={32}
              value={config.poolDesiredWorkers}
              onChange={(e) => patchLocal("poolDesiredWorkers", Number(e.target.value))}
              className={`${CTRL} ${config.poolMode === "auto" ? "opacity-65" : ""}`}
            />
          </Field>
          <Field label="Лимит STT-записей">
            <input
              type="number"
              min={1}
              max={16}
              value={config.poolMaxConcurrentPostProcess}
              onChange={(e) => patchLocal("poolMaxConcurrentPostProcess", Number(e.target.value))}
              className={CTRL}
            />
          </Field>
        </div>
        {pool?.workers && pool.workers.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Запущенные экземпляры «Плюшкина» ({pool.workers.length})
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {pool.workers.map((w) => (
                <div
                  key={w.workerId}
                  data-testid={`admin-ai-worker-${w.workerId}`}
                  className="rounded-xl border border-white/10 bg-slate-900/70 p-3 text-xs space-y-1.5 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="truncate font-mono font-semibold text-white">
                      {w.workerId}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${w.status === "ready" ? "bg-emerald-500/20 text-emerald-200" : w.status === "busy" ? "bg-amber-500/20 text-amber-200" : "bg-slate-600/30 text-slate-300"}`}
                    >
                      {w.status} · PID {w.pid ?? "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      Встреч:{" "}
                      <strong className="text-slate-200">
                        {w.activeSessions}/{w.maxSessions}
                      </strong>
                    </span>
                    <span>{w.memoryRssMb} МБ RAM</span>
                    <span>простой {w.idleSec}с</span>
                  </div>
                  {w.meetings.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {w.meetings.map((m) => (
                        <span
                          key={m.sessionId}
                          className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-200"
                        >
                          {m.meetingId.slice(0, 8)}… ({m.utterances} реп.)
                        </span>
                      ))}
                    </div>
                  )}
                  {w.status !== "draining" && pool.activeWorkers > pool.minWorkers && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        disabled={poolScaling}
                        onClick={() =>
                          void handlePoolScale("drain_worker", { workerId: w.workerId })
                        }
                        className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-40"
                      >
                        Мягко вывести (drain)
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        {pool?.recentEvents && pool.recentEvents.length > 0 && (
          <div className="rounded-xl border border-white/[0.06] bg-slate-950/50 p-3 space-y-1">
            <div className="text-[11px] font-medium text-slate-400">
              Последние события масштабирования
            </div>
            {pool.recentEvents.slice(0, 6).map((ev) => (
              <div
                key={`${ev.timestamp}-${ev.action}-${ev.fromWorkers}-${ev.toWorkers}-${ev.reason}`}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300"
              >
                <span>
                  <code className="text-emerald-300">{ev.action}</code> {ev.fromWorkers} →{" "}
                  {ev.toWorkers} ворк. · {ev.reason}
                </span>
                <span className="text-slate-500">
                  {new Date(ev.timestamp).toLocaleTimeString("ru-RU")}
                </span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <div id="ai-sec-usage" className="scroll-mt-4">
        <AdminAiUsageSection
          token={token}
          refreshKey={usageRefreshKey}
          onNotice={onNotice}
          onError={onError}
        />
      </div>

      <SectionCard
        id="ai-sec-llm"
        icon={<Cpu className="h-4 w-4 text-violet-400" />}
        title="Провайдер и модель LLM"
        subtitle="Поддержка универсальных OpenAI-compatible серверов, OpenRouter, ModelProxy, OAuth 2.0, Anthropic и Gemini."
        headerRight={
          <button
            type="button"
            data-testid="admin-ai-test-llm-btn"
            disabled={testing !== null}
            onClick={() => void handleTest("llm")}
            className={BTN_SEC}
          >
            {testing === "llm" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <FlaskConical className="h-3 w-3" />
            )}
            Проверить LLM
          </button>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field label="Провайдер LLM">
            <select
              data-testid="admin-ai-llm-provider"
              value={config.llmProvider}
              onChange={(e) => {
                const next = e.target.value as LlmProviderType;
                patchLocal("llmProvider", next);
                if (next === "modelproxy") {
                  if (!config.modelProxyUrl || config.modelProxyUrl.includes("api.openai.com"))
                    patchLocal("modelProxyUrl", "https://api.modelproxy.org/v1");
                  if (
                    !config.llmModel ||
                    !DEFAULT_MODELPROXY_MODELS.some((m) => m.id === config.llmModel)
                  )
                    patchLocal("llmModel", "gpt-5.6-luna");
                } else if (
                  next === "openrouter" &&
                  (!config.llmBaseUrl || config.llmBaseUrl.includes("localhost"))
                )
                  patchLocal("llmBaseUrl", "https://openrouter.ai/api/v1");
              }}
              className={CTRL}
            >
              {LLM_PROVIDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>
          {config.llmProvider === "modelproxy" ? (
            <Field
              label="Модель"
              action={
                <button
                  type="button"
                  data-testid="admin-ai-modelproxy-refresh-models"
                  disabled={
                    loadingMpModels ||
                    (!secrets.modelProxyApiKey.trim() && !config.hasModelProxyApiKey)
                  }
                  onClick={() => void handleRefreshModelProxyModels()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200 disabled:opacity-45 cursor-pointer"
                >
                  {loadingMpModels ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  Обновить
                </button>
              }
            >
              <select
                data-testid="admin-ai-llm-model"
                value={config.llmModel}
                onChange={(e) => patchLocal("llmModel", e.target.value)}
                className={CTRL}
              >
                {!modelProxyModels.some((m) => m.id === config.llmModel) && config.llmModel && (
                  <option value={config.llmModel}>{config.llmModel}</option>
                )}
                {Array.from(new Set(modelProxyModels.map((m) => m.provider))).map((prov) => (
                  <optgroup key={prov} label={prov}>
                    {modelProxyModels
                      .filter((m) => m.provider === prov)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.id})
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </Field>
          ) : (
            <Field
              label="Модель"
              badge={<span className="text-[10px] text-slate-500">primary</span>}
            >
              <input
                type="text"
                data-testid="admin-ai-llm-model"
                value={config.llmModel}
                onChange={(e) => patchLocal("llmModel", e.target.value)}
                placeholder="qwen2.5:14b / gpt-4o / claude-sonnet-4-5"
                className={CTRL}
              />
            </Field>
          )}
        </div>
        {config.llmProvider === "modelproxy" ? (
          <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px] text-slate-400">
            <span className="text-sky-300 font-medium">ModelProxy:</span> запросы идут через{" "}
            <code className="text-slate-300">https://api.modelproxy.org/v1</code>; достаточно одного
            ключа ниже и выбора модели из списка.
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">{activeProviderMeta?.hint}</p>
        )}
        {config.llmProvider === "modelproxy" && (
          <Field
            label="API-ключ ModelProxy"
            badge={<SavedBadge saved={config.hasModelProxyApiKey} />}
          >
            <input
              type="password"
              data-testid="admin-ai-modelproxy-key"
              value={secrets.modelProxyApiKey}
              onChange={(e) => setSecret("modelProxyApiKey", e.target.value)}
              placeholder={
                config.hasModelProxyApiKey
                  ? "•••••••••••• (ключ сохранён, оставьте пустым чтобы не менять)"
                  : "mp-..."
              }
              className={CTRL}
            />
          </Field>
        )}
        {config.llmProvider !== "modelproxy" &&
          config.llmProvider !== "oauth_subscription" &&
          config.llmProvider !== "local_heuristic" && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Base URL">
                <input
                  type="text"
                  value={config.llmBaseUrl}
                  onChange={(e) => patchLocal("llmBaseUrl", e.target.value)}
                  placeholder="http://localhost:11434/v1 или https://openrouter.ai/api/v1"
                  className={CTRL}
                />
              </Field>
              <Field label="API Key" badge={<SavedBadge saved={config.hasLlmApiKey} />}>
                <input
                  type="password"
                  value={secrets.llmApiKey}
                  onChange={(e) => setSecret("llmApiKey", e.target.value)}
                  placeholder={
                    config.hasLlmApiKey
                      ? "•••••••••••• (оставьте пустым чтобы не менять)"
                      : "sk-... / or-..."
                  }
                  className={CTRL}
                />
              </Field>
            </div>
          )}
        {config.llmProvider === "openrouter" && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field
              label="HTTP-Referer (OpenRouter Site URL)"
              badge={<SavedBadge saved={false} optional />}
            >
              <input
                type="text"
                value={config.openRouterSiteUrl}
                onChange={(e) => patchLocal("openRouterSiteUrl", e.target.value)}
                placeholder="https://meet.company.ru"
                className={CTRL}
              />
            </Field>
            <Field
              label="X-Title (OpenRouter App Name)"
              badge={<SavedBadge saved={false} optional />}
            >
              <input
                type="text"
                value={config.openRouterAppName}
                onChange={(e) => patchLocal("openRouterAppName", e.target.value)}
                placeholder="LSM.Comms Plushkin"
                className={CTRL}
              />
            </Field>
          </div>
        )}
        {config.llmProvider !== "local_heuristic" && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field
              label="Fast-модель для голосового ответа"
              badge={<SavedBadge saved={false} optional />}
            >
              <input
                type="text"
                data-testid="admin-ai-llm-fast-model"
                list="lsm-fast-models-list"
                value={config.llmFastModel}
                onChange={(e) => patchLocal("llmFastModel", e.target.value)}
                placeholder="gpt-5.6-luna / claude-haiku-4-5"
                className={CTRL}
              />
              <datalist id="lsm-fast-models-list">
                {[
                  "gpt-5.6-luna",
                  "claude-haiku-4-5",
                  "gpt-4o-mini",
                  "qwen2.5:7b",
                  "gemini-2.5-flash",
                ].map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </Field>
            <Field
              label="Fallback-модели (через запятую)"
              badge={<SavedBadge saved={false} optional />}
            >
              <input
                type="text"
                data-testid="admin-ai-llm-fallback-models"
                value={fallbackModelsText}
                onChange={(e) => setFallbackModelsText(e.target.value)}
                placeholder="gpt-4o-mini, claude-3-5-haiku"
                className={CTRL}
              />
            </Field>
          </div>
        )}
        {config.llmProvider === "oauth_subscription" && (
          <div className="rounded-xl border border-indigo-400/25 bg-indigo-950/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                <KeyRound className="h-4 w-4" />
                <span>OAuth 2.0 подписка провайдера</span>
                {config.oauthConnected ? (
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                    Подключено {config.oauthAccountLabel ? `(${config.oauthAccountLabel})` : ""}
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-200">
                    Не подключено
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void runSimpleAction(async () => {
                      const res = await api.startAdminAiOAuth(token);
                      oauthExpectedOriginRef.current = tryOrigin(res.redirectUri);
                      window.open(res.authorizeUrl, "lsm-ai-oauth", "width=640,height=740");
                      onNotice("Открыто окно OAuth-авторизации. Завершите вход у провайдера.");
                    }, "Не удалось запустить OAuth-поток")
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Войти через OAuth (PKCE)
                </button>
                {config.oauthConnected && (
                  <button
                    type="button"
                    onClick={() =>
                      void runSimpleAction(async () => {
                        setConfig((await api.disconnectAdminAiOAuth(token)).config);
                        onNotice("OAuth-подписка отключена");
                      }, "Ошибка отключения OAuth")
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    Отключить
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Пресет OAuth-провайдера">
                <select
                  value={config.oauthPreset}
                  onChange={(e) => handleSelectOAuthPreset(e.target.value as OAuthProviderPreset)}
                  className={CTRL}
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Протокол API после OAuth">
                <select
                  value={config.oauthApiProtocol}
                  onChange={(e) =>
                    patchLocal("oauthApiProtocol", e.target.value as OAuthApiProtocol)
                  }
                  className={CTRL}
                >
                  <option value="openai">OpenAI-compatible (/chat/completions)</option>
                  <option value="anthropic">Anthropic (/messages)</option>
                  <option value="gemini">Google Gemini (:generateContent)</option>
                </select>
              </Field>
              {(
                [
                  ["Authorize URL", "oauthAuthorizeUrl"],
                  ["Token URL", "oauthTokenUrl"],
                  ["API Base URL", "oauthApiBaseUrl"],
                  ["Client ID", "oauthClientId"],
                ] as const
              ).map(([lbl, key]) => (
                <Field key={key} label={lbl}>
                  <input
                    type="text"
                    value={config[key]}
                    onChange={(e) => patchLocal(key, e.target.value)}
                    className={CTRL}
                  />
                </Field>
              ))}
              <Field
                label="Client Secret"
                badge={<SavedBadge saved={config.hasOauthClientSecret} optional />}
              >
                <input
                  type="password"
                  value={secrets.oauthClientSecret}
                  onChange={(e) => setSecret("oauthClientSecret", e.target.value)}
                  placeholder={
                    config.hasOauthClientSecret ? "••••••••••••" : "опционально для PKCE"
                  }
                  className={CTRL}
                />
              </Field>
              <Field label="Scopes">
                <input
                  type="text"
                  value={config.oauthScopes}
                  onChange={(e) => patchLocal("oauthScopes", e.target.value)}
                  className={CTRL}
                />
              </Field>
            </div>
            <div className="border-t border-white/10 pt-3 grid grid-cols-1 gap-3 md:grid-cols-3 items-end">
              <Field label="OAuth Access Token (вручную)">
                <input
                  type="password"
                  value={directOAuthToken}
                  onChange={(e) => setDirectOAuthToken(e.target.value)}
                  placeholder="Bearer token от CLI / сессии"
                  className={CTRL}
                />
              </Field>
              <Field label="Refresh Token" badge={<SavedBadge saved={false} optional />}>
                <input
                  type="password"
                  value={directOAuthRefresh}
                  onChange={(e) => setDirectOAuthRefresh(e.target.value)}
                  placeholder="rt_..."
                  className={CTRL}
                />
              </Field>
              <button
                type="button"
                disabled={!directOAuthToken.trim()}
                onClick={() =>
                  void runSimpleAction(async () => {
                    const res = await api.exchangeAdminAiOAuth(token, {
                      directAccessToken: directOAuthToken.trim(),
                      directRefreshToken: directOAuthRefresh.trim() || undefined,
                      accountLabel: oauthLabel.trim() || undefined,
                    });
                    setConfig(res.config);
                    setDirectOAuthToken("");
                    setDirectOAuthRefresh("");
                    onNotice("OAuth-токен подписки сохранён и зашифрован");
                  }, "Ошибка сохранения OAuth-токена")
                }
                className="h-9 rounded-xl border border-indigo-400/40 bg-indigo-500/20 px-3 text-xs font-medium text-indigo-100 hover:bg-indigo-500/30 disabled:opacity-45 cursor-pointer"
              >
                Сохранить OAuth-токен
              </button>
            </div>
          </div>
        )}
      </SectionCard>

      <SectionCard
        id="ai-sec-behavior"
        icon={<Sparkles className="h-4 w-4 text-amber-400" />}
        title="Персона, wake-words и проактивность"
        subtitle="Управление именем бота, триггерными словами для приоритетной реакции и системным промптом."
        bodyClassName="space-y-3"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Имя агента">
            <input
              type="text"
              data-testid="admin-ai-agent-name"
              value={config.agentName}
              onChange={(e) => patchLocal("agentName", e.target.value)}
              className={CTRL}
            />
          </Field>
          {(
            [
              ["Heartbeat (сек)", "heartbeatIntervalSec", 5, 120, 1],
              ["Порог уверенности (0–1)", "proactiveConfidenceThreshold", 0, 1, 0.05],
              ["Ожидание тишины (мс)", "silenceWaitMs", 300, 5000, 100],
            ] as const
          ).map(([lbl, key, min, max, step]) => (
            <Field key={key} label={lbl}>
              <input
                type="number"
                min={min}
                max={max}
                step={step}
                value={config[key]}
                onChange={(e) => patchLocal(key, Number(e.target.value))}
                className={CTRL}
              />
            </Field>
          ))}
        </div>
        <Field
          label="Wake-слова (через запятую — запускают Приоритет-1)"
          badge={<span className="text-[10px] text-slate-400">{wakeWordsCount} слов</span>}
        >
          <input
            type="text"
            data-testid="admin-ai-wake-words"
            value={wakeWordsText}
            onChange={(e) => setWakeWordsText(e.target.value)}
            placeholder="плюшкин, ассистент, коллега ии"
            className={CTRL}
          />
        </Field>
        <Field
          label="Дополнительные инструкции (System Prompt Extra)"
          badge={<span className="text-[10px] text-slate-500">дополнительно</span>}
        >
          <textarea
            data-testid="admin-ai-system-prompt"
            rows={3}
            value={config.systemPromptExtra}
            onChange={(e) => patchLocal("systemPromptExtra", e.target.value)}
            placeholder="Например: Все задачи по разработке заводить в проект CORE, документацию искать сначала в Confluence ENG."
            className={TEXTAREA}
          />
        </Field>
        <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={config.postProcessOnlyIfRecorded}
            onChange={(e) => patchLocal("postProcessOnlyIfRecorded", e.target.checked)}
            className="mt-0.5 rounded border-white/20 bg-slate-900"
          />
          <span>
            Запускать тяжёлую постобработку (STT + реферат после звонка) только если встреча
            записывалась или в ней был активен «Плюшкин»
          </span>
        </label>
      </SectionCard>

      <div id="ai-sec-speech" className="scroll-mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SectionCard
          id="ai-sec-tts"
          icon={<Volume2 className="h-4 w-4 text-emerald-400" />}
          title="Голос (TTS — Text-to-Speech)"
          subtitle="Плюшкин говорит в LiveKit 16 кГц моно. Можно выбрать встроенный русский голос или свой OpenAI-compatible API."
          headerRight={
            <div className="flex items-center gap-2 shrink-0">
              {ttsPreviewInfo && (
                <span
                  data-testid="admin-ai-test-tts-result"
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200"
                >
                  {ttsPreviewInfo.engine} · {ttsPreviewInfo.latencyMs} мс
                </span>
              )}
              <button
                type="button"
                data-testid="admin-ai-test-tts-btn"
                disabled={testing !== null}
                onClick={() => void handleTestTts()}
                className={BTN_SEC}
              >
                {testing === "tts" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Volume2 className="h-3 w-3" />
                )}
                Прослушать голос
              </button>
            </div>
          }
          bodyClassName="space-y-3"
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-1">
            <Field label="Движок синтеза речи">
              <select
                data-testid="admin-ai-tts-engine"
                value={config.ttsEngine}
                onChange={(e) => {
                  const ne = e.target.value as TtsEngine;
                  const inf = inferTtsEngineFromVoice(config.ttsVoice);
                  patchLocal("ttsEngine", ne);
                  if (
                    ne !== "auto" &&
                    ne !== "openai_compatible" &&
                    ne !== "system_os" &&
                    ne !== "client_browser" &&
                    inf &&
                    inf !== ne
                  )
                    patchLocal("ttsVoice", getDefaultVoiceForEngine(ne));
                }}
                className={CTRL}
              >
                <option value="auto">Авто (TeraTTSv2 / Silero v5 → Piper → Edge → Браузер)</option>
                <option value="teratts_v2">TeraTTSv2 (44.1 кГц, ONNX CPU, Open RAIL-M)</option>
                <option value="silero_v5">Silero TTS v5 (48 кГц, ~100 мс CPU, CC-BY-NC)</option>
                <option value="piper">Piper TTS (22 кГц, локальный ONNX, MIT)</option>
                <option value="edge_neural">Edge Neural TTS (облако Microsoft)</option>
                <option value="openai_compatible">OpenAI-compatible / Внешний TTS API</option>
                <option value="system_os">Системный TTS хоста (say / espeak-ng)</option>
                <option value="client_browser">Клиентский TTS (SpeechSynthesis)</option>
              </select>
            </Field>
            <Field label="Быстрый выбор русского голоса">
              <select
                data-testid="admin-ai-tts-voice-preset"
                aria-label="Быстрый выбор русского голоса"
                value={selectedTtsPreset?.id ?? ""}
                onChange={(e) => {
                  const vId = e.target.value;
                  if (!vId) return;
                  patchLocal("ttsVoice", vId);
                  const inf = inferTtsEngineFromVoice(vId);
                  if (inf && config.ttsEngine !== "auto" && config.ttsEngine !== inf)
                    patchLocal("ttsEngine", inf);
                }}
                className={CTRL}
              >
                <option value="">Пользовательский ID / не из пресетов</option>
                {TTS_VOICE_GROUPS.map((g) => (
                  <optgroup key={g.engine} label={g.label}>
                    {TTS_VOICE_CATALOG.filter((v) => v.engine === g.engine).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="ID голоса Плюшкина" className="md:col-span-2 xl:col-span-1">
              <input
                type="text"
                data-testid="admin-ai-tts-voice"
                value={config.ttsVoice}
                onChange={(e) => patchLocal("ttsVoice", e.target.value)}
                placeholder="ru_m5"
                className={CTRL}
              />
            </Field>
            <Field label="Скорость (0.5–2.0)">
              <input
                type="number"
                min={0.5}
                max={2}
                step={0.05}
                value={config.ttsSpeed}
                onChange={(e) => patchLocal("ttsSpeed", Number(e.target.value))}
                className={CTRL}
              />
            </Field>
            <Field
              label="Модель TTS (для внешнего API)"
              badge={<SavedBadge saved={false} optional />}
            >
              <input
                type="text"
                data-testid="admin-ai-tts-model"
                value={config.ttsModel}
                onChange={(e) => patchLocal("ttsModel", e.target.value)}
                placeholder="tts-1 / kokoro"
                className={CTRL}
              />
            </Field>
          </div>
          {selectedTtsPreset ? (
            <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/5 px-3 py-2 text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong className="text-emerald-200">{selectedTtsPreset.label}</strong> ·{" "}
                {(selectedTtsPreset.sampleRateHz / 1000).toFixed(1)} кГц
              </span>
              <span className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                {selectedTtsPreset.licenseNote}
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] text-slate-400">
              Пользовательский идентификатор голоса:{" "}
              <code className="text-slate-300">{config.ttsVoice.trim() || "не задан"}</code>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Внешний TTS API URL" badge={<SavedBadge saved={false} optional />}>
              <input
                type="text"
                value={config.ttsApiUrl}
                onChange={(e) => patchLocal("ttsApiUrl", e.target.value)}
                placeholder="http://localhost:8880/v1/audio/speech"
                className={CTRL}
              />
            </Field>
            <Field
              label="API Key TTS"
              badge={
                <SavedBadge saved={secrets.ttsApiKey ? false : config.hasTtsApiKey} optional />
              }
            >
              <input
                type="password"
                value={secrets.ttsApiKey}
                onChange={(e) => setSecret("ttsApiKey", e.target.value)}
                placeholder={config.hasTtsApiKey ? "••••••••••••" : "sk-..."}
                className={CTRL}
              />
            </Field>
            <Field
              label="Путь к локальной модели Piper (.onnx)"
              badge={<SavedBadge saved={false} optional />}
              className="md:col-span-2"
            >
              <input
                type="text"
                value={config.piperModelPath}
                onChange={(e) => patchLocal("piperModelPath", e.target.value)}
                placeholder="/models/piper/ru_RU-dmitri-medium.onnx"
                className={CTRL}
              />
            </Field>
          </div>
        </SectionCard>

        <SectionCard
          id="ai-sec-stt"
          icon={<Mic className="h-4 w-4 text-sky-400" />}
          title="Распознавание речи (STT)"
          subtitle="Высокоточный серверный GigaAM ONNX (RU), OpenAI-compatible API и локальный whisper.cpp работают на Web, Desktop и Mobile."
          headerRight={
            <div className="flex items-center gap-2 shrink-0">
              {sttTestInfo && (
                <span
                  data-testid="admin-ai-test-stt-result"
                  className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200"
                >
                  {sttTestInfo.engine} · {sttTestInfo.latencyMs} мс
                </span>
              )}
              <button
                type="button"
                data-testid="admin-ai-test-stt-btn"
                disabled={testing !== null}
                onClick={() => void handleTestStt()}
                className={BTN_SEC}
              >
                {testing === "stt" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <FlaskConical className="h-3 w-3" />
                )}
                Проверить STT
              </button>
            </div>
          }
          bodyClassName="space-y-3"
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Режим STT по умолчанию в комнате">
              <select
                data-testid="admin-ai-client-stt-default"
                value={
                  config.clientSttDefault === "whisper_local"
                    ? "server_vad"
                    : config.clientSttDefault
                }
                onChange={(e) => patchLocal("clientSttDefault", e.target.value as ClientSttMode)}
                className={CTRL}
              >
                <option value="auto">Авто (Клиентский VAD → Серверный STT)</option>
                <option value="server_vad">Серверный STT (VAD · Web / Desktop / Mobile)</option>
                <option value="web_speech">Браузерный SpeechRecognition (только Web)</option>
                <option value="off">Выключен по умолчанию</option>
              </select>
            </Field>
            <Field label="Серверный движок STT">
              <select
                data-testid="admin-ai-server-stt-engine"
                value={config.serverSttEngine}
                onChange={(e) => patchLocal("serverSttEngine", e.target.value as ServerSttEngine)}
                className={CTRL}
              >
                <option value="auto">
                  Авто (STT API если задан URL → GigaAM ONNX → whisper.cpp)
                </option>
                <option value="gigaam_onnx">GigaAM v3/v2 ONNX int8 (локальный CPU, RU)</option>
                <option value="openai_compatible">
                  OpenAI-compatible STT API (faster-whisper / speaches / GPU)
                </option>
                <option value="whisper_cpp">Локальный whisper.cpp CLI</option>
                <option value="none">Отключён (только браузерный STT / текст)</option>
              </select>
            </Field>
            <Field label="Пресет модели STT">
              <select
                aria-label="Пресеты модели серверного STT"
                value={
                  STT_MODEL_PRESETS.some((p) => p.id === config.serverSttModel)
                    ? config.serverSttModel
                    : ""
                }
                onChange={(e) => {
                  if (e.target.value) patchLocal("serverSttModel", e.target.value);
                }}
                className={CTRL}
              >
                <option value="">Пользовательская модель / не из пресетов</option>
                {STT_MODEL_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Идентификатор модели STT">
              <input
                type="text"
                data-testid="admin-ai-server-stt-model"
                value={config.serverSttModel}
                onChange={(e) => patchLocal("serverSttModel", e.target.value)}
                placeholder="gigaam-v3-e2e-ctc / whisper-large-v3-turbo"
                className={CTRL}
              />
            </Field>
            <Field
              label="STT API URL (для GPU / faster-whisper / speaches)"
              badge={<SavedBadge saved={false} optional />}
            >
              <input
                type="text"
                data-testid="admin-ai-server-stt-url"
                value={config.serverSttUrl}
                onChange={(e) => patchLocal("serverSttUrl", e.target.value)}
                placeholder="http://localhost:8000/v1/audio/transcriptions"
                className={CTRL}
              />
            </Field>
            <Field
              label="API Key серверного STT"
              badge={<SavedBadge saved={config.hasServerSttApiKey} optional />}
            >
              <input
                type="password"
                value={secrets.serverSttApiKey}
                onChange={(e) => setSecret("serverSttApiKey", e.target.value)}
                placeholder={config.hasServerSttApiKey ? "••••••••••••" : "sk-..."}
                className={CTRL}
              />
            </Field>
            <Field
              label="Путь к модели whisper.cpp (.bin)"
              badge={<SavedBadge saved={false} optional />}
              className="md:col-span-2"
            >
              <input
                type="text"
                value={config.whisperCppModelPath}
                onChange={(e) => patchLocal("whisperCppModelPath", e.target.value)}
                placeholder="/models/whisper/ggml-base.bin"
                className={CTRL}
              />
            </Field>
          </div>
          {sttTestInfo && (
            <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-100">
              {sttTestInfo.detail} · модель{" "}
              <code className="text-sky-200">{sttTestInfo.model}</code>
            </div>
          )}
        </SectionCard>
      </div>

      <SectionCard
        id="ai-sec-glossary"
        testId="admin-ai-glossary-section"
        icon={<BookOpen className="h-4 w-4 text-amber-300" />}
        title="Корпоративный глоссарий"
        subtitle="Термины, аббревиатуры и синонимы (например, как STT слышит названия систем) передаются и в подсказки распознавания речи, и в LLM."
        headerRight={
          <button
            type="button"
            data-testid="admin-ai-glossary-add-btn"
            disabled={glossaryDrafts.length >= 100}
            onClick={() =>
              setGlossaryDrafts((prev) => [
                ...prev,
                {
                  id: `glossary-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  term: "",
                  aliasesText: "",
                  spokenForm: "",
                  description: "",
                },
              ])
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/25 disabled:opacity-45 cursor-pointer transition"
          >
            <Plus className="h-3.5 w-3.5" />
            Добавить термин
          </button>
        }
        bodyClassName="space-y-3"
      >
        {glossaryDrafts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-6 text-center text-xs text-slate-400">
            Корпоративный глоссарий пока пуст. Добавьте внутренние проекты, аббревиатуры и имена,
            чтобы STT и LLM не путали их при транскрибации.
          </div>
        ) : (
          <div className="space-y-2.5">
            {glossaryDrafts.map((row, idx) => (
              <div
                key={row.id}
                data-testid={`admin-ai-glossary-row-${idx}`}
                className="rounded-xl border border-white/[0.08] bg-slate-900/50 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-400">Термин #{idx + 1}</span>
                  <button
                    type="button"
                    data-testid={`admin-ai-glossary-remove-${idx}`}
                    onClick={() => setGlossaryDrafts((prev) => prev.filter((r) => r.id !== row.id))}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                    aria-label={`Удалить термин #${idx + 1}`}
                  >
                    <Trash2 className="h-3 w-3" />
                    Удалить
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
                  <Field label="Термин">
                    <input
                      type="text"
                      data-testid={`admin-ai-glossary-term-${idx}`}
                      value={row.term}
                      onChange={(e) => patchGlossaryRow(row.id, { term: e.target.value })}
                      placeholder="LSM.Comms / Плюшкин"
                      className={CTRL}
                    />
                  </Field>
                  <Field label="Варианты (через запятую)">
                    <input
                      type="text"
                      data-testid={`admin-ai-glossary-aliases-${idx}`}
                      value={row.aliasesText}
                      onChange={(e) => patchGlossaryRow(row.id, { aliasesText: e.target.value })}
                      placeholder="элэсэм, коммс"
                      className={CTRL}
                    />
                  </Field>
                  <Field label="Как звучит / для TTS" badge={<SavedBadge saved={false} optional />}>
                    <input
                      type="text"
                      data-testid={`admin-ai-glossary-spoken-${idx}`}
                      value={row.spokenForm}
                      onChange={(e) => patchGlossaryRow(row.id, { spokenForm: e.target.value })}
                      placeholder="эл эс эм комс"
                      className={CTRL}
                    />
                  </Field>
                  <Field label="Пояснение для LLM" badge={<SavedBadge saved={false} optional />}>
                    <input
                      type="text"
                      data-testid={`admin-ai-glossary-desc-${idx}`}
                      value={row.description}
                      onChange={(e) => patchGlossaryRow(row.id, { description: e.target.value })}
                      placeholder="Корпоративная ВКС-платформа"
                      className={CTRL}
                    />
                  </Field>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <div id="ai-sec-integrations" className="scroll-mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        {renderAtlassian("jira")}
        {renderAtlassian("confluence")}
        <div className="rounded-2xl border border-white/[0.08] bg-surface p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Globe className="h-4 w-4 text-emerald-400" />
              Поиск в интернете
            </div>
            <div className="flex items-center gap-2">
              <SwitchToggle
                testId="admin-ai-web-search-enabled"
                checked={config.webSearchEnabled}
                onChange={(v) => patchLocal("webSearchEnabled", v)}
              />
              <button
                type="button"
                onClick={() => void handleTest("web")}
                aria-label="Проверить поиск в интернете"
                data-testid="admin-ai-web-test-btn"
                disabled={testing !== null}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-45 cursor-pointer"
              >
                {testing === "web" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3 w-3" />
                )}
                Проверить
              </button>
            </div>
          </div>
          <div
            className={`grid grid-cols-1 gap-3 sm:grid-cols-2 transition-opacity ${config.webSearchEnabled ? "opacity-100" : "opacity-65 hover:opacity-100"}`}
          >
            <Field label="Поисковый движок">
              <select
                data-testid="admin-ai-web-provider"
                value={config.webSearchProvider}
                onChange={(e) =>
                  patchLocal("webSearchProvider", e.target.value as WebSearchProvider)
                }
                className={CTRL}
              >
                <option value="auto">Авто (SearXNG → API → DuckDuckGo)</option>
                <option value="duckduckgo">DuckDuckGo (без ключей)</option>
                <option value="searxng">SearXNG (self-hosted FOSS)</option>
                <option value="tavily">Tavily Search API</option>
                <option value="brave">Brave Search API</option>
              </select>
            </Field>
            <Field label="Макс. результатов">
              <input
                type="number"
                min={1}
                max={10}
                value={config.webSearchMaxResults}
                onChange={(e) => patchLocal("webSearchMaxResults", Number(e.target.value))}
                className={CTRL}
              />
            </Field>
            <Field label="SearXNG Base URL (опционально)">
              <input
                type="text"
                data-testid="admin-ai-web-url"
                value={config.webSearchBaseUrl}
                onChange={(e) => patchLocal("webSearchBaseUrl", e.target.value)}
                placeholder="http://searxng:8080"
                className={CTRL}
              />
            </Field>
            <Field
              label="API Key (Tavily / Brave)"
              badge={<SavedBadge saved={config.hasWebSearchApiKey} />}
            >
              <input
                type="password"
                data-testid="admin-ai-web-api-key"
                value={secrets.webSearchApiKey}
                onChange={(e) => setSecret("webSearchApiKey", e.target.value)}
                placeholder={config.hasWebSearchApiKey ? "••••••••" : "Опционально"}
                className={CTRL}
              />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              data-testid="admin-ai-web-fetch-enabled"
              checked={config.webFetchEnabled}
              onChange={(e) => patchLocal("webFetchEnabled", e.target.checked)}
              className="mt-0.5 rounded border-white/20 bg-slate-900"
            />
            <span>Разрешить открывать веб-страницы (с защитой от SSRF)</span>
          </label>
        </div>
      </div>

      <section
        id="ai-sec-logs"
        className="scroll-mt-4 rounded-2xl border border-white/[0.08] bg-surface p-4 sm:p-5 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Wrench className="h-4 w-4 text-slate-300" />
          Журнал действий «Плюшкина» (Jira / Confluence / Поиск)
        </div>
        {toolLogs.length === 0 ? (
          <p className="text-xs text-slate-500">Записей пока нет.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  {["Время", "Сервис", "Инструмент", "Результат", "Ссылка"].map((h) => (
                    <th key={h} className="py-2 pr-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {toolLogs.slice(0, 20).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-400">
                      {new Date(log.createdAt).toLocaleString("ru-RU")}
                    </td>
                    <td className="py-2 pr-3 uppercase font-medium text-slate-200 whitespace-nowrap">
                      {log.provider}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                      {log.toolName}
                    </td>
                    <td className="py-2 pr-3 text-slate-200 break-words">
                      <span
                        className={`mr-1.5 inline-block h-2 w-2 rounded-full ${log.status === "ok" ? "bg-emerald-400" : "bg-rose-400"}`}
                      />
                      {log.summary}
                    </td>
                    <td className="py-2 whitespace-nowrap">
                      {isSafeHttpUrl(log.url) ? (
                        <a
                          href={log.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                        >
                          Открыть
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
