import {
  formatLatexToUnicode,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  parseMessageMarkdown,
} from "@lsm/shared/client";
import { Linking, Platform, StyleSheet } from "react-native";
import { routeInAppLink } from "../lib/inAppLinks";
import type { ThemePalette } from "../theme";

const MONO_FONT = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

export function plainInlineText(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((n) =>
      n.type === "text"
        ? n.text
        : n.type === "code"
          ? n.code
          : n.type === "link"
            ? n.children
              ? plainInlineText(n.children)
              : n.label
            : n.type === "date"
              ? n.label
              : n.type === "custom_emoji"
                ? n.fallback
                : n.type === "mention"
                  ? n.raw
                  : n.type === "citation"
                    ? `[${n.index}]`
                    : n.type === "math"
                      ? formatLatexToUnicode(n.tex)
                      : plainInlineText(n.children),
    )
    .join("");
}

export function hashMarkdownSeed(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function openMarkdownUrlSafe(url: string): void {
  if (routeInAppLink(url)) return;
  if (!/^https?:\/\//i.test(url)) return;
  void Linking.openURL(url).catch(() => {});
}

export function makeMarkdownKeyCounter(prefix: string): (sig: string) => string {
  const seen = new Map<string, number>();
  return (sig: string) => {
    const count = (seen.get(sig) ?? 0) + 1;
    seen.set(sig, count);
    return `${prefix}-${sig}-${count}`;
  };
}

export function markdownInlineSig(node: MarkdownInlineNode): string {
  switch (node.type) {
    case "text":
      return `t:${node.text.slice(0, 12)}`;
    case "code":
      return `c:${node.code.slice(0, 12)}`;
    case "link":
      return `l:${node.url.slice(0, 16)}`;
    case "date":
      return `d:${node.iso}`;
    case "custom_emoji":
      return `ce:${node.id}`;
    case "mention":
      return `m:${node.target}`;
    case "citation":
      return `cit:${node.index}`;
    case "math":
      return `math:${node.tex.slice(0, 12)}`;
    default:
      return `${node.type}:${plainInlineText(node.children).slice(0, 10)}`;
  }
}

export function markdownBlockSig(b: MarkdownBlockNode): string {
  if (b.type === "code_block") return `code:${b.language ?? ""}:${b.code.slice(0, 14)}`;
  if (b.type === "math_block") return `math:${b.tex.slice(0, 14)}`;
  if (b.type === "hr") return "hr";
  if (b.type === "list") return `list:${b.ordered ? "o" : "u"}:${b.items.length}`;
  if (b.type === "table") return `tbl:${b.headers.length}x${b.rows.length}`;
  if (b.type === "blockquote") return `bq:${b.children.length}`;
  if (b.type === "heading") return `h${b.level}:${plainInlineText(b.children).slice(0, 12)}`;
  return `p:${plainInlineText(b.children).slice(0, 12)}`;
}

const MD_CACHE_MAX = 200;
const mdCache = new Map<string, MarkdownBlockNode[]>();

export function parseMarkdownCached(content: string): MarkdownBlockNode[] {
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

export const createMobileMarkdownStyles = (colors: ThemePalette, out: boolean, isDark: boolean) => {
  const mask = isDark ? (out ? "#334866" : "#333c4d") : out ? "#bfd4f8" : "#cbd5e1";
  const accentLeft = out && isDark ? "rgba(255,255,255,0.75)" : colors.primary;
  const bodyColor = out ? colors.outgoingText : colors.text;
  return StyleSheet.create({
    blocksWrap: { gap: 6 },
    paragraph: { color: bodyColor, fontSize: 14, lineHeight: 20 },
    headingLg: {
      color: bodyColor,
      fontSize: 15.5,
      fontWeight: "700",
      lineHeight: 21,
      marginTop: 4,
    },
    headingSm: { color: bodyColor, fontSize: 14, fontWeight: "700", lineHeight: 19, marginTop: 2 },
    hr: { height: 1, backgroundColor: colors.surfaceBorder, marginVertical: 4 },
    listWrap: { gap: 4 },
    listRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
    listMarker: { color: colors.textMuted, fontSize: 13.5, lineHeight: 20, minWidth: 16 },
    listItemText: { flexShrink: 1, color: bodyColor, fontSize: 14, lineHeight: 20 },
    tableWrap: {
      marginVertical: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      backgroundColor: colors.surfaceAlt,
    },
    tableInner: { minWidth: 240 },
    tableHeaderRow: {
      flexDirection: "row",
      backgroundColor: colors.chipBg,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    tableRow: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    tableCell: { minWidth: 96, maxWidth: 180, paddingHorizontal: 8, paddingVertical: 6 },
    tableHeaderText: { color: bodyColor, fontSize: 12, fontWeight: "700" },
    tableCellText: { color: bodyColor, fontSize: 12, lineHeight: 17 },
    citation: { color: colors.primary, fontSize: 11.5, fontWeight: "700" },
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
    mentionSelf: {
      color: out ? (isDark ? "#dcfce7" : colors.successText) : colors.successText,
      fontWeight: "700",
      backgroundColor: out && isDark ? "rgba(16,185,129,0.36)" : colors.successSurface,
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
    codeLang: { color: colors.textMuted, fontSize: 11, fontWeight: "600", flexShrink: 1 },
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
    previewCol: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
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
