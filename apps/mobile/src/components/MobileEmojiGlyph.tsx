import {
  buildAuthAssetUrl,
  CHAT_INLINE_EMOJI_PX,
  type EmojiToken,
  getCustomEmojiAssetPath,
  getFluentEmojiAssetUrl,
} from "@lsm/shared/client";
import { memo, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { emitOpenEmojiPack, getMobileEmojiContext } from "../lib/emojiPackEvents";

export interface MobileEmojiGlyphProps {
  emoji: string;
  size?: number;
  animated?: boolean;
  serverUrl?: string;
}

export const MobileEmojiGlyph = memo(function MobileEmojiGlyph({
  emoji,
  size = CHAT_INLINE_EMOJI_PX,
  animated = true,
  serverUrl,
}: MobileEmojiGlyphProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const baseUrl = (serverUrl ?? getMobileEmojiContext().serverUrl).replace(/\/+$/, "");
  const asset = baseUrl ? getFluentEmojiAssetUrl(emoji, { animated, baseUrl }) : null;

  if (!asset || failedUri === asset.url) {
    return <Text style={{ fontSize: Math.round(size * 0.85), lineHeight: size }}>{emoji}</Text>;
  }

  return (
    <Image
      source={{ uri: asset.url }}
      accessibilityLabel={emoji}
      onError={() => setFailedUri(asset.url)}
      resizeMode="contain"
      style={{ width: size, height: size }}
    />
  );
});

export interface MobileCustomEmojiGlyphProps {
  id: string;
  fallback: string;
  size?: number;
  serverUrl?: string;
  token?: string;
  clickable?: boolean;
}

export const MobileCustomEmojiGlyph = memo(function MobileCustomEmojiGlyph({
  id,
  fallback,
  size = CHAT_INLINE_EMOJI_PX,
  serverUrl,
  token,
  clickable = true,
}: MobileCustomEmojiGlyphProps) {
  const [failed, setFailed] = useState(false);
  const ctx = getMobileEmojiContext();
  const baseUrl = (serverUrl ?? ctx.serverUrl).replace(/\/+$/, "");
  const authToken = token ?? ctx.token;

  if (failed || !baseUrl || !authToken) {
    return <MobileEmojiGlyph emoji={fallback} size={size} animated={false} serverUrl={baseUrl} />;
  }

  const uri = buildAuthAssetUrl(baseUrl, getCustomEmojiAssetPath(id), authToken);
  const img = (
    <Image
      source={{ uri }}
      accessibilityLabel={fallback}
      onError={() => setFailed(true)}
      resizeMode="contain"
      style={{ width: size, height: size }}
    />
  );

  if (!clickable) return img;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Пак эмодзи (${fallback})`}
      onPress={() => emitOpenEmojiPack({ itemId: id })}
    >
      {img}
    </Pressable>
  );
});

function makeMobileKeyer(prefix: string): (sig: string) => string {
  const seen = new Map<string, number>();
  return (sig: string) => {
    const n = (seen.get(sig) ?? 0) + 1;
    seen.set(sig, n);
    return `${prefix}-${sig}-${n}`;
  };
}

export function MobileJumboEmojiCluster({
  tokens,
  sizePx,
  serverUrl,
  token,
  isMine,
}: {
  tokens: EmojiToken[];
  sizePx: number;
  serverUrl: string;
  token: string;
  isMine: boolean;
}) {
  const nextKey = makeMobileKeyer("mje");
  return (
    <View
      testID="mobile-jumbo-emoji-message"
      style={[styles.cluster, isMine ? styles.clusterRight : styles.clusterLeft]}
    >
      {tokens.map((tok) =>
        tok.kind === "unicode" ? (
          <MobileEmojiGlyph
            key={nextKey(`u:${tok.emoji}`)}
            emoji={tok.emoji}
            size={sizePx}
            animated
            serverUrl={serverUrl}
          />
        ) : (
          <MobileCustomEmojiGlyph
            key={nextKey(`c:${tok.id}`)}
            id={tok.id}
            fallback={tok.fallback}
            size={sizePx}
            serverUrl={serverUrl}
            token={token}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cluster: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  clusterRight: { justifyContent: "flex-end" },
  clusterLeft: { justifyContent: "flex-start" },
});
