import type { FlattenedBotCommandItem } from "@lsm/shared/client";
import { Pressable, ScrollView, Text, View } from "react-native";
import { createThemedStyles } from "../../ui";

/** Unified `/` slash-command suggestions for bots connected to the current chat. */
export function BotCommandAutocompleteBar({
  items,
  onSelect,
}: {
  items: readonly FlattenedBotCommandItem[];
  onSelect: (item: FlattenedBotCommandItem) => void;
}) {
  const s = useStyles();
  if (items.length === 0) return null;
  return (
    <View style={s.wrap}>
      <ScrollView
        style={s.scroll}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
      >
        {items.map((item) => (
          <Pressable
            key={item.key}
            accessibilityRole="button"
            accessibilityLabel={`Команда ${item.command} бота ${item.botUsername}`}
            onPress={() => onSelect(item)}
            style={({ pressed }) => [s.row, pressed && s.rowPressed]}
          >
            <View style={s.textCol}>
              <Text style={s.command} numberOfLines={1}>
                {item.command}
              </Text>
              <Text style={s.desc} numberOfLines={1}>
                {item.description}
              </Text>
            </View>
            <Text style={s.bot} numberOfLines={1}>
              @{item.botUsername}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: {
    maxHeight: 200,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  scroll: { maxHeight: 190 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 10,
  },
  rowPressed: { backgroundColor: c.tintStrong },
  textCol: { flex: 1, minWidth: 0 },
  command: { fontSize: 14, fontWeight: "700", color: c.primaryText },
  desc: { fontSize: 12, color: c.textMuted, marginTop: 1 },
  bot: { fontSize: 11, fontWeight: "600", color: c.botBadgeText, maxWidth: 110 },
}));
