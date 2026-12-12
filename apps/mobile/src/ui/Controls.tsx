import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  type StyleProp,
  Switch,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles, type IoniconName } from "./styles";

export function Btn({
  label,
  variant = "primary",
  size = "md",
  icon,
  loading,
  disabled,
  onPress,
  style,
  textStyle,
  testID,
}: {
  label: string;
  variant?: "primary" | "secondary" | "outline" | "danger" | "ghost";
  size?: "sm" | "md" | "lg";
  icon?: IoniconName;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const bg =
    variant === "primary"
      ? colors.primary
      : variant === "danger"
        ? colors.dangerSurface
        : variant === "secondary"
          ? colors.surfaceHover
          : "transparent";
  const fg =
    variant === "primary" ? "#fff" : variant === "danger" ? colors.dangerText : colors.text;
  const border =
    variant === "outline"
      ? { borderWidth: 1, borderColor: colors.surfaceBorderStrong }
      : variant === "danger"
        ? { borderWidth: 1, borderColor: colors.dangerBorder }
        : undefined;
  const pad = size === "sm" ? s.btnSm : size === "lg" ? s.btnLg : s.btnMd;
  return (
    <Pressable
      testID={testID}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        s.btn,
        pad,
        { backgroundColor: bg },
        border,
        (disabled || loading) && s.disabled,
        pressed && s.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : icon ? (
        <Ionicons name={icon} size={size === "sm" ? 15 : 17} color={fg} />
      ) : null}
      <Text
        style={[s.btnText, size === "sm" && { fontSize: 12.5 }, { color: fg }, textStyle]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function FormField({
  label,
  hint,
  error,
  right,
  containerStyle,
  inputStyle,
  ...rest
}: TextInputProps & {
  label?: string;
  hint?: string;
  error?: string | null;
  right?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={[s.fieldWrap, containerStyle]}>
      {label ? <Text style={s.fieldLabel}>{label}</Text> : null}
      <View style={[s.inputRow, error ? { borderColor: colors.danger } : null]}>
        <TextInput
          placeholderTextColor={colors.textDim}
          {...rest}
          style={[s.input, rest.multiline && s.inputMulti, inputStyle]}
        />
        {right}
      </View>
      {error ? (
        <Text style={s.fieldErr}>{error}</Text>
      ) : hint ? (
        <Text style={s.fieldHint}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function SearchBar({
  value,
  onChangeText,
  placeholder = "Поиск...",
  onClear,
  style,
  testID,
  autoFocus,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  onClear?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  autoFocus?: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={[s.searchRow, style]}>
      <Ionicons name="search" size={16} color={colors.textDim} />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textDim}
        style={s.searchInput}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {value ? (
        <Pressable onPress={onClear ?? (() => onChangeText(""))} hitSlop={8}>
          <Ionicons name="close-circle" size={17} color={colors.textDim} />
        </Pressable>
      ) : null}
    </View>
  );
}

interface TabOption<T extends string> {
  id: T;
  label: string;
  icon?: IoniconName;
  badge?: number | string;
  disabled?: boolean;
  testID?: string;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={[s.segWrap, style]}>
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <Pressable
            key={opt.id}
            testID={opt.testID}
            disabled={opt.disabled}
            onPress={() => onChange(opt.id)}
            style={({ pressed }) => [s.segItem, active && s.segActive, pressed && s.pressed]}
          >
            {opt.icon ? (
              <Ionicons
                name={opt.icon}
                size={14}
                color={active ? colors.primaryText : colors.textMuted}
              />
            ) : null}
            <Text style={[s.segText, active && s.segTextActive]} numberOfLines={1}>
              {opt.label}
              {opt.badge !== undefined && opt.badge !== 0 ? ` (${opt.badge})` : ""}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ChipGroup<T extends string>({
  options,
  value,
  onChange,
  scrollable = false,
  style,
}: {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const items = options.map((opt) => {
    const active = opt.id === value;
    return (
      <Pressable
        key={opt.id}
        testID={opt.testID}
        disabled={opt.disabled}
        onPress={() => onChange(opt.id)}
        style={({ pressed }) => [
          s.chip,
          active && s.chipActive,
          opt.disabled && s.disabled,
          pressed && s.pressed,
        ]}
      >
        {opt.icon ? (
          <Ionicons
            name={opt.icon}
            size={13}
            color={active ? colors.primaryText : colors.textMuted}
          />
        ) : null}
        <Text style={[s.chipText, active && s.chipTextActive]} numberOfLines={1}>
          {opt.label}
        </Text>
      </Pressable>
    );
  });
  return scrollable ? (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={style}
      contentContainerStyle={s.chipRow}
    >
      {items}
    </ScrollView>
  ) : (
    <View style={[s.chipWrap, style]}>{items}</View>
  );
}

export function SwitchRow({
  label,
  subtitle,
  icon,
  value,
  onValueChange,
  disabled,
  testID,
  style,
}: {
  label: string;
  subtitle?: string;
  icon?: IoniconName;
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={[s.switchRow, disabled && s.disabled, style]}>
      {icon ? <Ionicons name={icon} size={18} color={colors.textMuted} /> : null}
      <View style={s.switchText}>
        <Text style={s.switchLabel}>{label}</Text>
        {subtitle ? <Text style={s.switchSub}>{subtitle}</Text> : null}
      </View>
      <Switch
        testID={testID}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.surfaceBorderStrong, true: colors.primary }}
        thumbColor="#fff"
      />
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  subtitle,
  actionLabel,
  onAction,
  style,
}: {
  icon: IoniconName;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={[s.emptyWrap, style]}>
      <Ionicons name={icon} size={36} color={colors.textDim} />
      <Text style={s.emptyTitle}>{title}</Text>
      {subtitle ? <Text style={s.emptySub}>{subtitle}</Text> : null}
      {actionLabel && onAction ? (
        <Btn label={actionLabel} variant="secondary" size="sm" onPress={onAction} />
      ) : null}
    </View>
  );
}

export function ErrorBanner({
  message,
  tone = "error",
  onDismiss,
  onRetry,
  style,
}: {
  message: string | null | undefined;
  tone?: "error" | "warn" | "info";
  onDismiss?: () => void;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  if (!message) return null;
  const pal =
    tone === "warn"
      ? {
          bg: colors.warnSurface,
          bd: colors.warn,
          fg: colors.warnText,
          ic: "warning-outline" as const,
        }
      : tone === "info"
        ? {
            bg: colors.primarySurface,
            bd: colors.primary,
            fg: colors.primaryText,
            ic: "information-circle-outline" as const,
          }
        : {
            bg: colors.dangerSurface,
            bd: colors.dangerBorder,
            fg: colors.dangerText,
            ic: "alert-circle-outline" as const,
          };
  return (
    <View style={[s.banner, { backgroundColor: pal.bg, borderColor: pal.bd }, style]}>
      <Ionicons name={pal.ic} size={16} color={pal.fg} />
      <Text style={[s.bannerText, { color: pal.fg }]}>{message}</Text>
      {onRetry ? (
        <Pressable onPress={onRetry} hitSlop={6}>
          <Text style={[s.bannerAction, { color: pal.fg }]}>Повтор</Text>
        </Pressable>
      ) : null}
      {onDismiss ? (
        <Pressable onPress={onDismiss} hitSlop={6}>
          <Ionicons name="close" size={15} color={pal.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 11,
  },
  btnSm: { paddingHorizontal: 11, paddingVertical: 7 },
  btnMd: { paddingHorizontal: 14, paddingVertical: 10 },
  btnLg: { paddingHorizontal: 16, paddingVertical: 13 },
  btnText: { fontSize: 14, fontWeight: "600" },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
  fieldWrap: { gap: 5 },
  fieldLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    borderRadius: 11,
    paddingHorizontal: 12,
  },
  input: { flex: 1, color: colors.text, fontSize: 14, paddingVertical: 10 },
  inputMulti: { minHeight: 72, textAlignVertical: "top" },
  fieldErr: { color: colors.dangerText, fontSize: 11.5 },
  fieldHint: { color: colors.textDim, fontSize: 11.5 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 11,
    height: 38,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 13.5, paddingVertical: 0 },
  segWrap: {
    flexDirection: "row",
    backgroundColor: colors.inputBg,
    borderRadius: 11,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 3,
  },
  segItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  segActive: {
    backgroundColor: colors.primarySurface,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  segText: { color: colors.textMuted, fontSize: 12.5, fontWeight: "600" },
  segTextActive: { color: colors.primaryText },
  chipRow: { flexDirection: "row", gap: 6, alignItems: "center" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  chipActive: { backgroundColor: colors.primarySurface, borderColor: colors.primary },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.primaryText },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  switchText: { flex: 1, gap: 2 },
  switchLabel: { color: colors.text, fontSize: 14, fontWeight: "500" },
  switchSub: { color: colors.textMuted, fontSize: 12 },
  emptyWrap: { alignItems: "center", justifyContent: "center", padding: 28, gap: 8 },
  emptyTitle: { color: colors.text, fontSize: 15, fontWeight: "600", textAlign: "center" },
  emptySub: { color: colors.textMuted, fontSize: 12.5, textAlign: "center", lineHeight: 17 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: 1,
  },
  bannerText: { flex: 1, fontSize: 12.5, lineHeight: 17 },
  bannerAction: { fontSize: 12.5, fontWeight: "700" },
}));
