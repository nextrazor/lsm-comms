import Ionicons from "@expo/vector-icons/Ionicons";
import type { PresenceStatus } from "@lsm/shared/client";
import { memo, useState } from "react";
import { Image, type StyleProp, StyleSheet, Text, type TextStyle, View } from "react-native";
import { getAvatarColor, getInitials, useAppTheme } from "../theme";

function resolveAvatarUri(serverUrl: string, avatarUrl?: string | null): string | null {
  const trimmed = avatarUrl?.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `${serverUrl.replace(/\/+$/, "")}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
}

export interface MobileUserAvatarProps {
  serverUrl: string;
  displayName: string;
  avatarUrl?: string | null;
  size?: number;
  fontSize?: number;
  presenceStatus?: PresenceStatus | null;
  isAi?: boolean;
  ring?: boolean;
  ringColor?: string;
  testID?: string;
}

export const MobileUserAvatar = memo(function MobileUserAvatar({
  serverUrl,
  displayName,
  avatarUrl,
  size = 44,
  fontSize = 15,
  presenceStatus = null,
  isAi = false,
  ring = false,
  ringColor,
  testID,
}: MobileUserAvatarProps) {
  const { colors } = useAppTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = resolveAvatarUri(serverUrl, avatarUrl);

  if (failedUri !== null && failedUri !== uri) {
    setFailedUri(null);
  }

  const showDot = Boolean(presenceStatus && presenceStatus !== "offline");
  const dotSize = Math.max(8, Math.round(size * 0.27));
  const dotColor = presenceStatus === "in_call" ? colors.warning : colors.success;
  const effectiveRing = ringColor ?? colors.surface;
  const aiIconSize = Math.max(14, Math.round(size * 0.48));
  const ringStyle = ring ? { borderWidth: 1.5, borderColor: effectiveRing } : undefined;

  return (
    <View testID={testID} style={[styles.wrap, { width: size, height: size }]}>
      {isAi ? (
        <View
          style={[
            styles.fallback,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: colors.accent,
            },
            ringStyle,
          ]}
        >
          <Ionicons name="sparkles" size={aiIconSize} color="#ffffff" />
        </View>
      ) : uri && failedUri !== uri ? (
        <Image
          source={{ uri }}
          resizeMethod="resize"
          onError={() => setFailedUri(uri)}
          style={[
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: colors.surfaceElevated,
            },
            ringStyle,
          ]}
        />
      ) : (
        <View
          style={[
            styles.fallback,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: getAvatarColor(displayName),
            },
            ringStyle,
          ]}
        >
          <Text style={[styles.initials, { fontSize }]}>{getInitials(displayName)}</Text>
        </View>
      )}
      {showDot ? (
        <View
          accessibilityLabel={presenceStatus === "in_call" ? "В звонке" : "В сети"}
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: dotColor,
            borderWidth: 2,
            borderColor: effectiveRing,
          }}
        />
      ) : null}
    </View>
  );
});

export function StatusEmojiBadge({
  emoji,
  size = 13,
  style,
  testID = "user-status-emoji",
}: {
  emoji?: string | null;
  size?: number;
  style?: StyleProp<TextStyle>;
  testID?: string;
}) {
  if (!emoji) return null;
  return (
    <Text testID={testID} style={[{ fontSize: size, lineHeight: size + 3 }, style]}>
      {emoji}
    </Text>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "relative", flexShrink: 0 },
  fallback: { alignItems: "center", justifyContent: "center" },
  initials: { color: "#ffffff", fontWeight: "700" },
});
