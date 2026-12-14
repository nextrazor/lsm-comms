import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { mobileApi } from "../../api";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { cardShadow, formatShortDateTime, RADII, useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import {
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  KeyboardAvoidView,
  LsmLogoMark,
} from "../../ui";

type ExternalInviteInfo = Awaited<ReturnType<typeof mobileApi.getExternalInvite>>;

export interface ExternalInviteScreenProps {
  serverUrl: string;
  token: string;
  onClose: () => void;
  onLoginEmployee: () => void;
  onAccepted: (authRes: { token: string; user: PublicUser; conversationId: string }) => void;
}

export function ExternalInviteScreen({
  serverUrl,
  token,
  onClose,
  onLoginEmployee,
  onAccepted,
}: ExternalInviteScreenProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const insets = useContext(SafeAreaInsetsContext);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [inviteInfo, setInviteInfo] = useState<ExternalInviteInfo | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const loadInvite = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const info = await mobileApi.getExternalInvite(serverUrl, token);
      if (seq === seqRef.current) setInviteInfo(info);
    } catch (err) {
      if (seq === seqRef.current) {
        setInviteInfo(null);
        setLoadError(err instanceof Error ? err.message : "Не удалось проверить приглашение");
      }
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void loadInvite();
  }, [loadInvite]);

  useBackHandler(
    () => {
      onClose();
      return true;
    },
    { priority: BackPriority.SCREEN },
  );

  const confirmMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const handleAccept = async () => {
    setSubmitError(null);
    const cleanName = displayName.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanName.length < 2) return setSubmitError("Укажите имя и фамилию (минимум 2 символа)");
    if (!cleanEmail?.includes("@")) return setSubmitError("Укажите корректный email");
    if (password.length < 8) return setSubmitError("Пароль должен содержать минимум 8 символов");
    if (password !== confirmPassword) return setSubmitError("Пароли не совпадают");
    setSubmitting(true);
    try {
      const res = await mobileApi.acceptExternalInvite(serverUrl, token, {
        displayName: cleanName,
        email: cleanEmail,
        password,
      });
      onAccepted({ token: res.token, user: res.user, conversationId: res.conversation.id });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Не удалось принять приглашение");
    } finally {
      setSubmitting(false);
    }
  };

  const topPad = Math.max(16, insets?.top ?? 0);
  const botPad = Math.max(20, insets?.bottom ?? 0);

  if (loading) {
    return (
      <View style={[s.centerScreen, { paddingTop: topPad, paddingBottom: botPad }]}>
        <View style={[s.card, cardShadow(isDark), s.centerCard]}>
          <LsmLogoMark size={38} iconSize={20} />
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={s.loadingText}>Проверка приглашения...</Text>
          <Btn label="Отмена" variant="ghost" size="sm" onPress={onClose} />
        </View>
      </View>
    );
  }

  if (loadError || !inviteInfo?.valid) {
    const reason =
      loadError ||
      inviteInfo?.reason ||
      "Ссылка-приглашение недействительна или срок её действия истёк.";
    return (
      <View style={[s.centerScreen, { paddingTop: topPad, paddingBottom: botPad }]}>
        <EmptyState
          testID="external-invite-invalid-screen"
          icon="link-outline"
          tone="amber"
          title="Приглашение недоступно"
          description={reason}
          primaryAction={
            loadError
              ? {
                  label: "Повторить",
                  icon: "refresh-outline",
                  testID: "external-invite-retry-btn",
                  onPress: () => {
                    void loadInvite();
                  },
                }
              : {
                  label: "Войти как сотрудник",
                  testID: "external-invite-login-btn",
                  onPress: onLoginEmployee,
                }
          }
          secondaryAction={{
            label: loadError ? "Войти как сотрудник" : "Закрыть",
            onPress: loadError ? onLoginEmployee : onClose,
          }}
        >
          {loadError ? <Btn label="Закрыть" variant="ghost" size="sm" onPress={onClose} /> : null}
        </EmptyState>
      </View>
    );
  }

  return (
    <KeyboardAvoidView style={s.flex}>
      <ScrollView
        contentContainerStyle={[s.scrollContent, { paddingTop: topPad, paddingBottom: botPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View testID="external-invite-accept-screen" style={[s.card, cardShadow(isDark)]}>
          <View style={s.headerRow}>
            <View style={s.brandRow}>
              <LsmLogoMark size={38} iconSize={20} />
              <View style={s.brandText}>
                <Text style={s.brandTitle}>LSM.Comms</Text>
                <Text style={s.brandSub}>Приглашение в личный чат 1-на-1</Text>
              </View>
            </View>
            <Pressable
              testID="invite-close-btn"
              hitSlop={8}
              onPress={onClose}
              accessibilityLabel="Закрыть"
              style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.72 }]}
            >
              <Ionicons name="close" size={18} color={colors.textMuted} />
            </Pressable>
          </View>

          <View style={s.inviteBox}>
            <Text style={s.inviterText}>
              Вас пригласил(а):{" "}
              <Text style={s.inviterName}>{inviteInfo.inviterName || "Сотрудник компании"}</Text>
            </Text>
            {inviteInfo.label ? <Text style={s.inviteMeta}>Тема: {inviteInfo.label}</Text> : null}
            {inviteInfo.expiresAt ? (
              <Text style={s.inviteDim}>
                Действует до: {formatShortDateTime(inviteInfo.expiresAt)}
              </Text>
            ) : null}
            <Text style={s.inviteDim}>
              Создайте гостевой аккаунт, чтобы начать переписку и звонки 1-на-1.
            </Text>
          </View>

          <ErrorBanner message={submitError} onDismiss={() => setSubmitError(null)} />

          <FormField
            testID="invite-display-name"
            label="Имя и фамилия"
            placeholder="Иван Петров"
            value={displayName}
            onChangeText={setDisplayName}
            autoCapitalize="words"
            maxLength={80}
          />
          <FormField
            testID="invite-email"
            label="Email"
            placeholder="name@company.ru"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
          />
          <FormField
            testID="invite-password"
            label="Пароль"
            placeholder="Минимум 8 символов"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
          />
          <FormField
            testID="invite-confirm-password"
            label="Повторите пароль"
            placeholder="Повторите пароль"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            error={confirmMismatch ? "Пароли не совпадают" : null}
            secureTextEntry
            autoCapitalize="none"
            returnKeyType="go"
            onSubmitEditing={() => {
              void handleAccept();
            }}
          />

          <Btn
            testID="invite-accept-submit"
            label="Присоединиться к чату"
            icon="chatbubbles-outline"
            size="lg"
            fullWidth
            loading={submitting}
            onPress={() => {
              void handleAccept();
            }}
            style={{ marginTop: 2 }}
          />
          <Btn
            testID="invite-login-employee-btn"
            label="Войти как сотрудник"
            variant="ghost"
            size="sm"
            fullWidth
            onPress={onLoginEmployee}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex: { flex: 1, backgroundColor: colors.bg },
  centerScreen: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: "center",
    paddingHorizontal: 18,
  },
  scrollContent: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 18 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: RADII.xxl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 12,
  },
  centerCard: { alignItems: "center", paddingVertical: 28, gap: 14 },
  loadingText: { color: colors.textSecondary, fontSize: 14, fontWeight: "500" },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  brandText: { flex: 1, minWidth: 0 },
  brandTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
  brandSub: { color: colors.textMuted, fontSize: 12 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  inviteBox: {
    backgroundColor: colors.warningSurface,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    padding: 12,
    gap: 4,
  },
  inviterText: { color: colors.warningText, fontSize: 12.5, fontWeight: "500" },
  inviterName: { color: colors.text, fontWeight: "700" },
  inviteMeta: { color: colors.textSecondary, fontSize: 12.5, fontWeight: "500" },
  inviteDim: { color: colors.textMuted, fontSize: 11.5, lineHeight: 16 },
}));
