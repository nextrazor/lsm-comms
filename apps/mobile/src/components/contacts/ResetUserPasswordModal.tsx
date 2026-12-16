import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import {
  Badge,
  Btn,
  copyText,
  createThemedStyles,
  ErrorBanner,
  FormField,
  hapticSuccess,
  ModalSheet,
} from "../../ui";

function generateTempPassword(length = 14): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => abc[b % abc.length] ?? "A").join("");
}

export interface ResetUserPasswordModalProps {
  visible: boolean;
  user: PublicUser | null;
  serverUrl: string;
  token?: string;
  onClose: () => void;
  onReset?: (userId: string, newPassword: string) => Promise<void>;
  onUpdated?: (user: PublicUser) => void;
}

export function ResetUserPasswordModal({
  visible,
  user,
  serverUrl,
  token,
  onClose,
  onReset,
  onUpdated,
}: ResetUserPasswordModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successPassword, setSuccessPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (visible) {
      setNewPassword("");
      setConfirmPassword("");
      setShowPassword(false);
      setResetting(false);
      setError(null);
      setSuccessPassword(null);
      setCopied(false);
    }
  }, [visible]);

  if (!visible || !user) return null;
  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleSubmit = async () => {
    if (resetting) return;
    if (newPassword.length < 8) {
      setError("Пароль должен содержать минимум 8 символов");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Пароли не совпадают");
      return;
    }
    setResetting(true);
    setError(null);
    try {
      if (onReset) await onReset(user.id, newPassword);
      else if (token) {
        const res = await mobileApi.resetUserPassword(serverUrl, token, user.id, newPassword);
        onUpdated?.(res.user);
      } else {
        throw new Error("Недостаточно прав или отсутствует токен сессии");
      }
      hapticSuccess();
      setSuccessPassword(newPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сбросить пароль пользователя");
    } finally {
      setResetting(false);
    }
  };

  const isDirty = !successPassword && (newPassword.length > 0 || confirmPassword.length > 0);

  return (
    <ModalSheet
      visible={visible}
      onClose={() => {
        if (!resetting) onClose();
      }}
      dirty={isDirty}
      title="Сброс пароля"
      subtitle={`${user.displayName}${user.email ? ` (${user.email})` : ""}`}
      headerLeft={<Badge tone="warning" icon="key-outline" label="Админ" />}
      scrollable
      maxHeight="82%"
      testID="reset-password-modal"
      footer={({ requestClose }) =>
        successPassword ? (
          <Btn label="Готово" testID="reset-password-done-btn" onPress={onClose} fullWidth />
        ) : (
          <View style={s.footerRow}>
            <Btn
              label="Отмена"
              variant="secondary"
              disabled={resetting}
              onPress={requestClose}
              style={s.flex1}
            />
            <Btn
              label="Сбросить пароль"
              variant="danger"
              loading={resetting}
              disabled={resetting || newPassword.length < 8 || mismatch}
              testID="submit-reset-password-btn"
              onPress={() => {
                void handleSubmit();
              }}
              style={s.flex1}
            />
          </View>
        )
      }
    >
      {successPassword ? (
        <View style={s.block} testID="reset-password-success">
          <View style={s.successBox}>
            <Text style={s.successText}>
              Пароль для <Text style={s.bold}>{user.displayName}</Text> обновлён. Передайте его по
              защищённому каналу.
            </Text>
          </View>
          <View style={s.codeRow}>
            <Text style={s.codeText} selectable>
              {successPassword}
            </Text>
            <Btn
              label={copied ? "Скопировано" : "Копировать"}
              icon={copied ? "checkmark" : "copy-outline"}
              variant="secondary"
              size="xs"
              onPress={() => {
                void copyText(successPassword).then((ok) => {
                  if (ok) {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }
                });
              }}
            />
          </View>
        </View>
      ) : (
        <View style={s.block}>
          <View style={s.genRow}>
            <Text style={s.sectionLabel}>Новый пароль</Text>
            <Btn
              label="Сгенерировать"
              icon="refresh"
              variant="outline"
              size="xs"
              disabled={resetting}
              testID="admin-generate-password-btn"
              onPress={() => {
                const g = generateTempPassword();
                setNewPassword(g);
                setConfirmPassword(g);
                setShowPassword(true);
                setError(null);
              }}
            />
          </View>
          <FormField
            testID="admin-reset-password-input"
            value={newPassword}
            onChangeText={(t) => {
              setNewPassword(t);
              setError(null);
            }}
            placeholder="Новый пароль (минимум 8 символов)"
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!resetting}
            maxLength={128}
            right={
              <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={8}>
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>
            }
          />
          <FormField
            testID="admin-reset-password-confirm"
            value={confirmPassword}
            onChangeText={(t) => {
              setConfirmPassword(t);
              setError(null);
            }}
            placeholder="Повторите новый пароль"
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!resetting}
            maxLength={128}
            error={mismatch ? "Пароли не совпадают" : null}
          />
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        </View>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1 },
  block: { gap: 10 },
  sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  footerRow: { flexDirection: "row", gap: 10 },
  genRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  successBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.successBorder,
    backgroundColor: colors.successSurface,
    padding: 12,
  },
  successText: { color: colors.successText, fontSize: 13, lineHeight: 18 },
  bold: { fontWeight: "700", color: colors.text },
  codeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.codeBg,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  codeText: {
    flex: 1,
    color: colors.codeText,
    fontSize: 14,
    fontWeight: "600",
    fontFamily: "monospace",
  },
}));
