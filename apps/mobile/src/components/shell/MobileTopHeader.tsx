import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, Text, View } from "react-native";
import { RADII, TABULAR_NUMS, useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import { createThemedStyles, hapticLight, LsmLogoMark } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";
import type { MobileNavSection } from "./MobileBottomNav";

const NAV_SECTION_TITLE: Record<MobileNavSection | "admin", string> = {
  chats: "Чаты",
  contacts: "Контакты",
  meetings: "Встречи",
  calendar: "Календарь",
  mail: "Почта",
  whiteboards: "Доски",
  admin: "Администрирование",
};

export function MobileTopHeader({
  serverUrl,
  user,
  effectiveNav,
  socketConnected,
  unreadNotificationsCount,
  soundEnabled,
  isPlushkinActive,
  updateAvailable,
  onOpenSearch,
  onOpenCompose,
  onOpenPlushkin,
  onOpenDownloadApps,
  onToggleAdmin,
  onOpenNotifications,
  onOpenProfileMenu,
}: {
  serverUrl: string;
  user: PublicUser;
  effectiveNav: MobileNavSection | "admin";
  socketConnected: boolean;
  unreadNotificationsCount: number;
  soundEnabled: boolean;
  isPlushkinActive?: boolean;
  updateAvailable?: boolean;
  onOpenSearch?: () => void;
  onOpenCompose: () => void;
  onOpenPlushkin: () => void;
  onOpenDownloadApps?: () => void;
  onToggleAdmin: () => void;
  onOpenNotifications: () => void;
  onOpenProfileMenu: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isGuest = user.role === "guest";
  const isAdmin = user.role === "admin";

  return (
    <View style={s.header}>
      <View style={s.left}>
        <LsmLogoMark size={28} iconSize={15} />
        <Text style={s.title} numberOfLines={1}>
          {NAV_SECTION_TITLE[effectiveNav]}
        </Text>
        {!socketConnected ? (
          <View style={[s.reconnDot, { backgroundColor: colors.warning }]} />
        ) : null}
      </View>

      <View style={s.actions}>
        {onOpenSearch ? (
          <Pressable
            testID="mobile-header-search-btn"
            hitSlop={6}
            onPress={() => {
              hapticLight();
              onOpenSearch();
            }}
            style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed]}
            accessibilityLabel="Поиск и быстрые команды"
          >
            <Ionicons name="search-outline" size={19} color={colors.textSecondary} />
          </Pressable>
        ) : null}

        {effectiveNav === "chats" && !isGuest ? (
          <Pressable
            testID="mobile-header-compose-btn"
            hitSlop={6}
            onPress={() => {
              hapticLight();
              onOpenCompose();
            }}
            style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed]}
            accessibilityLabel="Новый чат, группа или канал"
          >
            <Ionicons name="add" size={21} color={colors.textSecondary} />
          </Pressable>
        ) : null}

        {!isGuest ? (
          <Pressable
            testID="mobile-header-plushkin-btn"
            hitSlop={6}
            onPress={() => {
              hapticLight();
              onOpenPlushkin();
            }}
            style={({ pressed }) => [
              s.iconBtn,
              isPlushkinActive && effectiveNav === "chats" && s.iconBtnAccent,
              pressed && s.iconBtnPressed,
            ]}
            accessibilityLabel="Чат с Плюшкиным"
          >
            <Ionicons name="sparkles-outline" size={18} color={colors.primary} />
          </Pressable>
        ) : null}

        {onOpenDownloadApps ? (
          <Pressable
            testID="mobile-header-download-btn"
            hitSlop={6}
            onPress={() => {
              hapticLight();
              onOpenDownloadApps();
            }}
            style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed]}
            accessibilityLabel="Скачать приложение"
          >
            <Ionicons name="cloud-download-outline" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}

        {isAdmin ? (
          <Pressable
            testID="mobile-header-admin-btn"
            hitSlop={6}
            onPress={() => {
              hapticLight();
              onToggleAdmin();
            }}
            style={({ pressed }) => [
              s.iconBtn,
              effectiveNav === "admin" && s.iconBtnAccent,
              pressed && s.iconBtnPressed,
            ]}
            accessibilityLabel="Администрирование"
          >
            <Ionicons
              name="shield-checkmark-outline"
              size={18}
              color={effectiveNav === "admin" ? colors.primary : colors.textMuted}
            />
          </Pressable>
        ) : null}

        <Pressable
          testID="mobile-notifications-bell-btn"
          hitSlop={6}
          onPress={() => {
            hapticLight();
            onOpenNotifications();
          }}
          style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed]}
          accessibilityLabel="Центр уведомлений"
        >
          <Ionicons
            name={
              soundEnabled || unreadNotificationsCount > 0
                ? "notifications-outline"
                : "notifications-off-outline"
            }
            size={19}
            color={unreadNotificationsCount > 0 ? colors.text : colors.textMuted}
          />
          {unreadNotificationsCount > 0 ? (
            <View style={[s.badge, { backgroundColor: colors.primary }]}>
              <Text style={[s.badgeTxt, TABULAR_NUMS]}>
                {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
              </Text>
            </View>
          ) : null}
        </Pressable>

        <Pressable
          testID="mobile-header-profile-btn"
          hitSlop={6}
          onPress={() => {
            hapticLight();
            onOpenProfileMenu();
          }}
          style={({ pressed }) => [s.avatarBtn, pressed && { opacity: 0.8 }]}
          accessibilityLabel="Профиль и настройки"
        >
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={user.displayName}
            avatarUrl={user.avatarUrl}
            size={28}
            fontSize={11}
            ring
            ringColor={colors.surface}
            presenceStatus={socketConnected ? "online" : "offline"}
          />
          {updateAvailable ? (
            <View
              style={[
                s.updateDot,
                { backgroundColor: colors.primary, borderColor: colors.surface },
              ]}
            />
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  header: {
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    gap: 8,
  },
  left: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  title: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  reconnDot: { width: 7, height: 7, borderRadius: 4 },
  actions: { flexDirection: "row", alignItems: "center", gap: 2 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  iconBtnAccent: { backgroundColor: colors.primarySurface },
  iconBtnPressed: { backgroundColor: colors.tintStrong },
  badge: {
    position: "absolute",
    top: 2,
    right: 1,
    minWidth: 16,
    height: 15,
    borderRadius: RADII.full,
    borderWidth: 1.5,
    borderColor: colors.surface,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeTxt: { color: "#ffffff", fontSize: 9, fontWeight: "700" },
  avatarBtn: {
    width: 34,
    height: 34,
    borderRadius: RADII.full,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    marginLeft: 2,
  },
  updateDot: {
    position: "absolute",
    top: 1,
    right: 1,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
}));
