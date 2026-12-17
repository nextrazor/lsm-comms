import {
  type AiMessageSourceDTO,
  CHAT_INLINE_EMOJI_PX,
  formatDateEntityDisplay,
  formatLatexToUnicode,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  type MessageFontFamily,
  type MessageTextAlign,
  splitTextWithEmojis,
} from "@lsm/shared/client";
import { Fragment, memo, type ReactNode, useMemo, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Text, type TextStyle, View } from "react-native";
import { type ThemePalette, useAppTheme } from "../theme";
import { copyText } from "../ui";
import { MobileCheckItem, MobileCodeBlockCard } from "./MobileCodeBlockCard";
import { MobileCustomEmojiGlyph, MobileEmojiGlyph } from "./MobileEmojiGlyph";
import { MobileLinkPreviews } from "./MobileLinkPreviewList";
import {
  createMobileMarkdownStyles as createStyles,
  hashMarkdownSeed,
  makeMarkdownKeyCounter,
  markdownBlockSig,
  markdownInlineSig,
  openMarkdownUrlSafe,
  parseMarkdownCached,
  plainInlineText,
} from "./mobileMarkdownStyles";

export { canEmbedTrailingMeta } from "../lib/mobileChatTelegramHelpers";
export { MobileLinkPreviews };

interface InlineMarks {
  underline?: boolean;
  strike?: boolean;
}

interface InlineRenderOpts {
  isOutgoing: boolean;
  keyPrefix: string;
  styles: ReturnType<typeof createStyles>;
  marks: InlineMarks;
  sources?: AiMessageSourceDTO[];
  currentUserName?: string;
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

function isSelfMention(target: string, currentUserName?: string): boolean {
  if (!currentUserName) return false;
  const full = currentUserName.trim().toLowerCase();
  const norm = target.trim().toLowerCase();
  if (!full || !norm) return false;
  const first = full.split(/\s+/)[0] ?? "";
  return norm === full || (Boolean(first) && norm === first);
}

function SpoilerInlineText({
  node,
  opts,
}: {
  node: Extract<MarkdownInlineNode, { type: "spoiler" }>;
  opts: InlineRenderOpts;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <Text
      style={revealed ? opts.styles.spoilerRevealed : opts.styles.spoilerMasked}
      onPress={() => setRevealed((r) => !r)}
      accessibilityRole="button"
      accessibilityLabel={revealed ? "Скрыть спойлер" : "Показать скрытый текст"}
    >
      {revealed ? renderInlineNodes(node.children, opts) : plainInlineText(node.children) || "•••"}
    </Text>
  );
}

function renderInlineNodes(nodes: MarkdownInlineNode[], opts: InlineRenderOpts): ReactNode[] {
  const { styles, marks, sources, keyPrefix, currentUserName } = opts;
  const nextKey = makeMarkdownKeyCounter(keyPrefix);
  return nodes.map((node) => {
    const key = nextKey(markdownInlineSig(node));
    switch (node.type) {
      case "text": {
        const deco = decoLine(marks);
        const segments = splitTextWithEmojis(node.text);
        const textStyle = deco
          ? [{ textDecorationLine: deco }, marks.strike && styles.strikeOpacity]
          : undefined;
        if (segments.length === 1 && segments[0]?.kind === "text") {
          return (
            <Text key={key} style={textStyle}>
              {node.text}
            </Text>
          );
        }
        const nextSegKey = makeMarkdownKeyCounter(key);
        return (
          <Fragment key={key}>
            {segments.map((seg) =>
              seg.kind === "unicode" ? (
                <MobileEmojiGlyph
                  key={nextSegKey(`e:${seg.emoji}`)}
                  emoji={seg.emoji}
                  size={CHAT_INLINE_EMOJI_PX}
                  animated
                />
              ) : (
                <Text key={nextSegKey(`t:${seg.text.slice(0, 12)}`)} style={textStyle}>
                  {seg.text}
                </Text>
              ),
            )}
          </Fragment>
        );
      }
      case "custom_emoji":
        return (
          <MobileCustomEmojiGlyph
            key={key}
            id={node.id}
            fallback={node.fallback}
            size={CHAT_INLINE_EMOJI_PX}
            clickable={false}
          />
        );
      case "code":
        return <Text key={key} style={styles.inlineCode}>{` ${node.code} `}</Text>;
      case "bold":
        return (
          <Text key={key} style={styles.bold}>
            {renderInlineNodes(node.children, { ...opts, keyPrefix: key })}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={styles.italic}>
            {renderInlineNodes(node.children, { ...opts, keyPrefix: key })}
          </Text>
        );
      case "underline":
        return (
          <Text key={key}>
            {renderInlineNodes(node.children, {
              ...opts,
              keyPrefix: key,
              marks: { ...marks, underline: true },
            })}
          </Text>
        );
      case "strike":
        return (
          <Text key={key}>
            {renderInlineNodes(node.children, {
              ...opts,
              keyPrefix: key,
              marks: { ...marks, strike: true },
            })}
          </Text>
        );
      case "spoiler":
        return <SpoilerInlineText key={key} node={node} opts={{ ...opts, keyPrefix: key }} />;
      case "link":
        return (
          <Text
            key={key}
            style={styles.link}
            onPress={() => openMarkdownUrlSafe(node.url)}
            accessibilityRole="link"
          >
            {node.children
              ? renderInlineNodes(node.children, { ...opts, keyPrefix: key })
              : node.label}
          </Text>
        );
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
                [
                  { text: "Закрыть", style: "cancel" },
                  {
                    text: "Копировать",
                    onPress: () => {
                      void copyText(info.full);
                    },
                  },
                ],
              );
            }}
          >
            {node.label}
          </Text>
        );
      case "mention": {
        const self = !node.isAi && !node.isAll && isSelfMention(node.target, currentUserName);
        return (
          <Text
            key={key}
            style={[
              styles.mention,
              node.isAi && styles.mentionAi,
              node.isAll && styles.mentionAll,
              self && styles.mentionSelf,
            ]}
          >
            {node.raw}
          </Text>
        );
      }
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
                        { text: "Открыть", onPress: () => openMarkdownUrlSafe(src.url) },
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
          <Text
            key={key}
            style={[styles.inlineCode, { fontStyle: "italic" }]}
          >{` ${formatLatexToUnicode(node.tex)} `}</Text>
        );
      default:
        return null;
    }
  });
}

