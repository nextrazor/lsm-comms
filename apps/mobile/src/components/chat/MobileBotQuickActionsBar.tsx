import { type BotQuickActionButton, hasCommandPrefix } from "@lsm/shared/client";
import { Pressable, ScrollView, Text, View } from "react-native";
import { createThemedStyles } from "../../ui";

/** Horizontal Telegram-style quick-action buttons rendered above the Mobile composer. */
export function MobileBotQuickActionsBar({
  actions,
  text,
  busy,
  onTrigger,
}: {
  actions: readonly BotQuickActionButton[];
  text: string;
  busy: boolean;
  onTrigger: (action: BotQuickActionButton) => void;
}) {
  const s = useStyles();
  if (actions.length === 0) return null;
  return (
    <View style={s.wrap}>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.row}
      >
        {actions.map((action) => {
          const isToggleActive =
            action.mode === "toggle_prefix" && hasCommandPrefix(text, action.command);
          const disabled = busy && action.mode === "send";
          return (
            <Pressable
              key={action.id}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityState={
                action.mode === "toggle_prefix"
                  ? { selected: isToggleActive, disabled }
                  : { disabled }
              }
              accessibilityLabel={`${action.label}: ${action.description}`}
              onPress={() => onTrigger(action)}
              style={({ pressed }) => [
                s.chip,
                isToggleActive && s.chipActive,
                pressed && !disabled && s.chipPressed,
                disabled && s.chipDisabled,
              ]}
            >
              {action.emoji ? <Text style={s.emoji}>{action.emoji}</Text> : null}
              <Text style={[s.label, isToggleActive && s.labelActive]} numberOfLines={1}>
                {action.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: {
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    paddingVertical: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: c.surfaceBorderStrong,
    backgroundColor: c.surfaceElevated,
  },
  chipActive: {
    borderColor: c.warningBorder,
    backgroundColor: c.warningSurface,
  },
  chipPressed: {
    backgroundColor: c.tintStrong,
  },
  chipDisabled: {
    opacity: 0.5,
  },
  emoji: {
    fontSize: 13,
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
    color: c.textSecondary,
  },
  labelActive: {
    color: c.warningText,
  },
}));
