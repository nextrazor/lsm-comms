import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import {
  BadgePill,
  createThemedStyles,
  Divider,
  hapticLight,
  type IoniconName,
  ModalSheet,
} from "../../ui";

export function ComposeMenuSheet({
  visible,
  onClose,
  onOpenPlushkin,
  onNewDm,
  onNewGroup,
  onNewChannel,
  onDiscoverChannels,
  onExternalInvite,
}: {
  visible: boolean;
  onClose: () => void;
  onOpenPlushkin: () => void;
  onNewDm: () => void;
  onNewGroup: () => void;
  onNewChannel: () => void;
  onDiscoverChannels: () => void;
  onExternalInvite: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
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

  const item = (
    icon: IoniconName,
    label: string,
    subtitle: string,
    onPress: () => void,
    opts?: { accent?: boolean; testID?: string },
  ) => (
    <Pressable
      testID={opts?.testID}
      onPress={() => {
        hapticLight();
        runAfterClose(onPress);
      }}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.surfaceHover }]}
    >
      <View
        style={[
          s.iconBox,
          { backgroundColor: opts?.accent ? colors.primarySurface : colors.tintStrong },
        ]}
      >
        <Ionicons
          name={icon}
          size={18}
          color={opts?.accent ? colors.primary : colors.textSecondary}
        />
      </View>
      <View style={s.rowText}>
        <Text style={s.rowTitle}>{label}</Text>
        <Text style={s.rowSub}>{subtitle}</Text>
      </View>
      {opts?.accent ? <BadgePill label="AI" tone="primary" /> : null}
    </Pressable>
  );

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Создать чат"
      maxHeight="85%"
      scrollable
      testID="compose-menu-sheet"
    >
      <View style={s.list}>
        {item(
          "sparkles-outline",
          "Чат с Плюшкиным",
          "ИИ-ассистент, поиск по документам и сводки",
          onOpenPlushkin,
          { accent: true, testID: "compose-menu-plushkin" },
        )}
        <Divider style={{ marginVertical: 4 }} />
        {item("create-outline", "Личное сообщение", "Начать переписку с коллегой", onNewDm, {
          testID: "compose-menu-new-dm",
        })}
        {item("people-outline", "Новая группа", "Общий чат для команды или проекта", onNewGroup, {
          testID: "compose-menu-new-group",
        })}
        {item(
          "megaphone-outline",
          "Новый канал",
          "Публичный или закрытый канал с комментариями",
          onNewChannel,
          { testID: "compose-menu-new-channel" },
        )}
        {item(
          "compass-outline",
          "Каталог каналов",
          "Найти и вступить в открытые каналы",
          onDiscoverChannels,
          { testID: "compose-menu-discover-channels" },
        )}
        <Divider style={{ marginVertical: 4 }} />
        {item(
          "person-add-outline",
          "Пригласить внешнего",
          "Создать одноразовую ссылку-приглашение",
          onExternalInvite,
          { testID: "compose-menu-external-invite" },
        )}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  list: { gap: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: RADII.md,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1, gap: 1 },
  rowTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  rowSub: { color: colors.textMuted, fontSize: 12 },
}));
