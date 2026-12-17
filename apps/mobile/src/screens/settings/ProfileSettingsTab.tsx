import Ionicons from "@expo/vector-icons/Ionicons";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { type ThemeMode, useAppTheme } from "../../theme";
import { MOBILE_STATUS_EMOJIS, MOBILE_STATUS_PRESETS, type PublicUser } from "../../types";
import {
  Badge,
  Btn,
  Card,
  createThemedStyles,
  FormField,
  SectionHeader,
  SegmentedTabs,
} from "../../ui";

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

function roleLabel(role: PublicUser["role"]): string {
  if (role === "admin") return "Администратор";
  if (role === "guest") return "Гость";
  return "Сотрудник";
}

export function ProfileSettingsTab({
  serverUrl,
  token,
  user,
  onUserUpdated,
}: {
  serverUrl: string;
  token: string;
  user: PublicUser;
  onUserUpdated?: (user: PublicUser) => void;
}) {
  const { colors, mode, setMode } = useAppTheme();
  const s = useStyles();

  const [displayName, setDisplayName] = useState(user.displayName);
  const [fullName, setFullName] = useState(user.fullName ?? "");
  const [jobTitle, setJobTitle] = useState(user.jobTitle ?? "");
  const [phone, setPhone] = useState(user.phone ?? "");
  const [address, setAddress] = useState(user.address ?? "");
  const [bio, setBio] = useState(user.bio ?? "");
  const [statusText, setStatusText] = useState(user.statusText ?? "");
  const [statusEmoji, setStatusEmoji] = useState(user.statusEmoji ?? "");

  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(user.displayName);
    setFullName(user.fullName ?? "");
    setJobTitle(user.jobTitle ?? "");
    setPhone(user.phone ?? "");
    setAddress(user.address ?? "");
    setBio(user.bio ?? "");
    setStatusText(user.statusText ?? "");
    setStatusEmoji(user.statusEmoji ?? "");
  }, [
    user.displayName,
    user.fullName,
    user.jobTitle,
    user.phone,
    user.address,
    user.bio,
    user.statusText,
    user.statusEmoji,
  ]);

  const isDirty = useMemo(
    () =>
      displayName.trim() !== user.displayName.trim() ||
      fullName.trim() !== (user.fullName ?? "").trim() ||
      jobTitle.trim() !== (user.jobTitle ?? "").trim() ||
      phone.trim() !== (user.phone ?? "").trim() ||
      address.trim() !== (user.address ?? "").trim() ||
      bio.trim() !== (user.bio ?? "").trim() ||
      statusText.trim() !== (user.statusText ?? "").trim() ||
      statusEmoji.trim() !== (user.statusEmoji ?? "").trim(),
    [address, bio, displayName, fullName, jobTitle, phone, statusEmoji, statusText, user],
  );

  const resetDraft = () => {
    setDisplayName(user.displayName);
    setFullName(user.fullName ?? "");
    setJobTitle(user.jobTitle ?? "");
    setPhone(user.phone ?? "");
    setAddress(user.address ?? "");
    setBio(user.bio ?? "");
    setStatusText(user.statusText ?? "");
    setStatusEmoji(user.statusEmoji ?? "");
    setErrorMsg(null);
  };

  const handleSave = async () => {
    const cleanName = displayName.trim();
    if (!cleanName) {
      setErrorMsg("Имя профиля не может быть пустым.");
      return;
    }
    setSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const res = await mobileApi.updateMyProfile(serverUrl, token, {
        displayName: cleanName,
        fullName: fullName.trim() || null,
        jobTitle: jobTitle.trim() || null,
        phone: phone.trim() || null,
        address: address.trim() || null,
        bio: bio.trim() || null,
        statusText: statusText.trim() || null,
        statusEmoji: statusEmoji.trim() || null,
      });
      onUserUpdated?.(res.user);
      setSuccessMsg("Изменения профиля сохранены.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось сохранить профиль");
    } finally {
      setSaving(false);
    }
  };

  const handleClearStatus = async () => {
    setSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    setStatusEmoji("");
    setStatusText("");
    try {
      const res = await mobileApi.updateMyProfile(serverUrl, token, {
        statusText: null,
        statusEmoji: null,
      });
      onUserUpdated?.(res.user);
      setSuccessMsg("Статус очищен.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось очистить статус");
    } finally {
      setSaving(false);
    }
  };

  const handlePickAvatar = async () => {
    setAvatarBusy(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return setErrorMsg("Нет доступа к галерее для выбора аватара.");
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      if (typeof asset.fileSize === "number" && asset.fileSize > MAX_AVATAR_BYTES) {
        setErrorMsg("Размер изображения аватара не должен превышать 5 МБ.");
        return;
      }
      const mime = asset.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const res = await mobileApi.uploadMyAvatar(serverUrl, token, {
        uri: asset.uri,
        name: asset.fileName || `avatar.${ext}`,
        type: mime,
      });
      onUserUpdated?.(res.user);
      setSuccessMsg("Аватар обновлён.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось загрузить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleDeleteAvatar = async () => {
    setAvatarBusy(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      const res = await mobileApi.deleteMyAvatar(serverUrl, token);
      onUserUpdated?.(res.user);
      setSuccessMsg("Аватар удалён.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <View style={s.root}>
      {successMsg ? (
        <View style={s.successBanner}>
          <Ionicons name="checkmark-circle" size={16} color={colors.successText} />
          <Text style={s.successTxt}>{successMsg}</Text>
        </View>
      ) : null}
      {errorMsg ? (
        <View style={s.errorBanner}>
          <Ionicons name="alert-circle" size={16} color={colors.dangerText} />
          <Text style={s.errorTxt}>{errorMsg}</Text>
        </View>
      ) : null}

      <Card>
        <View style={s.avatarRow}>
          <Pressable
            disabled={avatarBusy}
            onPress={() => {
              void handlePickAvatar();
            }}
            style={s.avatarWrap}
          >
            <MobileUserAvatar
              displayName={user.displayName}
              avatarUrl={user.avatarUrl}
              serverUrl={serverUrl}
              size={68}
            />
            <View style={s.camBadge}>
              {avatarBusy ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Ionicons name="camera" size={13} color="#fff" />
              )}
            </View>
            {statusEmoji ? (
              <View style={s.emojiBadge}>
                <Text style={s.emojiBadgeTxt}>{statusEmoji}</Text>
              </View>
            ) : null}
          </Pressable>
          <View style={s.identityCol}>
            <Text style={s.nameTitle} numberOfLines={1}>
              {user.displayName}
            </Text>
            <Text style={s.metaText} numberOfLines={1}>
              {user.email || roleLabel(user.role)}
            </Text>
            <View style={s.roleRow}>
              <Badge
                label={roleLabel(user.role)}
                tone={
                  user.role === "admin" ? "violet" : user.role === "guest" ? "warning" : "accent"
                }
              />
              {user.avatarUrl ? (
                <Pressable
                  disabled={avatarBusy}
                  onPress={() => {
                    void handleDeleteAvatar();
                  }}
                >
                  <Text style={s.deleteLink}>Удалить фото</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </Card>

      <Card>
        <SectionHeader title="Оформление" />
        <SegmentedTabs<ThemeMode>
          value={mode}
          onChange={setMode}
          options={[
            { id: "dark", label: "Тёмная", icon: "moon-outline", testID: "settings-theme-dark" },
            {
              id: "light",
              label: "Светлая",
              icon: "sunny-outline",
              testID: "settings-theme-light",
            },
            {
              id: "system",
              label: "Авто",
              icon: "phone-portrait-outline",
              testID: "settings-theme-system",
            },
          ]}
        />
      </Card>

      <Card>
        <View style={s.rowBetween}>
          <SectionHeader title="Статус" />
          {statusEmoji || statusText ? (
            <Pressable
              disabled={saving}
              onPress={() => {
                void handleClearStatus();
              }}
            >
              <Text style={s.clearLink}>Очистить статус</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={s.chipWrap}>
          {MOBILE_STATUS_EMOJIS.map((em) => (
            <Pressable
              key={em}
              onPress={() => setStatusEmoji((prev) => (prev === em ? "" : em))}
              style={[s.emojiChip, statusEmoji === em && s.emojiChipActive]}
            >
              <Text style={s.emojiTxt}>{em}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.chipWrap}>
          {MOBILE_STATUS_PRESETS.map((pr) => (
            <Pressable
              key={pr.text}
              onPress={() => {
                setStatusEmoji(pr.emoji);
                setStatusText(pr.text);
              }}
              style={s.presetChip}
            >
              <Text style={s.presetTxt}>
                {pr.emoji} {pr.text}
              </Text>
            </Pressable>
          ))}
        </View>
        <FormField
          label="Текст статуса"
          value={statusText}
          onChangeText={setStatusText}
          placeholder="Например: На встрече"
          maxLength={80}
        />
      </Card>

      <Card>
        <SectionHeader title="Личные данные" />
        <FormField
          label="Отображаемое имя"
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={80}
        />
        <FormField
          label="Полное имя"
          value={fullName}
          onChangeText={setFullName}
          placeholder="Иван Иванов"
          maxLength={80}
        />
        <FormField
          label="Должность"
          value={jobTitle}
          onChangeText={setJobTitle}
          placeholder="Инженер / Менеджер"
          maxLength={80}
        />
        <FormField
          label="Телефон"
          value={phone}
          onChangeText={setPhone}
          placeholder="+7 (999) 000-00-00"
          keyboardType="phone-pad"
          maxLength={40}
        />
        <FormField
          label="Локация / Адрес"
          value={address}
          onChangeText={setAddress}
          placeholder="Москва, офис"
          maxLength={120}
        />
        <FormField
          label="О себе"
          value={bio}
          onChangeText={setBio}
          multiline
          numberOfLines={3}
          placeholder="Коротко о зоне ответственности..."
          maxLength={300}
        />
      </Card>

      {isDirty ? (
        <View style={s.stickyBar}>
          <Btn label="Сбросить" variant="secondary" disabled={saving} onPress={resetDraft} />
          <Btn
            testID="profile-save-btn"
            label="Сохранить изменения"
            icon="save-outline"
            loading={saving}
            onPress={() => {
              void handleSave();
            }}
            style={{ flex: 1 }}
          />
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 12 },
  successBanner: {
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
  successTxt: { flex: 1, color: colors.successText, fontSize: 12.5, fontWeight: "600" },
  errorBanner: {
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
  errorTxt: { flex: 1, color: colors.dangerText, fontSize: 12.5, fontWeight: "600" },
  avatarRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatarWrap: { position: "relative" },
  camBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: colors.surface,
  },
  emojiBadge: {
    position: "absolute",
    left: -4,
    top: -4,
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 4,
  },
  emojiBadgeTxt: { fontSize: 12 },
  identityCol: { flex: 1, minWidth: 0, gap: 4 },
  nameTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  metaText: { color: colors.textMuted, fontSize: 12.5 },
  roleRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 },
  deleteLink: { color: colors.danger, fontSize: 12, fontWeight: "600" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  clearLink: { color: colors.primary, fontSize: 12, fontWeight: "600" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  emojiChip: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  emojiChipActive: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  emojiTxt: { fontSize: 15 },
  presetChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.chipBg,
  },
  presetTxt: { color: colors.text, fontSize: 11.5 },
  stickyBar: {
    flexDirection: "row",
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.primary,
  },
}));
