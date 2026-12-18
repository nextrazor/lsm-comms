import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Easing,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { UpdateBanner } from "../../components/UpdateBanner";
import { UpdateModal } from "../../components/UpdateModal";
import { normalizeServerUrl } from "../../storage";
import { useAppTheme } from "../../theme";
import type { ExchangeAccountDTO, PublicUser } from "../../types";
import { Badge, Btn, Card, createThemedStyles, FormField, SectionHeader } from "../../ui";
import { hapticSelection } from "../../ui/haptics";
import { getAppVersionInfo, type MobileUpdateCheckResult } from "../../updater";
import { AdminPanelScreen } from "../admin/AdminPanelScreen";
import { AudioVideoSettingsTab } from "./AudioVideoSettingsTab";
import { ExchangeSettingsTab } from "./ExchangeSettingsTab";
import { NotificationSettingsTab } from "./NotificationSettingsTab";
import { ProfileSettingsTab } from "./ProfileSettingsTab";

export type SettingsTabKey = "profile" | "av" | "notifications" | "exchange";

export interface SettingsHubScreenProps {
  serverUrl: string;
  token: string;
  user: PublicUser;
  socketConnected: boolean;
  initialTab?: SettingsTabKey;
  updateCheck?: MobileUpdateCheckResult | null;
  onUserUpdated?: (user: PublicUser) => void;
  onExchangeAccountUpdated?: (account: ExchangeAccountDTO | null) => void;
  onChangeServerUrl: (nextUrl: string) => Promise<void>;
  onCheckForUpdates: () => Promise<MobileUpdateCheckResult | null>;
  onOpenUpdateModal?: () => void;
  onClose?: () => void;
  onLogout: () => void;
}

