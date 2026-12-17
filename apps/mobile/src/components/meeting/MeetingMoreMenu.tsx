import Ionicons from "@expo/vector-icons/Ionicons";
import { QUICK_CALL_REACTIONS } from "@lsm/shared/client";
import { Pressable, Text, View } from "react-native";
import { RADII, SPACING, useAppTheme } from "../../theme";
import { createThemedStyles, type IoniconName, ModalSheet, SwitchRow } from "../../ui";
import type { VideoViewMode } from "./VideoStage";

export function MeetingMoreMenu({
  visible,
  onClose,
  handRaised,
  onToggleHand,
  viewMode,
  onToggleViewMode,
  showBreakouts,
  onOpenBreakouts,
  whiteboardOpen = false,
  whiteboardCount = 0,
  onOpenWhiteboard,
  canRecord,
  recordingActive,
  onOpenRecording,
  canInvite,
  onOpenInvite,
  agentActive,
  onOpenPlushkin,
  onCopyInviteLink,
  onOpenMediaSettings,
  canManageRoom,
  lobbyEnabled,
  lobbyToggleBusy,
  onToggleLobby,
  onSendReaction,
  onOpenFullEmojiPicker,
}: {
  visible: boolean;
  onClose: () => void;
  handRaised: boolean;
  onToggleHand: () => void;
  viewMode: VideoViewMode;
  onToggleViewMode: () => void;
  showBreakouts: boolean;
  onOpenBreakouts: () => void;
  whiteboardOpen?: boolean;
  whiteboardCount?: number;
  onOpenWhiteboard?: () => void;
  canRecord: boolean;
  recordingActive: boolean;
  onOpenRecording: () => void;
  canInvite: boolean;
  onOpenInvite: () => void;
  agentActive: boolean;
  onOpenPlushkin: () => void;
  onCopyInviteLink: () => void;
  onOpenMediaSettings: () => void;
  canManageRoom: boolean;
  lobbyEnabled: boolean;
  lobbyToggleBusy: boolean;
  onToggleLobby: (enabled: boolean) => void;
  onSendReaction: (emoji: string) => void;
  onOpenFullEmojiPicker: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const actions: Array<{
    key: string;
    icon: IoniconName;
    label: string;
    active?: boolean;
    dotColor?: string;
    onPress: () => void;
  }> = [
    {
      key: "hand",
      icon: handRaised ? "hand-left" : "hand-left-outline",
      label: handRaised ? "Опустить руку" : "Поднять руку",
      active: handRaised,
      onPress: () => {
        onClose();
        onToggleHand();
      },
    },
    {
      key: "view",
      icon: viewMode === "grid" ? "grid-outline" : "person-outline",
      label: viewMode === "grid" ? "Докладчик" : "Сетка",
      onPress: () => {
        onClose();
        onToggleViewMode();
      },
    },
    ...(onOpenWhiteboard
      ? [
          {
            key: "whiteboard",
            icon: (whiteboardOpen ? "easel" : "easel-outline") as IoniconName,
            label: whiteboardOpen
              ? "Свернуть доску"
              : whiteboardCount > 0
                ? `Доска (${whiteboardCount})`
                : "Совместная доска",
            active: whiteboardOpen,
            onPress: () => {
              onClose();
              onOpenWhiteboard();
            },
          },
        ]
      : []),
    ...(showBreakouts
      ? [
          {
            key: "breakouts",
            icon: "albums-outline" as const,
            label: "Залы",
            onPress: () => {
              onClose();
              onOpenBreakouts();
            },
          },
        ]
      : []),
    ...(canRecord
      ? [
          {
            key: "rec",
            icon: recordingActive ? ("stop-circle" as const) : ("radio-button-on" as const),
            label: recordingActive ? "Стоп запись" : "Запись",
            active: recordingActive,
            dotColor: recordingActive ? colors.danger : undefined,
            onPress: () => {
              onClose();
              onOpenRecording();
            },
          },
        ]
      : []),
    ...(canInvite
      ? [
          {
            key: "invite",
            icon: "person-add-outline" as const,
            label: "Пригласить",
            onPress: () => {
              onClose();
              onOpenInvite();
            },
          },
        ]
      : []),
    {
      key: "plushkin",
      icon: "sparkles-outline",
      label: "Плюшкин",
      active: agentActive,
      dotColor: agentActive ? colors.success : undefined,
      onPress: () => {
        onClose();
        onOpenPlushkin();
      },
    },
    {
      key: "copy",
      icon: "link-outline",
      label: "Ссылка",
      onPress: () => {
        onClose();
        onCopyInviteLink();
      },
    },
    {
      key: "settings",
      icon: "settings-outline",
      label: "Настройки",
      onPress: () => {
        onClose();
        onOpenMediaSettings();
      },
    },
  ];

  return (
    <ModalSheet visible={visible} onClose={onClose} scrollable title="Действия во встрече">
      <View style={s.wrap}>
        <Text style={s.secTitle}>Быстрые реакции</Text>
        <View style={s.reactionsRow}>
          {QUICK_CALL_REACTIONS.map((emoji) => (
            <Pressable
              key={emoji}
              onPress={() => {
                onClose();
                onSendReaction(emoji);
              }}
              style={s.emojiBtn}
            >
              <Text style={s.emojiTxt}>{emoji}</Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => {
              onClose();
              onOpenFullEmojiPicker();
            }}
            style={s.emojiBtn}
            accessibilityLabel="Все эмодзи"
          >
            <Ionicons name="add" size={20} color={colors.text} />
          </Pressable>
        </View>

        <View style={s.grid}>
          {actions.map((item) => (
            <Pressable
              key={item.key}
              onPress={item.onPress}
              style={[s.tile, item.active && s.tileActive]}
            >
              <View style={s.iconWrap}>
                <Ionicons
                  name={item.icon}
                  size={22}
                  color={item.active ? colors.primaryText : colors.text}
                />
                {item.dotColor ? (
                  <View style={[s.dot, { backgroundColor: item.dotColor }]} />
                ) : null}
              </View>
              <Text
                style={[s.tileLabel, item.active && { color: colors.primaryText }]}
                numberOfLines={2}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {canManageRoom ? (
          <SwitchRow
            label="Зал ожидания (лобби)"
            subtitle="Требовать одобрение ведущего для гостей"
            icon="shield-checkmark-outline"
            value={lobbyEnabled}
            disabled={lobbyToggleBusy}
            onValueChange={onToggleLobby}
          />
        ) : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.md },
  secTitle: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
  reactionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  emojiBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  emojiTxt: { fontSize: 20 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: {
    width: "22.5%",
    minWidth: 74,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    gap: 6,
  },
  tileActive: { backgroundColor: colors.accentSoft, borderColor: colors.infoBorder },
  iconWrap: { position: "relative" },
  dot: { position: "absolute", top: -2, right: -4, width: 8, height: 8, borderRadius: 4 },
  tileLabel: { color: colors.text, fontSize: 11, fontWeight: "600", textAlign: "center" },
}));
