import Ionicons from "@expo/vector-icons/Ionicons";
import { type ReactNode, useState } from "react";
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
import { cardShadow, type ThemePalette, useAppTheme } from "../theme";
import { type IoniconName, useControlStyles } from "./styles";

export type BtnVariant = "primary" | "secondary" | "outline" | "danger" | "success" | "ghost";
export type BtnSize = "xs" | "sm" | "md" | "lg";
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "violet" | "cyan";

export interface TabOption<T extends string> {
  id: T;
  label: string;
  icon?: IoniconName;
  badge?: number | string;
  disabled?: boolean;
  testID?: string;
}

const BTN_SIZE_META: Record<BtnSize, { iconSize: number; fontSize: number }> = {
  xs: { iconSize: 13, fontSize: 11.5 },
  sm: { iconSize: 15, fontSize: 12.5 },
  md: { iconSize: 17, fontSize: 13.5 },
  lg: { iconSize: 17, fontSize: 15 },
};

function resolveBtnColors(variant: BtnVariant, isDisabled: boolean, colors: ThemePalette) {
  const solid = variant === "primary" || variant === "danger" || variant === "success";
  const bg =
    variant === "primary"
      ? colors.accentFill
      : variant === "danger"
        ? colors.dangerFill
        : variant === "success"
          ? colors.liveFill
          : variant === "secondary"
            ? isDisabled
              ? colors.surfaceSubtle
              : colors.surfaceElevated
            : "transparent";
  const fg = solid
    ? "#ffffff"
    : isDisabled
      ? colors.textDim
      : variant === "ghost"
        ? colors.textMuted
        : colors.text;
  const hasBorder = variant === "outline" || variant === "secondary";
  const borderColor = isDisabled ? colors.border : colors.borderStrong;
  return { solid, bg, fg, borderStyle: hasBorder ? { borderWidth: 1, borderColor } : undefined };
}

export function Btn(props: {
  label: string;
  variant?: BtnVariant;
  size?: BtnSize;
  icon?: IoniconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const { variant = "primary", size = "md", loading, disabled, fullWidth = false } = props;
  const { colors, isDark } = useAppTheme();
  const s = useControlStyles();
  const isDisabled = Boolean(disabled || loading);
  const { solid, bg, fg, borderStyle } = resolveBtnColors(variant, isDisabled, colors);
  const padMap = { xs: s.btnXs, sm: s.btnSm, md: s.btnMd, lg: s.btnLg } as const;
  const { iconSize, fontSize } = BTN_SIZE_META[size];

  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: isDisabled, busy: Boolean(loading) }}
      disabled={isDisabled}
      hitSlop={size === "xs" ? 6 : undefined}
      onPress={props.onPress}
      style={({ pressed }) => [
        s.btn,
        padMap[size],
        { backgroundColor: bg },
        borderStyle,
        fullWidth && s.btnFull,
        isDisabled && solid && { opacity: isDark ? 0.5 : 0.55 },
        pressed && !isDisabled && s.pressed,
        props.style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : props.icon ? (
        <Ionicons name={props.icon} size={iconSize} color={fg} />
      ) : null}
      {props.label ? (
        <Text style={[s.btnText, { fontSize, color: fg }, props.textStyle]} numberOfLines={1}>
          {props.label}
        </Text>
      ) : null}
    </Pressable>
  );
}

function getBadgeToneColors(tone: BadgeTone, colors: ThemePalette) {
  const map: Record<BadgeTone, { bg: string; bd: string; fg: string }> = {
    neutral: { bg: colors.tint, bd: colors.border, fg: colors.textSecondary },
    accent: { bg: colors.accentSoft, bd: colors.infoBorder, fg: colors.primaryText },
    success: { bg: colors.successSurface, bd: colors.successBorder, fg: colors.successText },
    warning: { bg: colors.warningSurface, bd: colors.warningBorder, fg: colors.warningText },
    danger: { bg: colors.dangerSurface, bd: colors.dangerBorder, fg: colors.dangerText },
    violet: { bg: colors.violetSurface, bd: colors.violetBorder, fg: colors.violetText },
    cyan: { bg: colors.cyanSurface, bd: colors.cyanBorder, fg: colors.cyanText },
  };
  return map[tone];
}

