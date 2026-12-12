import { memo, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { getAvatarColor, getInitials } from "../theme";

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
}

export const MobileUserAvatar = memo(function MobileUserAvatar({
  serverUrl,
  displayName,
  avatarUrl,
  size = 44,
  fontSize = 15,
}: MobileUserAvatarProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = resolveAvatarUri(serverUrl, avatarUrl);

  if (uri && failedUri !== uri) {
    return (
      <Image
        source={{ uri }}
        resizeMethod="resize"
        onError={() => setFailedUri(uri)}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: "#1e293b" }}
      />
    );
  }
  return (
    <View
      style={[
        styles.fallback,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: getAvatarColor(displayName),
        },
      ]}
    >
      <Text style={[styles.initials, { fontSize }]}>{getInitials(displayName)}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  fallback: { alignItems: "center", justifyContent: "center" },
  initials: { color: "#ffffff", fontWeight: "700" },
});
