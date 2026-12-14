import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime } from "../../theme";
import type {
  AgentToolExecutionDTO,
  AtlassianAuthType,
  AtlassianDeployment,
  ClientSttMode,
  GlossaryEntryDTO,
  ServerSttEngine,
  WebSearchProvider,
} from "../../types";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  FormField,
  SectionHeader,
  SwitchRow,
} from "../../ui";
import type { AiDraft, AiPatchFn } from "./AdminAiSections";

const CLIENT_STT_MODES: ReadonlyArray<{ id: ClientSttMode; label: string }> = [
  { id: "auto", label: "Авто" },
  { id: "server_vad", label: "Server VAD" },
  { id: "whisper_local", label: "Whisper" },
  { id: "web_speech", label: "Браузер" },
  { id: "off", label: "Выкл" },
];
const SERVER_STT_ENGINES: ReadonlyArray<{ id: ServerSttEngine; label: string }> = [
  { id: "auto", label: "Авто" },
  { id: "gigaam_onnx", label: "GigaAM" },
  { id: "openai_compatible", label: "OpenAI" },
  { id: "whisper_cpp", label: "Whisper.cpp" },
  { id: "none", label: "Выкл" },
];
const DEPLOYMENTS: ReadonlyArray<{ id: AtlassianDeployment; label: string }> = [
  { id: "server_dc", label: "Server / DC" },
  { id: "cloud", label: "Cloud" },
];
const AUTH_TYPES: ReadonlyArray<{ id: AtlassianAuthType; label: string }> = [
  { id: "pat", label: "PAT" },
  { id: "basic", label: "Basic" },
  { id: "cloud_api_token", label: "Cloud Token" },
];
const WEB_PROVIDERS: ReadonlyArray<{ id: WebSearchProvider; label: string }> = [
  { id: "auto", label: "Авто" },
  { id: "duckduckgo", label: "DuckDuckGo" },
  { id: "searxng", label: "SearXNG" },
  { id: "tavily", label: "Tavily" },
  { id: "brave", label: "Brave" },
];

export function AdminAiSttCard({
  serverUrl,
  token,
  draft,
  hasServerSttApiKey,
  onPatch,
}: {
  serverUrl: string;
  token: string;
  draft: AiDraft;
  hasServerSttApiKey: boolean;
  onPatch: AiPatchFn;
}) {
  const s = useStyles();
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const stt = draft.serverSttEngine ?? "auto";

  const handleTest = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const res = await mobileApi.testAdminAiStt(
        serverUrl,
        token,
        draft as Record<string, unknown>,
      );
      setMsg(
        res.ok
          ? `STT OK (${res.engine ?? stt} · ${res.latencyMs ?? 0}мс)`
          : `Ошибка STT: ${res.error || "нет ответа"}`,
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Ошибка теста STT");
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card>
      <SectionHeader title="Распознавание речи (STT)" />
      <Text style={s.label}>Клиентский режим по умолчанию</Text>
      <ChipGroup
        options={CLIENT_STT_MODES}
        value={draft.clientSttDefault ?? "auto"}
        onChange={(v) => onPatch({ clientSttDefault: v })}
      />
      <FormField
        label="Модель клиентского Whisper"
        value={draft.clientWhisperModel ?? ""}
        onChangeText={(v) => onPatch({ clientWhisperModel: v })}
        autoCapitalize="none"
      />
      <Text style={s.label}>Серверный движок STT</Text>
      <ChipGroup
        options={SERVER_STT_ENGINES}
        value={stt}
        onChange={(v) => onPatch({ serverSttEngine: v })}
      />
      {stt === "openai_compatible" || stt === "auto" ? (
        <>
          <FormField
            label="STT URL"
            value={draft.serverSttUrl ?? ""}
            onChangeText={(v) => onPatch({ serverSttUrl: v })}
            autoCapitalize="none"
          />
          <FormField
            label="STT Модель"
            value={draft.serverSttModel ?? ""}
            onChangeText={(v) => onPatch({ serverSttModel: v })}
            autoCapitalize="none"
          />
          <FormField
            label="STT API Key"
            value={draft.serverSttApiKey ?? ""}
            onChangeText={(v) => onPatch({ serverSttApiKey: v || null })}
            secureTextEntry
            placeholder={hasServerSttApiKey ? "Сохранён" : "Optional"}
          />
        </>
      ) : null}
      {stt === "whisper_cpp" ? (
        <>
          <FormField
            label="whisper.cpp bin path"
            value={draft.whisperCppBinPath ?? ""}
            onChangeText={(v) => onPatch({ whisperCppBinPath: v })}
            autoCapitalize="none"
          />
          <FormField
            label="whisper.cpp model path"
            value={draft.whisperCppModelPath ?? ""}
            onChangeText={(v) => onPatch({ whisperCppModelPath: v })}
            autoCapitalize="none"
          />
        </>
      ) : null}
      <Btn
        label="Тест STT"
        size="sm"
        variant="secondary"
        loading={testing}
        onPress={() => {
          void handleTest();
        }}
      />
      {msg ? <Text style={s.muted}>{msg}</Text> : null}
    </Card>
  );
}

