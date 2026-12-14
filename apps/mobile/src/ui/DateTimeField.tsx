import Ionicons from "@expo/vector-icons/Ionicons";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RADII, TABULAR_NUMS, useAppTheme } from "../theme";
import { Btn } from "./Controls";
import { createThemedStyles } from "./styles";

type DateTimeFieldMode = "date" | "time" | "datetime";
type DateTimeMinuteInterval = 1 | 5 | 10 | 15 | 30;

interface DateTimeFieldProps {
  value: Date | null;
  onChange: (date: Date) => void;
  mode?: DateTimeFieldMode;
  label?: string;
  hint?: string;
  error?: string | null;
  placeholder?: string;
  defaultValue?: Date;
  minimumDate?: Date;
  maximumDate?: Date;
  minuteInterval?: DateTimeMinuteInterval;
  disabled?: boolean;
  clearable?: boolean;
  onClear?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function formatFieldDisplay(
  value: Date | null,
  mode: DateTimeFieldMode,
  placeholder?: string,
): string {
  if (!value || Number.isNaN(value.getTime())) {
    return placeholder ?? (mode === "time" ? "Выберите время" : "Выберите дату");
  }
  try {
    if (mode === "time") {
      return value.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    }
    if (mode === "date") {
      return value
        .toLocaleDateString("ru-RU", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
        .replace(/\s*г\.?$/i, "");
    }
    return value.toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value.toISOString();
  }
}

function clampToBounds(date: Date, min?: Date, max?: Date): Date {
  let ts = date.getTime();
  if (min && ts < min.getTime()) ts = min.getTime();
  if (max && ts > max.getTime()) ts = max.getTime();
  return new Date(ts);
}

export function DateTimeField({
  value,
  onChange,
  mode = "datetime",
  label,
  hint,
  error,
  placeholder,
  defaultValue,
  minimumDate,
  maximumDate,
  minuteInterval,
  disabled = false,
  clearable = false,
  onClear,
  style,
  testID,
}: DateTimeFieldProps) {
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const s = useStyles();
  const [iosOpen, setIosOpen] = useState(false);
  const [draftDate, setDraftDate] = useState<Date>(() => value ?? defaultValue ?? new Date());

  const openPicker = () => {
    if (disabled) return;
    const base = value && !Number.isNaN(value.getTime()) ? value : (defaultValue ?? new Date());
    const initial = clampToBounds(base, minimumDate, maximumDate);

    if (Platform.OS === "android") {
      if (mode === "datetime") {
        DateTimePickerAndroid.open({
          value: initial,
          mode: "date",
          minimumDate,
          maximumDate,
          onValueChange: (_event, pickedDate) => {
            const seedTime = new Date(
              pickedDate.getFullYear(),
              pickedDate.getMonth(),
              pickedDate.getDate(),
              initial.getHours(),
              initial.getMinutes(),
              0,
              0,
            );
            DateTimePickerAndroid.open({
              value: seedTime,
              mode: "time",
              is24Hour: true,
              minuteInterval,
              onValueChange: (_timeEvent, pickedTime) => {
                const combined = new Date(
                  pickedDate.getFullYear(),
                  pickedDate.getMonth(),
                  pickedDate.getDate(),
                  pickedTime.getHours(),
                  pickedTime.getMinutes(),
                  0,
                  0,
                );
                onChange(clampToBounds(combined, minimumDate, maximumDate));
              },
            });
          },
        });
        return;
      }

      DateTimePickerAndroid.open({
        value: initial,
        mode,
        is24Hour: true,
        minimumDate: mode === "date" ? minimumDate : undefined,
        maximumDate: mode === "date" ? maximumDate : undefined,
        minuteInterval: mode === "time" ? minuteInterval : undefined,
        onValueChange: (_event, picked) => {
          onChange(clampToBounds(picked, minimumDate, maximumDate));
        },
      });
      return;
    }

    setDraftDate(initial);
    setIosOpen(true);
  };

  const hasValue = Boolean(value && !Number.isNaN(value.getTime()));
  const iconName = mode === "time" ? "time-outline" : "calendar-outline";

  return (
    <View style={[s.wrap, style]}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label ?? placeholder ?? "Выбрать дату и время"}
        disabled={disabled}
        onPress={openPicker}
        style={({ pressed }) => [
          s.trigger,
          error ? { borderColor: colors.danger } : null,
          disabled && s.disabled,
          pressed && !disabled && { backgroundColor: colors.surfaceHover },
        ]}
      >
        <Ionicons name={iconName} size={17} color={hasValue ? colors.accent : colors.textDim} />
        <Text style={[s.valueText, TABULAR_NUMS, !hasValue && s.placeholderText]} numberOfLines={1}>
          {formatFieldDisplay(value, mode, placeholder)}
        </Text>
        {clearable && hasValue && onClear && !disabled ? (
          <Pressable
            hitSlop={8}
            onPress={(e) => {
              e.stopPropagation();
              onClear();
            }}
          >
            <Ionicons name="close-circle" size={17} color={colors.textDim} />
          </Pressable>
        ) : (
          <Ionicons name="chevron-down" size={16} color={colors.textDim} />
        )}
      </Pressable>
      {error ? (
        <Text style={s.err}>{error}</Text>
      ) : hint ? (
        <Text style={s.hint}>{hint}</Text>
      ) : null}

      {Platform.OS === "ios" && iosOpen ? (
        <Modal
          visible
          transparent
          statusBarTranslucent
          animationType="fade"
          onRequestClose={() => setIosOpen(false)}
        >
          <View style={s.iosOverlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setIosOpen(false)} />
            <View style={[s.iosSheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
              <View style={s.iosHeader}>
                <Text style={s.iosTitle}>
                  {label ?? (mode === "time" ? "Время" : mode === "date" ? "Дата" : "Дата и время")}
                </Text>
                <View style={s.iosBtns}>
                  <Btn label="Отмена" variant="ghost" size="sm" onPress={() => setIosOpen(false)} />
                  <Btn
                    label="Готово"
                    variant="primary"
                    size="sm"
                    onPress={() => {
                      setIosOpen(false);
                      onChange(clampToBounds(draftDate, minimumDate, maximumDate));
                    }}
                  />
                </View>
              </View>
              <DateTimePicker
                value={draftDate}
                mode={mode}
                display={mode === "time" ? "spinner" : "inline"}
                locale="ru-RU"
                themeVariant={isDark ? "dark" : "light"}
                accentColor={colors.accent}
                minimumDate={minimumDate}
                maximumDate={maximumDate}
                minuteInterval={minuteInterval}
                onValueChange={(_event, picked) => setDraftDate(picked)}
              />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: 5 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  trigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  disabled: { opacity: 0.5 },
  valueText: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "500" },
  placeholderText: { color: colors.textDim, fontWeight: "400" },
  err: { color: colors.dangerText, fontSize: 11.5 },
  hint: { color: colors.textDim, fontSize: 11.5 },
  iosOverlay: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: "flex-end",
  },
  iosSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: colors.borderStrong,
    paddingTop: 12,
    paddingHorizontal: 14,
  },
  iosHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 8,
    marginBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  iosTitle: { color: colors.text, fontSize: 15, fontWeight: "700", flex: 1 },
  iosBtns: { flexDirection: "row", alignItems: "center", gap: 6 },
}));
