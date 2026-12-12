import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatDateEntityDisplay,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  parseMessageMarkdown,
} from "@lsm/shared/client";
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Clipboard,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { type ThemePalette, useAppTheme } from "../theme";
import type { LinkPreviewDTO } from "../types";

export type { MarkdownBlockNode };

interface InlineMarks {
  underline?: boolean;
  strike?: boolean;
}
const MONO_FONT = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

const decoLine = (
  m: InlineMarks,
): "underline" | "line-through" | "underline line-through" | undefined =>
  m.underline && m.strike
    ? "underline line-through"
    : m.underline
      ? "underline"
      : m.strike
        ? "line-through"
        : undefined;

function plainText(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((n) =>
      n.type === "text"
        ? n.text
        : n.type === "code"
          ? n.code
          : n.type === "link"
            ? n.children
              ? plainText(n.children)
              : n.label
            : n.type === "date"
              ? n.label
              : n.type === "mention"
                ? n.raw
                : plainText(n.children),
    )
    .join("");
}

const openUrlSafe = (url: string) => {
  if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => {});
};

function SpoilerInlineText({
  node,
  isOutgoing,
  keyPrefix,
  styles,
  inheritedMarks,
}: {
  node: Extract<MarkdownInlineNode, { type: "spoiler" }>;
  isOutgoing: boolean;
  keyPrefix: string;
  styles: ReturnType<typeof createStyles>;
  inheritedMarks: InlineMarks;
}) {
  const [revealed, setRevealed] = useState(false);
  if (!revealed) {
    return (
      <Text
        style={styles.spoilerMasked}
        onPress={() => setRevealed(true)}
        accessibilityRole="button"
        accessibilityLabel="Показать скрытый текст"
      >
        {plainText(node.children) || "•••"}
      </Text>
    );
  }
  return (
    <Text
      style={styles.spoilerRevealed}
      onPress={() => setRevealed(false)}
      accessibilityRole="button"
      accessibilityLabel="Скрыть спойлер"
    >
      {renderInlineNodes(node.children, isOutgoing, keyPrefix, styles, inheritedMarks)}
    </Text>
  );
}

function CodeBlockCard({
  language,
  code,
  styles,
  colors,
}: {
  language: string | null;
  code: string;
  styles: ReturnType<typeof createStyles>;
  colors: ThemePalette;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );
  const handleCopy = () => {
    if (typeof Clipboard?.setString !== "function") return;
    Clipboard.setString(code);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1800);
  };
  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>{language || "code"}</Text>
        <Pressable
          hitSlop={8}
          style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.72 }]}
          onPress={handleCopy}
        >
          <Ionicons
            name={copied ? "checkmark" : "copy-outline"}
            size={12}
            color={copied ? colors.success : colors.textMuted}
          />
          <Text style={[styles.copyText, copied && { color: colors.success }]}>
            {copied ? "Скопировано" : "Копировать"}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator>
        <Text selectable style={styles.codeBody}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

