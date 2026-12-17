import Ionicons from "@expo/vector-icons/Ionicons";
import {
  clampMeetingDuration,
  DURATION_PRESETS,
  formatDurationRu,
  MEETING_DURATION_OPTIONS,
} from "@lsm/shared/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { RADII, TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

const QUICK_DURATIONS = DURATION_PRESETS.filter((p) => p.minutes <= 120);
const QUICK_MINUTES = new Set<number>(QUICK_DURATIONS.map((q) => q.minutes));
const EXTRA_DURATION_OPTIONS = MEETING_DURATION_OPTIONS.filter(
  (o) => !QUICK_MINUTES.has(o.minutes),
);

export interface DurationPickerRowProps {
  durationMinutes: number;
  onChangeDuration: (minutes: number) => void;
  label?: string;
}

/** Compact duration selector with quick presets up to 2h and an expandable extra-durations grid (up to 24h). */
export function DurationPickerRow({
  durationMinutes,
  onChangeDuration,
  label,
}: DurationPickerRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [menuOpen, setMenuOpen] = useState(false);
  const isQuick = QUICK_MINUTES.has(durationMinutes);

  const commitDuration = (next: number) => {
    onChangeDuration(clampMeetingDuration(next));
  };

  return (
    <View style={s.wrap}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <View style={s.row}>
        {QUICK_DURATIONS.map((q) => {
          const active = durationMinutes === q.minutes;
          return (
            <Pressable
              key={q.minutes}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                setMenuOpen(false);
                commitDuration(q.minutes);
              }}
              style={[s.chip, active && s.chipActive]}
            >
              <Text style={[s.chipText, TABULAR_NUMS, active && s.chipTextActive]}>{q.label}</Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: menuOpen }}
          onPress={() => setMenuOpen((v) => !v)}
          style={[s.moreBtn, (!isQuick || menuOpen) && s.chipActive]}
        >
          <Text style={[s.moreText, (!isQuick || menuOpen) && s.chipTextActive]}>
            {isQuick ? "Ещё" : formatDurationRu(durationMinutes)}
          </Text>
          <Ionicons
            name={menuOpen ? "chevron-up" : "chevron-down"}
            size={13}
            color={!isQuick || menuOpen ? "#ffffff" : colors.textSecondary}
          />
        </Pressable>
      </View>
      {/* Inline 2-column grid avoids iOS nested-Modal issues inside ModalSheet hosts */}
      {menuOpen ? (
        <View style={s.grid}>
          {EXTRA_DURATION_OPTIONS.map((opt) => {
            const active = durationMinutes === opt.minutes;
            return (
              <Pressable
                key={opt.minutes}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  commitDuration(opt.minutes);
                  setMenuOpen(false);
                }}
                style={[s.gridItem, active && s.gridItemActive]}
              >
                <Text style={[s.gridItemText, TABULAR_NUMS, active && s.gridItemTextActive]}>
                  {opt.label}
                </Text>
                {active ? <Ionicons name="checkmark" size={14} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: 6 },
  label: { color: colors.textDim, fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  chip: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: "#ffffff" },
  moreBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  moreText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    padding: 8,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  gridItem: {
    width: "48.5%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  gridItemActive: { borderColor: colors.infoBorder, backgroundColor: colors.accentSoft },
  gridItemText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  gridItemTextActive: { color: colors.accent, fontWeight: "700" },
}));
