import Ionicons from "@expo/vector-icons/Ionicons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, Platform, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { playToneProfile } from "../../soundEffects";
import {
  DEFAULT_MOBILE_PUSH_PREFS,
  getPushPrefs,
  getSoundEnabled,
  type MobilePushPrefs,
  savePushPrefs,
  saveSoundEnabled,
} from "../../storage";
import { formatShortDateTime, useAppTheme } from "../../theme";
import type { DeviceTokenDTO, PublicUser } from "../../types";
import { Badge, Btn, Card, createThemedStyles, SectionHeader, SwitchRow } from "../../ui";

function isOsPermissionGranted(p: Notifications.NotificationPermissionsStatus): boolean {
  return Boolean(
    p.granted ||
      p.status === "granted" ||
      p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
  );
}

export function NotificationSettingsTab({
  serverUrl,
  token,
  user,
  appVersionLabel,
}: {
  serverUrl: string;
  token: string;
  user: PublicUser;
  appVersionLabel: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [pushPrefs, setPushPrefs] = useState<MobilePushPrefs>(DEFAULT_MOBILE_PUSH_PREFS);
  const [osAllowed, setOsAllowed] = useState<boolean | null>(null);
  const [devices, setDevices] = useState<DeviceTokenDTO[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [regBusy, setRegBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshOsPerms = useCallback(async () => {
    try {
      const p = await Notifications.getPermissionsAsync();
      setOsAllowed(isOsPermissionGranted(p));
    } catch {
      setOsAllowed(null);
    }
  }, []);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      const res = await mobileApi.listDeviceTokens(serverUrl, token);
      setDevices(res.devices);
    } catch {
      /* optional endpoint may not have devices yet */
    } finally {
      setDevicesLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void getSoundEnabled().then(setSoundEnabled);
    void getPushPrefs().then(setPushPrefs);
    void refreshOsPerms();
    void loadDevices();
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") void refreshOsPerms();
    });
    return () => sub.remove();
  }, [loadDevices, refreshOsPerms]);

  const updatePref = (patch: Partial<MobilePushPrefs>) => {
    setPushPrefs((prev) => ({ ...prev, ...patch }));
    void savePushPrefs(patch).then(setPushPrefs);
  };

  const handleRegisterDevice = async () => {
    setRegBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("default", {
          name: "LSM.Comms",
          importance: Notifications.AndroidImportance.MAX,
        }).catch(() => {});
      }
      let perms = await Notifications.getPermissionsAsync();
      if (!isOsPermissionGranted(perms)) {
        perms = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: true, allowSound: true },
        });
      }
      const allowed = isOsPermissionGranted(perms);
      setOsAllowed(allowed);
      if (!allowed) {
        setErrorMsg("Разрешение на уведомления не выдано. Включите их в настройках ОС.");
        return;
      }

      const platform: "android_fcm" | "ios_apns" =
        Platform.OS === "ios" ? "ios_apns" : "android_fcm";
      const label = Platform.OS === "ios" ? "iOS Mobile App" : "Android Mobile App";
      let resolved: string | null = null;
      let kind = "";
      let errReason = "";

      try {
        const dp = await Notifications.getDevicePushTokenAsync();
        if (typeof dp?.data === "string" && dp.data.trim().length >= 8) {
          resolved = dp.data.trim();
          kind = Platform.OS === "ios" ? "APNs" : "FCM";
        }
      } catch (e) {
        errReason = e instanceof Error ? e.message : "device push unavailable";
      }

      if (!resolved) {
        try {
          const pid =
            (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
              ?.projectId ?? Constants.easConfig?.projectId;
          const ep = await Notifications.getExpoPushTokenAsync(
            pid ? { projectId: pid } : undefined,
          );
          if (typeof ep?.data === "string" && ep.data.trim().length >= 8) {
            resolved = ep.data.trim();
            kind = "Expo Push";
          }
        } catch (e) {
          if (!errReason) errReason = e instanceof Error ? e.message : "expo push unavailable";
        }
      }

      if (resolved) {
        const ok = await mobileApi.registerDeviceToken(serverUrl, token, {
          platform,
          token: resolved,
          deviceLabel: label,
          appVersion: appVersionLabel,
        });
        setStatusMsg(
          ok
            ? `Устройство зарегистрировано на сервере (${kind}).`
            : "Сервер без эндпоинта /api/v1/devices/token (используется WebSocket).",
        );
        if (ok) void loadDevices();
        return;
      }

      if (__DEV__ || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
        const ok = await mobileApi.registerDeviceToken(serverUrl, token, {
          platform,
          token: `dev-fallback-${Platform.OS}-${user.id}`,
          deviceLabel: `${label} [dev-fallback]`,
          appVersion: appVersionLabel,
        });
        setStatusMsg(
          ok
            ? `Push-токен ОС недоступен (${errReason || "Expo Go"}). Зарегистрирован dev-fallback.`
            : "Push-токен недоступен в Expo Go; события доставляются по WebSocket.",
        );
        if (ok) void loadDevices();
        return;
      }
      setErrorMsg(`Не удалось получить Push-токен (${errReason || "нет FCM/APNs"}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Ошибка регистрации устройства");
    } finally {
      setRegBusy(false);
    }
  };

  const handleRevokeDevice = async (dev: DeviceTokenDTO) => {
    setRemovingId(dev.id);
    setErrorMsg(null);
    try {
      await mobileApi.deleteDeviceToken(serverUrl, token, { id: dev.id });
      setDevices((prev) => prev.filter((x) => x.id !== dev.id));
      setStatusMsg("Устройство отключено от push-уведомлений.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось удалить устройство");
    } finally {
      setRemovingId(null);
    }
  };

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
        <SectionHeader title="Звук и разрешение ОС" />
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
          onPress={() => {
            void playToneProfile("message", { force: true });
          }}
        />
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
              void Linking.openSettings().catch(() => {});
            }}
          />
        </View>
        <Btn
          testID="notif-register-device-btn"
          label="Зарегистрировать это устройство"
          icon="notifications-outline"
          loading={regBusy}
          onPress={() => {
            void handleRegisterDevice();
          }}
        />
      </Card>

      <Card>
        <SectionHeader title="Категории уведомлений" />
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
          label="Скрывать текст сообщений на экране блокировки"
          subtitle="В push показывается только отправитель"
          value={pushPrefs.privacyHideContent}
          onValueChange={(v) => updatePref({ privacyHideContent: v })}
        />
      </Card>

      <Card>
        <View style={s.rowBetween}>
          <SectionHeader title={`Подключённые устройства (${devices.length})`} />
          <Pressable
            onPress={() => {
              void loadDevices();
            }}
            hitSlop={8}
          >
            <Ionicons name="refresh" size={17} color={colors.primary} />
          </Pressable>
        </View>
        {devicesLoading && devices.length === 0 ? (
          <Text style={s.muted}>Загрузка устройств...</Text>
        ) : devices.length === 0 ? (
          <Text style={s.muted}>Нет зарегистрированных push-токенов для вашего аккаунта.</Text>
        ) : (
          devices.map((dev) => (
            <View key={dev.id} style={s.devRow}>
              <View style={s.devInfo}>
                <View style={s.devTop}>
                  <Text style={s.devLabel} numberOfLines={1}>
                    {dev.deviceLabel}
                  </Text>
                  <Badge label={dev.platform} tone="neutral" />
                </View>
                <Text style={s.muted}>
                  {dev.appVersion ? `${dev.appVersion} · ` : ""}
                  {formatShortDateTime(dev.updatedAt)}
                </Text>
              </View>
              <Btn
                label="Удалить"
                size="sm"
                variant="danger"
                loading={removingId === dev.id}
                onPress={() => {
                  void handleRevokeDevice(dev);
                }}
              />
            </View>
          ))
        )}
      </Card>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 12 },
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
  permLeft: { gap: 4, alignItems: "flex-start" },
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
  devTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  devLabel: { color: colors.text, fontSize: 13, fontWeight: "600", flexShrink: 1 },
}));
