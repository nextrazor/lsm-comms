import Ionicons from "@expo/vector-icons/Ionicons";
import {
  buildAuthAssetUrl,
  type ConversationSummaryDTO,
  getLiveVideoChat,
  isBotApiUser,
  isPlushkinDm,
  type PresenceStatus,
} from "@lsm/shared/client";
import { memo, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { getConversationDisplayTitle } from "../../screens/chatDetailHelpers";
import { getAvatarColor, useAppTheme } from "../../theme";
import { MobileUserAvatar } from "../MobileUserAvatar";

type AvatarConversation = Pick<
  ConversationSummaryDTO,
  "type" | "title" | "avatarUrl" | "peerUser" | "activeVideoChat"
>;

export interface ConversationAvatarProps {
  conversation: AvatarConversation;
  serverUrl: string;
  token?: string;
  size?: number;
  presenceStatus?: PresenceStatus | null;
  showPresenceDot?: boolean;
  ringColor?: string;
}

export const ConversationAvatar = memo(function ConversationAvatar({
  conversation,
  serverUrl,
  token = "",
  size = 44,
  presenceStatus,
  showPresenceDot = false,
  ringColor,
}: ConversationAvatarProps) {
  const { colors } = useAppTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);

  const isPlushkin = isPlushkinDm(conversation);
  const peer = conversation.peerUser;
  const isBotDm = conversation.type === "dm" && isBotApiUser(peer);
  const liveVideoChat = getLiveVideoChat(conversation.activeVideoChat);
  const hasLive = Boolean(liveVideoChat);
  const title = getConversationDisplayTitle(conversation as ConversationSummaryDTO);

  const liveRingBorder = hasLive ? colors.liveFill : undefined;
  const badgeBgColor = ringColor ?? colors.surface;

  const renderCore = () => {
    if (isPlushkin) {
      return (
        <View
          style={[
            st.circle,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: "#6d28d9",
            },
          ]}
        >
          <Ionicons name="sparkles" size={Math.round(size * 0.45)} color="#ffffff" />
        </View>
      );
    }

    if (conversation.type === "dm") {
      if (isBotDm && !peer?.avatarUrl) {
        return (
          <View
            style={[
              st.circle,
              {
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: colors.accentFill,
              },
            ]}
          >
            <Ionicons name="hardware-chip-outline" size={Math.round(size * 0.46)} color="#ffffff" />
          </View>
        );
      }

      return (
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={peer?.displayName || title}
          avatarUrl={peer?.avatarUrl ?? conversation.avatarUrl}
          size={size}
          fontSize={Math.max(11, Math.round(size * 0.36))}
          presenceStatus={showPresenceDot ? (presenceStatus ?? null) : undefined}
          ring={hasLive}
          ringColor={hasLive ? colors.liveFill : ringColor}
        />
      );
    }

    const rawAvatar = conversation.avatarUrl?.trim();
    const candidateUri = rawAvatar ? buildAuthAssetUrl(serverUrl, rawAvatar, token) : null;
    const resolvedUri = candidateUri && failedUri !== candidateUri ? candidateUri : null;

    if (resolvedUri) {
      return (
        <Image
          source={{ uri: resolvedUri }}
          onError={() => setFailedUri(resolvedUri)}
          style={[
            st.img,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: getAvatarColor(title),
            },
            hasLive && { borderWidth: 2, borderColor: liveRingBorder },
          ]}
        />
      );
    }

    const iconName = conversation.type === "channel" ? "megaphone" : "people";
    return (
      <View
        style={[
          st.circle,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: getAvatarColor(title),
          },
          hasLive && { borderWidth: 2, borderColor: liveRingBorder },
        ]}
      >
        <Ionicons name={iconName} size={Math.round(size * 0.44)} color="#ffffff" />
      </View>
    );
  };

  const liveDotSize = Math.max(9, Math.round(size * 0.24));

  return (
    <View style={[st.wrap, { width: size, height: size }]}>
      {renderCore()}
      {hasLive ? (
        <View
          style={[
            st.liveDot,
            {
              width: liveDotSize,
              height: liveDotSize,
              borderRadius: liveDotSize / 2,
              backgroundColor: colors.liveFill,
              borderColor: badgeBgColor,
            },
          ]}
        />
      ) : null}
    </View>
  );
});

const st = StyleSheet.create({
  wrap: { position: "relative", alignItems: "center", justifyContent: "center" },
  circle: { alignItems: "center", justifyContent: "center" },
  img: { resizeMode: "cover" },
  liveDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    borderWidth: 2,
  },
});