export function Badge(props: {
  tone?: BadgeTone;
  label?: string;
  children?: ReactNode;
  icon?: IoniconName;
  size?: "xs" | "sm";
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}) {
  const { tone = "neutral", size = "sm" } = props;
  const { colors } = useAppTheme();
  const s = useControlStyles();
  const pal = getBadgeToneColors(tone, colors);

  return (
    <View
      testID={props.testID}
      style={[
        s.badge,
        size === "xs" && s.badgeXs,
        { backgroundColor: pal.bg, borderColor: pal.bd },
        props.style,
      ]}
    >
      {props.icon ? (
        <Ionicons name={props.icon} size={size === "xs" ? 10 : 12} color={pal.fg} />
      ) : null}
      {props.label ? (
        <Text
          style={[s.badgeText, size === "xs" && s.badgeTextXs, { color: pal.fg }, props.textStyle]}
        >
          {props.label}
        </Text>
      ) : (
        props.children
      )}
    </View>
  );
}

export function BadgePill(props: {
  label: string;
  tone?: BadgeTone | "primary";
  icon?: IoniconName;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}) {
  return <Badge {...props} tone={props.tone === "primary" ? "accent" : props.tone} size="xs" />;
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  const s = useControlStyles();
  return <View style={[s.divider, style]} />;
}

