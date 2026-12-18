import Ionicons from "@expo/vector-icons/Ionicons";
import { formatRelativeTimeRu } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { getSoundEnabled, saveSoundEnabled, subscribeSoundEnabled } from "../storage";
import { RADII, TABULAR_NUMS, useAppTheme } from "../theme";
import type { UserNotificationItem, UserNotificationType } from "../types";
import {
  createThemedStyles,
  EmptyState,
  hapticLight,
  type IoniconName,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SwitchRow,
} from "../ui";

export interface NotificationsModalProps {
  visible: boolean;
  onClose: () => void;
  notifications: UserNotificationItem[];
  unreadCount: number;
  busy: boolean;
  loading?: boolean;
  soundEnabled?: boolean;
  onToggleSound?: (enabled: boolean) => void;
  onMarkRead?: (ids: string[]) => void;
  onMarkAllRead: () => void;
  onAction: (item: UserNotificationItem) => void;
  onJoinMeeting?: (meetingId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  onCallBack?: (opts: { conversationId?: string; callerId?: string }) => void;
  onOpenMeeting?: (meetingId: string, slug?: string | null) => void;
  onOpenCalendar?: () => void;
  onOpenNotificationSettings?: () => void;
  onOpenPushSettings?: () => void;
}

const NOTIF_ICON: Record<UserNotificationType | string, IoniconName> = {
  missed_call: "call-outline",
  meeting_invited: "videocam-outline",
  meeting_rescheduled: "time-outline",
  meeting_reminder: "alarm-outline",
  meeting_deleted: "calendar-outline",
  added_to_conversation: "chatbubbles-outline",
  lobby_request: "person-add-outline",
};

interface ActionMeta {
  label: string;
  icon: IoniconName;
  tone: "success" | "accent" | "warning";
  run: () => void;
}

export function NotificationsModal({
  visible,
  onClose,
  notifications,
  unreadCount,
  busy,
  loading = false,
  soundEnabled,
  onToggleSound,
  onMarkRead,
  onMarkAllRead,
  onAction,
  onJoinMeeting,
  onOpenConversation,
  onCallBack,
  onOpenMeeting,
  onOpenCalendar,
  onOpenNotificationSettings,
  onOpenPushSettings,
}: NotificationsModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { height: winHeight } = useWindowDimensions();

  const [storedSound, setStoredSound] = useState(true);
  useEffect(() => {
    let active = true;
    void getSoundEnabled().then((val) => {
      if (active) setStoredSound(val);
    });
    const unsub = subscribeSoundEnabled((val) => {
      if (active) setStoredSound(val);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const effectiveSound = soundEnabled ?? storedSound;
  const openSettings = onOpenNotificationSettings ?? onOpenPushSettings;

  const handleToggleSound = (next: boolean) => {
    hapticLight();
    setStoredSound(next);
    void saveSoundEnabled(next);
    onToggleSound?.(next);
  };

  const getIconPalette = (type: UserNotificationType) => {
    if (type === "missed_call") return { fg: colors.dangerText, bg: colors.dangerSurface };
    if (type === "added_to_conversation")
      return { fg: colors.successText, bg: colors.successSurface };
    if (
      type === "meeting_deleted" ||
      type === "lobby_request" ||
      type === "meeting_reminder" ||
      type === "meeting_rescheduled"
    ) {
      return { fg: colors.warningText, bg: colors.warningSurface };
    }
    return { fg: colors.primaryText, bg: colors.accentSoft };
  };

  const getPillColors = (tone: ActionMeta["tone"]) =>
    tone === "success"
      ? { bg: colors.successSurface, bd: colors.successBorder, fg: colors.successText }
      : tone === "warning"
        ? { bg: colors.warningSurface, bd: colors.warningBorder, fg: colors.warningText }
        : { bg: colors.accentSoft, bd: colors.infoBorder, fg: colors.primaryText };

  const getActionMeta = (item: UserNotificationItem, isUnread: boolean): ActionMeta | null => {
    const p = item.payload ?? {};
    const meetingId = typeof p.meetingId === "string" ? p.meetingId : null;
    const slug = typeof p.slug === "string" ? p.slug : null;
    const convId = typeof p.conversationId === "string" ? p.conversationId : null;
    const callerId = typeof p.callerId === "string" ? p.callerId : null;
    const runWithRead = (fn: () => void) => () => {
      hapticLight();
      if (isUnread) onMarkRead?.([item.id]);
      fn();
    };

    if (item.type === "missed_call" && (convId || callerId)) {
      return {
        label: "Перезвонить",
        icon: "call-outline",
        tone: "success",
        run: runWithRead(() => {
          if (onCallBack) {
            onClose();
            onCallBack({ conversationId: convId ?? undefined, callerId: callerId ?? undefined });
          } else onAction(item);
        }),
      };
    }
    const isMeetingNotif = item.type === "meeting_invited" || item.type === "meeting_reminder";
    const isMeetingRescheduled = item.type === "meeting_rescheduled";
    const isExchangeMeeting =
      p.source === "exchange" ||
      typeof p.externalEventId === "string" ||
      typeof p.ewsItemId === "string";
    if (isMeetingRescheduled && (meetingId || slug || isExchangeMeeting)) {
      return {
        label: "В календарь",
        icon: "calendar-outline",
        tone: "warning",
        run: runWithRead(() => {
          if (onOpenCalendar) {
            onClose();
            onOpenCalendar();
          } else onAction(item);
        }),
      };
    }
    if (isMeetingNotif && (meetingId || slug)) {
      return {
        label: "Присоединиться",
        icon: "videocam-outline",
        tone: item.type === "meeting_reminder" ? "warning" : "accent",
        run: runWithRead(() => {
          if (onJoinMeeting && meetingId) {
            onClose();
            onJoinMeeting(meetingId);
          } else onAction(item);
        }),
      };
    }
    if (isMeetingNotif && isExchangeMeeting) {
      return {
        label: "В календарь",
        icon: "calendar-outline",
        tone: item.type === "meeting_reminder" ? "warning" : "accent",
        run: runWithRead(() => {
          if (onOpenCalendar) {
            onClose();
            onOpenCalendar();
          } else onAction(item);
        }),
      };
    }
    if (item.type === "added_to_conversation" && convId) {
      return {
        label: "Открыть",
        icon: "chatbubbles-outline",
        tone: "success",
        run: runWithRead(() => {
          if (onOpenConversation) {
            onClose();
            onOpenConversation(convId);
          } else onAction(item);
        }),
      };
    }
    if (item.type === "lobby_request" && (meetingId || slug)) {
      return {
        label: "Открыть встречу",
        icon: "person-add-outline",
        tone: "warning",
        run: runWithRead(() => {
          if (onOpenMeeting && meetingId) {
            onClose();
            onOpenMeeting(meetingId, slug);
          } else if (onJoinMeeting && meetingId) {
            onClose();
            onJoinMeeting(meetingId);
          } else onAction(item);
        }),
      };
    }
    return null;
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Уведомления"
      keyboardAvoiding={false}
      maxHeight="86%"
      testID="notifications-modal"
      contentStyle={{ paddingHorizontal: 0, paddingVertical: 0 }}
      headerLeft={<Ionicons name="notifications-outline" size={19} color={colors.accent} />}
      headerRight={
        <View style={s.hdrRight}>
          {unreadCount > 0 ? (
            <View style={s.pill}>
              <Text style={[s.pillTxt, TABULAR_NUMS]}>
                {unreadCount > 99 ? "99+" : unreadCount}
              </Text>
            </View>
          ) : null}
          {unreadCount > 0 ? (
            <Pressable
              testID="mobile-notifications-read-all-btn"
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [
                s.readAllBtn,
                busy && { opacity: 0.5 },
                pressed && { opacity: 0.72 },
              ]}
              onPress={() => {
                hapticLight();
                onMarkAllRead();
              }}
            >
              <Ionicons name="checkmark-done-outline" size={15} color={colors.accent} />
              <Text style={s.readAllTxt}>Прочитать все</Text>
            </Pressable>
          ) : null}
        </View>
      }
      footer={
        <View style={s.footerBox}>
          <SwitchRow
            testID="mobile-notifications-sound-switch"
            icon={effectiveSound ? "notifications-outline" : "notifications-off-outline"}
            label="Звук уведомлений"
            value={effectiveSound}
            onValueChange={handleToggleSound}
            style={{ paddingVertical: 2 }}
          />
          <Pressable
            testID="mobile-notifications-settings-btn"
            onPress={() => {
              hapticLight();
              onClose();
              openSettings?.();
            }}
            style={({ pressed }) => [
              s.settingsRow,
              pressed && { backgroundColor: colors.surfaceHover },
            ]}
          >
            <Ionicons name="settings-outline" size={17} color={colors.textMuted} />
            <Text style={s.settingsLabel}>Настройки уведомлений</Text>
            <Ionicons name="chevron-forward" size={15} color={colors.textDim} />
          </Pressable>
        </View>
      }
    >
      {loading && notifications.length === 0 ? (
        <View style={s.loadingBox}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={s.loadingTxt}>Загрузка уведомлений...</Text>
        </View>
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={notifications}
          keyExtractor={(item) => item.id}
          style={{ maxHeight: Math.max(260, Math.round(winHeight * 0.52)) }}
          contentContainerStyle={s.listContent}
          ListEmptyComponent={
            <EmptyState
              compact
              icon="notifications-off-outline"
              title="Уведомлений пока нет"
              description="Здесь появятся пропущенные звонки, приглашения во встречи и новые события."
            />
          }
          renderItem={({ item }) => {
            const isUnread = !item.readAt;
            const iconPal = getIconPalette(item.type);
            const action = getActionMeta(item, isUnread);
            const pillColors = action ? getPillColors(action.tone) : null;
            const timeLabel = formatRelativeTimeRu(item.createdAt);

            const rowHeader = (
              <View style={s.rowTop}>
                <View style={[s.iconCircle, { backgroundColor: iconPal.bg }]}>
                  <Ionicons
                    name={NOTIF_ICON[item.type] ?? "notifications-outline"}
                    size={17}
                    color={iconPal.fg}
                  />
                </View>
                <View style={s.itemMain}>
                  <View style={s.titleRow}>
                    <Text style={s.itemTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <View style={s.timeWrap}>
                      {timeLabel ? (
                        <Text style={[s.itemTime, TABULAR_NUMS]}>{timeLabel}</Text>
                      ) : null}
                      {isUnread ? (
                        <View
                          testID={`notification-unread-dot-${item.id}`}
                          style={[s.unreadDot, { backgroundColor: colors.primary }]}
                        />
                      ) : null}
                    </View>
                  </View>
                  {item.body ? (
                    <Text style={s.itemBody} numberOfLines={3}>
                      {item.body}
                    </Text>
                  ) : null}
                </View>
              </View>
            );

            return (
              <View
                testID={`notification-item-${item.id}`}
                style={[s.item, isUnread && s.itemUnread]}
              >
                {isUnread ? (
                  <Pressable
                    testID={`notification-mark-read-${item.id}`}
                    onPress={() => {
                      hapticLight();
                      onMarkRead?.([item.id]);
                    }}
                    style={({ pressed }) => [pressed && { opacity: 0.78 }]}
                  >
                    {rowHeader}
                  </Pressable>
                ) : (
                  rowHeader
                )}
                {action && pillColors ? (
                  <View style={s.actionWrap}>
                    <Pressable
                      testID={`notification-action-${item.id}`}
                      onPress={action.run}
                      style={({ pressed }) => [
                        s.actPill,
                        { backgroundColor: pillColors.bg, borderColor: pillColors.bd },
                        pressed && { opacity: 0.75 },
                      ]}
                    >
                      <Ionicons name={action.icon} size={13} color={pillColors.fg} />
                      <Text style={[s.actTxt, { color: pillColors.fg }]}>{action.label}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  hdrRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  pill: {
    backgroundColor: colors.accentSoft,
    borderRadius: RADII.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillTxt: { color: colors.primaryText, fontSize: 11, fontWeight: "700" },
  readAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.accentSoft,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  readAllTxt: { color: colors.accent, fontSize: 11.5, fontWeight: "700" },
  loadingBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 36,
  },
  loadingTxt: { color: colors.textMuted, fontSize: 13 },
  listContent: { padding: 12, gap: 8, flexGrow: 1 },
  item: {
    backgroundColor: colors.bg,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 11,
    gap: 8,
  },
  itemUnread: { borderColor: colors.infoBorder, backgroundColor: colors.accentSoft },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  itemMain: { flex: 1, minWidth: 0, gap: 3 },
  titleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  itemTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700", flex: 1 },
  timeWrap: { flexDirection: "row", alignItems: "center", gap: 5, paddingTop: 2 },
  itemTime: { color: colors.textDim, fontSize: 11 },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  itemBody: { color: colors.textSecondary, fontSize: 12, lineHeight: 16.5 },
  actionWrap: { paddingLeft: 44, flexDirection: "row" },
  actPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: RADII.sm,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  actTxt: { fontSize: 12, fontWeight: "600" },
  footerBox: { gap: 4 },
  settingsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: RADII.sm,
  },
  settingsLabel: { flex: 1, color: colors.textSecondary, fontSize: 13.5, fontWeight: "500" },
}));
