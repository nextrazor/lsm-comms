import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import type { AdminOverviewDTO, PublicUser } from "../../types";
import { AdminSkeleton, createThemedStyles, ErrorBanner, SegmentedTabs } from "../../ui";
import { AdminAgentsWebhooksTab } from "./AdminAgentsWebhooksTab";
import { AdminAiConfigTab } from "./AdminAiConfigTab";
import { AdminFeedbackTab } from "./AdminFeedbackTab";
import { AdminPoliciesAuditTab } from "./AdminPoliciesAuditTab";
import { AdminReleasesTab } from "./AdminReleasesTab";
import { AdminSystemLoadTab } from "./AdminSystemLoadTab";
import { AdminUsersTab } from "./AdminUsersTab";

type AdminTab =
  | "users"
  | "stand"
  | "quotas"
  | "audit"
  | "webhooks"
  | "ai"
  | "feedback"
  | "releases";

const ADMIN_TABS: ReadonlyArray<{ id: AdminTab; label: string }> = [
  { id: "users", label: "Люди" },
  { id: "stand", label: "Стенд" },
  { id: "quotas", label: "Квоты" },
  { id: "audit", label: "Аудит" },
  { id: "webhooks", label: "Агенты" },
  { id: "ai", label: "ИИ" },
  { id: "feedback", label: "Отзывы" },
  { id: "releases", label: "Релизы" },
];

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i] ?? "Б"}`;
}

export function AdminPanelScreen({
  visible,
  serverUrl,
  token,
  currentUser,
  onClose,
}: {
  visible: boolean;
  serverUrl: string;
  token: string;
  currentUser: PublicUser;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const s = useStyles();
  const [tab, setTab] = useState<AdminTab>("users");
  const [overview, setOverview] = useState<AdminOverviewDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.getAdminOverview(serverUrl, token);
      setOverview(res.overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить сводку администратора");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    if (visible) void loadOverview();
  }, [visible, loadOverview]);

  const storagePct =
    overview && overview.storage.globalQuotaBytes > 0
      ? Math.min(
          100,
          Math.round((overview.storage.totalBytes / overview.storage.globalQuotaBytes) * 100),
        )
      : 0;

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={s.container}>
        <View style={[s.header, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
          <View style={s.headerLeft}>
            <View style={s.iconBox}>
              <Ionicons name="shield-checkmark" size={18} color={colors.violetText} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.title}>Панель администратора</Text>
              <Text style={s.sub} numberOfLines={1}>
                {serverUrl}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => {
              void loadOverview();
            }}
            hitSlop={8}
            style={s.iconBtn}
          >
            <Ionicons name="refresh" size={18} color={colors.primary} />
          </Pressable>
          <Pressable onPress={onClose} hitSlop={8} style={s.closeBtn}>
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[s.content, { paddingBottom: Math.max(insets.bottom + 18, 28) }]}
          keyboardShouldPersistTaps="handled"
        >
          <ErrorBanner message={error} onDismiss={() => setError(null)} />

          {loading && !overview ? (
            <AdminSkeleton />
          ) : overview ? (
            <View style={s.kpiGrid}>
              <View style={s.kpiCard}>
                <Text style={s.kpiNum}>{overview.users.total}</Text>
                <Text style={s.kpiLabel}>Пользователей (блок: {overview.users.blocked})</Text>
              </View>
              <View style={s.kpiCard}>
                <Text style={s.kpiNum}>
                  {overview.meetings.active} / {overview.meetings.recordingsCompleted}
                </Text>
                <Text style={s.kpiLabel}>Активных ВКС / записей</Text>
              </View>
              <View style={s.kpiCardWide}>
                <View style={s.rowBetween}>
                  <Text style={s.kpiLabel}>
                    S3 Хранилище: {fmtBytes(overview.storage.totalBytes)} /{" "}
                    {fmtBytes(overview.storage.globalQuotaBytes)}
                  </Text>
                  <Text style={s.kpiPct}>{storagePct}%</Text>
                </View>
                <View style={s.track}>
                  <View style={[s.fill, { width: `${Math.max(2, storagePct)}%` }]} />
                </View>
              </View>
              <View style={s.kpiCardWide}>
                <Text style={s.kpiLabel}>
                  Webhooks: {overview.webhooks.total} (доставлено: {overview.webhooks.delivered},
                  ошибки: {overview.webhooks.failed})
                </Text>
              </View>
            </View>
          ) : null}

          <SegmentedTabs value={tab} onChange={setTab} options={[...ADMIN_TABS]} />

          {tab === "users" ? (
            <AdminUsersTab serverUrl={serverUrl} token={token} currentUser={currentUser} />
          ) : tab === "stand" ? (
            <AdminSystemLoadTab serverUrl={serverUrl} token={token} />
          ) : tab === "quotas" || tab === "audit" ? (
            <AdminPoliciesAuditTab
              serverUrl={serverUrl}
              token={token}
              mode={tab}
              onSettingsSaved={() => {
                void loadOverview();
              }}
            />
          ) : tab === "webhooks" ? (
            <AdminAgentsWebhooksTab serverUrl={serverUrl} token={token} />
          ) : tab === "ai" ? (
            <AdminAiConfigTab serverUrl={serverUrl} token={token} />
          ) : tab === "feedback" ? (
            <AdminFeedbackTab serverUrl={serverUrl} token={token} />
          ) : (
            <AdminReleasesTab serverUrl={serverUrl} token={token} />
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  headerLeft: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: colors.violetSurface,
    borderWidth: 1,
    borderColor: colors.violetBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  sub: { color: colors.textMuted, fontSize: 11.5 },
  iconBtn: { padding: 6 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  content: { padding: 14, gap: 12 },
  center: { paddingVertical: 16, alignItems: "center" },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpiCard: {
    width: "48.5%",
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 10,
    gap: 2,
  },
  kpiCardWide: {
    width: "100%",
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 10,
    gap: 6,
  },
  kpiNum: { color: colors.text, fontSize: 17, fontWeight: "700" },
  kpiLabel: { color: colors.textMuted, fontSize: 11.5 },
  kpiPct: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.inputBg, overflow: "hidden" },
  fill: { height: 7, borderRadius: 4, backgroundColor: colors.primary },
}));
