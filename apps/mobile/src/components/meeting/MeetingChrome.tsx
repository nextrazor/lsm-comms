import Ionicons from "@expo/vector-icons/Ionicons";
import { ConnectionState } from "livekit-client";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  type AudioOutputDeviceInfo,
  formatAudioRouteIcon,
  formatAudioRouteLongLabel,
} from "../../audioRouting";
import { RADII, TABULAR_NUMS, useAppTheme } from "../../theme";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  createThemedStyles,
  type IoniconName,
} from "../../ui";
import { CallDurationText } from "../MeetingSubModals";

export function MeetingChrome({
  title,
  subtitle,
  startedAt,
  connectionState,
  duplicateIdentity,
  errorBanner,
  recordingActive,
  participantCount,
  lobbyWaitingCount,
  chatUnreadCount,
  whiteboardOpen = false,
  whiteboardCount = 0,
  onOpenWhiteboard,
  micEnabled,
  micBusy = false,
  camEnabled,
  activeAudioRoute,
  audioDevices,
  bluetoothPermissionMissing = false,
  speakerRouteLabel,
  speakerRouteIcon = "volume-high-outline",
  hasAttentionDot,
  onMinimize,
  onOpenParticipants,
  onOpenChat,
  onToggleMic,
  onToggleCam,
  onRefreshAudioOutputs,
  onSelectAudioOutput,
  onRequestBluetoothPermission,
  onHangup,
  onOpenMore,
  onTakeOverDuplicate,
  onManualRetry,
}: {
  title: string;
  subtitle?: string | null;
  startedAt: number;
  connectionState: ConnectionState;
  duplicateIdentity: boolean;
  errorBanner: string | null;
  recordingActive: boolean;
  participantCount: number;
  lobbyWaitingCount: number;
  chatUnreadCount: number;
  whiteboardOpen?: boolean;
  whiteboardCount?: number;
  onOpenWhiteboard?: () => void;
  micEnabled: boolean;
  micBusy?: boolean;
  camEnabled: boolean;
  activeAudioRoute?: string;
  audioDevices: readonly AudioOutputDeviceInfo[];
  bluetoothPermissionMissing?: boolean;
  speakerRouteLabel: string;
  speakerRouteIcon?: IoniconName;
  hasAttentionDot: boolean;
  onMinimize: () => void;
  onOpenParticipants: () => void;
  onOpenChat: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onRefreshAudioOutputs: () => Promise<void>;
  onSelectAudioOutput: (deviceId: string) => Promise<void>;
  onRequestBluetoothPermission?: () => Promise<void>;
  onHangup: () => void;
  onOpenMore: () => void;
  onTakeOverDuplicate: () => void;
  onManualRetry: () => void;
}) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const s = useStyles();
  const [routeSheetOpen, setRouteSheetOpen] = useState(false);

  const connColor =
    connectionState === ConnectionState.Connected
      ? colors.success
      : connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.Connecting
        ? colors.warning
        : colors.danger;

  const openAudioSheet = () => {
    setRouteSheetOpen(true);
    void onRefreshAudioOutputs();
  };

  const sheetItems: ActionSheetItem[] = audioDevices.map((dev) => {
    const isActive = dev.isActive || activeAudioRoute?.toLowerCase() === dev.id.toLowerCase();
    return {
      key: dev.id,
      testID: `audio-route-option-${dev.kind}`,
      label: dev.label || formatAudioRouteLongLabel(dev.kind),
      subtitle: isActive ? "Активно" : undefined,
      icon: formatAudioRouteIcon(dev.kind),
      tone: isActive ? "primary" : "default",
      onPress: () => {
        void onSelectAudioOutput(dev.id);
      },
    };
  });

  if (bluetoothPermissionMissing && onRequestBluetoothPermission) {
    sheetItems.push({
      key: "bt-permission-request",
      testID: "audio-route-bt-permission",
      label: "Разрешить Bluetooth-гарнитуры",
      subtitle: "Нужно разрешение «Устройства поблизости»",
      icon: "bluetooth",
      tone: "accent",
      onPress: () => {
        void onRequestBluetoothPermission();
      },
    });
  }

  return (
    <>
      <View style={[s.topBar, { paddingTop: Math.max(8, insets.top + 4) }]}>
        <Pressable onPress={onMinimize} style={s.topIconBtn} accessibilityLabel="Свернуть звонок">
          <Ionicons name="chevron-down" size={22} color={colors.text} />
        </Pressable>

        <View style={s.titleCol}>
          <View style={s.titleRow}>
            <View style={[s.connDot, { backgroundColor: connColor }]} />
            <Text style={s.titleTxt} numberOfLines={1}>
              {title}
            </Text>
            {recordingActive ? (
              <View style={s.recPill}>
                <Text style={s.recTxt}>REC</Text>
              </View>
            ) : null}
          </View>
          <View style={s.subRow}>
            <CallDurationText startedAt={startedAt} style={[s.subTxt, TABULAR_NUMS]} />
            {subtitle ? (
              <Text style={s.subTxt} numberOfLines={1}>
                · {subtitle}
              </Text>
            ) : null}
          </View>
        </View>

        <Pressable onPress={onOpenParticipants} style={s.topPillBtn} accessibilityLabel="Участники">
          <Ionicons name="people-outline" size={18} color={colors.text} />
          <Text style={s.pillCount}>{participantCount}</Text>
          {lobbyWaitingCount > 0 ? <View style={s.amberDot} /> : null}
        </Pressable>

        {onOpenWhiteboard ? (
          <Pressable
            testID="mobile-meeting-whiteboard-btn"
            onPress={onOpenWhiteboard}
            style={[s.topPillBtn, whiteboardOpen && { backgroundColor: colors.primarySurface }]}
            accessibilityLabel="Совместная доска"
          >
            <Ionicons
              name={whiteboardOpen ? "easel" : "easel-outline"}
              size={18}
              color={whiteboardOpen ? colors.primary : colors.text}
            />
            {whiteboardCount > 0 ? <Text style={s.pillCount}>{whiteboardCount}</Text> : null}
          </Pressable>
        ) : null}

        <Pressable onPress={onOpenChat} style={s.topPillBtn} accessibilityLabel="Чат встречи">
          <Ionicons name="chatbubble-outline" size={18} color={colors.text} />
          {chatUnreadCount > 0 ? (
            <View style={s.unreadBadge}>
              <Text style={s.unreadTxt}>{chatUnreadCount > 99 ? "99+" : chatUnreadCount}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {duplicateIdentity ? (
        <View style={s.dupBanner}>
          <Ionicons name="phone-portrait-outline" size={18} color={colors.warningText} />
          <Text style={s.dupText}>Звонок открыт на другом устройстве</Text>
          <Btn
            size="xs"
            variant="primary"
            label="Вернуть звонок сюда"
            onPress={onTakeOverDuplicate}
          />
        </View>
      ) : errorBanner ? (
        <View style={s.errBanner}>
          <Ionicons name="cloud-offline-outline" size={16} color={colors.dangerText} />
          <Text style={s.errText} numberOfLines={2}>
            {errorBanner}
          </Text>
          <Btn size="xs" variant="secondary" label="Повтор" onPress={onManualRetry} />
        </View>
      ) : null}

      <View style={[s.bottomBar, { paddingBottom: Math.max(12, insets.bottom + 8) }]}>
        <Pressable
          testID="meeting-toggle-mic-btn"
          disabled={micBusy}
          onPress={onToggleMic}
          style={[s.dockBtn, !micEnabled && s.dockBtnMuted, micBusy && s.dockBtnBusy]}
          accessibilityLabel={micEnabled ? "Выключить микрофон" : "Включить микрофон"}
        >
          {micBusy ? (
            <ActivityIndicator size="small" color={micEnabled ? colors.text : "#ffffff"} />
          ) : (
            <Ionicons
              name={micEnabled ? "mic" : "mic-off"}
              size={22}
              color={micEnabled ? colors.text : "#ffffff"}
            />
          )}
          <Text style={[s.dockLabel, !micEnabled && s.dockLabelLight]} numberOfLines={1}>
            {micEnabled ? "Микр." : "Выкл"}
          </Text>
        </Pressable>

        <Pressable
          testID="meeting-toggle-cam-btn"
          onPress={onToggleCam}
          style={[s.dockBtn, !camEnabled && s.dockBtnOff]}
          accessibilityLabel={camEnabled ? "Выключить камеру" : "Включить камеру"}
        >
          <Ionicons
            name={camEnabled ? "videocam" : "videocam-off"}
            size={22}
            color={camEnabled ? colors.text : colors.textSecondary}
          />
          <Text style={s.dockLabel} numberOfLines={1}>
            Камера
          </Text>
        </Pressable>

        <Pressable
          testID="meeting-audio-route-btn"
          onPress={openAudioSheet}
          style={s.dockBtn}
          accessibilityLabel="Выбор аудиовыхода"
        >
          <Ionicons name={speakerRouteIcon} size={22} color={colors.text} />
          <Text style={s.dockLabel} numberOfLines={1}>
            {speakerRouteLabel}
          </Text>
        </Pressable>

        <Pressable
          testID="meeting-hangup-btn"
          onPress={onHangup}
          style={[s.dockBtn, s.dockBtnHangup]}
          accessibilityLabel="Покинуть звонок"
        >
          <Ionicons
            name="call"
            size={22}
            color="#ffffff"
            style={{ transform: [{ rotate: "135deg" }] }}
          />
          <Text style={s.dockLabelLight} numberOfLines={1}>
            Выйти
          </Text>
        </Pressable>

        <Pressable onPress={onOpenMore} style={s.dockBtn} accessibilityLabel="Ещё">
          <View>
            <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
            {hasAttentionDot ? <View style={s.moreDot} /> : null}
          </View>
          <Text style={s.dockLabel} numberOfLines={1}>
            Ещё
          </Text>
        </Pressable>
      </View>

      <ActionSheet
        testID="audio-route-sheet"
        visible={routeSheetOpen}
        onClose={() => setRouteSheetOpen(false)}
        asModal
        title="Выбор вывода звука"
        items={sheetItems}
      />
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  topIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  titleCol: { flex: 1, minWidth: 0, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  connDot: { width: 8, height: 8, borderRadius: 4 },
  titleTxt: { color: colors.text, fontSize: 15, fontWeight: "700", flexShrink: 1 },
  recPill: {
    backgroundColor: colors.danger,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  recTxt: { color: "#ffffff", fontSize: 10, fontWeight: "800" },
  subRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  subTxt: { color: colors.textSecondary, fontSize: 11 },
  topPillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceHover,
    position: "relative",
  },
  pillCount: { color: colors.text, fontSize: 12, fontWeight: "700" },
  amberDot: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.warning,
  },
  unreadBadge: {
    backgroundColor: colors.danger,
    borderRadius: 9,
    minWidth: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  unreadTxt: { color: "#ffffff", fontSize: 10, fontWeight: "800" },
  dupBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  dupText: { flex: 1, color: colors.warningText, fontSize: 12, fontWeight: "700" },
  errBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errText: { flex: 1, color: colors.dangerText, fontSize: 12 },
  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    paddingTop: 10,
    paddingHorizontal: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    zIndex: 25,
    elevation: 25,
  },
  dockBtn: {
    minWidth: 56,
    height: 52,
    borderRadius: 16,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    gap: 2,
  },
  dockBtnMuted: { backgroundColor: colors.danger },
  dockBtnBusy: { opacity: 0.72 },
  dockBtnOff: { opacity: 0.72 },
  dockBtnHangup: { backgroundColor: colors.danger },
  dockLabel: { color: colors.text, fontSize: 10, fontWeight: "600" },
  dockLabelLight: { color: "#ffffff", fontSize: 10, fontWeight: "700" },
  moreDot: {
    position: "absolute",
    top: -2,
    right: -4,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
}));
