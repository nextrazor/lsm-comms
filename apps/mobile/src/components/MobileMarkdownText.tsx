import {
  type AiMessageSourceDTO,
  formatDateEntityDisplay,
  formatLatexToUnicode,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  parseMessageMarkdown,
} from "@lsm/shared/client";
import { memo, type ReactNode, useMemo, useState } from "react";
import { Alert, Image, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { type ThemePalette, useAppTheme } from "../theme";
import type { LinkPreviewDTO } from "../types";
import { MobileCheckItem, MobileCodeBlockCard } from "./MobileCodeBlockCard";
import { createMobileMarkdownStyles as createStyles } from "./mobileMarkdownStyles";

export type { MarkdownBlockNode };

interface InlineMarks {
  underline?: boolean;
  strike?: boolean;
}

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
                : n.type === "citation"
                  ? `[${n.index}]`
                  : n.type === "math"
                    ? formatLatexToUnicode(n.tex)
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

function renderInlineNodes(
  nodes: MarkdownInlineNode[],
  isOutgoing: boolean,
  keyPrefix: string,
  styles: ReturnType<typeof createStyles>,
  marks: InlineMarks = {},
  sources?: AiMessageSourceDTO[],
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
      case "citation": {
        const src = sources?.find((s) => s.index === node.index);
        return (
          <Text
            key={key}
            style={styles.citation}
            onPress={
              src
                ? () =>
                    Alert.alert(
                      src.title || src.domain || `Источник [${node.index}]`,
                      [src.domain, src.snippet, src.url].filter(Boolean).join("\n\n"),
                      [
                        { text: "Закрыть", style: "cancel" },
                        { text: "Открыть", onPress: () => openUrlSafe(src.url) },
                      ],
                    )
                : undefined
            }
          >
            {` [${node.index}]`}
          </Text>
        );
      }
      case "math":
        return (
          <Text key={key} style={[styles.inlineCode, { fontStyle: "italic" }]}>
            {` ${formatLatexToUnicode(node.tex)} `}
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
  isDark: boolean,
  sources?: AiMessageSourceDTO[],
): ReactNode[] {
  return blocks.map((b, idx) => {
    const key = `${keyPrefix}-b-${idx}`;
    if (b.type === "code_block")
      return (
        <MobileCodeBlockCard
          key={key}
          language={b.language}
          code={b.code}
          styles={styles}
          colors={colors}
          isDark={isDark}
        />
      );
    if (b.type === "math_block")
      return (
        <View
          key={key}
          style={{
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.surfaceBorder,
            backgroundColor: colors.surfaceAlt,
            paddingVertical: 10,
            paddingHorizontal: 12,
            alignItems: "center",
          }}
        >
          <Text selectable style={[styles.paragraph, { fontStyle: "italic", fontSize: 15 }]}>
            {formatLatexToUnicode(b.tex)}
          </Text>
        </View>
      );
    if (b.type === "heading")
      return (
        <Text key={key} selectable style={b.level <= 2 ? styles.headingLg : styles.headingSm}>
          {renderInlineNodes(b.children, isOutgoing, key, styles, {}, sources)}
        </Text>
      );
    if (b.type === "hr") return <View key={key} style={styles.hr} />;
    if (b.type === "list") {
      const seenItems = new Map<string, number>();
      return (
        <View key={key} style={styles.listWrap}>
          {b.items.map((it, itemIdx) => {
            const label = plainText(it.children).slice(0, 24);
            const count = (seenItems.get(label) ?? 0) + 1;
            seenItems.set(label, count);
            const itemKey = `${key}-i-${label}-${count}`;
            if (typeof it.checked === "boolean") {
              return (
                <MobileCheckItem
                  key={itemKey}
                  initialChecked={it.checked}
                  persistKey={`${itemKey}:${label}`}
                  styles={styles}
                  colors={colors}
                >
                  {renderInlineNodes(it.children, isOutgoing, itemKey, styles, {}, sources)}
                </MobileCheckItem>
              );
            }
            return (
              <View key={itemKey} style={styles.listRow}>
                <Text style={styles.listMarker}>{b.ordered ? `${itemIdx + 1}.` : "•"}</Text>
                <Text selectable style={styles.listItemText}>
                  {renderInlineNodes(it.children, isOutgoing, itemKey, styles, {}, sources)}
                </Text>
              </View>
            );
          })}
        </View>
      );
    }
    if (b.type === "table") {
      const seenHead = new Map<string, number>();
      const seenRow = new Map<string, number>();
      return (
        <ScrollView key={key} horizontal showsHorizontalScrollIndicator style={styles.tableWrap}>
          <View style={styles.tableInner}>
            <View style={styles.tableHeaderRow}>
              {b.headers.map((h) => {
                const label = plainText(h).slice(0, 20);
                const count = (seenHead.get(label) ?? 0) + 1;
                seenHead.set(label, count);
                const hk = `${key}-h-${label}-${count}`;
                return (
                  <View key={hk} style={styles.tableCell}>
                    <Text selectable style={styles.tableHeaderText}>
                      {renderInlineNodes(h, isOutgoing, hk, styles, {}, sources)}
                    </Text>
                  </View>
                );
              })}
            </View>
            {b.rows.map((row) => {
              const rowSig = row.map((c) => plainText(c).slice(0, 12)).join("|");
              const rCount = (seenRow.get(rowSig) ?? 0) + 1;
              seenRow.set(rowSig, rCount);
              const rk = `${key}-r-${rowSig}-${rCount}`;
              const seenCell = new Map<string, number>();
              return (
                <View key={rk} style={styles.tableRow}>
                  {row.map((cell) => {
                    const cSig = plainText(cell).slice(0, 16);
                    const cCount = (seenCell.get(cSig) ?? 0) + 1;
                    seenCell.set(cSig, cCount);
                    const ck = `${rk}-c-${cSig}-${cCount}`;
                    return (
                      <View key={ck} style={styles.tableCell}>
                        <Text selectable style={styles.tableCellText}>
                          {renderInlineNodes(cell, isOutgoing, ck, styles, {}, sources)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              );
            })}
          </View>
        </ScrollView>
      );
    }
    if (b.type === "blockquote")
      return (
        <View key={key} style={styles.blockquote}>
          {renderBlocks(b.children, isOutgoing, key, styles, colors, isDark, sources)}
        </View>
      );
    return (
      <Text key={key} selectable style={styles.paragraph}>
        {renderInlineNodes(b.children, isOutgoing, key, styles, {}, sources)}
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
  sources,
  isOutgoing = false,
}: {
  content: string;
  sources?: AiMessageSourceDTO[];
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
    <View style={styles.blocksWrap}>
      {renderBlocks(blocks, isOutgoing, "md", styles, colors, isDark, sources)}
    </View>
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