export function Card(props: {
  children: ReactNode;
  elevated?: boolean;
  noPadding?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { isDark } = useAppTheme();
  const s = useControlStyles();
  return (
    <View
      testID={props.testID}
      style={[
        s.card,
        props.elevated && s.cardElevated,
        props.elevated && cardShadow(isDark),
        props.noPadding && s.cardNoPad,
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

export function SectionHeader(props: {
  title: string;
  subtitle?: string;
  icon?: IoniconName;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useControlStyles();
  return (
    <View style={[s.secHeader, props.style]}>
      <View style={s.secLeft}>
        {props.icon ? <Ionicons name={props.icon} size={15} color={colors.accent} /> : null}
        <View style={s.secText}>
          <Text style={s.secTitle} numberOfLines={1}>
            {props.title}
          </Text>
          {props.subtitle ? (
            <Text style={s.secSub} numberOfLines={1}>
              {props.subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {props.right}
    </View>
  );
}

export function FormField(
  props: TextInputProps & {
    label?: string;
    hint?: string;
    error?: string | null;
    right?: ReactNode;
    containerStyle?: StyleProp<ViewStyle>;
    inputStyle?: StyleProp<TextStyle>;
  },
) {
  const { label, hint, error, right, containerStyle, inputStyle, onFocus, onBlur, ...rest } = props;
  const { colors } = useAppTheme();
  const s = useControlStyles();
  const [focused, setFocused] = useState(false);

  return (
    <View style={[s.fieldWrap, containerStyle]}>
      {label ? <Text style={s.fieldLabel}>{label}</Text> : null}
      <View
        style={[
          s.inputRow,
          focused && { borderColor: colors.accent },
          error ? { borderColor: colors.danger } : null,
        ]}
      >
        <TextInput
          placeholderTextColor={colors.textDim}
          {...rest}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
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

export function SearchBar(props: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  onClear?: () => void;
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  autoFocus?: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useControlStyles();
  return (
    <View style={[s.searchRow, props.style]}>
      <Ionicons name="search" size={16} color={colors.textDim} />
      <TextInput
        testID={props.testID}
        value={props.value}
        onChangeText={props.onChangeText}
        onSubmitEditing={props.onSubmitEditing}
        placeholder={props.placeholder ?? "Поиск..."}
        placeholderTextColor={colors.textDim}
        style={s.searchInput}
        autoFocus={props.autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {props.value ? (
        <Pressable onPress={props.onClear ?? (() => props.onChangeText(""))} hitSlop={8}>
          <Ionicons name="close-circle" size={17} color={colors.textDim} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function SegmentedTabs<T extends string>(props: {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, isDark } = useAppTheme();
  const s = useControlStyles();
  const activeFg = isDark ? "#ffffff" : colors.text;
  const isScrollable = props.scrollable ?? props.options.length >= 4;
  const items = props.options.map((opt) => {
    const active = opt.id === props.value;
    return (
      <Pressable
        key={opt.id}
        testID={opt.testID}
        disabled={opt.disabled}
        onPress={() => props.onChange(opt.id)}
        style={({ pressed }) => [
          s.segItem,
          isScrollable && s.segItemScroll,
          active && s.segActive,
          opt.disabled && s.disabled,
          pressed && s.pressed,
        ]}
      >
        {opt.icon ? (
          <Ionicons name={opt.icon} size={14} color={active ? activeFg : colors.textMuted} />
        ) : null}
        <Text style={[s.segText, active && { color: activeFg }]} numberOfLines={1}>
          {opt.label}
          {opt.badge !== undefined && opt.badge !== 0 ? ` (${opt.badge})` : ""}
        </Text>
      </Pressable>
    );
  });
  return (
    <View style={[s.segWrap, props.style]}>
      {isScrollable ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.segScrollContent}
        >
          {items}
        </ScrollView>
      ) : (
        items
      )}
    </View>
  );
}

export function ChipGroup<T extends string>(props: {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useControlStyles();
  const items = props.options.map((opt) => {
    const active = opt.id === props.value;
    return (
      <Pressable
        key={opt.id}
        testID={opt.testID}
        disabled={opt.disabled}
        onPress={() => props.onChange(opt.id)}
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
  return props.scrollable ? (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={props.style}
      contentContainerStyle={s.chipRow}
    >
      {items}
    </ScrollView>
  ) : (
    <View style={[s.chipWrap, props.style]}>{items}</View>
  );
}

export function SwitchRow(props: {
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
  const s = useControlStyles();
  return (
    <View style={[s.switchRow, props.disabled && s.disabled, props.style]}>
      {props.icon ? <Ionicons name={props.icon} size={18} color={colors.textMuted} /> : null}
      <View style={s.switchText}>
        <Text style={s.switchLabel}>{props.label}</Text>
        {props.subtitle ? <Text style={s.switchSub}>{props.subtitle}</Text> : null}
      </View>
      <Switch
        testID={props.testID}
        value={props.value}
        onValueChange={props.onValueChange}
        disabled={props.disabled}
        trackColor={{ false: colors.borderStrong, true: colors.accent }}
        thumbColor="#ffffff"
      />
    </View>
  );
}

export function ErrorBanner(props: {
  message: string | null | undefined;
  tone?: "error" | "warn" | "info";
  onDismiss?: () => void;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const s = useControlStyles();
  if (!props.message) return null;
  const palMap = {
    warn: {
      bg: colors.warningSurface,
      bd: colors.warningBorder,
      fg: colors.warningText,
      ic: "warning-outline" as const,
    },
    info: {
      bg: colors.accentSoft,
      bd: colors.infoBorder,
      fg: colors.primaryText,
      ic: "information-circle-outline" as const,
    },
    error: {
      bg: colors.dangerSurface,
      bd: colors.dangerBorder,
      fg: colors.dangerText,
      ic: "alert-circle-outline" as const,
    },
  };
  const pal = palMap[props.tone ?? "error"];
  return (
    <View style={[s.banner, { backgroundColor: pal.bg, borderColor: pal.bd }, props.style]}>
      <Ionicons name={pal.ic} size={16} color={pal.fg} />
      <Text style={[s.bannerText, { color: pal.fg }]}>{props.message}</Text>
      {props.onRetry ? (
        <Pressable onPress={props.onRetry} hitSlop={6}>
          <Text style={[s.bannerAction, { color: pal.fg }]}>Повтор</Text>
        </Pressable>
      ) : null}
      {props.onDismiss ? (
        <Pressable onPress={props.onDismiss} hitSlop={6}>
          <Ionicons name="close" size={15} color={pal.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}
