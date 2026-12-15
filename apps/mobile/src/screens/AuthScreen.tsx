import Ionicons from "@expo/vector-icons/Ionicons";
import { isSsoRequiredError } from "@lsm/shared/client";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError, mobileApi } from "../api";
import { openMobileSsoSession } from "../authSsoFlow";
import { buildMobileOidcLoginUrl, extractOidcCallbackFromUrl } from "../deep-links";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
import { useMobileAuthProviders } from "../hooks/useMobileAuthProviders";
import { DEFAULT_SERVER_URL, normalizeServerUrl, saveServerUrl } from "../storage";
import { RADII, useAppTheme } from "../theme";
import type { PublicUser } from "../types";
import {
  Btn,
  createThemedStyles,
  Divider,
  ErrorBanner,
  FormField,
  KeyboardAvoidView,
  LsmLogoMark,
  SegmentedTabs,
} from "../ui";

export interface AuthScreenProps {
  initialServerUrl: string;
  oidcExchanging?: boolean;
  suppressAutoSso?: boolean;
  networkConnected?: boolean;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onOidcCallbackUrl?: (url: string) => void;
  onAuthenticated: (payload: { serverUrl: string; token: string; user: PublicUser }) => void;
}

export function AuthScreen({
  initialServerUrl,
  oidcExchanging = false,
  suppressAutoSso = false,
  networkConnected = true,
  externalError = null,
  onClearExternalError,
  onOidcCallbackUrl,
  onAuthenticated,
}: AuthScreenProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const s = useStyles();
  const scrollRef = useRef<ScrollView>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ssoOpeningRef = useRef(false);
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
  const [ssoExchangingLocal, setSsoExchangingLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | undefined>(undefined);

  const oidcPending = oidcExchanging || ssoExchangingLocal;
  const ssoBusy = oidcPending || ssoOpening;
  const confirmMismatch =
    mode === "register" && confirmPassword.length > 0 && password !== confirmPassword;
  const displayedError = error ?? externalError ?? null;

  const dismissAllErrors = useCallback(() => {
    setError(null);
    setErrorStatus(undefined);
    onClearExternalError?.();
  }, [onClearExternalError]);

  useBackHandler(
    () => {
      if (serverExpanded) {
        setServerExpanded(false);
        return true;
      }
      if (mode === "register") {
        setMode("login");
        setConfirmPassword("");
        dismissAllErrors();
        return true;
      }
      return false;
    },
    { enabled: serverExpanded || mode === "register", priority: BackPriority.SCREEN_MODE },
  );

  const resolveNormalizedUrl = useCallback((): string | null => {
    try {
      return normalizeServerUrl(serverUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Некорректный URL сервера");
      setErrorStatus(undefined);
      return null;
    }
  }, [serverUrl]);

  const exchangeOidcTicketLocally = useCallback(
    async (normalizedUrl: string, ticket: string) => {
      setSsoExchangingLocal(true);
      try {
        const authRes = await mobileApi.exchangeOidcTicket(normalizedUrl, ticket);
        onAuthenticated({ serverUrl: normalizedUrl, token: authRes.token, user: authRes.user });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Ошибка завершения входа через SSO");
        setErrorStatus(err instanceof ApiError ? err.status : undefined);
      } finally {
        setSsoExchangingLocal(false);
      }
    },
    [onAuthenticated],
  );

  const handleSsoLogin = useCallback(async () => {
    if (ssoOpeningRef.current) return;
    dismissAllErrors();
    const normalizedUrl = resolveNormalizedUrl();
    if (!normalizedUrl) return;
    ssoOpeningRef.current = true;
    setSsoOpening(true);
    const authUrl = buildMobileOidcLoginUrl(normalizedUrl);
    try {
      const outcome = await openMobileSsoSession({
        normalizedServerUrl: normalizedUrl,
        authUrl,
        platformOs: Platform.OS,
        saveServerUrl,
        openAuthSession: (targetAuthUrl, redirectUrl) =>
          WebBrowser.openAuthSessionAsync(targetAuthUrl, redirectUrl),
        openExternalUrl: (targetAuthUrl) => Linking.openURL(targetAuthUrl),
      });
      if (outcome.kind === "callback") {
        const cb = extractOidcCallbackFromUrl(outcome.url);
        if (cb?.error) {
          setError(cb.error);
          setErrorStatus(undefined);
        } else if (cb?.ticket) {
          if (onOidcCallbackUrl) onOidcCallbackUrl(outcome.url);
          else if (Platform.OS !== "android")
            await exchangeOidcTicketLocally(normalizedUrl, cb.ticket);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось открыть страницу SSO");
      setErrorStatus(undefined);
    } finally {
      ssoOpeningRef.current = false;
      setSsoOpening(false);
    }
  }, [dismissAllErrors, exchangeOidcTicketLocally, onOidcCallbackUrl, resolveNormalizedUrl]);

  const { viewState, effectiveOidcLabel, probeProviders, probeOnBlur } = useMobileAuthProviders({
    initialServerUrl,
    serverUrl,
    setServerUrl,
    setServerStatus,
    setServerExpanded,
    setError,
    setErrorStatus,
    dismissAllErrors,
    displayedError,
    errorStatus,
    ssoBusy,
    serverExpanded,
    suppressAutoSso,
    networkConnected,
    onAutoStartSso: () => {
      void handleSsoLogin();
    },
  });

  const scrollToServerBox = () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 140);
  };

  const handleSubmit = async () => {
    dismissAllErrors();
    const normalizedUrl = resolveNormalizedUrl();
    if (!normalizedUrl) return;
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
      const msg = err instanceof Error ? err.message : "Ошибка авторизации";
      const status = err instanceof ApiError ? err.status : undefined;
      setError(msg);
      setErrorStatus(status);
      if (
        isSsoRequiredError({ status, message: msg }) ||
        !viewState.providersMatchedCurrentServer
      ) {
        void probeProviders(normalizedUrl, { showStatus: false, persistOnSuccess: true });
      }
    } finally {
      setLoading(false);
    }
  };

  const ssoButtonLabel = oidcPending
    ? "Завершаем вход через SSO…"
    : ssoOpening
      ? "Открываем браузер для SSO…"
      : `Войти через ${effectiveOidcLabel}`;

  const handleSelectServerPreset = (targetUrl: string) => {
    setServerUrl(targetUrl);
    setServerStatus(null);
    void probeProviders(targetUrl, { showStatus: false });
  };

  return (
    <KeyboardAvoidView style={s.flex}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[s.container, { paddingBottom: Math.max(24, insets.bottom + 16) }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={s.card}>
          <View style={s.brandRow}>
            <LsmLogoMark size={44} iconSize={24} testID="auth-logo-mark" />
            <View style={s.brandText}>
              <Text style={s.title}>LSM.Comms</Text>
              <Text style={s.subtitle}>Корпоративные коммуникации</Text>
            </View>
          </View>

          <ErrorBanner message={displayedError} onDismiss={dismissAllErrors} />

          {serverStatus ? (
            <View style={s.okBox}>
              <Text style={s.okText}>{serverStatus}</Text>
            </View>
          ) : null}

          {viewState.oidcOnly ? (
            <View style={s.ssoOnlyBox}>
              <Text style={s.ssoOnlyHint}>
                Авторизация сотрудников выполняется через корпоративную учётную запись (SSO). Если
                страница входа не открылась автоматически, нажмите кнопку ниже.
              </Text>
              <Btn
                testID="auth-oidc-btn"
                icon="shield-checkmark-outline"
                label={ssoButtonLabel}
                size="lg"
                fullWidth
                loading={ssoBusy}
                onPress={() => void handleSsoLogin()}
              />
            </View>
          ) : (
            <>
              <SegmentedTabs
                value={mode}
                onChange={(next) => {
                  setMode(next);
                  setConfirmPassword("");
                  dismissAllErrors();
                }}
                options={[
                  { id: "login", label: "Вход", testID: "auth-tab-login" },
                  { id: "register", label: "Регистрация", testID: "auth-tab-register" },
                ]}
              />
              {mode === "register" ? (
                <FormField
                  testID="auth-name-input"
                  label="Имя и фамилия"
                  placeholder="Иван Петров"
                  value={displayName}
                  onChangeText={setDisplayName}
                  autoCapitalize="words"
                />
              ) : null}
              <FormField
                testID="auth-email-input"
                label="Корпоративный email"
                placeholder="name@company.ru"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
              />
              <FormField
                testID="auth-password-input"
                label="Пароль"
                placeholder={mode === "register" ? "Минимум 8 символов" : "Введите пароль"}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                returnKeyType={mode === "register" ? "next" : "go"}
                onSubmitEditing={mode === "login" ? () => void handleSubmit() : undefined}
              />
              {mode === "register" ? (
                <FormField
                  testID="auth-confirm-password-input"
                  label="Повторите пароль"
                  placeholder="Повторите пароль"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  error={confirmMismatch ? "Пароли не совпадают" : null}
                  secureTextEntry
                  autoCapitalize="none"
                  returnKeyType="go"
                  onSubmitEditing={() => void handleSubmit()}
                />
              ) : null}
              <Btn
                testID="auth-submit-btn"
                label={mode === "login" ? "Войти" : "Создать аккаунт"}
                size="lg"
                fullWidth
                loading={loading}
                onPress={() => void handleSubmit()}
                style={{ marginTop: 2 }}
              />
              {viewState.showSsoButton ? (
                <View style={s.ssoSection}>
                  <Divider style={s.ssoDivider} />
                  <Btn
                    testID="auth-oidc-btn"
                    icon="shield-checkmark-outline"
                    label={ssoButtonLabel}
                    variant="secondary"
                    size="md"
                    fullWidth
                    loading={ssoBusy}
                    onPress={() => void handleSsoLogin()}
                  />
                </View>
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
                label="Адрес сервера"
                placeholder="https://comms.countryclub.dev"
                value={serverUrl}
                onChangeText={(nextUrl) => {
                  setServerUrl(nextUrl);
                  setServerStatus(null);
                }}
                onFocus={scrollToServerBox}
                onBlur={probeOnBlur}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() =>
                  void probeProviders(serverUrl, { showStatus: true, persistOnSuccess: true })
                }
              />
              <View style={s.presetRow}>
                {[
                  { label: "Пилот", onPress: () => handleSelectServerPreset(DEFAULT_SERVER_URL) },
                  {
                    label: "Эмулятор (10.0.2.2)",
                    onPress: () => handleSelectServerPreset("http://10.0.2.2:4000"),
                  },
                  {
                    label: "Проверить",
                    onPress: () =>
                      void probeProviders(serverUrl, { showStatus: true, persistOnSuccess: true }),
                  },
                ].map((preset) => (
                  <Pressable
                    key={preset.label}
                    hitSlop={8}
                    style={({ pressed }) => [s.presetChip, pressed && { opacity: 0.72 }]}
                    onPress={preset.onPress}
                  >
                    <Text style={s.presetText}>{preset.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 18, paddingTop: 24 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: RADII.xxl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 12,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  brandText: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
  subtitle: { color: colors.textMuted, fontSize: 12.5, marginTop: 1 },
  okBox: {
    backgroundColor: colors.successSurface,
    borderRadius: RADII.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.successBorder,
  },
  okText: { color: colors.successText, fontSize: 12.5 },
  ssoOnlyBox: { gap: 12, paddingTop: 2 },
  ssoOnlyHint: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  ssoSection: { marginTop: 2, gap: 10 },
  ssoDivider: { marginVertical: 2 },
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
    borderRadius: RADII.lg,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  presetChip: {
    backgroundColor: colors.surfaceHover,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.sm,
  },
  presetText: { color: colors.text, fontSize: 12, fontWeight: "500" },
}));