export function AdminAiGlossaryCard({
  entries,
  onChange,
}: {
  entries: GlossaryEntryDTO[];
  onChange: (next: GlossaryEntryDTO[]) => void;
}) {
  const s = useStyles();
  const [term, setTerm] = useState("");
  const [aliases, setAliases] = useState("");
  const [spokenForm, setSpokenForm] = useState("");
  const [description, setDescription] = useState("");

  const addEntry = () => {
    const clean = term.trim();
    if (!clean) return;
    onChange([
      ...entries.filter((e) => e.term !== clean),
      {
        term: clean,
        aliases: aliases
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        ...(spokenForm.trim() ? { spokenForm: spokenForm.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      },
    ]);
    setTerm("");
    setAliases("");
    setSpokenForm("");
    setDescription("");
  };

  return (
    <Card>
      <SectionHeader title={`Глоссарий компании (${entries.length})`} />
      {entries.map((item) => (
        <View key={item.term} style={s.listItem}>
          <View style={s.rowBetween}>
            <Text style={s.title}>
              {item.term}
              {item.spokenForm ? ` (${item.spokenForm})` : ""}
            </Text>
            <Pressable onPress={() => onChange(entries.filter((x) => x.term !== item.term))}>
              <Text style={s.delLink}>Удалить</Text>
            </Pressable>
          </View>
          {item.aliases.length > 0 ? (
            <Text style={s.muted}>Синонимы: {item.aliases.join(", ")}</Text>
          ) : null}
          {item.description ? <Text style={s.muted}>{item.description}</Text> : null}
        </View>
      ))}
      <FormField
        label="Термин / аббревиатура"
        value={term}
        onChangeText={setTerm}
        placeholder="LSM"
      />
      <FormField
        label="Алиасы для STT (через запятую)"
        value={aliases}
        onChangeText={setAliases}
        placeholder="лсм, эл эс эм"
      />
      <FormField
        label="Произношение (для TTS)"
        value={spokenForm}
        onChangeText={setSpokenForm}
        placeholder="Эл-Эс-Эм"
      />
      <FormField label="Пояснение" value={description} onChangeText={setDescription} />
      <Btn
        label="Добавить термин"
        size="sm"
        variant="secondary"
        disabled={!term.trim()}
        onPress={addEntry}
      />
    </Card>
  );
}

export function AdminAiIntegrationsCard({
  serverUrl,
  token,
  draft,
  secretsMeta,
  onPatch,
}: {
  serverUrl: string;
  token: string;
  draft: AiDraft;
  secretsMeta: { hasJiraToken: boolean; hasConfluenceToken: boolean; hasWebSearchApiKey: boolean };
  onPatch: AiPatchFn;
}) {
  const s = useStyles();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<"jira" | "conf" | "web" | null>(null);

  const runTest = async (kind: "jira" | "conf" | "web") => {
    setBusy(kind);
    setMsg(null);
    try {
      const payload = draft as Record<string, unknown>;
      const res =
        kind === "jira"
          ? await mobileApi.testAdminAiJira(serverUrl, token, payload)
          : kind === "conf"
            ? await mobileApi.testAdminAiConfluence(serverUrl, token, payload)
            : await mobileApi.testAdminAiWeb(serverUrl, token, payload);
      setMsg(
        res.ok
          ? `${kind.toUpperCase()} OK: ${res.detail || "подключено"}`
          : `Ошибка ${kind.toUpperCase()}: ${res.error || "сбой"}`,
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Ошибка проверки интеграции");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={s.root}>
      <Card>
        <SectionHeader title="Jira" />
        <SwitchRow
          label="Включить интеграцию с Jira"
          value={Boolean(draft.jiraEnabled)}
          onValueChange={(v) => onPatch({ jiraEnabled: v })}
        />
        <ChipGroup
          options={DEPLOYMENTS}
          value={draft.jiraDeployment ?? "server_dc"}
          onChange={(v) => onPatch({ jiraDeployment: v })}
        />
        <ChipGroup
          options={AUTH_TYPES}
          value={draft.jiraAuthType ?? "pat"}
          onChange={(v) => onPatch({ jiraAuthType: v })}
        />
        <FormField
          label="Jira Base URL"
          value={draft.jiraBaseUrl ?? ""}
          onChangeText={(v) => onPatch({ jiraBaseUrl: v })}
          autoCapitalize="none"
        />
        <FormField
          label="Email / Логин"
          value={draft.jiraEmailOrUsername ?? ""}
          onChangeText={(v) => onPatch({ jiraEmailOrUsername: v })}
          autoCapitalize="none"
        />
        <FormField
          label="Jira Token / PAT"
          value={draft.jiraToken ?? ""}
          onChangeText={(v) => onPatch({ jiraToken: v || null })}
          secureTextEntry
          placeholder={secretsMeta.hasJiraToken ? "Сохранён" : "Token"}
        />
        <FormField
          label="Проект по умолчанию / Тип задачи"
          value={`${draft.jiraDefaultProjectKey ?? ""}${draft.jiraDefaultIssueType ? ` / ${draft.jiraDefaultIssueType}` : ""}`}
          onChangeText={(v) => {
            const [p, t] = v.split("/").map((x) => x.trim());
            onPatch({ jiraDefaultProjectKey: p ?? "", ...(t ? { jiraDefaultIssueType: t } : {}) });
          }}
          autoCapitalize="characters"
          placeholder="PROJ / Task"
        />
        <SwitchRow
          label="Самоподписанный TLS (Jira)"
          value={Boolean(draft.jiraAllowSelfSignedTls)}
          onValueChange={(v) => onPatch({ jiraAllowSelfSignedTls: v })}
        />
        <Btn
          label="Тест Jira"
          size="sm"
          variant="secondary"
          loading={busy === "jira"}
          onPress={() => {
            void runTest("jira");
          }}
        />
      </Card>

      <Card>
        <SectionHeader title="Confluence" />
        <SwitchRow
          label="Включить интеграцию с Confluence"
          value={Boolean(draft.confluenceEnabled)}
          onValueChange={(v) => onPatch({ confluenceEnabled: v })}
        />
        <ChipGroup
          options={DEPLOYMENTS}
          value={draft.confluenceDeployment ?? "server_dc"}
          onChange={(v) => onPatch({ confluenceDeployment: v })}
        />
        <ChipGroup
          options={AUTH_TYPES}
          value={draft.confluenceAuthType ?? "pat"}
          onChange={(v) => onPatch({ confluenceAuthType: v })}
        />
        <FormField
          label="Confluence Base URL"
          value={draft.confluenceBaseUrl ?? ""}
          onChangeText={(v) => onPatch({ confluenceBaseUrl: v })}
          autoCapitalize="none"
        />
        <FormField
          label="Email / Логин"
          value={draft.confluenceEmailOrUsername ?? ""}
          onChangeText={(v) => onPatch({ confluenceEmailOrUsername: v })}
          autoCapitalize="none"
        />
        <FormField
          label="Confluence Token"
          value={draft.confluenceToken ?? ""}
          onChangeText={(v) => onPatch({ confluenceToken: v || null })}
          secureTextEntry
          placeholder={secretsMeta.hasConfluenceToken ? "Сохранён" : "Token"}
        />
        <FormField
          label="Space Key по умолчанию"
          value={draft.confluenceDefaultSpaceKey ?? ""}
          onChangeText={(v) => onPatch({ confluenceDefaultSpaceKey: v })}
          autoCapitalize="characters"
        />
        <SwitchRow
          label="Самоподписанный TLS (Confluence)"
          value={Boolean(draft.confluenceAllowSelfSignedTls)}
          onValueChange={(v) => onPatch({ confluenceAllowSelfSignedTls: v })}
        />
        <Btn
          label="Тест Confluence"
          size="sm"
          variant="secondary"
          loading={busy === "conf"}
          onPress={() => {
            void runTest("conf");
          }}
        />
      </Card>

      <Card>
        <SectionHeader title="Поиск в интернете (Web Search)" />
        <SwitchRow
          label="Разрешить Web Search"
          value={Boolean(draft.webSearchEnabled)}
          onValueChange={(v) => onPatch({ webSearchEnabled: v })}
        />
        <SwitchRow
          label="Разрешить Web Fetch"
          value={Boolean(draft.webFetchEnabled)}
          onValueChange={(v) => onPatch({ webFetchEnabled: v })}
        />
        <ChipGroup
          options={WEB_PROVIDERS}
          value={draft.webSearchProvider ?? "auto"}
          onChange={(v) => onPatch({ webSearchProvider: v })}
        />
        <FormField
          label="Base URL (для SearXNG)"
          value={draft.webSearchBaseUrl ?? ""}
          onChangeText={(v) => onPatch({ webSearchBaseUrl: v })}
          autoCapitalize="none"
        />
        <FormField
          label="Web Search API Key"
          value={draft.webSearchApiKey ?? ""}
          onChangeText={(v) => onPatch({ webSearchApiKey: v || null })}
          secureTextEntry
          placeholder={secretsMeta.hasWebSearchApiKey ? "Сохранён" : "API key"}
        />
        <FormField
          label="Макс. результатов"
          value={String(draft.webSearchMaxResults ?? 5)}
          onChangeText={(v) => onPatch({ webSearchMaxResults: Number.parseInt(v, 10) || 5 })}
          keyboardType="numeric"
        />
        <Btn
          label="Тест Web Search"
          size="sm"
          variant="secondary"
          loading={busy === "web"}
          onPress={() => {
            void runTest("web");
          }}
        />
        {msg ? <Text style={s.muted}>{msg}</Text> : null}
      </Card>
    </View>
  );
}

export function AdminAiToolLogsCard({
  logs,
  onRefresh,
}: {
  logs: AgentToolExecutionDTO[];
  onRefresh: () => void;
}) {
  const s = useStyles();
  return (
    <Card>
      <View style={s.rowBetween}>
        <SectionHeader title={`Логи инструментов ИИ (${logs.length})`} />
        <Btn label="Обновить" size="sm" variant="secondary" onPress={onRefresh} />
      </View>
      {logs.length === 0 ? (
        <Text style={s.muted}>Вызовов инструментов пока не зафиксировано.</Text>
      ) : (
        logs.map((l) => (
          <View key={l.id} style={s.listItem}>
            <View style={s.rowBetween}>
              <Text style={s.title}>
                {l.provider.toUpperCase()} · {l.toolName}
              </Text>
              <Badge label={l.status} tone={l.status === "ok" ? "success" : "danger"} />
            </View>
            <Text style={s.muted}>{l.summary}</Text>
            <Text style={s.muted}>{formatShortDateTime(l.createdAt)}</Text>
          </View>
        ))
      )}
    </Card>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  muted: { color: colors.textMuted, fontSize: 11.5 },
  title: { color: colors.text, fontSize: 13, fontWeight: "700" },
  delLink: { color: colors.danger, fontSize: 12, fontWeight: "600" },
  listItem: { paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.surfaceBorder, gap: 2 },
}));
