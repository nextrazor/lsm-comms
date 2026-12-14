import Ionicons from "@expo/vector-icons/Ionicons";
import { useContext } from "react";
import { Pressable, Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { RADII, TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles, hapticSelection, type IoniconName } from "../../ui";

export type MobileNavSection = "chats" | "contacts" | "meetings" | "calendar" | "mail";

interface NavItemDef {
  id: MobileNavSection;
  label: string;
  icon: IoniconName;
  activeIcon: IoniconName;
  employeeOnly?: boolean;
}

const NAV_ITEMS: readonly NavItemDef[] = [
  { id: "chats", label: "Чаты", icon: "chatbubbles-outline", activeIcon: "chatbubbles" },
  {
    id: "contacts",
    label: "Контакты",
    icon: "people-outline",
    activeIcon: "people",
    employeeOnly: true,
  },
  {
    id: "meetings",
    label: "Встречи",
    icon: "videocam-outline",
    activeIcon: "videocam",
    employeeOnly: true,
  },
  {
    id: "calendar",
    label: "Календарь",
    icon: "calendar-outline",
    activeIcon: "calendar",
    employeeOnly: true,
  },
  { id: "mail", label: "Почта", icon: "mail-outline", activeIcon: "mail", employeeOnly: true },
];

export function MobileBottomNav({
  effectiveNav,
  isExternalUser,
  totalUnreadMessages,
  unreadInboxCount,
  bottomInset,
  onSelectNav,
}: {
  effectiveNav: MobileNavSection | "admin";
  isExternalUser: boolean;
  totalUnreadMessages: number;
  unreadInboxCount: number;
  bottomInset?: number;
  onSelectNav: (nav: MobileNavSection) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useContext(SafeAreaInsetsContext);
  const padBottom = Math.max(5, bottomInset ?? insets?.bottom ?? 0);
  const items = NAV_ITEMS.filter((it) => !it.employeeOnly || !isExternalUser);

  return (
    <View style={[s.bar, { paddingBottom: padBottom }]} testID="mobile-bottom-nav">
      {items.map((it) => {
        const active = effectiveNav === it.id;
        const badge =
          it.id === "chats" ? totalUnreadMessages : it.id === "mail" ? unreadInboxCount : 0;
        return (
          <Pressable
            key={it.id}
            testID={`mobile-tab-${it.id}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={badge > 0 ? `${it.label}, непрочитанных: ${badge}` : it.label}
            onPress={() => {
              hapticSelection();
              onSelectNav(it.id);
            }}
            style={({ pressed }) => [s.item, pressed && { opacity: 0.78 }]}
          >
            <View style={[s.pill, active && { backgroundColor: colors.primarySurface }]}>
              <Ionicons
                name={active ? it.activeIcon : it.icon}
                size={19}
                color={active ? colors.primary : colors.textDim}
              />
              {badge > 0 ? (
                <View
                  testID={`mobile-tab-badge-${it.id}`}
                  style={[s.badge, { backgroundColor: colors.primary }]}
                >
                  <Text style={[s.badgeTxt, TABULAR_NUMS]}>{badge > 99 ? "99+" : badge}</Text>
                </View>
              ) : null}
            </View>
            <Text
              style={[s.label, active && { color: colors.primary, fontWeight: "600" }]}
              numberOfLines={1}
            >
              {it.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    paddingHorizontal: 4,
    paddingTop: 5,
  },
  item: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    minHeight: 46,
  },
  pill: {
    position: "relative",
    borderRadius: RADII.md,
    paddingHorizontal: 13,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: -1,
    right: 2,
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
  label: { color: colors.textDim, fontSize: 10, fontWeight: "500" },
}));
