import { Platform, StyleSheet } from "react-native";
import type { ThemePalette } from "../theme";

const MONO_FONT = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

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
    listItemText: { flex: 1, color: bodyColor, fontSize: 14, lineHeight: 20 },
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
