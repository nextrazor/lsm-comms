import { memo, useMemo } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import type { LinkPreviewDTO } from "../types";
import {
  createMobileMarkdownStyles as createStyles,
  makeMarkdownKeyCounter,
  openMarkdownUrlSafe,
} from "./mobileMarkdownStyles";

export const MobileLinkPreviews = memo(function MobileLinkPreviews({
  previews,
  isOutgoing = false,
}: {
  previews?: LinkPreviewDTO[];
  isOutgoing?: boolean;
}) {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(
    () => createStyles(colors, isOutgoing, isDark),
    [colors, isOutgoing, isDark],
  );
  const safe = useMemo(() => {
    const nextKey = makeMarkdownKeyCounter("lnk");
    return (previews ?? [])
      .filter((p) => /^https?:\/\//i.test(p.url))
      .slice(0, 3)
      .map((p) => ({ preview: p, key: nextKey(p.url) }));
  }, [previews]);
  if (safe.length === 0) return null;
  return (
    <View style={styles.previewsWrap}>
      {safe.map(({ preview: p, key }) => (
        <Pressable
          key={key}
          style={({ pressed }) => [styles.previewCard, pressed && { opacity: 0.72 }]}
          onPress={() => openMarkdownUrlSafe(p.url)}
        >
          <View style={styles.previewCol}>
            {p.siteName ? (
              <Text style={styles.previewSite} numberOfLines={1}>
                {p.siteName}
              </Text>
            ) : null}
            <Text style={styles.previewTitle} numberOfLines={2}>
              {p.title || p.url}
            </Text>
            {p.description ? (
              <Text style={styles.previewDesc} numberOfLines={2}>
                {p.description}
              </Text>
            ) : null}
          </View>
          {p.imageUrl && /^https?:\/\//i.test(p.imageUrl) ? (
            <Image
              source={{ uri: p.imageUrl }}
              style={styles.previewThumb}
              resizeMode="cover"
              resizeMethod="resize"
            />
          ) : null}
        </Pressable>
      ))}
    </View>
  );
});
