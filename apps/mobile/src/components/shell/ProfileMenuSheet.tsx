import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { RADII, type ThemeMode, useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import {
  BadgePill,
  createThemedStyles,
  Divider,
  hapticLight,
  type IoniconName,
  ModalSheet,
  SegmentedTabs,
} from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

export function ProfileMenuSheet({
  visible,
  onClose,
  serverUrl,
  user,
  socketConnected,
  updateAvailable,
  unreadNotificationsCount,
  onOpenOwnProfile,
  onOpenSettings,
  onOpenExchange,
  onOpenNotifications,
  onOpenUpdates,
  onOpenDownloadApps,
  onLogout,
}: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  user: PublicUser;
  socketConnected: boolean;
  updateAvailable?: boolean;
  unreadNotificationsCount?: number;
  onOpenOwnProfile: () => void;
  onOpenSettings: () => void;
  onOpenExchange: () => void;
  onOpenNotifications: () => void;
  onOpenUpdates: () => void;
  onOpenDownloadApps?: () => void;
  onLogout: () => void;
}) {
  const { colors, mode, setMode } = useAppTheme();
  const s = useStyles();
  const isGuest = user.role === "guest";
  const pendingActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (pendingActionTimerRef.current) clearTimeout(pendingActionTimerRef.current);
    },
    [],
  );

  // Let the bottom sheet Modal finish sliding down before opening the next Modal on Fabric.
  const runAfterClose = (action: () => void) => {
    if (pendingActionTimerRef.current) clearTimeout(pendingActionTimerRef.current);
    onClose();
    pendingActionTimerRef.current = setTimeout(() => {
      pendingActionTimerRef.current = null;
      action();
    }, 240);
  };

  const roleBadge =
    user.role === "admin" ? (
      <BadgePill label="Админ" tone="violet" />
    ) : user.role === "guest" ? (
      <BadgePill label="Гость" tone="warning" />
    ) : null;

  const row = (
    icon: IoniconName,
    label: string,
    onPress: () => void,
    opts?: { danger?: boolean; badge?: string; testID?: string },
  ) => (
    <Pressable
      testID={opts?.testID}
      onPress={() => {
        hapticLight();
        runAfterClose(onPress);
      }}
      style={({ pressed }) => [s.menuRow, pressed && { backgroundColor: colors.surfaceHover }]}
    >
      <Ionicons name={icon} size={18} color={opts?.danger ? colors.dangerText : colors.textMuted} />
      <Text style={[s.menuLabel, opts?.danger && { color: colors.dangerText }]}>{label}</Text>
      {opts?.badge ? <BadgePill label={opts.badge} tone="primary" /> : null}
    </Pressable>
  );

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      maxHeight="85%"
      scrollable
      testID="profile-menu-sheet"
    >
      <View style={s.hero}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={48}
          fontSize={16}
          ring
          ringColor={colors.surface}
          presenceStatus={socketConnected ? "online" : "offline"}
        />
        <View style={s.heroMeta}>
          <View style={s.nameRow}>
            <Text style={s.name} numberOfLines={1}>
              {user.displayName}
            </Text>
            {user.statusEmoji ? <Text style={s.emoji}>{user.statusEmoji}</Text> : null}
            {roleBadge}
          </View>
          {user.statusText ? (
            <Text style={[s.status, { color: colors.primary }]} numberOfLines={1}>
              {user.statusText}
            </Text>
          ) : null}
          {user.jobTitle ? (
            <Text style={s.sub} numberOfLines={1}>
              {user.jobTitle}
            </Text>
          ) : null}
          {user.email ? (
            <Text style={s.subDim} numberOfLines={1}>
              {user.email}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={s.themeWrap}>
        <Text style={s.themeTitle}>Тема оформления</Text>
        <SegmentedTabs<ThemeMode>
          value={mode}
          onChange={setMode}
          options={[
            { id: "dark", label: "Тёмная", icon: "moon-outline", testID: "profile-theme-dark" },
            { id: "light", label: "Светлая", icon: "sunny-outline", testID: "profile-theme-light" },
            {
              id: "system",
              label: "Авто",
              icon: "phone-portrait-outline",
              testID: "profile-theme-system",
            },
          ]}
        />
      </View>

      <Divider />

      <View style={s.menuGroup}>
        {row("person-outline", "Мой профиль", onOpenOwnProfile, {
          testID: "profile-menu-own-profile",
        })}
        {row("settings-outline", "Настройки", onOpenSettings, {
          testID: "profile-menu-settings",
        })}
        {row("notifications-outline", "Уведомления", onOpenNotifications, {
          testID: "profile-menu-notifications",
          badge:
            unreadNotificationsCount && unreadNotificationsCount > 0
              ? unreadNotificationsCount > 99
                ? "99+"
                : String(unreadNotificationsCount)
              : undefined,
        })}
        {!isGuest
          ? row("mail-unread-outline", "Exchange и календарь", onOpenExchange, {
              testID: "profile-menu-exchange",
            })
          : null}
        {row("cloud-download-outline", "Обновления приложения", onOpenUpdates, {
          testID: "profile-menu-updates",
          badge: updateAvailable ? "Новое" : undefined,
        })}
        {onOpenDownloadApps
          ? row("phone-portrait-outline", "Скачать приложение", onOpenDownloadApps, {
              testID: "profile-menu-download-apps",
            })
          : null}
      </View>

      <Divider />

      {row("log-out-outline", "Выйти из аккаунта", onLogout, {
        danger: true,
        testID: "profile-menu-logout",
      })}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingBottom: 6,
  },
  heroMeta: { flex: 1, minWidth: 0, gap: 2 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: colors.text, fontSize: 15.5, fontWeight: "600", flexShrink: 1 },
  emoji: { fontSize: 15 },
  status: { fontSize: 12, fontWeight: "500" },
  sub: { color: colors.textSecondary, fontSize: 12 },
  subDim: { color: colors.textMuted, fontSize: 12 },
  themeWrap: { gap: 6 },
  themeTitle: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  menuGroup: { gap: 2 },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: RADII.sm,
  },
  menuLabel: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "500" },
}));