function renderInlineNodes(
  nodes: MarkdownInlineNode[],
  isOutgoing: boolean,
  keyPrefix: string,
  styles: ReturnType<typeof createStyles>,
  marks: InlineMarks = {},
): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case "text": {
        const deco = decoLine(marks);
        return (
          <Text
            key={key}
            style={
              deco
                ? [{ textDecorationLine: deco }, marks.strike && styles.strikeOpacity]
                : undefined
            }
          >
            {node.text}
          </Text>
        );
      }
      case "code":
        return <Text key={key} style={styles.inlineCode}>{` ${node.code} `}</Text>;
      case "bold":
        return (
          <Text key={key} style={styles.bold}>
            {renderInlineNodes(node.children, isOutgoing, key, styles, marks)}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={styles.italic}>
            {renderInlineNodes(node.children, isOutgoing, key, styles, marks)}
          </Text>
        );
      case "underline": {
        const next = { ...marks, underline: true };
        return (
          <Text key={key} style={{ textDecorationLine: decoLine(next) ?? "underline" }}>
            {renderInlineNodes(node.children, isOutgoing, key, styles, next)}
          </Text>
        );
      }
      case "strike": {
        const next = { ...marks, strike: true };
        return (
          <Text
            key={key}
            style={[styles.strikeOpacity, { textDecorationLine: decoLine(next) ?? "line-through" }]}
          >
            {renderInlineNodes(node.children, isOutgoing, key, styles, next)}
          </Text>
        );
      }
      case "spoiler":
        return (
          <SpoilerInlineText
            key={key}
            node={node}
            isOutgoing={isOutgoing}
            keyPrefix={key}
            styles={styles}
            inheritedMarks={marks}
          />
        );
      case "link": {
        const next = { ...marks, underline: true };
        return (
          <Text
            key={key}
            style={[styles.link, { textDecorationLine: decoLine(next) ?? "underline" }]}
            onPress={() => openUrlSafe(node.url)}
          >
            {node.children?.length
              ? renderInlineNodes(node.children, isOutgoing, key, styles, next)
              : node.label}
          </Text>
        );
      }
      case "date":
        return (
          <Text
            key={key}
            style={styles.dateEntity}
            onPress={() => {
              const info = formatDateEntityDisplay(node.iso);
              Alert.alert(
                node.label || info.short,
                info.relative ? `${info.full}\n(${info.relative})` : info.full,
              );
            }}
          >
            {node.label}
          </Text>
        );
      case "mention":
        return (
          <Text
            key={key}
            style={[styles.mention, node.isAi && styles.mentionAi, node.isAll && styles.mentionAll]}
          >
            {node.raw}
          </Text>
        );
      default:
        return null;
    }
  });
}

function renderBlocks(
  blocks: MarkdownBlockNode[],
  isOutgoing: boolean,
  keyPrefix: string,
  styles: ReturnType<typeof createStyles>,
  colors: ThemePalette,
): ReactNode[] {
  return blocks.map((b, idx) => {
    const key = `${keyPrefix}-b-${idx}`;
    if (b.type === "code_block")
      return (
        <CodeBlockCard
          key={key}
          language={b.language}
          code={b.code}
          styles={styles}
          colors={colors}
        />
      );
    if (b.type === "blockquote")
      return (
        <View key={key} style={styles.blockquote}>
          {renderBlocks(b.children, isOutgoing, key, styles, colors)}
        </View>
      );
    return (
      <Text key={key} selectable style={styles.paragraph}>
        {renderInlineNodes(b.children, isOutgoing, key, styles)}
      </Text>
    );
  });
}

const MD_CACHE_MAX = 200;
const mdCache = new Map<string, MarkdownBlockNode[]>();
function parseMarkdownCached(content: string): MarkdownBlockNode[] {
  const hit = mdCache.get(content);
  if (hit !== undefined) {
    mdCache.delete(content);
    mdCache.set(content, hit);
    return hit;
  }
  const parsed = parseMessageMarkdown(content);
  if (mdCache.size >= MD_CACHE_MAX) {
    const oldest = mdCache.keys().next().value;
    if (oldest !== undefined) mdCache.delete(oldest);
  }
  mdCache.set(content, parsed);
  return parsed;
}

