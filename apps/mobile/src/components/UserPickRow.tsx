import { Ionicons } from "@expo/vector-icons";
import type { PublicUser } from "@lsm/shared/client";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

export interface UserPickRowProps {
  serverUrl: string;
  user: PublicUser;
  selected?: boolean;
  onPress: () => void;
  showCheckbox?: boolean;
}

export const UserPickRow = memo(function UserPickRow({
  serverUrl,
  user,
  selected = false,
  onPress,
  showCheckbox = false,
}: UserPickRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isGuest = user.role === "guest";
  const isBot = user.role === "ai_agent";

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[s.row, selected && s.rowSelected]}
    >
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={user.displayName}
        avatarUrl={user.avatarUrl}
        isAi={isBot}
        size={38}
      />

      <View style={s.info}>
        <View style={s.nameRow}>
          <Text style={s.name} numberOfLines={1}>
            {user.displayName}
          </Text>
          {user.statusEmoji ? <Text style={s.emoji}>{user.statusEmoji}</Text> : null}
          {isGuest ? (
            <View style={s.guestPill}>
              <Text style={s.guestPillText}>Внешний</Text>
            </View>
          ) : null}
          {isBot ? (
            <View style={s.aiPill}>
              <Text style={s.aiPillText}>AI</Text>
            </View>
          ) : null}
        </View>
        <Text style={s.sub} numberOfLines={1}>
          {user.statusText || user.email || ""}
        </Text>
      </View>

      {showCheckbox ? (
        <Ionicons
          name={selected ? "checkbox" : "square-outline"}
          size={21}
          color={selected ? colors.primary : colors.textMuted}
        />
      ) : (
        <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
      )}
    </Pressable>
  );
});

const useStyles = createThemedStyles((c) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
  },
  rowSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  info: {
    flex: 1,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    color: c.text,
    flexShrink: 1,
  },
  emoji: {
    fontSize: 14,
  },
  guestPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: c.warnSurface,
  },
  guestPillText: {
    fontSize: 10,
    fontWeight: "700",
    color: c.warnText,
  },
  aiPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: c.accentSoft,
  },
  aiPillText: {
    fontSize: 10,
    fontWeight: "700",
    color: c.accent,
  },
  sub: {
    fontSize: 12,
    color: c.textSecondary,
    marginTop: 2,
  },
}));
