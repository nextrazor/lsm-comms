import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import type { AdminUserDTO, PublicUser, UserRole } from "../../types";
import {
  Badge,
  Btn,
  Card,
  ChipGroup,
  createThemedStyles,
  ErrorBanner,
  FormField,
  SearchBar,
} from "../../ui";

const ROLE_FILTERS: ReadonlyArray<{ id: "all" | UserRole; label: string }> = [
  { id: "all", label: "Все" },
  { id: "admin", label: "Админы" },
  { id: "employee", label: "Сотрудники" },
  { id: "guest", label: "Гости" },
];
const BLOCK_FILTERS: ReadonlyArray<{ id: "all" | "active" | "blocked"; label: string }> = [
  { id: "all", label: "Любой статус" },
  { id: "active", label: "Активные" },
  { id: "blocked", label: "Заблокированные" },
];
type AssignableRole = "admin" | "employee" | "guest";
const USER_ROLES: ReadonlyArray<{ id: AssignableRole; label: string }> = [
  { id: "admin", label: "Админ" },
  { id: "employee", label: "Сотрудник" },
  { id: "guest", label: "Гость" },
];
const SECURITY_NOTES: readonly string[] = [
  "Блокировка пользователя сразу обрывает его HTTP/Socket.IO сессии.",
  "В системе всегда остаётся минимум один активный администратор.",
  "Все административные действия фиксируются в журнале аудита.",
];
const fmtMb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} МБ`;

export function AdminUsersTab({
  serverUrl,
  token,
  currentUser,
}: {
  serverUrl: string;
  token: string;
  currentUser: PublicUser;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [users, setUsers] = useState<AdminUserDTO[]>([]);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all");
  const [blockedFilter, setBlockedFilter] = useState<"all" | "active" | "blocked">("all");
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [oidcBusy, setOidcBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [blockTarget, setBlockTarget] = useState<AdminUserDTO | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const [pwdTarget, setPwdTarget] = useState<AdminUserDTO | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [quotaTarget, setQuotaTarget] = useState<AdminUserDTO | null>(null);
  const [quotaDraft, setQuotaDraft] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.listAdminUsers(serverUrl, token, {
        q: query.trim() || undefined,
        role: roleFilter === "all" ? undefined : roleFilter,
        blocked:
          blockedFilter === "all" ? undefined : blockedFilter === "blocked" ? "true" : "false",
      });
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить пользователей");
    } finally {
      setLoading(false);
    }
  }, [blockedFilter, query, roleFilter, serverUrl, token]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadUsers();
    }, 250);
    return () => clearTimeout(t);
  }, [loadUsers]);

  useEffect(() => {
    void mobileApi
      .getAuthProviders(serverUrl)
      .then((p) => setOidcEnabled(Boolean(p.oidc)))
      .catch(() => {});
  }, [serverUrl]);

  const patchUser = async (
    target: AdminUserDTO,
    patch: Parameters<typeof mobileApi.updateAdminUser>[3],
    msg: string,
  ) => {
    setBusyId(target.id);
    setError(null);
    setNotice(null);
    try {
      const res = await mobileApi.updateAdminUser(serverUrl, token, target.id, patch);
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, ...res.user } : u)));
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка обновления пользователя");
    } finally {
      setBusyId(null);
    }
  };

  const handleOidcSync = async () => {
    setOidcBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await mobileApi.syncOidcDirectory(serverUrl, token);
      setNotice(
        `SSO-синхронизация: обновлено ${res.updated}, создано ${res.created}, отключено ${res.deactivated}.`,
      );
      void loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка синхронизации OIDC");
    } finally {
      setOidcBusy(false);
    }
  };

  const handleConfirmBlock = async () => {
    if (!blockTarget) return;
    const blocking = !blockTarget.isBlocked;
    const target = blockTarget;
    setBlockTarget(null);
    await patchUser(
      target,
      { isBlocked: blocking, blockedReason: blocking ? blockReason.trim() || null : null },
      blocking
        ? `Пользователь ${target.displayName} заблокирован.`
        : `Пользователь ${target.displayName} разблокирован.`,
    );
    setBlockReason("");
  };

  const handleResetPassword = async () => {
    if (!pwdTarget) return;
    if (newPassword.trim().length < 6) {
      Alert.alert("Слабый пароль", "Введите новый пароль длиной не менее 6 символов.");
      return;
    }
    setBusyId(pwdTarget.id);
    setError(null);
    try {
      await mobileApi.resetUserPassword(serverUrl, token, pwdTarget.id, newPassword.trim());
      setNotice(`Пароль для ${pwdTarget.displayName} сброшен.`);
      setPwdTarget(null);
      setNewPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сбросить пароль");
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveQuota = async () => {
    if (!quotaTarget) return;
    const trimmed = quotaDraft.trim();
    const parsed = trimmed === "" ? null : Number.parseInt(trimmed, 10);
    if (trimmed !== "" && (!Number.isFinite(parsed) || (parsed ?? 0) <= 0)) {
      Alert.alert(
        "Ошибка",
        "Укажите положительное число МБ или оставьте пустым для системной квоты.",
      );
      return;
    }
    const target = quotaTarget;
    setQuotaTarget(null);
    await patchUser(
      target,
      { storageQuotaMb: parsed },
      `Квота S3 для ${target.displayName} обновлена.`,
    );
  };

  return (
    <View style={s.root}>
      <View style={s.searchRow}>
        <View style={s.searchWrap}>
          <SearchBar
            value={query}
            onChangeText={setQuery}
            placeholder="Поиск по имени, логину, email..."
          />
        </View>
        <Pressable
          onPress={() => setInfoOpen(true)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Безопасность и правила доступа"
          style={s.infoBtn}
        >
          <Ionicons name="information-circle-outline" size={20} color={colors.textMuted} />
        </Pressable>
      </View>
      <ChipGroup options={ROLE_FILTERS} value={roleFilter} onChange={setRoleFilter} />
      <ChipGroup options={BLOCK_FILTERS} value={blockedFilter} onChange={setBlockedFilter} />
      {oidcEnabled ? (
        <Btn
          label="Синхронизировать каталог SSO (OIDC)"
          icon="sync-outline"
          variant="secondary"
          size="sm"
          loading={oidcBusy}
          onPress={() => {
            void handleOidcSync();
          }}
        />
      ) : null}
      {notice ? <Text style={s.okTxt}>{notice}</Text> : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {loading && users.length === 0 ? (
        <View style={s.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        users.map((u) => {
          const isSelf = u.id === currentUser.id;
          const isBusy = busyId === u.id;
          return (
            <Card key={u.id}>
              <View style={s.rowBetween}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.name} numberOfLines={1}>
                    {u.displayName}
                    {isSelf ? " (вы)" : ""}
                  </Text>
                  <Text style={s.muted} numberOfLines={1}>
                    {u.email || u.fullName || u.id.slice(0, 8)}
                  </Text>
                </View>
                <Badge
                  label={u.isBlocked ? "Заблокирован" : "Активен"}
                  tone={u.isBlocked ? "danger" : "success"}
                />
              </View>
              {u.isBlocked && u.blockedReason ? (
                <Text style={s.errMini}>Причина: {u.blockedReason}</Text>
              ) : null}
              <Text style={s.muted}>
                Хранилище: {fmtMb(u.totalStorageBytes)} / {u.effectiveQuotaMb} МБ
                {u.storageQuotaMb ? " (индив.)" : " (по умолч.)"}
              </Text>
              {u.role !== "ai_agent" ? (
                <ChipGroup<AssignableRole>
                  options={USER_ROLES}
                  value={u.role}
                  onChange={(nextRole) => {
                    if (nextRole === u.role || isSelf || isBusy) return;
                    void patchUser(
                      u,
                      { role: nextRole },
                      `Роль ${u.displayName} изменена на ${nextRole}.`,
                    );
                  }}
                />
              ) : null}
              <View style={s.btnRow}>
                <Btn
                  label="Квота S3"
                  size="sm"
                  variant="secondary"
                  disabled={isBusy}
                  onPress={() => {
                    setQuotaTarget(u);
                    setQuotaDraft(u.storageQuotaMb ? String(u.storageQuotaMb) : "");
                  }}
                />
                <Btn
                  label="Пароль"
                  size="sm"
                  variant="secondary"
                  disabled={isBusy}
                  onPress={() => {
                    setPwdTarget(u);
                    setNewPassword("");
                  }}
                />
                {!isSelf ? (
                  <Btn
                    label={u.isBlocked ? "Разблок." : "Блок."}
                    size="sm"
                    variant={u.isBlocked ? "secondary" : "danger"}
                    loading={isBusy}
                    onPress={() => {
                      setBlockTarget(u);
                      setBlockReason(u.blockedReason ?? "");
                    }}
                  />
                ) : null}
              </View>
            </Card>
          );
        })
      )}

      <Modal
        visible={Boolean(blockTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setBlockTarget(null)}
      >
        <View style={s.modalBg}>
          <Card>
            <Text style={s.name}>
              {blockTarget?.isBlocked ? "Разблокировать" : "Заблокировать"}{" "}
              {blockTarget?.displayName}?
            </Text>
            {!blockTarget?.isBlocked ? (
              <FormField
                label="Причина блокировки (необязательно)"
                value={blockReason}
                onChangeText={setBlockReason}
                placeholder="Например: увольнение"
              />
            ) : null}
            <View style={s.btnRow}>
              <Btn
                label="Отмена"
                variant="secondary"
                onPress={() => setBlockTarget(null)}
                style={{ flex: 1 }}
              />
              <Btn
                label="Подтвердить"
                variant={blockTarget?.isBlocked ? "primary" : "danger"}
                onPress={() => {
                  void handleConfirmBlock();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>

      <Modal
        visible={Boolean(pwdTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setPwdTarget(null)}
      >
        <View style={s.modalBg}>
          <Card>
            <Text style={s.name}>Новый пароль для {pwdTarget?.displayName}</Text>
            <FormField
              label="Пароль (мин. 6 символов)"
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              autoCapitalize="none"
            />
            <View style={s.btnRow}>
              <Btn
                label="Отмена"
                variant="secondary"
                onPress={() => setPwdTarget(null)}
                style={{ flex: 1 }}
              />
              <Btn
                label="Сбросить"
                onPress={() => {
                  void handleResetPassword();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>

      <Modal
        visible={Boolean(quotaTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setQuotaTarget(null)}
      >
        <View style={s.modalBg}>
          <Card>
            <Text style={s.name}>Квота S3 для {quotaTarget?.displayName}</Text>
            <FormField
              label="Лимит в МБ (пусто = по умолчанию)"
              value={quotaDraft}
              onChangeText={setQuotaDraft}
              keyboardType="numeric"
              placeholder="Например: 5120"
            />
            <View style={s.btnRow}>
              <Pressable
                onPress={() => setQuotaDraft("")}
                style={{ justifyContent: "center", paddingHorizontal: 6 }}
              >
                <Text style={s.link}>Сбросить</Text>
              </Pressable>
              <Btn
                label="Отмена"
                variant="secondary"
                onPress={() => setQuotaTarget(null)}
                style={{ flex: 1 }}
              />
              <Btn
                label="Сохранить"
                onPress={() => {
                  void handleSaveQuota();
                }}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        </View>
      </Modal>
      <Modal
        visible={infoOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setInfoOpen(false)}
      >
        <Pressable style={s.modalBg} onPress={() => setInfoOpen(false)}>
          <Pressable onPress={(e) => e.stopPropagation()}>
            <Card>
              <View style={s.rowBetween}>
                <View style={s.infoHeader}>
                  <Ionicons name="shield-checkmark-outline" size={18} color={colors.violetText} />
                  <Text style={s.name}>Безопасность и доступ</Text>
                </View>
                <Pressable
                  onPress={() => setInfoOpen(false)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Закрыть"
                >
                  <Ionicons name="close" size={18} color={colors.textMuted} />
                </Pressable>
              </View>
              <View style={s.bulletList}>
                {SECURITY_NOTES.map((note) => (
                  <Text key={note} style={s.bulletTxt}>
                    • {note}
                  </Text>
                ))}
              </View>
              <Btn label="Понятно" variant="secondary" onPress={() => setInfoOpen(false)} />
            </Card>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchWrap: { flex: 1 },
  infoBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  infoHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  bulletList: { gap: 6 },
  bulletTxt: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  center: { paddingVertical: 24, alignItems: "center" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  name: { color: colors.text, fontSize: 14, fontWeight: "700" },
  muted: { color: colors.textMuted, fontSize: 12 },
  okTxt: { color: colors.successText, fontSize: 12.5, fontWeight: "600" },
  errMini: { color: colors.dangerText, fontSize: 11.5 },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 2 },
  link: { color: colors.primary, fontSize: 12, fontWeight: "600" },
  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "center", padding: 20 },
}));
