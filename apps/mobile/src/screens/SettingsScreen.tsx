import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as ImagePicker from "expo-image-picker";
import * as Notifications from "expo-notifications";
import { Ionicons } from "@expo/vector-icons";
import { MobileAgentAudioPlayer } from "../agentAudio";
import { mobileApi } from "../api";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import {
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getNoiseSuppressionMode,
  getVideoStreamConfig,
  saveNoiseSuppressionMode,
  saveVideoStreamConfig,
  type MobileNoiseSuppressionMode,
} from "../storage";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
} from "../videoPresets";
import { MobileVideoStreamPicker } from "../components/MobileVideoStreamPicker";
import { getAvatarColor, getInitials, useAppTheme, type ThemeMode, type ThemePalette } from "../theme";
import {
  findMobileTtsVoicePreset,
  getDefaultMobileVoiceForEngine,
  MOBILE_STATUS_EMOJIS,
  MOBILE_STATUS_PRESETS,
  MOBILE_TTS_VOICES,
  type AgentPoolStatusDTO,
  type AiAgentUsageStatsDTO,
  type AiUsageRange,
  type PublicUser,
  type TtsEngine,
} from "../types";
import { getAppVersionInfo, type MobileUpdateCheckResult } from "../updater";

interface SettingsScreenProps {
  serverUrl: string;
  token: string;
  user: PublicUser;
  socketConnected: boolean;
  onUserUpdated?: (user: PublicUser) => void;
  onChangeServerUrl: (nextUrl: string) => Promise<void>;
  onCheckForUpdates: () => Promise<MobileUpdateCheckResult | null>;
  onLogout: () => void;
}

