import Ionicons from "@expo/vector-icons/Ionicons";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatShortDateTime, useAppTheme } from "../theme";
import type { UserNotificationItem, UserNotificationType } from "../types";
import {
  createThemedStyles,
  EmptyState,
  type IoniconName,
  ModalSheet,
  PERF_FLATLIST_PROPS,
} from "../ui";

const NOTIF_ICON: Record<UserNotificationType | string, IoniconName> = {
  missed_call: "call-outline",
  meeting_invited: "videocam-outline",
  meeting_deleted: "calendar-outline",
  added_to_conversation: "chatbubbles-outline",
  lobby_request: "person-add-outline",
};

const ACTION_LABEL: Partial<Record<UserNotificationType, string>> = {
  missed_call: "Перезвонить",
  meeting_invited: "Войти",
  added_to_conversation: "Открыть",
};

export function NotificationsModal({
  visible,
  onClose,
  notifications,
  unreadCount,
  busy,
  onMarkAllRead,
  onAction,
}: {
  visible: boolean;
  onClose: () => void;
  notifications: UserNotificationItem[];
  unreadCount: number;
  busy: boolean;
  onMarkAllRead: () => void;
  onAction: (item: UserNotificationItem) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Уведомления"
      keyboardAvoiding={false}
      maxHeight="82%"
      contentStyle={{ paddingHorizontal: 0, paddingVertical: 0 }}
      headerLeft={<Ionicons name="notifications-outline" size={19} color={colors.primary} />}
      headerRight={
        <View style={s.hdrRight}>
          {unreadCount > 0 && (
            <View style={s.pill}>
              <Text style={s.pillTxt}>{unreadCount}</Text>
            </View>
          )}
          {unreadCount > 0 && (
            <Pressable
              testID="mobile-notifications-read-all-btn"
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [s.readAllBtn, pressed && { opacity: 0.72 }]}
              onPress={onMarkAllRead}
            >
              <Ionicons name="checkmark-done-outline" size={15} color={colors.primary} />
              <Text style={s.readAllTxt}>Прочитать все</Text>
            </Pressable>
          )}
        </View>
      }
    >
      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={notifications}
        keyExtractor={(item) => item.id}
        style={{ maxHeight: 480 }}
        contentContainerStyle={{
          padding: 12,
          paddingBottom: Math.max(insets.bottom, 12) + 8,
          gap: 8,
          flexGrow: 1,
        }}
        ListEmptyComponent={
          <EmptyState icon="notifications-off-outline" title="Уведомлений пока нет" />
        }
        renderItem={({ item }) => {
          const isUnread = !item.readAt;
          const actionLabel = ACTION_LABEL[item.type] ?? null;
          const iconColor =
            item.type === "missed_call"
              ? colors.danger
              : item.type === "meeting_invited"
                ? colors.success
                : item.type === "meeting_deleted" || item.type === "lobby_request"
                  ? colors.warning
                  : colors.primary;
          return (
            <Pressable
              onPress={() => onAction(item)}
              style={({ pressed }) => [
                s.item,
                isUnread && s.itemUnread,
                pressed && { opacity: 0.78 },
              ]}
            >
              <View style={[s.iconCircle, { backgroundColor: `${iconColor}20` }]}>
                <Ionicons
                  name={NOTIF_ICON[item.type] ?? "notifications-outline"}
                  size={18}
                  color={iconColor}
                />
              </View>
              <View style={s.itemMain}>
                <View style={s.titleRow}>
                  <Text style={s.itemTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  {isUnread && <View style={s.unreadDot} />}
                </View>
                {Boolean(item.body) && (
                  <Text style={s.itemBody} numberOfLines={2}>
                    {item.body}
                  </Text>
                )}
                <Text style={s.itemTime}>{formatShortDateTime(item.createdAt)}</Text>
              </View>
              {actionLabel && (
                <Pressable
                  hitSlop={6}
                  style={({ pressed }) => [s.actBtn, pressed && { opacity: 0.72 }]}
                  onPress={() => onAction(item)}
                >
                  <Text style={s.actTxt}>{actionLabel}</Text>
                </Pressable>
              )}
            </Pressable>
          );
        }}
      />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  hdrRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  pill: {
    backgroundColor: colors.primarySurface,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillTxt: { color: colors.primary, fontSize: 11, fontWeight: "700" },
  readAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.primarySurface,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  readAllTxt: { color: colors.primary, fontSize: 11.5, fontWeight: "700" },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 11,
  },
  itemUnread: { borderColor: colors.infoBorder, backgroundColor: colors.primarySurface },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  itemMain: { flex: 1, minWidth: 0, gap: 3 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  itemTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700", flexShrink: 1 },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primary },
  itemBody: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
  itemTime: { color: colors.textDim, fontSize: 10.5 },
  actBtn: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  actTxt: { color: "#fff", fontSize: 11.5, fontWeight: "700" },
}));
