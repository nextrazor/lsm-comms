import Ionicons from "@expo/vector-icons/Ionicons";
import { normalizeExchangeServerUrl, validateExchangeForm } from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { ExchangeAccountDTO, ExchangeAuthType } from "../../types";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  FormField,
  SectionHeader,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { ExchangeIcsTab } from "./ExchangeIcsTab";

const AUTH_OPTIONS: ReadonlyArray<{ id: ExchangeAuthType; label: string }> = [
  { id: "auto", label: "Авто" },
  { id: "ntlm", label: "NTLM" },
  { id: "basic", label: "Basic" },
];

export function ExchangeSettingsTab({
  serverUrl,
  token,
  onAccountUpdated,
}: {
  serverUrl: string;
  token: string;
  onAccountUpdated?: (account: ExchangeAccountDTO | null) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [subTab, setSubTab] = useState<"ews" | "ics">("ews");
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<ExchangeAccountDTO | null>(null);

  const [ewsUrl, setEwsUrl] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authType, setAuthType] = useState<ExchangeAuthType>("auto");
  const [allowSelfSignedTls, setAllowSelfSignedTls] = useState(false);
  const [pushMeetingsEnabled, setPushMeetingsEnabled] = useState(true);
  const [syncCalendarEnabled, setSyncCalendarEnabled] = useState(true);
  const [syncMailEnabled, setSyncMailEnabled] = useState(true);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loadAccount = useCallback(async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const res = await mobileApi.getExchangeAccount(serverUrl, token);
      const acc = res.account;
      setAccount(acc);
      if (acc) {
        setEwsUrl(acc.ewsUrl);
        setEmail(acc.email);
        setUsername(acc.username);
        setUsernameTouched(acc.username !== acc.email);
        setAuthType(acc.authType);
        setAllowSelfSignedTls(acc.allowSelfSignedTls);
        setPushMeetingsEnabled(acc.pushMeetingsEnabled);
        setSyncCalendarEnabled(acc.syncCalendarEnabled);
        setSyncMailEnabled(acc.syncMailEnabled);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Не удалось загрузить настройки Exchange");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  const normalizedPreview = ewsUrl.trim() ? normalizeExchangeServerUrl(ewsUrl) : "";

  const buildPayload = () => ({
    ewsUrl: normalizeExchangeServerUrl(ewsUrl),
    email: email.trim(),
    username: username.trim() || email.trim(),
    ...(password ? { password } : {}),
    authType,
    allowSelfSignedTls,
    pushMeetingsEnabled,
    syncCalendarEnabled,
    syncMailEnabled,
  });

  const validate = (): boolean => {
    const check = validateExchangeForm({
      ewsUrl,
      email,
      password,
      hasExistingAccount: Boolean(account),
    });
    if (!check.ok) {
      setErrMsg(check.message);
      return false;
    }
    return true;
  };

  const handleTest = async () => {
    if (!validate()) return;
    setTesting(true);
    setOkMsg(null);
    setErrMsg(null);
    try {
      const res = await mobileApi.testExchangeConnection(serverUrl, token, buildPayload());
      setOkMsg(
        `Подключение успешно: ${res.calendarDisplayName} (непрочитанных писем: ${res.inboxUnreadCount}).`,
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Ошибка проверки Exchange EWS");
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!validate()) return;
    setSaving(true);
    setOkMsg(null);
    setErrMsg(null);
    try {
      const res = await mobileApi.saveExchangeAccount(serverUrl, token, buildPayload());
      setAccount(res.account);
      onAccountUpdated?.(res.account);
      setPassword("");
      const parts = ["Exchange подключён и сохранён"];
      if (res.calendarSync) parts.push(`календарь: +${res.calendarSync.importedCount}`);
      if (res.mailSync) parts.push(`почта: ${res.mailSync.inboxCount} вх.`);
      setOkMsg(`${parts.join(" · ")}.`);
    } catch (err) {
      setErrMsg(
        err instanceof Error ? err.message : "Не удалось сохранить учётную запись Exchange",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSyncNow = async () => {
    if (!account) return;
    setSyncing(true);
    setOkMsg(null);
    setErrMsg(null);
    try {
      const [cal, mail] = await Promise.all([
        syncCalendarEnabled
          ? mobileApi.syncExchangeCalendar(serverUrl, token)
          : Promise.resolve(null),
        syncMailEnabled ? mobileApi.syncExchangeMail(serverUrl, token) : Promise.resolve(null),
      ]);
      const parts = ["Синхронизация завершена"];
      if (cal) parts.push(`события: +${cal.importedCount}`);
      if (mail) parts.push(`входящие: ${mail.inboxCount}`);
      setOkMsg(`${parts.join(" · ")}.`);
      await loadAccount();
      const refreshed = await mobileApi.getExchangeAccount(serverUrl, token).catch(() => null);
      if (refreshed) onAccountUpdated?.(refreshed.account);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Ошибка синхронизации Exchange");
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = () => {
    Alert.alert("Отключить Exchange?", "Учётные данные EWS и синхронизация будут удалены.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Отключить",
        style: "destructive",
        onPress: () => {
          setSaving(true);
          void mobileApi
            .disconnectExchangeAccount(serverUrl, token)
            .then(() => {
              setAccount(null);
              onAccountUpdated?.(null);
              setPassword("");
              setOkMsg("Учётная запись Exchange отключена.");
            })
            .catch((err: unknown) =>
              setErrMsg(err instanceof Error ? err.message : "Ошибка отключения"),
            )
            .finally(() => setSaving(false));
        },
      },
    ]);
  };

  return (
    <View style={s.root}>
      <SegmentedTabs
        value={subTab}
        onChange={setSubTab}
        options={[
          { id: "ews", label: "Exchange (EWS)" },
          { id: "ics", label: "Календарь (.ics)" },
        ]}
      />

      {subTab === "ics" ? (
        <ExchangeIcsTab serverUrl={serverUrl} token={token} />
      ) : loading ? (
        <Card>
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        </Card>
      ) : (
        <>
          {okMsg ? (
            <View style={s.okBanner}>
              <Ionicons name="checkmark-circle" size={16} color={colors.successText} />
              <Text style={s.okTxt}>{okMsg}</Text>
            </View>
          ) : null}
          {errMsg ? (
            <View style={s.errBanner}>
              <Ionicons name="alert-circle" size={16} color={colors.dangerText} />
              <Text style={s.errTxt}>{errMsg}</Text>
            </View>
          ) : null}

          {account ? (
            <Card>
              <View style={s.rowBetween}>
                <SectionHeader title="Статус подключения" />
                <Badge
                  label={
                    account.status === "connected"
                      ? "Подключено"
                      : account.status === "error"
                        ? "Ошибка"
                        : account.status
                  }
                  tone={
                    account.status === "connected"
                      ? "success"
                      : account.status === "error"
                        ? "danger"
                        : "neutral"
                  }
                />
              </View>
              {account.lastCalendarSyncAt ? (
                <Text style={s.muted}>
                  Календарь синхр.: {formatShortDateTime(account.lastCalendarSyncAt)}
                </Text>
              ) : null}
              {account.lastMailSyncAt ? (
                <Text style={s.muted}>
                  Почта синхр.: {formatShortDateTime(account.lastMailSyncAt)}
                </Text>
              ) : null}
              {account.lastError ? (
                <Text style={s.errTxt}>Последняя ошибка: {account.lastError}</Text>
              ) : null}
              <View style={s.btnRow}>
                <Btn
                  label="Синхронизировать"
                  icon="sync-outline"
                  size="sm"
                  loading={syncing}
                  onPress={() => {
                    void handleSyncNow();
                  }}
                  style={{ flex: 1 }}
                />
                <Btn label="Отключить" size="sm" variant="danger" onPress={handleDisconnect} />
              </View>
            </Card>
          ) : null}

          <Card>
            <SectionHeader title="Сервер и авторизация EWS" />
            <FormField
              label="Адрес сервера Exchange"
              value={ewsUrl}
              onChangeText={setEwsUrl}
              placeholder="mail.company.ru или https://mail.company.ru/EWS/Exchange.asmx"
              autoCapitalize="none"
              autoCorrect={false}
            />
            {normalizedPreview ? (
              <Text style={s.previewUrl} numberOfLines={2}>
                Итоговый URL: {normalizedPreview}
              </Text>
            ) : null}
            <FormField
              label="Корпоративный Email"
              value={email}
              onChangeText={(next) => {
                setEmail(next);
                if (!usernameTouched) setUsername(next.trim());
              }}
              placeholder="ivanov@company.ru"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <FormField
              label={"Логин (DOMAIN\\user или UPN)"}
              value={username}
              onChangeText={(next) => {
                setUsernameTouched(true);
                setUsername(next);
              }}
              placeholder={"DOMAIN\\ivanov"}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={s.passWrap}>
              <Text style={s.fieldLabel}>Пароль</Text>
              <View style={s.passBox}>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  placeholder={account ? "Сохранён (введите для смены)" : "Пароль Exchange"}
                  placeholderTextColor={colors.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={s.passInput}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? "Скрыть пароль" : "Показать пароль"}
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
              </View>
            </View>
            <Text style={s.fieldLabel}>Тип аутентификации</Text>
            <ChipGroup options={AUTH_OPTIONS} value={authType} onChange={setAuthType} />
            <SwitchRow
              label="Разрешить самоподписанный TLS-сертификат"
              value={allowSelfSignedTls}
              onValueChange={setAllowSelfSignedTls}
            />
          </Card>

          <Card>
            <SectionHeader title="Направления синхронизации" />
            <SwitchRow
              label="Публиковать наши встречи в Exchange"
              value={pushMeetingsEnabled}
              onValueChange={setPushMeetingsEnabled}
            />
            <SwitchRow
              label="Импорт календаря Exchange"
              value={syncCalendarEnabled}
              onValueChange={setSyncCalendarEnabled}
            />
            <SwitchRow
              label="Синхронизация корпоративной почты"
              value={syncMailEnabled}
              onValueChange={setSyncMailEnabled}
            />
            <View style={s.btnRow}>
              <Btn
                label="Проверить"
                variant="secondary"
                loading={testing}
                disabled={saving}
                onPress={() => {
                  void handleTest();
                }}
              />
              <Btn
                label="Сохранить и синхронизировать"
                loading={saving}
                disabled={testing}
                onPress={() => {
                  void handleSave();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 12 },
  center: { paddingVertical: 20, alignItems: "center" },
  okBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.successSurface,
    borderColor: colors.successBorder,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  okTxt: { flex: 1, color: colors.successText, fontSize: 12.5, fontWeight: "600" },
  errBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errTxt: { flex: 1, color: colors.dangerText, fontSize: 12.5, fontWeight: "600" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  muted: { color: colors.textMuted, fontSize: 12 },
  previewUrl: { color: colors.primary, fontSize: 11.5 },
  passWrap: { gap: 6 },
  fieldLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  passBox: {
    height: 42,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    paddingHorizontal: 12,
  },
  passInput: { flex: 1, color: colors.text, fontSize: 14 },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 4 },
}));
