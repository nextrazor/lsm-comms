import Constants, { ExecutionEnvironment } from "expo-constants";
import * as ImagePicker from "expo-image-picker";
import * as Notifications from "expo-notifications";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { MobileAgentAudioPlayer } from "../agentAudio";
import { mobileApi } from "../api";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { MobileVideoStreamPicker } from "../components/MobileVideoStreamPicker";
import {
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getNoiseSuppressionMode,
  getVideoStreamConfig,
  type MobileNoiseSuppressionMode,
  saveNoiseSuppressionMode,
  saveVideoStreamConfig,
} from "../storage";
import { type ThemeMode, useAppTheme } from "../theme";
import {
  type AgentPoolStatusDTO,
  type AiAgentUsageStatsDTO,
  type AiUsageRange,
  MOBILE_STATUS_EMOJIS,
  MOBILE_STATUS_PRESETS,
  type PublicUser,
  type TtsEngine,
} from "../types";
import { Btn, createThemedStyles, FormField, SegmentedTabs, TtsVoicePicker } from "../ui";
import { getAppVersionInfo, type MobileUpdateCheckResult } from "../updater";
import { DEFAULT_MOBILE_VIDEO_STREAM_CONFIG, type MobileVideoStreamConfig } from "../videoPresets";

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
  const s = useStyles();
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
  const [ttsVoice, setTtsVoice] = useState("ru_m5");
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsMsg, setTtsMsg] = useState<string | null>(null);
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [webFetchEnabled, setWebFetchEnabled] = useState(true);
  const [webBusy, setWebBusy] = useState(false);
  const [webMsg, setWebMsg] = useState<string | null>(null);
  const previewPlayerRef = useRef<MobileAgentAudioPlayer | null>(null);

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

  const userProfileRef = useRef(user);
  userProfileRef.current = user;
  const syncedProfileUserIdRef = useRef(user.id);

  useEffect(() => {
    if (syncedProfileUserIdRef.current === user.id) return;
    syncedProfileUserIdRef.current = user.id;
    const next = userProfileRef.current;
    setProfileDisplayName(next.displayName);
    setProfileFullName(next.fullName ?? "");
    setProfileJobTitle(next.jobTitle ?? "");
    setProfilePhone(next.phone ?? "");
    setProfileAddress(next.address ?? "");
    setProfileBio(next.bio ?? "");
    setProfileStatusText(next.statusText ?? "");
    setProfileStatusEmoji(next.statusEmoji ?? "");
  }, [user.id]);

  useEffect(() => {
    void getAppVersionInfo().then((i) =>
      setAppVersionLabel(`v${i.versionName} (build ${i.versionCode})`),
    );
    void getNoiseSuppressionMode().then(setNoiseMode);
    void getVideoStreamConfig().then(setVideoStreamCfg);
    return () => {
      previewPlayerRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (user.role !== "admin") return;
    void mobileApi
      .getAdminAiPool(serverUrl, token)
      .then((r) => setAiPool(r.pool))
      .catch(() => {});
    void mobileApi
      .getAdminAiConfig(serverUrl, token)
      .then((r) => {
        if (r.config?.ttsEngine) setTtsEngine(r.config.ttsEngine);
        if (r.config?.ttsVoice) setTtsVoice(r.config.ttsVoice);
        if (typeof r.config?.webSearchEnabled === "boolean")
          setWebSearchEnabled(r.config.webSearchEnabled);
        if (typeof r.config?.webFetchEnabled === "boolean")
          setWebFetchEnabled(r.config.webFetchEnabled);
      })
      .catch(() => {});
  }, [serverUrl, token, user.role]);

  useEffect(() => {
    if (user.role !== "admin") return;
    setAiUsageLoading(true);
    void mobileApi
      .getAdminAiUsageStats(serverUrl, token, aiUsageRange)
      .then((r) => setAiUsage(r.stats))
      .catch(() => {})
      .finally(() => setAiUsageLoading(false));
  }, [aiUsageRange, serverUrl, token, user.role]);

  const handleSaveProfile = async () => {
    const trimmed = profileDisplayName.trim();
    if (trimmed.length < 2)
      return setProfileMsg("Отображаемое имя должно содержать минимум 2 символа");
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
      if (!perm.granted) return setProfileMsg("Нет доступа к галерее для выбора аватара.");
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const a = picked.assets[0];
      const mime = a.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const res = await mobileApi.uploadMyAvatar(serverUrl, token, {
        uri: a.uri,
        name: a.fileName || `avatar.${ext}`,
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
      onUserUpdated?.((await mobileApi.deleteMyAvatar(serverUrl, token)).user);
      setProfileMsg("Аватар удалён.");
    } catch (err) {
      setProfileMsg(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveTtsVoice = async () => {
    setTtsBusy(true);
    setTtsMsg(null);
    try {
      const res = await mobileApi.updateAdminAiConfig(serverUrl, token, { ttsEngine, ttsVoice });
      setTtsEngine(res.config.ttsEngine);
      setTtsVoice(res.config.ttsVoice);
      setTtsMsg("Голос Плюшкина сохранён.");
    } catch (err) {
      setTtsMsg(err instanceof Error ? err.message : "Ошибка сохранения голоса");
    } finally {
      setTtsBusy(false);
    }
  };

  const handlePreviewTtsVoice = async () => {
    setTtsBusy(true);
    setTtsMsg("Синтез тестовой фразы...");
    try {
      const res = await mobileApi.testAdminAiTts(serverUrl, token, { ttsEngine, ttsVoice });
      if (!res.ok) return setTtsMsg(res.error || "Ошибка синтеза TTS");
      if (!previewPlayerRef.current) previewPlayerRef.current = new MobileAgentAudioPlayer();
      previewPlayerRef.current.play({
        meetingId: "preview",
        sessionId: "preview",
        speechId: `preview-${Date.now()}`,
        agentName: "Плюшкин",
        text: res.spokenText || "Привет! Я Плюшкин. Голос настроен и работает без задержек.",
        priority: "direct",
        chatMessageId: null,
        replyToSpeaker: null,
        ttsEngine: (res.ttsEngine ?? ttsEngine) as TtsEngine,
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

  const handleToggleWebAccess = async (patch: {
    webSearchEnabled?: boolean;
    webFetchEnabled?: boolean;
  }) => {
    setWebBusy(true);
    setWebMsg(null);
    try {
      const res = await mobileApi.updateAdminAiConfig(serverUrl, token, patch);
      if (typeof res.config.webSearchEnabled === "boolean")
        setWebSearchEnabled(res.config.webSearchEnabled);
      if (typeof res.config.webFetchEnabled === "boolean")
        setWebFetchEnabled(res.config.webFetchEnabled);
      setWebMsg("Настройки интернет-доступа Плюшкина сохранены.");
    } catch (err) {
      setWebMsg(err instanceof Error ? err.message : "Ошибка сохранения настроек интернета");
    } finally {
      setWebBusy(false);
    }
  };

  const handleRegisterDevice = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      if (Platform.OS === "android")
        await Notifications.setNotificationChannelAsync("default", {
          name: "LSM.Comms",
          importance: Notifications.AndroidImportance.MAX,
        }).catch(() => {});
      const granted = (p: Notifications.NotificationPermissionsStatus) =>
        p.granted ||
        p.status === "granted" ||
        p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
      let perms = await Notifications.getPermissionsAsync();
      if (!granted(perms))
        perms = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: true, allowSound: true },
        });
      if (!granted(perms))
        return setStatusMsg(
          "Разрешение на уведомления не выдано. Включите их в настройках системы.",
        );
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
        return setStatusMsg(
          ok
            ? `Устройство зарегистрировано на сервере (${kind}).`
            : "Сервер пока без эндпоинта /api/v1/devices/token (используется WebSocket).",
        );
      }
      if (__DEV__ || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
        const ok = await mobileApi.registerDeviceToken(serverUrl, token, {
          platform,
          token: `dev-fallback-${Platform.OS}-${user.id}`,
          deviceLabel: `${label} [dev-fallback]`,
          appVersion: appVersionLabel,
        });
        return setStatusMsg(
          ok
            ? `Push-токен ОС не получен (${errReason || "dev/Expo Go"}). Зарегистрирован временный dev-fallback — вызовы доставляются через WebSocket.`
            : "Push-токен недоступен в dev/Expo Go; сервер без /api/v1/devices/token (используется WebSocket).",
        );
      }
      setStatusMsg(
        `Не удалось получить push-токен ОС (${errReason || "push credentials не настроены"}). Входящие звонки работают через WebSocket.`,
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
      setUpdateStatusMsg(
        !res
          ? "Не удалось проверить обновления."
          : !res.supported
            ? "Сервер пока не поддерживает эндпоинт обновлений."
            : res.updateAvailable && res.latest
              ? `Доступна новая версия v${res.latest.version}!`
              : `Установлена актуальная версия (${appVersionLabel}).`,
      );
    } catch (err) {
      setUpdateStatusMsg(err instanceof Error ? err.message : "Ошибка проверки обновлений");
    } finally {
      setBusy(false);
    }
  };

  const profileFields = [
    {
      label: "Отображаемое имя",
      val: profileDisplayName,
      set: setProfileDisplayName,
      ph: "Иван Иванов",
      max: 80,
    },
    {
      label: "ФИО",
      val: profileFullName,
      set: setProfileFullName,
      ph: "Иванов Иван Иванович",
      max: 160,
    },
    {
      label: "Должность",
      val: profileJobTitle,
      set: setProfileJobTitle,
      ph: "Ведущий инженер",
      max: 120,
    },
    {
      label: "Номер телефона",
      val: profilePhone,
      set: setProfilePhone,
      ph: "+7 (999) 123-45-67",
      max: 40,
      kb: "phone-pad" as const,
    },
    {
      label: "Адрес / Офис",
      val: profileAddress,
      set: setProfileAddress,
      ph: "Москва, офис 402",
      max: 240,
    },
    {
      label: "Описание / О себе",
      val: profileBio,
      set: setProfileBio,
      ph: "Зона ответственности, проекты...",
      max: 500,
      multi: true,
    },
  ];

  const fmtUsd = (v: number) => (v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2));

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      <View style={s.profileCard}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={56}
          fontSize={20}
        />
        <View style={{ flex: 1 }}>
          <Text style={s.name}>
            {user.displayName}
            {user.statusEmoji ? ` ${user.statusEmoji}` : ""}
          </Text>
          {user.statusText ? (
            <Text style={[s.email, { color: colors.primary }]} numberOfLines={1}>
              {user.statusText}
            </Text>
          ) : null}
          <Text style={s.email}>{user.email || "Сотрудник"}</Text>
          <View style={s.badges}>
            <View style={s.roleBadge}>
              <Text style={s.roleText}>
                {user.role === "admin" ? "Администратор" : "Сотрудник"}
              </Text>
            </View>
            <View style={[s.connBadge, !socketConnected && s.connBadgeOff]}>
              <Text style={[s.connText, !socketConnected && s.connTextOff]}>
                {socketConnected ? "Socket.IO подключен" : "Переподключение..."}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={s.section}>
        <Text style={s.secTitle}>Настройки профиля</Text>
        <Text style={s.hint}>
          Аватар и эмодзи видны в корпоративном чате; в созвонах отображается только аватар.
        </Text>
        <View style={s.rowGap}>
          <Btn
            label={
              avatarBusy ? "Загрузка..." : user.avatarUrl ? "Сменить аватар" : "Загрузить аватар"
            }
            disabled={avatarBusy}
            onPress={() => void handlePickAvatar()}
            style={{ flex: 1 }}
          />
          {user.avatarUrl ? (
            <Btn
              label="Удалить"
              variant="secondary"
              disabled={avatarBusy}
              onPress={() => void handleDeleteAvatar()}
            />
          ) : null}
        </View>
        <Text style={s.hint}>Статус и эмодзи</Text>
        <View style={s.rowGap}>
          <Pressable onPress={() => setEmojiPickerOpen((v) => !v)} style={s.emojiBtn}>
            <Text style={{ fontSize: 18 }}>{profileStatusEmoji || "🙂"}</Text>
          </Pressable>
          <FormField
            containerStyle={{ flex: 1 }}
            value={profileStatusText}
            onChangeText={setProfileStatusText}
            placeholder="Например: В офисе, На встрече..."
            maxLength={120}
          />
        </View>
        {emojiPickerOpen ? (
          <View style={s.wrap}>
            {MOBILE_STATUS_EMOJIS.map((em) => (
              <Pressable
                key={em}
                onPress={() => {
                  setProfileStatusEmoji(em);
                  setEmojiPickerOpen(false);
                }}
                style={[
                  s.emPill,
                  profileStatusEmoji === em && { backgroundColor: colors.primarySurface },
                ]}
              >
                <Text style={{ fontSize: 18 }}>{em}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setProfileStatusEmoji("");
                setEmojiPickerOpen(false);
              }}
              style={s.emPill}
            >
              <Text style={s.hint}>Убрать</Text>
            </Pressable>
          </View>
        ) : null}
        <View style={s.wrap}>
          {MOBILE_STATUS_PRESETS.map((p) => (
            <Pressable
              key={p.text}
              onPress={() => {
                setProfileStatusEmoji(p.emoji);
                setProfileStatusText(p.text);
              }}
              style={s.presetPill}
            >
              <Text style={s.presetText}>
                {p.emoji} {p.text}
              </Text>
            </Pressable>
          ))}
        </View>
        {profileFields.map((f) => (
          <FormField
            key={f.label}
            label={f.label}
            value={f.val}
            onChangeText={f.set}
            placeholder={f.ph}
            maxLength={f.max}
            keyboardType={f.kb}
            multiline={f.multi}
          />
        ))}
        {profileMsg ? <Text style={[s.hint, { color: colors.primary }]}>{profileMsg}</Text> : null}
        <Btn
          label={profileSaving ? "Сохранение..." : "Сохранить профиль"}
          loading={profileSaving}
          onPress={() => void handleSaveProfile()}
        />
      </View>

      <View style={s.section}>
        <Text style={s.secTitle}>Тема оформления</Text>
        <SegmentedTabs
          value={mode}
          onChange={(m) => setMode(m as ThemeMode)}
          options={[
            { id: "dark", label: "Тёмная", icon: "moon-outline", testID: "settings-theme-dark" },
            {
              id: "light",
              label: "Светлая",
              icon: "sunny-outline",
              testID: "settings-theme-light",
            },
          ]}
        />
        <Text style={s.meta}>
          {mode === "dark"
            ? "Тёмная тема снижает нагрузку на глаза при слабом освещении."
            : "Светлая тема для комфортной работы при ярком свете."}
        </Text>
      </View>

      <View style={s.section}>
        <Text style={s.secTitle}>Сервер LSM.Comms</Text>
        <FormField
          value={urlInput}
          onChangeText={setUrlInput}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Btn
          label="Сохранить и переподключиться"
          disabled={busy}
          onPress={() => {
            setBusy(true);
            setStatusMsg(null);
            void onChangeServerUrl(urlInput)
              .then(() => setStatusMsg("Сервер обновлён."))
              .catch((e) => setStatusMsg(e instanceof Error ? e.message : "Ошибка сохранения URL"))
              .finally(() => setBusy(false));
          }}
        />
      </View>

      <View style={s.section}>
        <Text style={s.secTitle}>Микрофон и шумоподавление</Text>
        <SegmentedTabs
          value={noiseMode}
          onChange={(m) => {
            setNoiseMode(m);
            void saveNoiseSuppressionMode(m);
          }}
          options={[
            { id: "off", label: "Выкл", testID: "settings-ns-off" },
            { id: "standard", label: "Стандарт", testID: "settings-ns-standard" },
            { id: "enhanced", label: "Усиленный", testID: "settings-ns-enhanced" },
          ]}
        />
        <Text style={s.meta}>
          {noiseMode === "off"
            ? "Без фильтрации — чистый сигнал микрофона."
            : noiseMode === "standard"
              ? "Встроенное шумоподавление WebRTC для повседневных звонков."
              : "Аппаратная изоляция голоса ОС (Voice Isolation + режим голосовой связи)."}
        </Text>
      </View>

      <View style={s.section}>
        <Text style={s.secTitle}>Качество стриминга видео</Text>
        <MobileVideoStreamPicker
          config={videoStreamCfg}
          onChange={(next) => {
            setVideoStreamCfg(next);
            void saveVideoStreamConfig(next);
          }}
          testIDPrefix="settings-video"
        />
      </View>

      <View style={s.section}>
        <Text style={s.secTitle}>Устройство и уведомления</Text>
        <Btn
          label="Зарегистрировать устройство на сервере"
          icon="notifications-outline"
          variant="secondary"
          disabled={busy}
          onPress={() => void handleRegisterDevice()}
        />
        {statusMsg ? <Text style={s.statusMsg}>{statusMsg}</Text> : null}
      </View>

      {user.role === "admin" ? (
        <>
          <View style={s.section}>
            <Text style={s.secTitle}>Голос Плюшкина (TTS)</Text>
            <TtsVoicePicker
              engine={ttsEngine}
              voice={ttsVoice}
              onSelect={(e, v) => {
                setTtsEngine(e);
                setTtsVoice(v);
              }}
              testIdPrefix="settings-tts"
            />
            <View style={s.rowGap}>
              <Btn
                label="Прослушать"
                icon="volume-high-outline"
                variant="secondary"
                disabled={ttsBusy}
                onPress={() => void handlePreviewTtsVoice()}
                style={{ flex: 1 }}
              />
              <Btn
                label="Сохранить голос"
                disabled={ttsBusy}
                onPress={() => void handleSaveTtsVoice()}
                style={{ flex: 1 }}
              />
            </View>
            {ttsMsg ? <Text style={s.statusMsg}>{ttsMsg}</Text> : null}
          </View>

          <View style={s.section}>
            <Text style={s.secTitle}>Доступ Плюшкина к интернету</Text>
            <View style={s.rowGap}>
              <Btn
                testID="settings-ai-web-search-toggle"
                label={`Поиск и погода: ${webSearchEnabled ? "Вкл" : "Выкл"}`}
                icon="globe-outline"
                size="sm"
                variant={webSearchEnabled ? "primary" : "secondary"}
                disabled={webBusy}
                onPress={() => void handleToggleWebAccess({ webSearchEnabled: !webSearchEnabled })}
                style={{ flex: 1 }}
              />
              <Btn
                testID="settings-ai-web-fetch-toggle"
                label={`Чтение URL: ${webFetchEnabled ? "Вкл" : "Выкл"}`}
                icon="link-outline"
                size="sm"
                variant={webFetchEnabled ? "primary" : "secondary"}
                disabled={webBusy}
                onPress={() => void handleToggleWebAccess({ webFetchEnabled: !webFetchEnabled })}
                style={{ flex: 1 }}
              />
            </View>
            <Text style={s.meta}>
              Провайдер (DuckDuckGo / SearXNG / Tavily / Brave) и ключи настраиваются в веб-админке.
            </Text>
            {webMsg ? <Text style={s.statusMsg}>{webMsg}</Text> : null}
          </View>

          {aiPool ? (
            <View style={s.section}>
              <View style={s.rowBetween}>
                <Text style={s.secTitle}>Пул ИИ-агента «Плюшкин»</Text>
                <View style={[s.connBadge, !aiPool.available && s.connBadgeOff]}>
                  <Text style={[s.connText, !aiPool.available && s.connTextOff]}>
                    {aiPool.available ? "Онлайн" : "Оффлайн"}
                  </Text>
                </View>
              </View>
              <Text style={s.meta}>
                {aiPool.available
                  ? `Воркеров: ${aiPool.activeWorkers}/${aiPool.maxWorkers} • Встреч: ${aiPool.totalActiveSessions}/${aiPool.totalCapacity} (${aiPool.utilizationPct}%) • ${aiPool.totalMemoryRssMb} МБ RAM`
                  : `Сервис воркеров недоступен${aiPool.error ? `: ${aiPool.error}` : ""}`}
              </Text>
              {aiPool.available ? (
                <View style={s.rowGap}>
                  <Btn
                    label="-1 воркер"
                    icon="remove-circle-outline"
                    variant="secondary"
                    disabled={poolBusy || aiPool.activeWorkers <= aiPool.minWorkers}
                    onPress={() => {
                      setPoolBusy(true);
                      void mobileApi
                        .scaleAdminAiPool(serverUrl, token, "scale_down")
                        .then((r) => setAiPool(r.pool))
                        .catch(() => {})
                        .finally(() => setPoolBusy(false));
                    }}
                    style={{ flex: 1 }}
                  />
                  <Btn
                    label="+1 Плюшкин"
                    disabled={poolBusy || aiPool.activeWorkers >= aiPool.maxWorkers}
                    onPress={() => {
                      setPoolBusy(true);
                      void mobileApi
                        .scaleAdminAiPool(serverUrl, token, "scale_up")
                        .then((r) => setAiPool(r.pool))
                        .catch(() => {})
                        .finally(() => setPoolBusy(false));
                    }}
                    style={{ flex: 1 }}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={s.section} testID="settings-ai-usage-section">
            <View style={s.rowBetween}>
              <Text style={s.secTitle}>Затраты «Плюшкина»</Text>
              <Btn
                label="Обновить"
                icon="refresh-outline"
                variant="secondary"
                size="sm"
                disabled={aiUsageLoading}
                onPress={() => {
                  setAiUsageLoading(true);
                  void mobileApi
                    .getAdminAiUsageStats(serverUrl, token, aiUsageRange)
                    .then((r) => setAiUsage(r.stats))
                    .catch(() => {})
                    .finally(() => setAiUsageLoading(false));
                }}
              />
            </View>
            <SegmentedTabs
              value={aiUsageRange}
              onChange={setAiUsageRange}
              options={[
                { id: "24h", label: "24ч", testID: "settings-ai-usage-range-24h" },
                { id: "7d", label: "7д", testID: "settings-ai-usage-range-7d" },
                { id: "30d", label: "30д", testID: "settings-ai-usage-range-30d" },
                { id: "all", label: "Всё", testID: "settings-ai-usage-range-all" },
              ]}
            />
            {aiUsage ? (
              <>
                <Text
                  style={s.meta}
                >{`Итого: $${fmtUsd(aiUsage.totals.totalCostUsd)} • Запросов: ${aiUsage.totals.totalRequests}${aiUsage.totals.errorRequests > 0 ? ` (ош. ${aiUsage.totals.errorRequests})` : ""}`}</Text>
                <Text
                  style={s.meta}
                >{`Токены LLM: ${aiUsage.totals.totalTokens.toLocaleString("ru-RU")} (вх. ${aiUsage.totals.inputTokens.toLocaleString("ru-RU")} / исх. ${aiUsage.totals.outputTokens.toLocaleString("ru-RU")})`}</Text>
                <Text
                  style={s.meta}
                >{`Речь: STT ${aiUsage.totals.totalAudioSec} с • TTS ${aiUsage.totals.totalTtsChars.toLocaleString("ru-RU")} симв. • Ср. ${aiUsage.totals.avgLatencyMs} мс`}</Text>
                {aiUsage.byModel.slice(0, 3).map((m) => (
                  <Text
                    key={`${m.serviceType}-${m.provider}-${m.model}`}
                    style={s.meta}
                    numberOfLines={1}
                  >
                    {`• [${m.serviceType.toUpperCase()}] ${m.model} (${m.requests} запр.) — $${fmtUsd(m.costUsd)}`}
                  </Text>
                ))}
              </>
            ) : (
              <Text style={s.meta}>
                {aiUsageLoading ? "Загрузка статистики затрат..." : "Нет данных по затратам."}
              </Text>
            )}
          </View>
        </>
      ) : null}

      <View style={s.section}>
        <Text style={s.meta}>Версия приложения: LSM.Comms Mobile {appVersionLabel}</Text>
        <Btn
          testID="settings-check-updates-btn"
          label="Проверить обновления"
          icon="cloud-download-outline"
          variant="secondary"
          disabled={busy}
          onPress={() => void handleCheckUpdates()}
        />
        {updateStatusMsg ? <Text style={s.statusMsg}>{updateStatusMsg}</Text> : null}
        <Btn
          testID="settings-logout-btn"
          label="Выйти из аккаунта"
          icon="log-out-outline"
          variant="danger"
          onPress={onLogout}
        />
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 14, gap: 14, paddingBottom: 28 },
  profileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 14,
  },
  name: { color: colors.text, fontSize: 17, fontWeight: "700" },
  email: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  badges: { flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" },
  roleBadge: {
    backgroundColor: colors.primarySurface,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  roleText: { color: colors.primaryText, fontSize: 11.5, fontWeight: "600" },
  connBadge: {
    backgroundColor: colors.successSurface,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  connBadgeOff: { backgroundColor: colors.warnSurface },
  connText: { color: colors.successText, fontSize: 11.5, fontWeight: "600" },
  connTextOff: { color: colors.warnText },
  section: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 14,
    gap: 10,
  },
  secTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  hint: { color: colors.textMuted, fontSize: 12 },
  meta: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  statusMsg: { color: colors.primaryText, fontSize: 12.5, lineHeight: 18 },
  rowGap: { flexDirection: "row", gap: 8, alignItems: "center" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  emojiBtn: {
    width: 46,
    height: 42,
    borderRadius: 11,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  emPill: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
  },
  presetPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: colors.surfaceAlt,
  },
  presetText: { fontSize: 12, color: colors.text },
}));
