import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { usePresence } from "../realtimeStores";
import { useAppTheme } from "../theme";
import type { PublicUser } from "../types";
import { createThemedStyles } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

export const UserPickRow = memo(function UserPickRow({
  item,
  serverUrl,
  picked,
  isGroup,
  creating,
  onPress,
}: {
  item: PublicUser;
  serverUrl: string;
  picked: boolean;
  isGroup: boolean;
  creating: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const p = usePresence(item.id);
  return (
    <Pressable
      style={({ pressed }) => [s.pickRow, pressed && { opacity: 0.72 }]}
      disabled={creating}
      onPress={onPress}
    >
      <View style={{ position: "relative" }}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={item.displayName}
          avatarUrl={item.avatarUrl}
          size={38}
          fontSize={13}
        />
        {p?.status === "online" || p?.status === "in_call" ? (
          <View
            style={[
              s.smDot,
              { backgroundColor: p.status === "in_call" ? colors.primary : colors.success },
            ]}
          />
        ) : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.pickTitle}>{item.displayName}</Text>
        <Text style={s.pickSub}>{item.email || "Сотрудник"}</Text>
      </View>
      {isGroup ? (
        <Ionicons
          name={picked ? "checkbox" : "square-outline"}
          size={20}
          color={picked ? colors.primary : colors.textDim}
        />
      ) : null}
    </Pressable>
  );
});

const useStyles = createThemedStyles((colors) => ({
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  smDot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  pickTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  pickSub: { color: colors.textMuted, fontSize: 12 },
}));
