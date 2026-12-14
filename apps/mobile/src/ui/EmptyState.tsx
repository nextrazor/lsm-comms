import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import { type StyleProp, Text, View, type ViewStyle } from "react-native";
import { cardShadow, useAppTheme } from "../theme";
import { Btn } from "./Controls";
import { createThemedStyles, type IoniconName } from "./styles";

type EmptyStateTone = "sky" | "emerald" | "violet" | "amber" | "slate";

interface EmptyStateAction {
  label: string;
  onPress: () => void;
  icon?: IoniconName;
  disabled?: boolean;
  testID?: string;
}

export interface EmptyStateProps {
  icon?: IoniconName | ReactNode;
  title: string;
  description?: string;
  /** Backwards-compatible alias for `description`. */
  subtitle?: string;
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  /** Backwards-compatible single CTA alias for `primaryAction`. */
  actionLabel?: string;
  /** Backwards-compatible single CTA handler alias for `primaryAction`. */
  onAction?: () => void;
  children?: ReactNode;
  tone?: EmptyStateTone;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  subtitle,
  primaryAction,
  secondaryAction,
  actionLabel,
  onAction,
  children,
  tone = "sky",
  compact = false,
  style,
  testID = "empty-state",
}: EmptyStateProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();

  const resolvedDesc = description ?? subtitle;
  const resolvedPrimary: EmptyStateAction | undefined =
    primaryAction ??
    (actionLabel && onAction ? { label: actionLabel, onPress: onAction } : undefined);

  const tonePalette =
    tone === "emerald"
      ? {
          halo: isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(5, 150, 105, 0.11)",
          ringBg: colors.successSurface,
          ringBorder: colors.successBorder,
          iconColor: isDark ? "#34d399" : "#059669",
        }
      : tone === "violet"
        ? {
            halo: isDark ? "rgba(139, 92, 246, 0.18)" : "rgba(109, 40, 217, 0.1)",
            ringBg: colors.violetSurface,
            ringBorder: colors.violetBorder,
            iconColor: colors.violet,
          }
        : tone === "amber"
          ? {
              halo: isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(217, 119, 6, 0.11)",
              ringBg: colors.warningSurface,
              ringBorder: colors.warningBorder,
              iconColor: colors.warning,
            }
          : tone === "slate"
            ? {
                halo: colors.tintStrong,
                ringBg: colors.tintStrong,
                ringBorder: colors.borderStrong,
                iconColor: colors.textMuted,
              }
            : {
                halo: isDark ? "rgba(59, 130, 246, 0.18)" : "rgba(37, 99, 235, 0.11)",
                ringBg: colors.accentSoft,
                ringBorder: colors.infoBorder,
                iconColor: isDark ? "#38bdf8" : colors.accent,
              };

  const renderIcon = () => {
    if (!icon) return null;
    if (typeof icon === "string") {
      return (
        <Ionicons
          name={icon as IoniconName}
          size={compact ? 22 : 26}
          color={tonePalette.iconColor}
        />
      );
    }
    return icon;
  };

  return (
    <View
      testID={testID}
      style={[s.card, compact ? s.cardCompact : s.cardRegular, cardShadow(isDark), style]}
    >
      {icon ? (
        <View style={[s.iconOuter, compact ? s.iconOuterCompact : s.iconOuterRegular]}>
          <View
            style={[
              s.halo,
              compact ? s.haloCompact : s.haloRegular,
              { backgroundColor: tonePalette.halo },
            ]}
          />
          <View
            style={[
              s.ring,
              compact ? s.ringCompact : s.ringRegular,
              {
                backgroundColor: tonePalette.ringBg,
                borderColor: tonePalette.ringBorder,
              },
            ]}
          >
            {renderIcon()}
          </View>
        </View>
      ) : null}

      <Text style={[s.title, compact && s.titleCompact]}>{title}</Text>
      {resolvedDesc ? (
        <Text style={[s.description, compact && s.descriptionCompact]}>{resolvedDesc}</Text>
      ) : null}
      {children ? <View style={s.childrenWrap}>{children}</View> : null}

      {resolvedPrimary || secondaryAction ? (
        <View style={[s.actionsRow, compact && s.actionsRowCompact]}>
          {resolvedPrimary ? (
            <Btn
              label={resolvedPrimary.label}
              variant="primary"
              size="md"
              icon={resolvedPrimary.icon}
              disabled={resolvedPrimary.disabled}
              testID={resolvedPrimary.testID}
              onPress={resolvedPrimary.onPress}
            />
          ) : null}
          {secondaryAction ? (
            <Btn
              label={secondaryAction.label}
              variant="secondary"
              size="md"
              icon={secondaryAction.icon}
              disabled={secondaryAction.disabled}
              testID={secondaryAction.testID}
              onPress={secondaryAction.onPress}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignSelf: "center",
    width: "100%",
    maxWidth: 420,
  },
  cardRegular: {
    paddingHorizontal: 22,
    paddingVertical: 28,
  },
  cardCompact: {
    paddingHorizontal: 16,
    paddingVertical: 20,
  },
  iconOuter: {
    alignItems: "center",
    justifyContent: "center",
  },
  iconOuterRegular: {
    marginBottom: 14,
  },
  iconOuterCompact: {
    marginBottom: 10,
  },
  halo: {
    position: "absolute",
    borderRadius: 999,
  },
  haloRegular: {
    width: 72,
    height: 72,
  },
  haloCompact: {
    width: 58,
    height: 58,
  },
  ring: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  ringRegular: {
    width: 54,
    height: 54,
    borderRadius: 16,
  },
  ringCompact: {
    width: 44,
    height: 44,
    borderRadius: 14,
  },
  title: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
    letterSpacing: -0.2,
  },
  titleCompact: {
    fontSize: 14.5,
  },
  description: {
    marginTop: 6,
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
    maxWidth: 340,
  },
  descriptionCompact: {
    fontSize: 12,
    lineHeight: 17,
  },
  childrenWrap: {
    marginTop: 14,
    width: "100%",
  },
  actionsRow: {
    marginTop: 18,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  actionsRowCompact: {
    marginTop: 14,
  },
}));