export function SettingsScreen({
  serverUrl,
  token,
  user,
  socketConnected,
  onUserUpdated,
  onChangeServerUrl,
  onCheckForUpdates,
  onLogout,
}: SettingsScreenProps) {
  const { mode, setMode, colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);
  const [appVersionLabel, setAppVersionLabel] = useState("v0.1.0 (build 1)");
  const [noiseMode, setNoiseMode] = useState<MobileNoiseSuppressionMode>(
    DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  );
  const [videoStreamCfg, setVideoStreamCfg] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const [busy, setBusy] = useState(false);
  const [aiPool, setAiPool] = useState<AgentPoolStatusDTO | null>(null);
  const [poolBusy, setPoolBusy] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiAgentUsageStatsDTO | null>(null);
  const [aiUsageRange, setAiUsageRange] = useState<AiUsageRange>("7d");
  const [aiUsageLoading, setAiUsageLoading] = useState(false);
  const [ttsEngine, setTtsEngine] = useState<TtsEngine>("auto");
  const [ttsVoice, setTtsVoice] = useState<string>("ru_m5");
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsMsg, setTtsMsg] = useState<string | null>(null);
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(true);
  const [webFetchEnabled, setWebFetchEnabled] = useState<boolean>(true);
  const [webBusy, setWebBusy] = useState(false);
  const [webMsg, setWebMsg] = useState<string | null>(null);
  const previewPlayerRef = useRef<MobileAgentAudioPlayer | null>(null);

  // Profile editor state
  const [profileDisplayName, setProfileDisplayName] = useState(user.displayName);
  const [profileFullName, setProfileFullName] = useState(user.fullName ?? "");
  const [profileJobTitle, setProfileJobTitle] = useState(user.jobTitle ?? "");
  const [profilePhone, setProfilePhone] = useState(user.phone ?? "");
  const [profileAddress, setProfileAddress] = useState(user.address ?? "");
  const [profileBio, setProfileBio] = useState(user.bio ?? "");
  const [profileStatusText, setProfileStatusText] = useState(user.statusText ?? "");
  const [profileStatusEmoji, setProfileStatusEmoji] = useState(user.statusEmoji ?? "");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  useEffect(() => {
    setProfileDisplayName(user.displayName);
    setProfileFullName(user.fullName ?? "");
    setProfileJobTitle(user.jobTitle ?? "");
    setProfilePhone(user.phone ?? "");
    setProfileAddress(user.address ?? "");
    setProfileBio(user.bio ?? "");
    setProfileStatusText(user.statusText ?? "");
    setProfileStatusEmoji(user.statusEmoji ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  const handleSaveProfile = async () => {
    const trimmed = profileDisplayName.trim();
    if (trimmed.length < 2) {
      setProfileMsg("Отображаемое имя должно содержать минимум 2 символа");
      return;
    }
    setProfileSaving(true);
    setProfileMsg(null);
    try {
      const res = await mobileApi.updateMyProfile(serverUrl, token, {
        displayName: trimmed,
        fullName: profileFullName.trim() || null,
        jobTitle: profileJobTitle.trim() || null,
        phone: profilePhone.trim() || null,
        address: profileAddress.trim() || null,
        bio: profileBio.trim() || null,
        statusText: profileStatusText.trim() || null,
        statusEmoji: profileStatusEmoji.trim() || null,
      });
      onUserUpdated?.(res.user);
      setProfileMsg("Профиль сохранён.");
    } catch (err) {
      setProfileMsg(err instanceof Error ? err.message : "Не удалось сохранить профиль");
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePickAvatar = async () => {
    setAvatarBusy(true);
    setProfileMsg(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setProfileMsg("Нет доступа к галерее для выбора аватара.");
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      const mime = asset.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const res = await mobileApi.uploadMyAvatar(serverUrl, token, {
        uri: asset.uri,
        name: asset.fileName || `avatar.${ext}`,
        type: mime,
      });
      onUserUpdated?.(res.user);
      setProfileMsg("Аватар обновлён.");
    } catch (err) {
      setProfileMsg(err instanceof Error ? err.message : "Не удалось загрузить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleDeleteAvatar = async () => {
    setAvatarBusy(true);
    setProfileMsg(null);
    try {
      const res = await mobileApi.deleteMyAvatar(serverUrl, token);
      onUserUpdated?.(res.user);
      setProfileMsg("Аватар удалён.");
    } catch (err) {
      setProfileMsg(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  useEffect(() => {
    void getAppVersionInfo().then((info) => {
      setAppVersionLabel(`v${info.versionName} (build ${info.versionCode})`);
    });
    void getNoiseSuppressionMode().then((mode) => {
      setNoiseMode(mode);
    });
    void getVideoStreamConfig().then((cfg) => {
      setVideoStreamCfg(cfg);
    });
    return () => {
      previewPlayerRef.current?.stop();
    };
  }, []);

  const handleSelectNoiseMode = async (mode: MobileNoiseSuppressionMode) => {
    setNoiseMode(mode);
    await saveNoiseSuppressionMode(mode);
  };

  const handleChangeVideoStream = (next: MobileVideoStreamConfig) => {
    setVideoStreamCfg(next);
    void saveVideoStreamConfig(next);
  };

  useEffect(() => {
    if (user.role !== "admin") return;
    void mobileApi
      .getAdminAiPool(serverUrl, token)
      .then((res) => setAiPool(res.pool))
      .catch(() => {});
    void mobileApi
      .getAdminAiConfig(serverUrl, token)
      .then((res) => {
        if (res.config?.ttsEngine) setTtsEngine(res.config.ttsEngine as TtsEngine);
        if (res.config?.ttsVoice) setTtsVoice(res.config.ttsVoice);
        if (typeof res.config?.webSearchEnabled === "boolean") {
          setWebSearchEnabled(res.config.webSearchEnabled);
        }
        if (typeof res.config?.webFetchEnabled === "boolean") {
          setWebFetchEnabled(res.config.webFetchEnabled);
        }
      })
      .catch(() => {});
  }, [serverUrl, token, user.role]);

  useEffect(() => {
    if (user.role !== "admin") return;
    setAiUsageLoading(true);
    void mobileApi
      .getAdminAiUsageStats(serverUrl, token, aiUsageRange)
      .then((res) => setAiUsage(res.stats))
      .catch(() => {})
      .finally(() => setAiUsageLoading(false));
  }, [aiUsageRange, serverUrl, token, user.role]);

  const handleSaveTtsVoice = async () => {
    setTtsBusy(true);
    setTtsMsg(null);
    try {
      const res = await mobileApi.updateAdminAiConfig(serverUrl, token, {
        ttsEngine,
        ttsVoice,
      });
      setTtsEngine(res.config.ttsEngine as TtsEngine);
      setTtsVoice(res.config.ttsVoice);
      setTtsMsg("Голос Плюшкина сохранён.");
    } catch (err) {
      setTtsMsg(err instanceof Error ? err.message : "Ошибка сохранения голоса");
    } finally {
      setTtsBusy(false);
    }
  };

  const handleToggleWebAccess = async (patch: {
    webSearchEnabled?: boolean;
    webFetchEnabled?: boolean;
  }) => {
    setWebBusy(true);
    setWebMsg(null);
    try {
      const res = await mobileApi.updateAdminAiConfig(serverUrl, token, patch);
      if (typeof res.config.webSearchEnabled === "boolean") {
        setWebSearchEnabled(res.config.webSearchEnabled);
      }
      if (typeof res.config.webFetchEnabled === "boolean") {
        setWebFetchEnabled(res.config.webFetchEnabled);
      }
      setWebMsg("Настройки интернет-доступа Плюшкина сохранены.");
    } catch (err) {
      setWebMsg(err instanceof Error ? err.message : "Ошибка сохранения настроек интернета");
    } finally {
      setWebBusy(false);
    }
  };

  const handlePreviewTtsVoice = async () => {
    setTtsBusy(true);
    setTtsMsg("Синтез тестовой фразы...");
    try {
      const res = await mobileApi.testAdminAiTts(serverUrl, token, {
        ttsEngine,
        ttsVoice,
      });
      if (!res.ok) {
        setTtsMsg(res.error || "Ошибка синтеза TTS");
        return;
      }
      if (!previewPlayerRef.current) {
        previewPlayerRef.current = new MobileAgentAudioPlayer();
      }
      previewPlayerRef.current.play({
        meetingId: "preview",
        sessionId: "preview",
        speechId: `preview-${Date.now()}`,
        agentName: "Плюшкин",
        text: res.spokenText || "Привет! Я Плюшкин. Голос настроен и работает без задержек.",
        priority: "direct",
        ttsEngine: res.ttsEngine ?? ttsEngine,
        audioBase64: res.audioBase64 ?? null,
        audioMimeType: res.audioMimeType ?? null,
        createdAt: new Date().toISOString(),
      });
      setTtsMsg(
        `Готово (${res.ttsEngine || ttsEngine} · ${res.voiceUsed || res.voice || ttsVoice} · ${res.latencyMs ?? 0} мс)`,
      );
    } catch (err) {
      setTtsMsg(err instanceof Error ? err.message : "Не удалось прослушать голос");
    } finally {
      setTtsBusy(false);
    }
  };

  const handleScalePool = async (action: "scale_up" | "scale_down") => {
    setPoolBusy(true);
    try {
      const res = await mobileApi.scaleAdminAiPool(serverUrl, token, action);
      setAiPool(res.pool);
    } catch {
      // ignore transient
    } finally {
      setPoolBusy(false);
    }
  };

  const appVersion = appVersionLabel;

  const handleSaveUrl = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onChangeServerUrl(urlInput);
      setStatusMsg("Сервер обновлён.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Ошибка сохранения URL");
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterDevice = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("default", {
          name: "LSM.Comms",
          importance: Notifications.AndroidImportance.MAX,
        }).catch(() => {});
      }

      const isPermGranted = (perms: Notifications.NotificationPermissionsStatus) =>
        perms.granted ||
        perms.status === "granted" ||
        perms.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

      let perms = await Notifications.getPermissionsAsync();
      if (!isPermGranted(perms)) {
        perms = await Notifications.requestPermissionsAsync({
          ios: {
            allowAlert: true,
            allowBadge: true,
            allowSound: true,
          },
        });
      }

      if (!isPermGranted(perms)) {
        setStatusMsg(
          "Разрешение на уведомления не выдано. Включите их в настройках системы.",
        );
        return;
      }

      const platform: "android_fcm" | "ios_apns" =
        Platform.OS === "ios" ? "ios_apns" : "android_fcm";
      const baseDeviceLabel = Platform.OS === "ios" ? "iOS Mobile App" : "Android Mobile App";
      const isExpoGoOrDev =
        __DEV__ || Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

      let resolvedToken: string | null = null;
      let tokenKind = "";
      let pushErrorReason = "";

      try {
        const devicePush = await Notifications.getDevicePushTokenAsync();
        if (typeof devicePush?.data === "string" && devicePush.data.trim().length >= 8) {
          resolvedToken = devicePush.data.trim();
          tokenKind = Platform.OS === "ios" ? "APNs" : "FCM";
        }
      } catch (err) {
        pushErrorReason = err instanceof Error ? err.message : "device push unavailable";
      }

      if (!resolvedToken) {
        try {
          const extra = Constants.expoConfig?.extra as
            | { eas?: { projectId?: string } }
            | undefined;
          const projectId = extra?.eas?.projectId ?? Constants.easConfig?.projectId;
          const expoPush = await Notifications.getExpoPushTokenAsync(
            projectId ? { projectId } : undefined,
          );
          if (typeof expoPush?.data === "string" && expoPush.data.trim().length >= 8) {
            resolvedToken = expoPush.data.trim();
            tokenKind = "Expo Push";
          }
        } catch (err) {
          if (!pushErrorReason) {
            pushErrorReason = err instanceof Error ? err.message : "expo push unavailable";
          }
        }
      }

      if (resolvedToken) {
        const ok = await mobileApi.registerDeviceToken(serverUrl, token, {
          platform,
          token: resolvedToken,
          deviceLabel: baseDeviceLabel,
          appVersion,
        });
        setStatusMsg(
          ok
            ? `Устройство зарегистрировано на сервере (${tokenKind}).`
            : "Сервер пока без эндпоинта /api/v1/devices/token (используется WebSocket).",
        );
        return;
      }

      if (isExpoGoOrDev) {
        const fallbackToken = `dev-fallback-${Platform.OS}-${user.id}`;
        const ok = await mobileApi.registerDeviceToken(serverUrl, token, {
          platform,
          token: fallbackToken,
          deviceLabel: `${baseDeviceLabel} [dev-fallback]`,
          appVersion,
        });
        setStatusMsg(
          ok
            ? `Push-токен ОС не получен (${pushErrorReason || "dev/Expo Go"}). Зарегистрирован временный dev-fallback — вызовы доставляются через WebSocket.`
            : "Push-токен недоступен в dev/Expo Go; сервер без /api/v1/devices/token (используется WebSocket).",
        );
        return;
      }

      setStatusMsg(
        `Не удалось получить push-токен ОС (${pushErrorReason || "push credentials не настроены"}). Входящие звонки работают через WebSocket.`,
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Не удалось зарегистрировать устройство");
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    setBusy(true);
    setUpdateStatusMsg("Проверка обновлений...");
    try {
      const res = await onCheckForUpdates();
      if (!res) {
        setUpdateStatusMsg("Не удалось проверить обновления.");
      } else if (!res.supported) {
        setUpdateStatusMsg("Сервер пока не поддерживает эндпоинт обновлений.");
      } else if (res.updateAvailable && res.latest) {
        setUpdateStatusMsg(`Доступна новая версия v${res.latest.version}!`);
      } else {
        setUpdateStatusMsg(`Установлена актуальная версия (${appVersionLabel}).`);
      }
    } catch (err) {
      setUpdateStatusMsg(err instanceof Error ? err.message : "Ошибка проверки обновлений");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.profileCard}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={56}
          fontSize={20}
        />
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>
            {user.displayName}
            {user.statusEmoji ? ` ${user.statusEmoji}` : ""}
          </Text>
          {user.statusText ? (
            <Text style={[styles.email, { color: colors.primary }]} numberOfLines={1}>
              {user.statusText}
            </Text>
          ) : null}
          <Text style={styles.email}>{user.email || "Сотрудник"}</Text>
          <View style={styles.badges}>
            <View style={styles.roleBadge}>
              <Text style={styles.roleText}>
                {user.role === "admin" ? "Администратор" : "Сотрудник"}
              </Text>
            </View>
            <View style={[styles.connBadge, !socketConnected && styles.connBadgeOff]}>
              <Text style={[styles.connText, !socketConnected && styles.connTextOff]}>
                {socketConnected ? "Socket.IO подключен" : "Переподключение..."}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Настройки профиля</Text>
        <Text style={styles.hint}>
          Аватар и эмодзи видны в корпоративном чате; в созвонах отображается только аватар.
        </Text>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
          <Pressable
            disabled={avatarBusy}
            style={({ pressed }) => [styles.primaryBtn, { flex: 1 }, pressed && { opacity: 0.72 }]}
            onPress={() => void handlePickAvatar()}
          >
            <Text style={styles.primaryBtnText}>
              {avatarBusy ? "Загрузка..." : user.avatarUrl ? "Сменить аватар" : "Загрузить аватар"}
            </Text>
          </Pressable>
          {user.avatarUrl ? (
            <Pressable
              disabled={avatarBusy}
              style={({ pressed }) => [styles.secondaryBtn, pressed && { opacity: 0.72 }]}
              onPress={() => void handleDeleteAvatar()}
            >
              <Text style={styles.secondaryBtnText}>Удалить</Text>
            </Pressable>
          ) : null}
        </View>

        <Text style={[styles.hint, { marginTop: 12 }]}>Статус и эмодзи</Text>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginTop: 6 }}>
          <Pressable
            onPress={() => setEmojiPickerOpen((v) => !v)}
            style={[
              styles.input,
              { width: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 0 },
            ]}
          >
            <Text style={{ fontSize: 18 }}>{profileStatusEmoji || "🙂"}</Text>
          </Pressable>
          <TextInput
            value={profileStatusText}
            onChangeText={setProfileStatusText}
            placeholder="Например: В офисе, На встрече..."
            placeholderTextColor={colors.textDim}
            style={[styles.input, { flex: 1 }]}
            maxLength={120}
          />
        </View>

        {emojiPickerOpen ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            {MOBILE_STATUS_EMOJIS.map((em) => (
              <Pressable
                key={em}
                onPress={() => {
                  setProfileStatusEmoji(em);
                  setEmojiPickerOpen(false);
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor:
                    profileStatusEmoji === em ? colors.primarySurface : colors.surfaceAlt,
                }}
              >
                <Text style={{ fontSize: 18 }}>{em}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setProfileStatusEmoji("");
                setEmojiPickerOpen(false);
              }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.textMuted }}>Убрать</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
          {MOBILE_STATUS_PRESETS.map((preset) => (
            <Pressable
              key={preset.text}
              onPress={() => {
                setProfileStatusEmoji(preset.emoji);
                setProfileStatusText(preset.text);
              }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 14,
                backgroundColor: colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.text }}>
                {preset.emoji} {preset.text}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={[styles.hint, { marginTop: 12 }]}>Отображаемое имя</Text>
        <TextInput
          value={profileDisplayName}
          onChangeText={setProfileDisplayName}
          placeholder="Иван Иванов"
          placeholderTextColor={colors.textDim}
          style={[styles.input, { marginTop: 4 }]}
          maxLength={80}
        />

        <Text style={[styles.hint, { marginTop: 10 }]}>ФИО</Text>
        <TextInput
          value={profileFullName}
          onChangeText={setProfileFullName}
          placeholder="Иванов Иван Иванович"
          placeholderTextColor={colors.textDim}
          style={[styles.input, { marginTop: 4 }]}
          maxLength={160}
        />

        <Text style={[styles.hint, { marginTop: 10 }]}>Должность</Text>
        <TextInput
          value={profileJobTitle}
          onChangeText={setProfileJobTitle}
          placeholder="Ведущий инженер"
          placeholderTextColor={colors.textDim}
          style={[styles.input, { marginTop: 4 }]}
          maxLength={120}
        />

        <Text style={[styles.hint, { marginTop: 10 }]}>Номер телефона</Text>
        <TextInput
          value={profilePhone}
          onChangeText={setProfilePhone}
          placeholder="+7 (999) 123-45-67"
          placeholderTextColor={colors.textDim}
          keyboardType="phone-pad"
          style={[styles.input, { marginTop: 4 }]}
          maxLength={40}
        />

        <Text style={[styles.hint, { marginTop: 10 }]}>Адрес / Офис</Text>
        <TextInput
          value={profileAddress}
          onChangeText={setProfileAddress}
          placeholder="Москва, офис 402"
          placeholderTextColor={colors.textDim}
          style={[styles.input, { marginTop: 4 }]}
          maxLength={240}
        />

        <Text style={[styles.hint, { marginTop: 10 }]}>Описание / О себе</Text>
        <TextInput
          value={profileBio}
          onChangeText={setProfileBio}
          placeholder="Зона ответственности, проекты..."
          placeholderTextColor={colors.textDim}
          multiline
          numberOfLines={3}
          style={[styles.input, { marginTop: 4, minHeight: 72, textAlignVertical: "top" }]}
          maxLength={500}
        />

        {profileMsg ? <Text style={[styles.hint, { marginTop: 8, color: colors.primary }]}>{profileMsg}</Text> : null}

        <Pressable
          disabled={profileSaving}
          style={({ pressed }) => [styles.primaryBtn, { marginTop: 10 }, pressed && { opacity: 0.72 }]}
          onPress={() => void handleSaveProfile()}
        >
          <Text style={styles.primaryBtnText}>
            {profileSaving ? "Сохранение..." : "Сохранить профиль"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Тема оформления</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(
            [
              { id: "dark", label: "Тёмная", icon: "moon-outline" },
              { id: "light", label: "Светлая", icon: "sunny-outline" },
            ] as const
          ).map((item) => {
            const active = mode === item.id;
            return (
              <Pressable
                key={item.id}
                testID={`settings-theme-${item.id}`}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    flex: 1,
                    paddingVertical: 10,
                    backgroundColor: active ? colors.primarySurface : colors.bg,
                    borderWidth: 1,
                    borderColor: active ? colors.primary : colors.surfaceBorder,
                  },
                  pressed && { opacity: 0.72 },
                ]}
                onPress={() => setMode(item.id as ThemeMode)}
              >
                <Ionicons
                  name={item.icon}
                  size={16}
                  color={active ? colors.primary : colors.textMuted}
                />
                <Text
                  style={[
                    styles.secondaryBtnText,
                    { color: active ? colors.primary : colors.text, fontWeight: active ? "700" : "500" },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.metaText}>
          {mode === "dark"
            ? "Тёмная тема снижает нагрузку на глаза при слабом освещении."
            : "Светлая тема для комфортной работы при ярком свете."}
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Сервер LSM.Comms</Text>
        <TextInput
          style={styles.input}
          value={urlInput}
          onChangeText={setUrlInput}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable
          style={({ pressed }) => [
            styles.primaryBtn,
            busy && { opacity: 0.6 },
            pressed && { opacity: 0.72 },
          ]}
          disabled={busy}
          onPress={() => void handleSaveUrl()}
        >
          <Text style={styles.primaryBtnText}>Сохранить и переподключиться</Text>
        </Pressable>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Микрофон и шумоподавление</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(
            [
              { id: "off", label: "Выкл" },
              { id: "standard", label: "Стандарт" },
              { id: "enhanced", label: "Усиленный" },
            ] as const
          ).map((item) => {
            const active = noiseMode === item.id;
            return (
              <Pressable
                key={item.id}
                testID={`settings-ns-${item.id}`}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    flex: 1,
                    paddingVertical: 9,
                    paddingHorizontal: 6,
                    backgroundColor: active ? colors.successSurface : colors.bg,
                    borderWidth: 1,
                    borderColor: active ? colors.success : colors.surfaceBorder,
                  },
                  pressed && { opacity: 0.72 },
                ]}
                onPress={() => void handleSelectNoiseMode(item.id)}
              >
                <Text
                  style={[
                    styles.secondaryBtnText,
                    { fontSize: 12, color: active ? colors.successText : colors.text },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.metaText}>
          {noiseMode === "off"
            ? "Без фильтрации — чистый сигнал микрофона."
            : noiseMode === "standard"
              ? "Встроенное шумоподавление WebRTC для повседневных звонков."
              : "Аппаратная изоляция голоса ОС (Voice Isolation + режим голосовой связи)."}
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Качество стриминга видео</Text>
        <MobileVideoStreamPicker
          config={videoStreamCfg}
          onChange={handleChangeVideoStream}
          testIDPrefix="settings-video"
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Устройство и уведомления</Text>
        <Pressable
          style={({ pressed }) => [styles.secondaryBtn, pressed && { opacity: 0.72 }]}
          disabled={busy}
          onPress={() => void handleRegisterDevice()}
        >
          <Ionicons name="notifications-outline" size={18} color={colors.text} />
          <Text style={styles.secondaryBtnText}>Зарегистрировать устройство на сервере</Text>
        </Pressable>
        {statusMsg && <Text style={styles.statusMsg}>{statusMsg}</Text>}
      </View>

      {user.role === "admin" && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Голос Плюшкина (TTS)</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(
              [
                { id: "auto", label: "Авто" },
                { id: "teratts_v2", label: "TeraTTSv2" },
                { id: "silero_v5", label: "Silero v5" },
                { id: "piper", label: "Piper" },
                { id: "edge_neural", label: "Edge" },
              ] as const
            ).map((eng) => {
              const active = ttsEngine === eng.id;
              return (
                <Pressable
                  key={eng.id}
                  testID={`settings-tts-engine-${eng.id}`}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    {
                      paddingVertical: 7,
                      paddingHorizontal: 10,
                      backgroundColor: active ? colors.violetSurface : colors.bg,
                      borderWidth: 1,
                      borderColor: active ? colors.violet : colors.surfaceBorder,
                    },
                    pressed && { opacity: 0.72 },
                  ]}
                  onPress={() => {
                    const nextEng = eng.id as TtsEngine;
                    setTtsEngine(nextEng);
                    const cur = findMobileTtsVoicePreset(ttsVoice);
                    if (
                      nextEng !== "auto" &&
                      cur &&
                      cur.engine !== nextEng
                    ) {
                      setTtsVoice(getDefaultMobileVoiceForEngine(nextEng));
                    }
                  }}
                >
                  <Text
                    style={[
                      styles.secondaryBtnText,
                      { fontSize: 11.5, color: active ? colors.violetText : colors.text },
                    ]}
                  >
                    {eng.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {MOBILE_TTS_VOICES.filter((v) =>
              ttsEngine === "auto"
                ? v.engine === "teratts_v2" || v.engine === "silero_v5"
                : v.engine === ttsEngine,
            ).map((v) => {
              const selected = ttsVoice.toLowerCase() === v.id.toLowerCase();
              return (
                <Pressable
                  key={v.id}
                  testID={`settings-tts-voice-${v.id}`}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    {
                      paddingVertical: 7,
                      paddingHorizontal: 10,
                      backgroundColor: selected ? colors.successSurface : colors.bg,
                      borderWidth: 1,
                      borderColor: selected ? colors.success : colors.surfaceBorder,
                    },
                    pressed && { opacity: 0.72 },
                  ]}
                  onPress={() => setTtsVoice(v.id)}
                >
                  <Text
                    style={[
                      styles.secondaryBtnText,
                      { fontSize: 11.5, color: selected ? colors.successText : colors.text },
                    ]}
                  >
                    {v.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {(() => {
            const preset = findMobileTtsVoicePreset(ttsVoice);
            if (!preset) return null;
            return (
              <Text style={styles.metaText}>
                {Math.round(preset.sampleRateHz / 100) / 10} кГц · {preset.licenseNote}
              </Text>
            );
          })()}

          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              style={({ pressed }) => [
                styles.secondaryBtn,
                { flex: 1 },
                ttsBusy && { opacity: 0.5 },
                pressed && { opacity: 0.72 },
              ]}
              disabled={ttsBusy}
              onPress={() => void handlePreviewTtsVoice()}
            >
              <Ionicons name="volume-high-outline" size={17} color={colors.violetText} />
              <Text style={styles.secondaryBtnText}>Прослушать</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                { flex: 1 },
                ttsBusy && { opacity: 0.5 },
                pressed && { opacity: 0.72 },
              ]}
              disabled={ttsBusy}
              onPress={() => void handleSaveTtsVoice()}
            >
              <Text style={styles.primaryBtnText}>Сохранить голос</Text>
            </Pressable>
          </View>
          {ttsMsg && <Text style={styles.statusMsg}>{ttsMsg}</Text>}
        </View>
      )}

      {user.role === "admin" && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Доступ Плюшкина к интернету</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              testID="settings-ai-web-search-toggle"
              style={({ pressed }) => [
                styles.secondaryBtn,
                {
                  flex: 1,
                  backgroundColor: webSearchEnabled ? colors.successSurface : colors.bg,
                  borderWidth: 1,
                  borderColor: webSearchEnabled ? colors.success : colors.surfaceBorder,
                },
                webBusy && { opacity: 0.5 },
                pressed && { opacity: 0.72 },
              ]}
              disabled={webBusy}
              onPress={() => void handleToggleWebAccess({ webSearchEnabled: !webSearchEnabled })}
            >
              <Ionicons
                name="globe-outline"
                size={16}
                color={webSearchEnabled ? colors.successText : colors.textMuted}
              />
              <Text
                style={[
                  styles.secondaryBtnText,
                  { fontSize: 12, color: webSearchEnabled ? colors.successText : colors.text },
                ]}
              >
                Поиск и погода: {webSearchEnabled ? "Вкл" : "Выкл"}
              </Text>
            </Pressable>
            <Pressable
              testID="settings-ai-web-fetch-toggle"
              style={({ pressed }) => [
                styles.secondaryBtn,
                {
                  flex: 1,
                  backgroundColor: webFetchEnabled ? colors.successSurface : colors.bg,
                  borderWidth: 1,
                  borderColor: webFetchEnabled ? colors.success : colors.surfaceBorder,
                },
                webBusy && { opacity: 0.5 },
                pressed && { opacity: 0.72 },
              ]}
              disabled={webBusy}
              onPress={() => void handleToggleWebAccess({ webFetchEnabled: !webFetchEnabled })}
            >
              <Ionicons
                name="link-outline"
                size={16}
                color={webFetchEnabled ? colors.successText : colors.textMuted}
              />
              <Text
                style={[
                  styles.secondaryBtnText,
                  { fontSize: 12, color: webFetchEnabled ? colors.successText : colors.text },
                ]}
              >
                Чтение URL: {webFetchEnabled ? "Вкл" : "Выкл"}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.metaText}>
            Провайдер (DuckDuckGo / SearXNG / Tavily / Brave) и ключи настраиваются в веб-админке.
          </Text>
          {webMsg && <Text style={styles.statusMsg}>{webMsg}</Text>}
        </View>
      )}

      {user.role === "admin" && aiPool && (
        <View style={styles.section}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={styles.sectionTitle}>Пул ИИ-агента «Плюшкин»</Text>
            <View
              style={[
                styles.connBadge,
                !aiPool.available && styles.connBadgeOff,
              ]}
            >
              <Text style={[styles.connText, !aiPool.available && styles.connTextOff]}>
                {aiPool.available ? "Онлайн" : "Оффлайн"}
              </Text>
            </View>
          </View>
          <Text style={styles.metaText}>
            {aiPool.available
              ? `Воркеров: ${aiPool.activeWorkers}/${aiPool.maxWorkers} • Встреч: ${aiPool.totalActiveSessions}/${aiPool.totalCapacity} (${aiPool.utilizationPct}%) • ${aiPool.totalMemoryRssMb} МБ RAM`
              : `Сервис воркеров недоступен${aiPool.error ? `: ${aiPool.error}` : ""}`}
          </Text>
          {aiPool.available && (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  { flex: 1 },
                  poolBusy && { opacity: 0.5 },
                  pressed && { opacity: 0.72 },
                ]}
                disabled={poolBusy || aiPool.activeWorkers <= aiPool.minWorkers}
                onPress={() => void handleScalePool("scale_down")}
              >
                <Ionicons name="remove-circle-outline" size={18} color={colors.text} />
                <Text style={styles.secondaryBtnText}>-1 воркер</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { flex: 1 },
                  poolBusy && { opacity: 0.5 },
                  pressed && { opacity: 0.72 },
                ]}
                disabled={poolBusy || aiPool.activeWorkers >= aiPool.maxWorkers}
                onPress={() => void handleScalePool("scale_up")}
              >
                <Text style={styles.primaryBtnText}>+1 Плюшкин</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {user.role === "admin" && (
        <View style={styles.section} testID="settings-ai-usage-section">
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={styles.sectionTitle}>Затраты «Плюшкина»</Text>
            <Pressable
              style={({ pressed }) => [
                styles.secondaryBtn,
                { paddingVertical: 5, paddingHorizontal: 10 },
                aiUsageLoading && { opacity: 0.5 },
                pressed && { opacity: 0.72 },
              ]}
              disabled={aiUsageLoading}
              onPress={() => {
                setAiUsageLoading(true);
                void mobileApi
                  .getAdminAiUsageStats(serverUrl, token, aiUsageRange)
                  .then((res) => setAiUsage(res.stats))
                  .catch(() => {})
                  .finally(() => setAiUsageLoading(false));
              }}
            >
              <Ionicons name="refresh-outline" size={14} color={colors.text} />
              <Text style={[styles.secondaryBtnText, { fontSize: 11 }]}>Обновить</Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(
              [
                { id: "24h", label: "24ч" },
                { id: "7d", label: "7д" },
                { id: "30d", label: "30д" },
                { id: "all", label: "Всё" },
              ] as const
            ).map((opt) => {
              const active = aiUsageRange === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  testID={`settings-ai-usage-range-${opt.id}`}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    {
                      paddingVertical: 6,
                      paddingHorizontal: 10,
                      backgroundColor: active ? colors.violetSurface : colors.bg,
                      borderWidth: 1,
                      borderColor: active ? colors.violet : colors.surfaceBorder,
                    },
                    pressed && { opacity: 0.72 },
                  ]}
                  onPress={() => setAiUsageRange(opt.id)}
                >
                  <Text
                    style={[
                      styles.secondaryBtnText,
                      { fontSize: 11.5, color: active ? colors.violetText : colors.text },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {aiUsage ? (
            <>
              <Text style={styles.metaText}>
                {`Итого: $${aiUsage.totals.totalCostUsd < 0.01 && aiUsage.totals.totalCostUsd > 0 ? aiUsage.totals.totalCostUsd.toFixed(4) : aiUsage.totals.totalCostUsd.toFixed(2)} • Запросов: ${aiUsage.totals.totalRequests}${aiUsage.totals.errorRequests > 0 ? ` (ош. ${aiUsage.totals.errorRequests})` : ""}`}
              </Text>
              <Text style={styles.metaText}>
                {`Токены LLM: ${aiUsage.totals.totalTokens.toLocaleString("ru-RU")} (вх. ${aiUsage.totals.inputTokens.toLocaleString("ru-RU")} / исх. ${aiUsage.totals.outputTokens.toLocaleString("ru-RU")})`}
              </Text>
              <Text style={styles.metaText}>
                {`Речь: STT ${aiUsage.totals.totalAudioSec} с • TTS ${aiUsage.totals.totalTtsChars.toLocaleString("ru-RU")} симв. • Ср. ${aiUsage.totals.avgLatencyMs} мс`}
              </Text>
              {aiUsage.byModel.slice(0, 3).map((m) => (
                <Text
                  key={`${m.serviceType}-${m.provider}-${m.model}`}
                  style={styles.metaText}
                  numberOfLines={1}
                >
                  {`• [${m.serviceType.toUpperCase()}] ${m.model} (${m.requests} запр.) — $${m.costUsd < 0.01 && m.costUsd > 0 ? m.costUsd.toFixed(4) : m.costUsd.toFixed(2)}`}
                </Text>
              ))}
            </>
          ) : (
            <Text style={styles.metaText}>
              {aiUsageLoading ? "Загрузка статистики затрат..." : "Нет данных по затратам."}
            </Text>
          )}
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.metaText}>Версия приложения: LSM.Comms Mobile {appVersion}</Text>
        <Pressable
          testID="settings-check-updates-btn"
          style={({ pressed }) => [styles.secondaryBtn, pressed && { opacity: 0.72 }]}
          disabled={busy}
          onPress={() => void handleCheckUpdates()}
        >
          <Ionicons name="cloud-download-outline" size={18} color={colors.primary} />
          <Text style={styles.secondaryBtnText}>Проверить обновления</Text>
        </Pressable>
        {updateStatusMsg && <Text style={styles.statusMsg}>{updateStatusMsg}</Text>}
        <Pressable
          testID="settings-logout-btn"
          style={({ pressed }) => [styles.logoutBtn, pressed && { opacity: 0.72 }]}
          onPress={onLogout}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.dangerText} />
          <Text style={styles.logoutText}>Выйти из аккаунта</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    content: { padding: 14, gap: 14 },
    profileCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    avatar: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { color: "#fff", fontSize: 19, fontWeight: "700" },
    name: { color: colors.text, fontSize: 17, fontWeight: "700" },
    email: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    badges: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
    roleBadge: {
      backgroundColor: colors.violetSurface,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    roleText: { color: colors.violetText, fontSize: 10, fontWeight: "600" },
    connBadge: {
      backgroundColor: colors.successSurface,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    connBadgeOff: { backgroundColor: colors.warningSurface },
    connText: { color: colors.successText, fontSize: 10, fontWeight: "600" },
    connTextOff: { color: colors.warningText },
    section: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      gap: 10,
    },
    sectionTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
    hint: { color: colors.textMuted, fontSize: 12 },
    input: {
      backgroundColor: colors.surfaceAlt,
      color: colors.text,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
    },
    primaryBtn: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: "center",
    },
    primaryBtnText: { color: "#fff", fontSize: 13, fontWeight: "600" },
    secondaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 10,
      paddingVertical: 11,
    },
    secondaryBtnText: { color: colors.text, fontSize: 13, fontWeight: "500" },
    statusMsg: { color: colors.infoText, fontSize: 12 },
    metaText: { color: colors.textMuted, fontSize: 12 },
    logoutBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.dangerSurface,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
      borderRadius: 10,
      paddingVertical: 11,
    },
    logoutText: { color: colors.dangerText, fontSize: 14, fontWeight: "600" },
  });
