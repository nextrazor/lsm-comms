import Ionicons from "@expo/vector-icons/Ionicons";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, Platform, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import {
  getMobileRealtimeToken,
  isOsNotificationPermissionGranted,
  registerMobileDeviceForNotifications,
  setAndroidBackgroundServiceEnabled,
  syncMobileDevicePrefsOnServer,
} from "../../mobilePush";
import {
  getNativeNotificationCapabilities,
  isNativeRealtimeServiceAvailable,
  type NativeNotificationCapabilities,
  openFullScreenIntentSettings,
  openNativeNotificationSettings,
  openNativeStatusChannelSettings,
  requestIgnoreBatteryOptimizations,
} from "../../nativeNotifications";
import { playToneProfile } from "../../soundEffects";
import {
  DEFAULT_MOBILE_PUSH_PREFS,
  getBackgroundServiceEnabled,
  getPushPrefs,
  getSoundEnabled,
  type MobilePushPrefs,
  saveSoundEnabled,
} from "../../storage";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { DevicePlatform, DeviceTokenDTO, PublicUser, PushSubscriptionDTO } from "../../types";
import { Badge, Btn, Card, createThemedStyles, SectionHeader, SwitchRow } from "../../ui";
import { MeetingReminderSettingsCard } from "./MeetingReminderSettingsCard";

const PLATFORM_LABELS: Record<DevicePlatform, string> = {
  android_realtime: "Android • Self-Hosted",
  android_fcm: "Android • FCM",
  ios_realtime: "iOS • Realtime",
  ios_apns: "iOS • APNs",
  ios_voip: "iOS • CallKit",
  desktop_electron: "Desktop",
};