export function SettingsHubScreen({
  serverUrl,
  token,
  user,
  socketConnected,
  initialTab = "profile",
  updateCheck,
  onUserUpdated,
  onExchangeAccountUpdated,
  onChangeServerUrl,
  onCheckForUpdates,
  onOpenUpdateModal,
  onClose,
  onLogout,
}: SettingsHubScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isGuest = user.role === "guest";
  const [tab, setTab] = useState<SettingsTabKey>(
    isGuest && initialTab === "exchange" ? "profile" : initialTab,
  );
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlMsg, setUrlMsg] = useState<string | null>(null);
  const [appVersionLabel, setAppVersionLabel] = useState("v0.1.0 (build 1)");
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<MobileUpdateCheckResult | null>(
    updateCheck ?? null,
  );
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [sliderMeasured, setSliderMeasured] = useState(false);
  const reduceMotionRef = useRef(false);
  const tabsScrollRef = useRef<ScrollView | null>(null);
  const tabLayoutsRef = useRef<Partial<Record<SettingsTabKey, { x: number; width: number }>>>({});
  const sliderInitializedRef = useRef(false);
  const sliderLeft = useRef(new Animated.Value(0)).current;
  const sliderWidth = useRef(new Animated.Value(0)).current;
  const panelOpacity = useRef(new Animated.Value(1)).current;
  const panelTranslateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        reduceMotionRef.current = enabled;
      })
      .catch(() => {});
  }, []);

  const tabOptions = useMemo<Array<{ id: SettingsTabKey; label: string }>>(
    () =>
      isGuest
        ? [
            { id: "profile", label: "Профиль" },
            { id: "av", label: "Аудио/Видео" },
            { id: "notifications", label: "Уведомления" },
          ]
        : [
            { id: "profile", label: "Профиль" },
            { id: "av", label: "Аудио/Видео" },
            { id: "notifications", label: "Уведомления" },
            { id: "exchange", label: "Exchange" },
          ],
    [isGuest],
  );

  const syncSliderToTab = useCallback(
    (target: SettingsTabKey, animate: boolean) => {
      const rect = tabLayoutsRef.current[target];
      if (!rect) return;
      if (!animate || !sliderInitializedRef.current || reduceMotionRef.current) {
        sliderLeft.setValue(rect.x);
        sliderWidth.setValue(rect.width);
        sliderInitializedRef.current = true;
        setSliderMeasured(true);
        return;
      }
      Animated.parallel([
        Animated.timing(sliderLeft, {
          toValue: rect.x,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.timing(sliderWidth, {
          toValue: rect.width,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
      ]).start();
    },
    [sliderLeft, sliderWidth],
  );

  const animatePanelTransition = useCallback(
    (direction: 1 | -1) => {
      if (reduceMotionRef.current) {
        panelOpacity.setValue(1);
        panelTranslateX.setValue(0);
        return;
      }
      panelOpacity.stopAnimation();
      panelTranslateX.stopAnimation();
      panelOpacity.setValue(0);
      panelTranslateX.setValue(direction * 22);
      Animated.parallel([
        Animated.timing(panelOpacity, {
          toValue: 1,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(panelTranslateX, {
          toValue: 0,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [panelOpacity, panelTranslateX],
  );

  const handleSelectTab = useCallback(
    (next: SettingsTabKey) => {
      if (next === tab) return;
      const prevIdx = tabOptions.findIndex((opt) => opt.id === tab);
      const nextIdx = tabOptions.findIndex((opt) => opt.id === next);
      const direction: 1 | -1 = nextIdx >= prevIdx ? 1 : -1;
      hapticSelection();
      setTab(next);
      syncSliderToTab(next, true);
      animatePanelTransition(direction);
      const rect = tabLayoutsRef.current[next];
      if (rect) {
        tabsScrollRef.current?.scrollTo({
          x: Math.max(0, rect.x - 16),
          animated: !reduceMotionRef.current,
        });
      }
    },
    [tab, tabOptions, syncSliderToTab, animatePanelTransition],
  );

  const handleTabLayout = useCallback(
    (id: SettingsTabKey, e: LayoutChangeEvent) => {
      const { x, width } = e.nativeEvent.layout;
      tabLayoutsRef.current[id] = { x, width };
      if (id === tab) {
        syncSliderToTab(id, sliderInitializedRef.current);
      }
    },
    [tab, syncSliderToTab],
  );

  useEffect(() => {
    const resolved: SettingsTabKey = isGuest && initialTab === "exchange" ? "profile" : initialTab;
    setTab(resolved);
    syncSliderToTab(resolved, false);
  }, [initialTab, isGuest, syncSliderToTab]);

  useEffect(() => {
    if (updateCheck !== undefined) setUpdateResult(updateCheck);
  }, [updateCheck]);

  useEffect(() => {
    setUrlInput(serverUrl);
  }, [serverUrl]);

  useEffect(() => {
    void getAppVersionInfo().then((v) =>
      setAppVersionLabel(`v${v.versionName} (build ${v.versionCode})`),
    );
  }, []);

  useEffect(() => {
    if (isGuest && tab === "exchange") {
      setTab("profile");
      syncSliderToTab("profile", false);
    }
  }, [isGuest, tab, syncSliderToTab]);

  const handleApplyServerUrl = async () => {
    const normalized = normalizeServerUrl(urlInput);
    setUrlBusy(true);
    setUrlMsg(null);
    try {
      await onChangeServerUrl(normalized);
      setUrlMsg("Адрес сервера обновлён.");
    } catch (err) {
      setUrlMsg(err instanceof Error ? err.message : "Не удалось применить адрес сервера");
    } finally {
      setUrlBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    setUpdateChecking(true);
    setUpdateStatusMsg(null);
    setBannerDismissed(false);
    try {
      const res = await onCheckForUpdates();
      setUpdateResult(res);
      if (!res) setUpdateStatusMsg("Не удалось проверить обновления.");
      else if (res.updateAvailable && res.latest)
        setUpdateStatusMsg(`Доступна версия v${res.latest.version}`);
      else setUpdateStatusMsg("Установлена последняя версия приложения.");
    } finally {
      setUpdateChecking(false);
    }
  };

  const confirmLogout = () => {
    Alert.alert("Выйти из аккаунта?", "Сессия на этом устройстве будет завершена.", [
      { text: "Отмена", style: "cancel" },
      { text: "Выйти", style: "destructive", onPress: onLogout },
    ]);
  };

  return (
    <View style={s.root}>
      {onClose ? (
        <View style={s.navHeader}>
          <Pressable
            testID="settings-hub-close-btn"
            onPress={onClose}
            hitSlop={8}
            style={s.backBtn}
            accessibilityLabel="Закрыть настройки"
          >
            <Ionicons name="arrow-back" size={20} color={colors.text} />
          </Pressable>
          <Text style={s.navTitle}>Настройки</Text>
        </View>
      ) : null}
      <ScrollView
        style={s.root}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
      >
        <Card>
          <View style={s.headerRow}>
            <MobileUserAvatar
              displayName={user.displayName}
              avatarUrl={user.avatarUrl}
              serverUrl={serverUrl}
              size={44}
            />
            <View style={s.headerCol}>
              <Text style={s.headerTitle} numberOfLines={1}>
                {user.displayName}
              </Text>
              <Text style={s.headerSub} numberOfLines={2}>
                {user.email ? `${user.email} · ` : ""}
                {serverUrl}
              </Text>
            </View>
            <Badge
              label={socketConnected ? "Онлайн" : "Оффлайн"}
              tone={socketConnected ? "success" : "warning"}
            />
          </View>
        </Card>

        {updateResult?.updateAvailable && updateResult.latest ? (
          <UpdateBanner
            visible={!bannerDismissed}
            release={updateResult.latest}
            mandatory={updateResult.mandatory}
            onOpenModal={() => (onOpenUpdateModal ? onOpenUpdateModal() : setModalOpen(true))}
            onDismiss={() => setBannerDismissed(true)}
          />
        ) : null}

        <ScrollView
          ref={tabsScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.tabsScroll}
          style={s.tabsOuter}
        >
          {sliderMeasured ? (
            <Animated.View
              pointerEvents="none"
              style={[s.tabSlider, { left: sliderLeft, width: sliderWidth }]}
            />
          ) : null}
          {tabOptions.map((opt) => {
            const active = tab === opt.id;
            return (
              <Pressable
                key={opt.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onLayout={(e) => handleTabLayout(opt.id, e)}
                onPress={() => handleSelectTab(opt.id)}
                style={[s.tabPill, active && !sliderMeasured && s.tabPillActive]}
              >
                <Text style={[s.tabPillTxt, active && s.tabPillTxtActive]} numberOfLines={1}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <Animated.View
          style={{
            opacity: panelOpacity,
            transform: [{ translateX: panelTranslateX }],
          }}
        >
          {tab === "profile" ? (
            <ProfileSettingsTab
              serverUrl={serverUrl}
              token={token}
              user={user}
              onUserUpdated={onUserUpdated}
            />
          ) : tab === "av" ? (
            <AudioVideoSettingsTab serverUrl={serverUrl} user={user} />
          ) : tab === "notifications" ? (
            <NotificationSettingsTab
              serverUrl={serverUrl}
              token={token}
              user={user}
              appVersionLabel={appVersionLabel}
            />
          ) : (
            <ExchangeSettingsTab
              serverUrl={serverUrl}
              token={token}
              onAccountUpdated={onExchangeAccountUpdated}
            />
          )}
        </Animated.View>

        {user.role === "admin" ? (
          <Card>
            <SectionHeader title="Администрирование" />
            <Btn
              testID="settings-open-admin-btn"
              label="Открыть панель администратора"
              icon="shield-checkmark-outline"
              onPress={() => setAdminOpen(true)}
            />
          </Card>
        ) : null}

        <Card>
          <SectionHeader title="Сервер и обновления" />
          <FormField
            label="Адрес сервера"
            value={urlInput}
            onChangeText={setUrlInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://comms.company.ru"
          />
          <Btn
            label="Применить адрес сервера"
            variant="secondary"
            size="sm"
            loading={urlBusy}
            onPress={() => {
              void handleApplyServerUrl();
            }}
          />
          {urlMsg ? <Text style={s.muted}>{urlMsg}</Text> : null}
          <View style={s.verRow}>
            <Text style={s.muted}>Версия: {appVersionLabel}</Text>
            <Btn
              label="Проверить обновления"
              icon="cloud-download-outline"
              size="sm"
              variant="secondary"
              loading={updateChecking}
              onPress={() => {
                void handleCheckUpdates();
              }}
            />
          </View>
          {updateStatusMsg ? <Text style={s.muted}>{updateStatusMsg}</Text> : null}
        </Card>

        <Btn
          testID="settings-logout-btn"
          label="Выйти из аккаунта"
          icon="log-out-outline"
          variant="danger"
          onPress={confirmLogout}
        />

        <UpdateModal
          visible={modalOpen}
          serverUrl={serverUrl}
          currentVersion={updateResult?.currentVersion ?? "0.1.0"}
          currentBuild={updateResult?.currentBuild ?? 1}
          release={updateResult?.latest ?? null}
          mandatory={Boolean(updateResult?.mandatory)}
          onDismiss={() => setModalOpen(false)}
        />

        {user.role === "admin" ? (
          <AdminPanelScreen
            visible={adminOpen}
            serverUrl={serverUrl}
            token={token}
            currentUser={user}
            onClose={() => setAdminOpen(false)}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  navHeader: {
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  navTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  content: { padding: 14, gap: 12, paddingBottom: 34 },
  tabsOuter: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.surfaceAlt,
  },
  tabsScroll: {
    position: "relative",
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    padding: 3,
    gap: 2,
  },
  tabSlider: {
    position: "absolute",
    top: 3,
    bottom: 3,
    borderRadius: 9,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  tabPill: {
    zIndex: 1,
    flexGrow: 1,
    paddingHorizontal: 7,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  tabPillActive: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  tabPillTxt: { fontSize: 11.5, fontWeight: "600", color: colors.textMuted },
  tabPillTxtActive: { color: colors.text, fontWeight: "700" },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerCol: { flex: 1, minWidth: 0, gap: 2 },
  headerTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  headerSub: { color: colors.textMuted, fontSize: 11.5 },
  muted: { color: colors.textMuted, fontSize: 12 },
  verRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 4,
  },
}));
