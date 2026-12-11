import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { Ionicons } from "@expo/vector-icons";
import {
  parseMobileMarkdown,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "../mobileMarkdownParser";
import { formatDateEntityDisplay } from "../textFormatting";
import { useAppTheme, type ThemePalette } from "../theme";
import type { LinkPreviewDTO } from "../types";

export { parseMobileMarkdown, type MarkdownBlockNode, type MarkdownInlineNode };

interface InlineMarks {
  underline?: boolean;
  strike?: boolean;
}

function computeTextDecoration(
  marks: InlineMarks,
): "underline" | "line-through" | "underline line-through" | undefined {
  if (marks.underline && marks.strike) return "underline line-through";
  if (marks.underline) return "underline";
  if (marks.strike) return "line-through";
  return undefined;
}

function extractPlainTextFromNodes(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text":
          return n.text;
        case "code":
          return n.code;
        case "link":
          return n.children ? extractPlainTextFromNodes(n.children) : n.label;
        case "date":
          return n.label;
        case "mention":
          return n.raw;
        case "bold":
        case "italic":
        case "underline":
        case "strike":
        case "spoiler":
          return extractPlainTextFromNodes(n.children);
      }
    })
    .join("");
}

function openExternalUrlSafe(rawUrl: string): void {
  if (!/^https?:\/\//i.test(rawUrl)) return;
  void Linking.openURL(rawUrl).catch(() => {});
}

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
    const plain = extractPlainTextFromNodes(node.children) || "•••";
    return (
      <Text
        style={styles.spoilerMasked}
        onPress={() => setRevealed(true)}
        accessibilityRole="button"
        accessibilityLabel="Показать скрытый текст"
      >
        {plain}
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

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = () => {
    if (typeof Clipboard?.setString === "function") {
      Clipboard.setString(code);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeBlockHeader}>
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
        <Text selectable style={styles.codeBlockBody}>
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
  inheritedMarks: InlineMarks = {},
): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case "text": {
        const deco = computeTextDecoration(inheritedMarks);
        return (
          <Text
            key={key}
            style={
              deco
                ? [{ textDecorationLine: deco }, inheritedMarks.strike && styles.strikeOpacity]
                : undefined
            }
          >
            {node.text}
          </Text>
        );
      }
      case "code":
        return (
          <Text key={key} style={styles.inlineCode}>
            {` ${node.code} `}
          </Text>
        );
      case "bold":
        return (
          <Text key={key} style={styles.bold}>
            {renderInlineNodes(node.children, isOutgoing, key, styles, inheritedMarks)}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={styles.italic}>
            {renderInlineNodes(node.children, isOutgoing, key, styles, inheritedMarks)}
          </Text>
        );
      case "underline": {
        const nextMarks: InlineMarks = { ...inheritedMarks, underline: true };
        const deco = computeTextDecoration(nextMarks);
        return (
          <Text key={key} style={deco ? { textDecorationLine: deco } : styles.underline}>
            {renderInlineNodes(node.children, isOutgoing, key, styles, nextMarks)}
          </Text>
        );
      }
      case "strike": {
        const nextMarks: InlineMarks = { ...inheritedMarks, strike: true };
        const deco = computeTextDecoration(nextMarks);
        return (
          <Text
            key={key}
            style={[styles.strikeOpacity, deco ? { textDecorationLine: deco } : styles.strike]}
          >
            {renderInlineNodes(node.children, isOutgoing, key, styles, nextMarks)}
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
            inheritedMarks={inheritedMarks}
          />
        );
      case "link": {
        const nextMarks: InlineMarks = { ...inheritedMarks, underline: true };
        const deco = computeTextDecoration(nextMarks) ?? "underline";
        return (
          <Text
            key={key}
            style={[styles.link, isOutgoing && styles.linkOutgoing, { textDecorationLine: deco }]}
            onPress={() => openExternalUrlSafe(node.url)}
          >
            {node.children && node.children.length > 0
              ? renderInlineNodes(node.children, isOutgoing, key, styles, nextMarks)
              : node.label}
          </Text>
        );
      }
      case "date":
        return (
          <Text
            key={key}
            style={[styles.dateEntity, isOutgoing && styles.dateEntityOutgoing]}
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
            style={[
              styles.mention,
              node.isAi && styles.mentionAi,
              node.isAll && styles.mentionAll,
            ]}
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
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-b-${idx}`;
    if (block.type === "code_block") {
      return (
        <CodeBlockCard
          key={key}
          language={block.language}
          code={block.code}
          styles={styles}
          colors={colors}
        />
      );
    }
    if (block.type === "blockquote") {
      return (
        <View key={key} style={styles.blockquote}>
          {renderBlocks(block.children, isOutgoing, key, styles, colors)}
        </View>
      );
    }
    return (
      <Text key={key} selectable style={styles.paragraph}>
        {renderInlineNodes(block.children, isOutgoing, key, styles)}
      </Text>
    );
  });
}

export function MobileMarkdownText({
  content,
  isOutgoing = false,
}: {
  content: string;
  isOutgoing?: boolean;
}) {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isOutgoing, isDark), [colors, isOutgoing, isDark]);
  const blocks = parseMobileMarkdown(content);
  if (blocks.length === 0) {
    return (
      <Text selectable style={styles.paragraph}>
        {content}
      </Text>
    );
  }
  return (
    <View style={styles.blocksWrap}>
      {renderBlocks(blocks, isOutgoing, "md", styles, colors)}
    </View>
  );
}

export function MobileLinkPreviews({
  previews,
  isOutgoing = false,
}: {
  previews?: LinkPreviewDTO[];
  isOutgoing?: boolean;
}) {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isOutgoing, isDark), [colors, isOutgoing, isDark]);
  if (!previews || previews.length === 0) return null;
  const safePreviews = previews.filter((p) => /^https?:\/\//i.test(p.url)).slice(0, 3);
  if (safePreviews.length === 0) return null;

  return (
    <View style={styles.previewsWrap}>
      {safePreviews.map((p, idx) => (
        <Pressable
          key={`${p.url}-${idx}`}
          style={({ pressed }) => [styles.previewCard, pressed && { opacity: 0.72 }]}
          onPress={() => openExternalUrlSafe(p.url)}
        >
          <View style={styles.previewTextCol}>
            {Boolean(p.siteName) && (
              <Text style={styles.previewSite} numberOfLines={1}>
                {p.siteName}
              </Text>
            )}
            <Text style={styles.previewTitle} numberOfLines={2}>
              {p.title || p.url}
            </Text>
            {Boolean(p.description) && (
              <Text style={styles.previewDesc} numberOfLines={2}>
                {p.description}
              </Text>
            )}
          </View>
          {Boolean(p.imageUrl && /^https?:\/\//i.test(p.imageUrl)) && (
            <Image
              source={{ uri: p.imageUrl! }}
              style={styles.previewThumb}
              resizeMode="cover"
            />
          )}
        </Pressable>
      ))}
    </View>
  );
}

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

const createStyles = (colors: ThemePalette, isOutgoing: boolean, isDark: boolean) => {
  const spoilerSolidMask = isDark
    ? isOutgoing
      ? "#334866"
      : "#333c4d"
    : isOutgoing
      ? "#bfd4f8"
      : "#cbd5e1";

  return StyleSheet.create({
    blocksWrap: {
      gap: 6,
    },
    paragraph: {
      color: isOutgoing ? colors.outgoingText : colors.text,
      fontSize: 14,
      lineHeight: 20,
    },
    bold: {
      fontWeight: "700",
    },
    italic: {
      fontStyle: "italic",
    },
    underline: {
      textDecorationLine: "underline",
    },
    strike: {
      textDecorationLine: "line-through",
    },
    strikeOpacity: {
      opacity: 0.85,
    },
    spoilerMasked: {
      backgroundColor: spoilerSolidMask,
      color: spoilerSolidMask,
    },
    spoilerRevealed: {
      backgroundColor: isOutgoing ? "rgba(255,255,255,0.14)" : colors.chipBg,
    },
    inlineCode: {
      fontFamily: MONO_FONT,
      fontSize: 12.5,
      backgroundColor: isOutgoing ? "rgba(0,0,0,0.24)" : colors.codeBg,
      color: isOutgoing ? "#ffffff" : colors.codeText,
    },
    link: {
      color: colors.primary,
      textDecorationLine: "underline",
    },
    linkOutgoing: {
      color: isDark ? "#bae6fd" : colors.primary,
    },
    dateEntity: {
      color: colors.primary,
      textDecorationLine: "underline",
      textDecorationStyle: "dotted",
      backgroundColor: colors.primarySurface,
    },
    dateEntityOutgoing: {
      color: isDark ? "#bae6fd" : colors.primary,
      backgroundColor: isDark ? "rgba(255,255,255,0.14)" : colors.primarySurface,
    },
    mention: {
      color: isOutgoing ? (isDark ? "#e0f2fe" : colors.infoText) : colors.infoText,
      fontWeight: "600",
      backgroundColor: isOutgoing ? "rgba(255,255,255,0.18)" : colors.infoSurface,
    },
    mentionAi: {
      color: isOutgoing ? (isDark ? "#ede9fe" : colors.violetText) : colors.violetText,
      backgroundColor: isOutgoing ? "rgba(139,92,246,0.34)" : colors.violetSurface,
    },
    mentionAll: {
      color: isOutgoing ? (isDark ? "#fef3c7" : colors.warningText) : colors.warningText,
      backgroundColor: isOutgoing ? "rgba(245,158,11,0.34)" : colors.warningSurface,
    },
    blockquote: {
      borderLeftWidth: 3,
      borderLeftColor: isOutgoing ? (isDark ? "rgba(255,255,255,0.75)" : colors.primary) : colors.primary,
      paddingLeft: 8,
      paddingVertical: 2,
      backgroundColor: isOutgoing ? (isDark ? "rgba(0,0,0,0.16)" : colors.chipBg) : colors.chipBg,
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
    codeBlockHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      paddingVertical: 5,
      backgroundColor: colors.codeHeaderBg,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    codeLang: {
      color: colors.textMuted,
      fontSize: 11,
      fontWeight: "600",
    },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    copyText: {
      color: colors.textMuted,
      fontSize: 11,
      fontWeight: "500",
    },
    codeBlockBody: {
      fontFamily: MONO_FONT,
      fontSize: 12,
      lineHeight: 17,
      color: colors.codeText,
      padding: 10,
    },
    previewsWrap: {
      marginTop: 6,
      gap: 6,
    },
    previewCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderLeftWidth: 3,
      borderLeftColor: isOutgoing ? (isDark ? "rgba(255,255,255,0.75)" : colors.primary) : colors.primary,
      backgroundColor: isOutgoing ? (isDark ? "rgba(0,0,0,0.2)" : colors.chipBg) : colors.chipBg,
      borderRadius: 8,
      padding: 8,
    },
    previewTextCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    previewSite: {
      color: isOutgoing ? (isDark ? "#bae6fd" : colors.primary) : colors.primary,
      fontSize: 10,
      fontWeight: "700",
    },
    previewTitle: {
      color: isOutgoing ? colors.outgoingText : colors.text,
      fontSize: 12.5,
      fontWeight: "600",
    },
    previewDesc: {
      color: isOutgoing ? colors.outgoingTextMuted : colors.textMuted,
      fontSize: 11,
    },
    previewThumb: {
      width: 48,
      height: 48,
      borderRadius: 6,
      backgroundColor: colors.surfaceAlt,
    },
  });
};
