import { useState } from "react";
import { Linking, Text, View } from "react-native";
import { mobileApi } from "../../api";
import type { OAuthApiProtocol, OAuthPresetDTO, OAuthProviderPreset } from "../../types";
import { Badge, Btn, ChipGroup, createThemedStyles, FormField } from "../../ui";
import type { AiDraft, AiPatchFn } from "./AdminAiSections";

const OAUTH_PROTOCOLS: ReadonlyArray<{ id: OAuthApiProtocol; label: string }> = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Gemini" },
];

export function AdminAiOAuthCard({
  serverUrl,
  token,
  draft,
  oauthPresets,
  hasOauthClientSecret,
  oauthConnected,
  onPatch,
  onConfigReplaced,
  onStatusMsg,
}: {
  serverUrl: string;
  token: string;
  draft: AiDraft;
  oauthPresets: OAuthPresetDTO[];
  hasOauthClientSecret: boolean;
  oauthConnected: boolean;
  onPatch: AiPatchFn;
  onConfigReplaced: (next: AiDraft) => void;
  onStatusMsg: (msg: string | null) => void;
}) {
  const s = useStyles();
  const [oauthCode, setOauthCode] = useState("");
  const [oauthState, setOauthState] = useState("");
  const [directToken, setDirectToken] = useState("");
  const [oauthBusy, setOauthBusy] = useState(false);

  const handleStartOAuth = async () => {
    setOauthBusy(true);
    try {
      const res = await mobileApi.startAdminAiOAuth(serverUrl, token);
      setOauthState(res.state);
      void Linking.openURL(res.authorizeUrl).catch(() => {});
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : "Ошибка OAuth start");
    } finally {
      setOauthBusy(false);
    }
  };

  const handleExchangeOAuth = async (useDirect: boolean) => {
    setOauthBusy(true);
    try {
      const res = await mobileApi.exchangeAdminAiOAuth(
        serverUrl,
        token,
        useDirect
          ? { directAccessToken: directToken.trim() }
          : { code: oauthCode.trim(), state: oauthState.trim() },
      );
      onConfigReplaced(res.config);
      setOauthCode("");
      setDirectToken("");
      onStatusMsg("OAuth подключён.");
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : "Ошибка OAuth exchange");
    } finally {
      setOauthBusy(false);
    }
  };

  return (
    <View style={s.subBox}>
      <View style={s.rowBetween}>
        <Text style={s.label}>OAuth Подписка</Text>
        <Badge
          label={oauthConnected ? "Подключён" : "Отключён"}
          tone={oauthConnected ? "success" : "neutral"}
        />
      </View>
      <ChipGroup
        options={oauthPresets.map((p) => ({ id: p.id as OAuthProviderPreset, label: p.label }))}
        value={draft.oauthPreset ?? "custom"}
        onChange={(id) => {
          const p = oauthPresets.find((x) => x.id === id);
          onPatch(
            p
              ? {
                  oauthPreset: p.id,
                  oauthApiProtocol: p.apiProtocol,
                  oauthAuthorizeUrl: p.authorizeUrl,
                  oauthTokenUrl: p.tokenUrl,
                  oauthApiBaseUrl: p.apiBaseUrl,
                  oauthScopes: p.defaultScopes,
                  llmModel: p.defaultModel,
                }
              : { oauthPreset: id },
          );
        }}
      />
      <ChipGroup
        options={OAUTH_PROTOCOLS}
        value={draft.oauthApiProtocol ?? "openai"}
        onChange={(v) => onPatch({ oauthApiProtocol: v })}
      />
      <FormField
        label="Authorize URL"
        value={draft.oauthAuthorizeUrl ?? ""}
        onChangeText={(v) => onPatch({ oauthAuthorizeUrl: v })}
        autoCapitalize="none"
      />
      <FormField
        label="Token URL"
        value={draft.oauthTokenUrl ?? ""}
        onChangeText={(v) => onPatch({ oauthTokenUrl: v })}
        autoCapitalize="none"
      />
      <FormField
        label="API Base URL"
        value={draft.oauthApiBaseUrl ?? ""}
        onChangeText={(v) => onPatch({ oauthApiBaseUrl: v })}
        autoCapitalize="none"
      />
      <FormField
        label="Client ID"
        value={draft.oauthClientId ?? ""}
        onChangeText={(v) => onPatch({ oauthClientId: v })}
        autoCapitalize="none"
      />
      <FormField
        label="Client Secret"
        value={draft.oauthClientSecret ?? ""}
        onChangeText={(v) => onPatch({ oauthClientSecret: v || null })}
        secureTextEntry
        placeholder={hasOauthClientSecret ? "Сохранён" : "Optional"}
      />
      <FormField
        label="Scopes"
        value={draft.oauthScopes ?? ""}
        onChangeText={(v) => onPatch({ oauthScopes: v })}
        autoCapitalize="none"
      />
      <View style={s.btnRow}>
        <Btn
          label="Открыть OAuth"
          size="sm"
          variant="secondary"
          loading={oauthBusy}
          onPress={() => {
            void handleStartOAuth();
          }}
        />
        {oauthConnected ? (
          <Btn
            label="Отключить"
            size="sm"
            variant="danger"
            loading={oauthBusy}
            onPress={() => {
              void mobileApi
                .disconnectAdminAiOAuth(serverUrl, token)
                .then((r) => onConfigReplaced(r.config));
            }}
          />
        ) : null}
      </View>
      <FormField
        label="Код авторизации OAuth"
        value={oauthCode}
        onChangeText={setOauthCode}
        autoCapitalize="none"
      />
      {oauthCode.trim() ? (
        <Btn
          label="Обменять код на токен"
          size="sm"
          onPress={() => {
            void handleExchangeOAuth(false);
          }}
        />
      ) : null}
      <FormField
        label="Или прямой Access Token"
        value={directToken}
        onChangeText={setDirectToken}
        secureTextEntry
        autoCapitalize="none"
      />
      {directToken.trim() ? (
        <Btn
          label="Применить Access Token"
          size="sm"
          onPress={() => {
            void handleExchangeOAuth(true);
          }}
        />
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  subBox: {
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  btnRow: { flexDirection: "row", gap: 8 },
}));
