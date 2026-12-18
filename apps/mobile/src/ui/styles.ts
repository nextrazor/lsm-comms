import type Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps } from "react";
import { Platform, StyleSheet } from "react-native";
import { RADII, type ThemePalette, useAppTheme } from "../theme";

export type IoniconName = ComponentProps<typeof Ionicons>["name"];

export const PERF_FLATLIST_PROPS = {
  windowSize: 7,
  maxToRenderPerBatch: 10,
  initialNumToRender: 15,
  updateCellsBatchingPeriod: 50,
  removeClippedSubviews: Platform.OS === "android",
} as const;

export function createThemedStyles<
  T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<Record<string, never>>,
>(factory: (colors: ThemePalette, isDark: boolean) => T): () => T {
  const cache = new WeakMap<ThemePalette, T>();
  return () => {
    const { colors, isDark } = useAppTheme();
    let styles = cache.get(colors);
    if (!styles) {
      styles = StyleSheet.create(factory(colors, isDark)) as T;
      cache.set(colors, styles);
    }
    return styles;
  };
}

export const useControlStyles = createThemedStyles((colors, isDark) => ({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: RADII.lg,
  },
  btnXs: { paddingHorizontal: 10, paddingVertical: 6, minHeight: 34, borderRadius: RADII.sm },
  btnSm: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: RADII.md },
  btnMd: { paddingHorizontal: 14, paddingVertical: 10 },
  btnLg: { paddingHorizontal: 18, paddingVertical: 12.5 },
  btnFull: { width: "100%" },
  btnText: { fontWeight: "600" },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.76 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  badgeXs: { paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontWeight: "600" },
  badgeTextXs: { fontSize: 10 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 6 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    padding: 14,
  },
  cardElevated: { backgroundColor: colors.surface },
  cardNoPad: { padding: 0 },
  secHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  secLeft: { flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 },
  secText: { flex: 1, minWidth: 0 },
  secTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  secSub: { color: colors.textMuted, fontSize: 11.5 },
  fieldWrap: { gap: 5 },
  fieldLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: RADII.md,
    paddingHorizontal: 12,
  },
  input: { flex: 1, color: colors.text, fontSize: 14, paddingVertical: 9.5 },
  inputMulti: { minHeight: 74, textAlignVertical: "top" },
  fieldErr: { color: colors.dangerText, fontSize: 11.5 },
  fieldHint: { color: colors.textDim, fontSize: 11.5 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 11,
    height: 38,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 13.5, paddingVertical: 0 },
  segWrap: {
    flexDirection: "row",
    backgroundColor: colors.bg,
    borderRadius: 11,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  segItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  segScrollContent: {
    flexDirection: "row",
    flexGrow: 1,
    gap: 3,
  },
  segItemScroll: {
    flex: 0,
    flexGrow: 1,
    flexShrink: 0,
    paddingHorizontal: 11,
  },
  segActive: isDark
    ? {
        backgroundColor: "rgba(255, 255, 255, 0.14)",
        borderWidth: 1,
        borderColor: "rgba(255, 255, 255, 0.14)",
      }
    : {
        backgroundColor: "#ffffff",
        borderWidth: 1,
        borderColor: "rgba(15, 23, 42, 0.07)",
        shadowColor: "#0f172a",
        shadowOpacity: 0.08,
        shadowRadius: 2,
        shadowOffset: { width: 0, height: 1 },
        elevation: 1,
      },
  segText: { color: colors.textMuted, fontSize: 12.5, fontWeight: "600" },
  chipRow: { flexDirection: "row", gap: 6, alignItems: "center" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.primaryText },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  switchText: { flex: 1, gap: 2 },
  switchLabel: { color: colors.text, fontSize: 14, fontWeight: "500" },
  switchSub: { color: colors.textMuted, fontSize: 12 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADII.lg,
    borderWidth: 1,
  },
  bannerText: { flex: 1, fontSize: 12.5, lineHeight: 17 },
  bannerAction: { fontSize: 12.5, fontWeight: "700" },
}));
