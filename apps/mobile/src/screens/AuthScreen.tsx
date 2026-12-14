import Ionicons from "@expo/vector-icons/Ionicons";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileApi } from "../api";
import { buildMobileOidcLoginUrl } from "../deep-links";
import { DEFAULT_SERVER_URL, normalizeServerUrl, saveServerUrl } from "../storage";
import { useAppTheme } from "../theme";
import type { PublicUser } from "../types";
import { Btn, createThemedStyles, ErrorBanner, FormField, SegmentedTabs } from "../ui";

interface AuthScreenProps {
  initialServerUrl: string;
  oidcExchanging?: boolean;
  onAuthenticated: (payload: { serverUrl: string; token: string; user: PublicUser }) => void;
}

export function AuthScreen({
  initialServerUrl,
  oidcExchanging = false,
  onAuthenticated,
}: AuthScreenProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const s = useStyles();
  const scrollRef = useRef<ScrollView>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    },
    [],
  );

  const [mode, setMode] = useState<"login" | "register">("login");
  const [serverUrl, setServerUrl] = useState(initialServerUrl || DEFAULT_SERVER_URL);
  const [serverExpanded, setServerExpanded] = useState(false);
  const [serverStatus, setServerStatus] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [ssoOpening, setSsoOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [localAuthEnabled, setLocalAuthEnabled] = useState(true);
  const [oidcLabel, setOidcLabel] = useState("Корпоративный SSO");
  const ssoBusy = oidcExchanging || ssoOpening;

  const probeProviders = useCallback(async (rawUrl: string, showStatus: boolean) => {
    if (showStatus) {
      setError(null);
      setServerStatus("Проверка сервера...");
    }
    try {
      const normalized = normalizeServerUrl(rawUrl);
      if (showStatus) setServerUrl(normalized);
      const providers = await mobileApi.getAuthProviders(normalized);
      setOidcEnabled(Boolean(providers.oidc));
      setLocalAuthEnabled(providers.local !== false);
      if (providers.oidcLabel) setOidcLabel(providers.oidcLabel);
      if (showStatus) setServerStatus(`Сервер доступен (${normalized})`);
    } catch (err) {
      if (showStatus) {
        setServerStatus(null);
        setError(err instanceof Error ? err.message : "Сервер недоступен");
      }
    }
  }, []);

  useEffect(() => {
    void probeProviders(initialServerUrl || DEFAULT_SERVER_URL, false);
  }, [initialServerUrl, probeProviders]);

  const scrollToServerBox = () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 140);
  };

  const handleProbeServer = () => probeProviders(serverUrl, true);

  const handleSsoLogin = async () => {
    setError(null);
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeServerUrl(serverUrl);
    } catch (err) {
      return setError(err instanceof Error ? err.message : "Некорректный URL сервера");
    }
    setSsoOpening(true);
    try {
      await saveServerUrl(normalizedUrl);
      await Linking.openURL(buildMobileOidcLoginUrl(normalizedUrl));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось открыть страницу SSO");
    } finally {
      setSsoOpening(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeServerUrl(serverUrl);
    } catch (err) {
      return setError(err instanceof Error ? err.message : "Некорректный URL сервера");
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) return setError("Введите email и пароль");
    if (mode === "register") {
      if (displayName.trim().length < 2) return setError("Укажите имя (минимум 2 символа)");
      if (password.length < 8) return setError("Пароль должен содержать минимум 8 символов");
      if (password !== confirmPassword) return setError("Пароли не совпадают");
    }
    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await mobileApi.login(normalizedUrl, { email: cleanEmail, password })
          : await mobileApi.register(normalizedUrl, {
              email: cleanEmail,
              password,
              displayName: displayName.trim(),
            });
      onAuthenticated({ serverUrl: normalizedUrl, token: res.token, user: res.user });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка авторизации");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={s.flex}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[s.container, { paddingBottom: Math.max(24, insets.bottom + 16) }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={s.card}>
          <View style={s.brandRow}>
            <View style={s.logoBox}>
              <Ionicons name="videocam" size={24} color="#fff" />
            </View>
            <View>
              <Text style={s.title}>LSM.Comms</Text>
              <Text style={s.subtitle}>Корпоративные ВКС, чаты и звонки</Text>
            </View>
          </View>

          <ErrorBanner message={error} onDismiss={() => setError(null)} />
          {serverStatus ? (
            <View style={s.okBox}>
              <Text style={s.okText}>{serverStatus}</Text>
            </View>
          ) : null}

          {oidcEnabled && !localAuthEnabled ? (
            <Btn
              testID="auth-oidc-btn"
              icon="shield-checkmark-outline"
              label={
                oidcExchanging
                  ? "Завершаем вход через SSO…"
                  : ssoOpening
                    ? "Открываем браузер для SSO…"
                    : `Войти через ${oidcLabel}`
              }
              size="lg"
              loading={ssoBusy}
              onPress={() => void handleSsoLogin()}
              style={{ marginTop: 4 }}
            />
          ) : (
            <>
              <SegmentedTabs
                value={mode}
                onChange={(next) => {
                  setMode(next);
                  setError(null);
                }}
                options={[
                  { id: "login", label: "Вход", testID: "auth-tab-login" },
                  { id: "register", label: "Регистрация", testID: "auth-tab-register" },
                ]}
              />

              {mode === "register" ? (
                <FormField
                  testID="auth-name-input"
                  placeholder="Имя и фамилия"
                  value={displayName}
                  onChangeText={setDisplayName}
                  autoCapitalize="words"
                />
              ) : null}
              <FormField
                testID="auth-email-input"
                placeholder="Email (например: alice@lsm.local)"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
              />
              <FormField
                testID="auth-password-input"
                placeholder="Пароль"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
              />
              {mode === "register" ? (
                <FormField
                  testID="auth-confirm-password-input"
                  placeholder="Повторите пароль"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry
                  autoCapitalize="none"
                />
              ) : null}

              <Btn
                testID="auth-submit-btn"
                label={mode === "login" ? "Войти" : "Создать аккаунт"}
                size="lg"
                loading={loading}
                onPress={() => void handleSubmit()}
                style={{ marginTop: 2 }}
              />

              {oidcEnabled ? (
                <Btn
                  testID="auth-oidc-btn"
                  icon="shield-checkmark-outline"
                  label={
                    oidcExchanging
                      ? "Завершаем вход через SSO…"
                      : ssoOpening
                        ? "Открываем браузер для SSO…"
                        : `Войти через ${oidcLabel}`
                  }
                  variant="secondary"
                  size="md"
                  loading={ssoBusy}
                  onPress={() => void handleSsoLogin()}
                  style={{ marginTop: 4 }}
                />
              ) : null}
            </>
          )}

          <Pressable
            testID="auth-toggle-server-btn"
            hitSlop={8}
            style={({ pressed }) => [s.serverToggle, pressed && { opacity: 0.72 }]}
            onPress={() =>
              setServerExpanded((v) => {
                const next = !v;
                if (next) scrollToServerBox();
                return next;
              })
            }
          >
            <Ionicons name="server-outline" size={14} color={colors.textMuted} />
            <Text style={s.serverToggleText} numberOfLines={1}>
              Сервер: {serverUrl}
            </Text>
            <Ionicons
              name={serverExpanded ? "chevron-up" : "chevron-down"}
              size={14}
              color={colors.textMuted}
            />
          </Pressable>

          {serverExpanded ? (
            <View style={s.serverBox}>
              <FormField
                testID="auth-server-url-input"
                placeholder="https://comms.countryclub.dev"
                value={serverUrl}
                onChangeText={setServerUrl}
                onFocus={scrollToServerBox}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <View style={s.presetRow}>
                {[
                  { label: "Пилот", onPress: () => setServerUrl(DEFAULT_SERVER_URL) },
                  {
                    label: "Эмулятор (10.0.2.2)",
                    onPress: () => setServerUrl("http://10.0.2.2:4000"),
                  },
                  { label: "Проверить", onPress: () => void handleProbeServer() },
                ].map((p) => (
                  <Pressable
                    key={p.label}
                    hitSlop={8}
                    style={({ pressed }) => [s.presetChip, pressed && { opacity: 0.72 }]}
                    onPress={p.onPress}
                  >
                    <Text style={s.presetText}>{p.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 18, paddingTop: 24 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 20,
    gap: 12,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  logoBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 22, fontWeight: "800" },
  subtitle: { color: colors.textMuted, fontSize: 13 },
  okBox: {
    backgroundColor: colors.successSurface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.success,
  },
  okText: { color: colors.successText, fontSize: 12.5 },
  serverToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingTop: 4,
  },
  serverToggleText: { color: colors.textMuted, fontSize: 12, maxWidth: "80%" },
  serverBox: {
    backgroundColor: colors.inputBg,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 8,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  presetChip: {
    backgroundColor: colors.surfaceHover,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  presetText: { color: colors.text, fontSize: 12, fontWeight: "500" },
}));