export function NotificationSettingsTab({
  serverUrl,
  token,
  user: _user,
  appVersionLabel: _appVersionLabel,
}: {
  serverUrl: string;
  token: string;
  user: PublicUser;
  appVersionLabel: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [bgServiceEnabled, setBgServiceEnabled] = useState(true);
  const [pushPrefs, setPushPrefs] = useState<MobilePushPrefs>(DEFAULT_MOBILE_PUSH_PREFS);
  const [osAllowed, setOsAllowed] = useState<boolean | null>(null);
  const [nativeCaps, setNativeCaps] = useState<NativeNotificationCapabilities | null>(null);
  const [devices, setDevices] = useState<DeviceTokenDTO[]>([]);
  const [webSubs, setWebSubs] = useState<PushSubscriptionDTO[]>([]);
  const [currentRealtimeTok, setCurrentRealtimeTok] = useState<string>("");
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [regBusy, setRegBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshDiagnostics = useCallback(async () => {
    try {
      const p = await Notifications.getPermissionsAsync();
      setOsAllowed(isOsNotificationPermissionGranted(p));
    } catch {
      setOsAllowed(null);
    }
    if (Platform.OS === "android") {
      setNativeCaps(await getNativeNotificationCapabilities());
    }
  }, []);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      const [devRes, subRes] = await Promise.all([
        mobileApi.listDeviceTokens(serverUrl, token).catch(() => ({ devices: [] })),
        mobileApi.listPushSubscriptions(serverUrl, token).catch(() => ({ subscriptions: [] })),
      ]);
      setDevices(devRes.devices);
      setWebSubs(subRes.subscriptions);
    } finally {
      setDevicesLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void getSoundEnabled().then(setSoundEnabled);
    void getBackgroundServiceEnabled().then(setBgServiceEnabled);
    void getPushPrefs().then(setPushPrefs);
    void getMobileRealtimeToken().then(setCurrentRealtimeTok);
    void refreshDiagnostics();
    void loadDevices();
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") void refreshDiagnostics();
    });
    return () => sub.remove();
  }, [loadDevices, refreshDiagnostics]);

  const updatePref = (patch: Partial<MobilePushPrefs>) => {
    setPushPrefs((prev) => ({ ...prev, ...patch }));
    const known = new Set<string>(currentRealtimeTok ? [currentRealtimeTok] : []);
    void syncMobileDevicePrefsOnServer(serverUrl, token, devices, known, patch).then(setPushPrefs);
  };

  const handleToggleBackgroundService = async (next: boolean) => {
    setBgServiceEnabled(next);
    setStatusMsg(null);
    setErrorMsg(null);
    const saved = await setAndroidBackgroundServiceEnabled({ enabled: next, serverUrl, token });
    setBgServiceEnabled(saved);
    setStatusMsg(
      saved
        ? "Фоновый сервис уведомлений включён."
        : "Фоновый сервис остановлен. Уведомление из шторки убрано.",
    );
    await refreshDiagnostics();
  };

  const handleRegisterDevice = async () => {
    setRegBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await registerMobileDeviceForNotifications({
        serverUrl,
        token,
        requestPermission: true,
      });
      setCurrentRealtimeTok(res.realtimeToken);
      setOsAllowed(res.permissionStatus === "granted");
      if (res.permissionStatus !== "granted") {
        setErrorMsg("Разрешение на уведомления не выдано. Включите их в настройках ОС.");
      } else {
        setStatusMsg(
          res.mode === "realtime+fcm"
            ? "Self-Hosted Realtime и Push-канал подключены."
            : "Self-Hosted Realtime подключён и работает без Firebase.",
        );
      }
      await Promise.all([refreshDiagnostics(), loadDevices()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Ошибка подключения уведомлений");
    } finally {
      setRegBusy(false);
    }
  };

  const handleTestPush = async () => {
    setTestBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const { result } = await mobileApi.sendTestPush(serverUrl, token);
      if (result.attempted === 0) {
        setErrorMsg("На сервере нет активных устройств. Нажмите «Подключить / Обновить» выше.");
      } else {
        const ch = result.channels;
        setStatusMsg(
          `Тест отправлен (${result.delivered}/${result.attempted}): Realtime ${ch?.realtime ?? 0}, Web Push ${ch?.webPush ?? 0}, Desktop ${ch?.desktop ?? 0}, FCM ${ch?.fcm ?? 0}.`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось отправить тест");
    } finally {
      setTestBusy(false);
    }
  };

  const handleRevokeDevice = async (dev: DeviceTokenDTO) => {
    setRemovingId(dev.id);
    setErrorMsg(null);
    try {
      await mobileApi.deleteDeviceToken(serverUrl, token, { id: dev.id });
      setDevices((prev) => prev.filter((x) => x.id !== dev.id));
      setStatusMsg("Устройство отключено от уведомлений.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось удалить устройство");
    } finally {
      setRemovingId(null);
    }
  };

  const handleRevokeWebSub = async (sub: PushSubscriptionDTO) => {
    setRemovingId(sub.id);
    setErrorMsg(null);
    try {
      await mobileApi.deletePushSubscription(serverUrl, token, { id: sub.id });
      setWebSubs((prev) => prev.filter((x) => x.id !== sub.id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось удалить подписку");
    } finally {
      setRemovingId(null);
    }
  };

  const hasCurrentDevice = Boolean(
    currentRealtimeTok && devices.some((d) => d.token === currentRealtimeTok),
  );
  const fcmDevice = devices.find(
    (d) =>
      d.platform === (Platform.OS === "ios" ? "ios_apns" : "android_fcm") &&
      d.token !== currentRealtimeTok,
  );
  const realtimeReady =
    Platform.OS === "android"
      ? Boolean(
          bgServiceEnabled &&
            (nativeCaps?.realtimeServiceRunning || isNativeRealtimeServiceAvailable()),
        )
      : hasCurrentDevice;
  const totalCount = devices.length + webSubs.length;

  return (
    <View style={s.root}>
      {statusMsg ? (
        <View style={s.okBanner}>
          <Ionicons name="checkmark-circle" size={16} color={colors.successText} />
          <Text style={s.okTxt}>{statusMsg}</Text>
        </View>
      ) : null}
      {errorMsg ? (
        <View style={s.errBanner}>
          <Ionicons name="alert-circle" size={16} color={colors.dangerText} />
          <Text style={s.errTxt}>{errorMsg}</Text>
        </View>
      ) : null}

      <Card>
        <SectionHeader title="Статус и разрешение ОС" />
        <View style={s.statusPills}>
          <Badge
            label={
              realtimeReady
                ? "FOSS Realtime активен"
                : Platform.OS === "android" && !bgServiceEnabled
                  ? "Фоновый сервис выключен"
                  : "Realtime не подключён"
            }
            tone={realtimeReady ? "success" : "warning"}
          />
          {fcmDevice ? <Badge label="FCM/APNs активен" tone="success" /> : null}
        </View>
        <View style={s.permRow}>
          <View style={s.permLeft}>
            <Text style={s.permLabel}>Уведомления в системе</Text>
            <Badge
              label={
                osAllowed === null ? "Проверка..." : osAllowed ? "Разрешены" : "Отключены в ОС"
              }
              tone={osAllowed ? "success" : "warning"}
            />
          </View>
          <Btn
            label="Настройки ОС"
            icon="settings-outline"
            size="sm"
            variant="secondary"
            onPress={() => {
              if (Platform.OS === "android") openNativeNotificationSettings();
              else void Linking.openSettings().catch(() => {});
            }}
          />
        </View>
        {Platform.OS === "android" && nativeCaps ? (
          <View style={s.diagBox}>
            <View style={s.permRow}>
              <View style={s.permLeft}>
                <Text style={s.permLabel}>Экран входящего вызова</Text>
                <Badge
                  label={nativeCaps.canUseFullScreenIntent ? "Разрешён" : "Нужно разрешение"}
                  tone={nativeCaps.canUseFullScreenIntent ? "success" : "warning"}
                />
              </View>
              {!nativeCaps.canUseFullScreenIntent ? (
                <Btn
                  label="Разрешить"
                  size="sm"
                  variant="secondary"
                  onPress={openFullScreenIntentSettings}
                />
              ) : null}
            </View>
            <View style={s.permRow}>
              <View style={s.permLeft}>
                <Text style={s.permLabel}>Работа в фоне (батарея)</Text>
                <Badge
                  label={
                    nativeCaps.isIgnoringBatteryOptimizations ? "Без ограничений" : "Ограничена"
                  }
                  tone={nativeCaps.isIgnoringBatteryOptimizations ? "success" : "warning"}
                />
              </View>
              {!nativeCaps.isIgnoringBatteryOptimizations ? (
                <Btn
                  label="Исключить"
                  size="sm"
                  variant="secondary"
                  onPress={requestIgnoreBatteryOptimizations}
                />
              ) : null}
            </View>
            <View style={s.permRow}>
              <View style={s.permLeft}>
                <Text style={s.permLabel}>Фоновая плашка в шторке</Text>
                <Badge
                  label={nativeCaps.statusChannelEnabled ? "Показывается" : "Скрыта в ОС"}
                  tone={nativeCaps.statusChannelEnabled ? "neutral" : "success"}
                />
              </View>
              <Btn
                testID="notif-hide-status-channel-btn"
                label={nativeCaps.statusChannelEnabled ? "Скрыть в ОС" : "Настроить"}
                size="sm"
                variant="secondary"
                onPress={openNativeStatusChannelSettings}
              />
            </View>
            <SwitchRow
              label="Фоновый сервис уведомлений"
              subtitle="Держит self-hosted канал в фоне. При отключении плашка исчезнет, но без FCM уведомления в фоне приходить не будут."
              value={bgServiceEnabled}
              onValueChange={(next) => void handleToggleBackgroundService(next)}
            />
          </View>
        ) : null}
        <View style={s.btnRow}>
          <View style={s.flex1}>
            <Btn
              testID="notif-register-device-btn"
              label={hasCurrentDevice ? "Обновить подключение" : "Подключить устройство"}
              icon="notifications-outline"
              loading={regBusy}
              onPress={() => void handleRegisterDevice()}
            />
          </View>
          <Btn
            testID="notif-send-test-btn"
            label="Тест"
            icon="send-outline"
            variant="secondary"
            loading={testBusy}
            onPress={() => void handleTestPush()}
          />
        </View>
      </Card>

      <MeetingReminderSettingsCard serverUrl={serverUrl} token={token} />

      <Card>
        <SectionHeader title="Звук и категории" />
        <SwitchRow
          label="Звуки сообщений и звонков в приложении"
          subtitle="Воспроизводить звуковые сигналы при активном приложении"
          value={soundEnabled}
          onValueChange={(next) => {
            setSoundEnabled(next);
            void saveSoundEnabled(next);
          }}
        />
        <Btn
          testID="notif-test-tone-btn"
          label="Проверить звук"
          icon="musical-notes-outline"
          size="sm"
          variant="secondary"
          onPress={() => void playToneProfile("message", { force: true })}
        />
        <SwitchRow
          label="Входящие звонки"
          value={pushPrefs.notifyCalls}
          onValueChange={(v) => updatePref({ notifyCalls: v })}
        />
        <SwitchRow
          label="Новые сообщения в чатах"
          value={pushPrefs.notifyMessages}
          onValueChange={(v) => updatePref({ notifyMessages: v })}
        />
        <SwitchRow
          label="Корпоративная почта"
          value={pushPrefs.notifyMail}
          onValueChange={(v) => updatePref({ notifyMail: v })}
        />
        <SwitchRow
          label="Встречи и напоминания"
          value={pushPrefs.notifyMeetings}
          onValueChange={(v) => updatePref({ notifyMeetings: v })}
        />
        <SwitchRow
          label="Скрывать текст сообщений на экране блокировки"
          subtitle="В push показывается только отправитель"
          value={pushPrefs.privacyHideContent}
          onValueChange={(v) => updatePref({ privacyHideContent: v })}
        />
      </Card>

      <Card>
        <View style={s.rowBetween}>
          <SectionHeader title={`Подключённые устройства (${totalCount})`} />
          <Pressable onPress={() => void loadDevices()} hitSlop={8}>
            <Ionicons name="refresh" size={17} color={colors.primary} />
          </Pressable>
        </View>
        {devicesLoading && totalCount === 0 ? (
          <Text style={s.muted}>Загрузка устройств...</Text>
        ) : totalCount === 0 ? (
          <Text style={s.muted}>Нет подключённых устройств. Нажмите «Подключить устройство».</Text>
        ) : (
          <>
            {devices.map((dev) => {
              const isCurrent = Boolean(currentRealtimeTok && dev.token === currentRealtimeTok);
              return (
                <View key={dev.id} style={s.devRow}>
                  <View style={s.devInfo}>
                    <View style={s.devTop}>
                      <Text style={s.devLabel} numberOfLines={1}>
                        {dev.deviceLabel}
                      </Text>
                      <Badge label={PLATFORM_LABELS[dev.platform] ?? dev.platform} tone="neutral" />
                      {isCurrent ? <Badge label="Это" tone="success" /> : null}
                    </View>
                    <Text style={s.muted}>
                      {dev.appVersion ? `v${dev.appVersion} · ` : ""}
                      {formatShortDateTime(dev.updatedAt)}
                    </Text>
                  </View>
                  <Btn
                    label="Удалить"
                    size="sm"
                    variant="danger"
                    loading={removingId === dev.id}
                    onPress={() => void handleRevokeDevice(dev)}
                  />
                </View>
              );
            })}
            {webSubs.map((sub) => (
              <View key={`sub-${sub.id}`} style={s.devRow}>
                <View style={s.devInfo}>
                  <View style={s.devTop}>
                    <Text style={s.devLabel} numberOfLines={1}>
                      {sub.deviceLabel}
                    </Text>
                    <Badge label="Web / PWA" tone="neutral" />
                  </View>
                  <Text style={s.muted}>{formatShortDateTime(sub.createdAt)}</Text>
                </View>
                <Btn
                  label="Удалить"
                  size="sm"
                  variant="danger"
                  loading={removingId === sub.id}
                  onPress={() => void handleRevokeWebSub(sub)}
                />
              </View>
            ))}
          </>
        )}
      </Card>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 12 },
  flex1: { flex: 1 },
  statusPills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  diagBox: { gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.surfaceBorder },
  btnRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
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
  permRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingTop: 4,
  },
  permLeft: { flex: 1, gap: 4, alignItems: "flex-start" },
  permLabel: { color: colors.text, fontSize: 13, fontWeight: "600" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  muted: { color: colors.textMuted, fontSize: 12 },
  devRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  devInfo: { flex: 1, minWidth: 0, gap: 2 },
  devTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  devLabel: { color: colors.text, fontSize: 13, fontWeight: "600", flexShrink: 1 },
}));
