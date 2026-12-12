import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps } from "react";
import { Platform, StyleSheet } from "react-native";
import { useAppTheme, type ThemePalette } from "../theme";

export type IoniconName = ComponentProps<typeof Ionicons>["name"];

export const PERF_FLATLIST_PROPS = {
  windowSize: 7,
  maxToRenderPerBatch: 10,
  initialNumToRender: 15,
  updateCellsBatchingPeriod: 50,
  removeClippedSubviews: Platform.OS === "android",
} as const;

export function createThemedStyles<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(
  factory: (colors: ThemePalette) => T,
): () => T {
  const cache = new WeakMap<ThemePalette, T>();
  return () => {
    const { colors } = useAppTheme();
    let styles = cache.get(colors);
    if (!styles) {
      styles = StyleSheet.create(factory(colors)) as T;
      cache.set(colors, styles);
    }
    return styles;
  };
}