export function resolveMobileFontStyle(
  font?: MessageFontFamily,
  align?: MessageTextAlign,
): TextStyle | undefined {
  const style: TextStyle = {};
  if (font === "serif") style.fontFamily = Platform.OS === "ios" ? "Georgia" : "serif";
  else if (font === "mono") style.fontFamily = Platform.OS === "ios" ? "Menlo" : "monospace";
  else if (font === "rounded")
    style.fontFamily = Platform.OS === "ios" ? "AvenirNext-Medium" : "sans-serif-medium";
  if (align && align !== "left") style.textAlign = align;
  return Object.keys(style).length > 0 ? style : undefined;
}

function ExpandableQuoteCard({
  children,
  styles,
  colors,
}: {
  children: ReactNode;
  styles: ReturnType<typeof createStyles>;
  colors: ThemePalette;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.blockquote}>
      <View style={!expanded ? { maxHeight: 62, overflow: "hidden" } : undefined}>{children}</View>
      <Pressable onPress={() => setExpanded((v) => !v)} hitSlop={6} style={{ marginTop: 4 }}>
        <Text style={{ fontSize: 11.5, fontWeight: "700", color: colors.primary }}>
          {expanded ? "Свернуть цитату" : "Развернуть цитату"}
        </Text>
      </Pressable>
    </View>
  );
}