export const MobileMarkdownText = memo(function MobileMarkdownText({
  content,
  isOutgoing = false,
}: {
  content: string;
  isOutgoing?: boolean;
}) {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(
    () => createStyles(colors, isOutgoing, isDark),
    [colors, isOutgoing, isDark],
  );
  const blocks = useMemo(() => parseMarkdownCached(content), [content]);
  if (blocks.length === 0)
    return (
      <Text selectable style={styles.paragraph}>
        {content}
      </Text>
    );
  return (
    <View style={styles.blocksWrap}>{renderBlocks(blocks, isOutgoing, "md", styles, colors)}</View>
  );
});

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
    const seen = new Map<string, number>();
    return (previews ?? [])
      .filter((p) => /^https?:\/\//i.test(p.url))
      .slice(0, 3)
      .map((p) => {
        const count = (seen.get(p.url) ?? 0) + 1;
        seen.set(p.url, count);
        return { preview: p, key: count === 1 ? p.url : `${p.url}#${count}` };
      });
  }, [previews]);
  if (safe.length === 0) return null;
  return (
    <View style={styles.previewsWrap}>
      {safe.map(({ preview: p, key }) => (
        <Pressable
          key={key}
          style={({ pressed }) => [styles.previewCard, pressed && { opacity: 0.72 }]}
          onPress={() => openUrlSafe(p.url)}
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

const createStyles = (colors: ThemePalette, out: boolean, isDark: boolean) => {
  const mask = isDark ? (out ? "#334866" : "#333c4d") : out ? "#bfd4f8" : "#cbd5e1";
  const accentLeft = out && isDark ? "rgba(255,255,255,0.75)" : colors.primary;
  return StyleSheet.create({
    blocksWrap: { gap: 6 },
    paragraph: { color: out ? colors.outgoingText : colors.text, fontSize: 14, lineHeight: 20 },
    bold: { fontWeight: "700" },
    italic: { fontStyle: "italic" },
    strikeOpacity: { opacity: 0.85 },
    spoilerMasked: { backgroundColor: mask, color: mask },
    spoilerRevealed: {
      backgroundColor: out && isDark ? "rgba(255,255,255,0.14)" : colors.chipBg,
    },
    inlineCode: {
      fontFamily: MONO_FONT,
      fontSize: 12.5,
      backgroundColor: out ? (isDark ? "rgba(0,0,0,0.24)" : "rgba(15,23,42,0.08)") : colors.codeBg,
      color: out ? colors.outgoingText : colors.codeText,
    },
    link: { color: out && isDark ? "#bae6fd" : colors.primary, textDecorationLine: "underline" },
    dateEntity: {
      color: out && isDark ? "#bae6fd" : colors.primary,
      textDecorationLine: "underline",
      textDecorationStyle: "dotted",
      backgroundColor: out && isDark ? "rgba(255,255,255,0.14)" : colors.primarySurface,
    },
    mention: {
      color: out ? (isDark ? "#e0f2fe" : colors.infoText) : colors.infoText,
      fontWeight: "600",
      backgroundColor: out && isDark ? "rgba(255,255,255,0.18)" : colors.infoSurface,
    },
    mentionAi: {
      color: out ? (isDark ? "#ede9fe" : colors.violetText) : colors.violetText,
      backgroundColor: out && isDark ? "rgba(139,92,246,0.34)" : colors.violetSurface,
    },
    mentionAll: {
      color: out ? (isDark ? "#fef3c7" : colors.warningText) : colors.warningText,
      backgroundColor: out && isDark ? "rgba(245,158,11,0.34)" : colors.warningSurface,
    },
    blockquote: {
      borderLeftWidth: 3,
      borderLeftColor: accentLeft,
      paddingLeft: 8,
      paddingVertical: 2,
      backgroundColor: out && isDark ? "rgba(0,0,0,0.16)" : colors.chipBg,
      borderRadius: 4,
      gap: 4,
    },
    codeBlock: {
      backgroundColor: colors.codeBg,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
      marginVertical: 2,
    },
    codeHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      paddingVertical: 5,
      backgroundColor: colors.codeHeaderBg,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    codeLang: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    copyText: { color: colors.textMuted, fontSize: 11, fontWeight: "500" },
    codeBody: {
      fontFamily: MONO_FONT,
      fontSize: 12,
      lineHeight: 17,
      color: colors.codeText,
      padding: 10,
    },
    previewsWrap: { marginTop: 6, gap: 6 },
    previewCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderLeftWidth: 3,
      borderLeftColor: accentLeft,
      backgroundColor: out && isDark ? "rgba(0,0,0,0.2)" : colors.chipBg,
      borderRadius: 8,
      padding: 8,
    },
    previewCol: { flex: 1, minWidth: 0, gap: 2 },
    previewSite: {
      color: out && isDark ? "#bae6fd" : colors.primary,
      fontSize: 10,
      fontWeight: "700",
    },
    previewTitle: {
      color: out ? colors.outgoingText : colors.text,
      fontSize: 12.5,
      fontWeight: "600",
    },
    previewDesc: { color: out ? colors.outgoingTextMuted : colors.textMuted, fontSize: 11 },
    previewThumb: { width: 48, height: 48, borderRadius: 6, backgroundColor: colors.surfaceAlt },
  });
};