function renderBlocks(
  blocks: MarkdownBlockNode[],
  opts: {
    isOutgoing: boolean;
    keyPrefix: string;
    persistSeed: string;
    styles: ReturnType<typeof createStyles>;
    colors: ThemePalette;
    isDark: boolean;
    sources?: AiMessageSourceDTO[];
    currentUserName?: string;
    textStyleOverride?: TextStyle;
    trailingSpacerChars?: number;
  },
): ReactNode[] {
  const {
    isOutgoing,
    keyPrefix,
    persistSeed,
    styles,
    colors,
    isDark,
    sources,
    currentUserName,
    trailingSpacerChars,
  } = opts;
  const inlineBase: InlineRenderOpts = {
    isOutgoing,
    keyPrefix,
    styles,
    marks: {},
    sources,
    currentUserName,
  };
  const nextBlockKey = makeMarkdownKeyCounter(keyPrefix);

  return blocks.map((b, blockIdx) => {
    const isLastParagraph = blockIdx === blocks.length - 1 && b.type === "paragraph";
    const key = nextBlockKey(markdownBlockSig(b));
    if (b.type === "code_block") {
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
    }
    if (b.type === "math_block") {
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
          <Text style={[styles.paragraph, { fontStyle: "italic", fontSize: 15 }]}>
            {formatLatexToUnicode(b.tex)}
          </Text>
        </View>
      );
    }
    if (b.type === "heading") {
      return (
        <Text
          key={key}
          style={[b.level <= 2 ? styles.headingLg : styles.headingSm, opts.textStyleOverride]}
        >
          {renderInlineNodes(b.children, { ...inlineBase, keyPrefix: key })}
        </Text>
      );
    }
    if (b.type === "hr") return <View key={key} style={styles.hr} />;
    if (b.type === "list") {
      const nextItemKey = makeMarkdownKeyCounter(`${key}-i`);
      return (
        <View key={key} style={styles.listWrap}>
          {b.items.map((it, itemPos) => {
            const label = plainInlineText(it.children).slice(0, 24);
            const itemKey = nextItemKey(label);
            if (typeof it.checked === "boolean") {
              return (
                <MobileCheckItem
                  key={itemKey}
                  initialChecked={it.checked}
                  persistKey={`${persistSeed}:${itemKey}:${label}`}
                  styles={styles}
                  colors={colors}
                >
                  {renderInlineNodes(it.children, { ...inlineBase, keyPrefix: itemKey })}
                </MobileCheckItem>
              );
            }
            return (
              <View key={itemKey} style={styles.listRow}>
                <Text style={styles.listMarker}>{b.ordered ? `${itemPos + 1}.` : "•"}</Text>
                <Text style={[styles.listItemText, opts.textStyleOverride]}>
                  {renderInlineNodes(it.children, { ...inlineBase, keyPrefix: itemKey })}
                </Text>
              </View>
            );
          })}
        </View>
      );
    }
    if (b.type === "table") {
      const nextHeadKey = makeMarkdownKeyCounter(`${key}-h`);
      const nextRowKey = makeMarkdownKeyCounter(`${key}-r`);
      return (
        <ScrollView key={key} horizontal showsHorizontalScrollIndicator style={styles.tableWrap}>
          <View style={styles.tableInner}>
            <View style={styles.tableHeaderRow}>
              {b.headers.map((h) => {
                const hk = nextHeadKey(plainInlineText(h).slice(0, 20));
                return (
                  <View key={hk} style={styles.tableCell}>
                    <Text style={styles.tableHeaderText}>
                      {renderInlineNodes(h, { ...inlineBase, keyPrefix: hk })}
                    </Text>
                  </View>
                );
              })}
            </View>
            {b.rows.map((row) => {
              const rk = nextRowKey(row.map((c) => plainInlineText(c).slice(0, 12)).join("|"));
              const nextCellKey = makeMarkdownKeyCounter(`${rk}-c`);
              return (
                <View key={rk} style={styles.tableRow}>
                  {row.map((cell) => {
                    const ck = nextCellKey(plainInlineText(cell).slice(0, 16));
                    return (
                      <View key={ck} style={styles.tableCell}>
                        <Text style={styles.tableCellText}>
                          {renderInlineNodes(cell, { ...inlineBase, keyPrefix: ck })}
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
    if (b.type === "blockquote") {
      const inner = renderBlocks(b.children, { ...opts, keyPrefix: key });
      if (b.expandable) {
        return (
          <ExpandableQuoteCard key={key} styles={styles} colors={colors}>
            {inner}
          </ExpandableQuoteCard>
        );
      }
      return (
        <View key={key} style={styles.blockquote}>
          {inner}
        </View>
      );
    }
    return (
      <Text key={key} style={[styles.paragraph, opts.textStyleOverride]}>
        {renderInlineNodes(b.children, { ...inlineBase, keyPrefix: key })}
        {isLastParagraph && trailingSpacerChars ? (
          <Text accessibilityElementsHidden style={{ fontSize: 11, color: "transparent" }}>
            {` ${"\u2007".repeat(Math.max(6, trailingSpacerChars))}\u2060`}
          </Text>
        ) : null}
      </Text>
    );
  });
}

export const MobileMarkdownText = memo(function MobileMarkdownText({
  content,
  sources,
  isOutgoing = false,
  currentUserName,
  persistSeed,
  font,
  align,
  trailingSpacerChars,
}: {
  content: string;
  sources?: AiMessageSourceDTO[];
  isOutgoing?: boolean;
  currentUserName?: string;
  persistSeed?: string;
  font?: MessageFontFamily;
  align?: MessageTextAlign;
  trailingSpacerChars?: number;
}) {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(
    () => createStyles(colors, isOutgoing, isDark),
    [colors, isOutgoing, isDark],
  );
  const textStyleOverride = useMemo(() => resolveMobileFontStyle(font, align), [font, align]);
  const blocks = useMemo(() => parseMarkdownCached(content), [content]);
  const seed = useMemo(() => persistSeed ?? hashMarkdownSeed(content), [persistSeed, content]);
  if (blocks.length === 0)
    return (
      <Text style={[styles.paragraph, textStyleOverride]}>
        {content}
        {trailingSpacerChars ? (
          <Text accessibilityElementsHidden style={{ fontSize: 11, color: "transparent" }}>
            {` ${"\u2007".repeat(Math.max(6, trailingSpacerChars))}\u2060`}
          </Text>
        ) : null}
      </Text>
    );
  return (
    <View style={styles.blocksWrap}>
      {renderBlocks(blocks, {
        isOutgoing,
        keyPrefix: "md",
        persistSeed: seed,
        styles,
        colors,
        isDark,
        sources,
        currentUserName,
        textStyleOverride,
        trailingSpacerChars,
      })}
    </View>
  );
});
