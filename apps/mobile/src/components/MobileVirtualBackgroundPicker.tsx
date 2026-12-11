import React, { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAppTheme } from "../theme";
import {
  getMobileVirtualBackgroundsByPack,
  isMobileMemeBackground,
  MOBILE_VIRTUAL_BACKGROUND_PACK_META,
  resolveMobileVirtualBackgroundUrl,
  type MobileVirtualBackgroundPack,
  type MobileVirtualBackgroundSelection,
} from "../virtualBackgrounds";

export interface MobileVirtualBackgroundPickerProps {
  serverUrl: string;
  selection: MobileVirtualBackgroundSelection;
  allowMemeBackgrounds: boolean;
  onChange: (next: MobileVirtualBackgroundSelection) => void;
  testIDPrefix?: string;
}

export function MobileVirtualBackgroundPicker({
  serverUrl,
  selection,
  allowMemeBackgrounds,
  onChange,
  testIDPrefix = "mobile-bg",
}: MobileVirtualBackgroundPickerProps) {
  const { colors } = useAppTheme();
  const [pack, setPack] = useState<MobileVirtualBackgroundPack>(() =>
    allowMemeBackgrounds && isMobileMemeBackground(selection.presetId) ? "meme" : "serious",
  );

  const effectivePack: MobileVirtualBackgroundPack = allowMemeBackgrounds ? pack : "serious";
  const presets = useMemo(
    () => getMobileVirtualBackgroundsByPack(effectivePack),
    [effectivePack],
  );

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Виртуальный фон</Text>
        <Text style={[styles.sectionHint, { color: colors.textMuted }]}>
          {MOBILE_VIRTUAL_BACKGROUND_PACK_META[effectivePack].audienceLabel}
        </Text>
      </View>

      {/* Mode quick pills */}
      <View style={styles.modeRow}>
        <Pressable
          testID={`${testIDPrefix}-mode-none`}
          onPress={() => onChange({ mode: "none", presetId: null })}
          style={({ pressed }) => [
            styles.modeBtn,
            {
              backgroundColor: selection.mode === "none" ? colors.primary : colors.bg,
              borderColor: selection.mode === "none" ? colors.primary : colors.surfaceBorder,
            },
            pressed && { opacity: 0.72 },
          ]}
        >
          <Text
            style={[
              styles.modeBtnText,
              { color: selection.mode === "none" ? "#fff" : colors.text },
            ]}
          >
            Без фона
          </Text>
        </Pressable>

        <Pressable
          testID={`${testIDPrefix}-mode-blur`}
          onPress={() => onChange({ mode: "blur", presetId: null })}
          style={({ pressed }) => [
            styles.modeBtn,
            {
              backgroundColor: selection.mode === "blur" ? colors.primary : colors.bg,
              borderColor: selection.mode === "blur" ? colors.primary : colors.surfaceBorder,
            },
            pressed && { opacity: 0.72 },
          ]}
        >
          <Text
            style={[
              styles.modeBtnText,
              { color: selection.mode === "blur" ? "#fff" : colors.text },
            ]}
          >
            Размытие
          </Text>
        </Pressable>
      </View>

      {/* Pack switcher */}
      {allowMemeBackgrounds ? (
        <View
          style={[
            styles.packTabs,
            { backgroundColor: colors.bg, borderColor: colors.surfaceBorder },
          ]}
        >
          {(["serious", "meme"] as const).map((packId) => {
            const active = effectivePack === packId;
            const count = getMobileVirtualBackgroundsByPack(packId).length;
            return (
              <Pressable
                key={packId}
                testID={`${testIDPrefix}-pack-${packId}`}
                onPress={() => setPack(packId)}
                style={[
                  styles.packTab,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <Text
                  style={[
                    styles.packTabText,
                    { color: active ? "#fff" : colors.textMuted },
                  ]}
                >
                  {MOBILE_VIRTUAL_BACKGROUND_PACK_META[packId].label} ({count})
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Text
          testID={`${testIDPrefix}-pack-external-only`}
          style={[styles.externalOnlyText, { color: colors.textMuted }]}
        >
          {MOBILE_VIRTUAL_BACKGROUND_PACK_META.serious.label} (
          {getMobileVirtualBackgroundsByPack("serious").length})
        </Text>
      )}

      {/* Horizontal scrollable 2-row thumbnail rail */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.railContent}
      >
        {presets.map((item) => {
          const selected = selection.mode === "image" && selection.presetId === item.id;
          return (
            <Pressable
              key={item.id}
              testID={`${testIDPrefix}-preset-${item.id}`}
              onPress={() => onChange({ mode: "image", presetId: item.id })}
              style={({ pressed }) => [
                styles.thumbCard,
                {
                  borderColor: selected ? colors.primary : colors.surfaceBorder,
                  backgroundColor: colors.bg,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Image
                source={{ uri: resolveMobileVirtualBackgroundUrl(serverUrl, item.path) }}
                style={styles.thumbImage}
                resizeMode="cover"
              />
              <View style={styles.thumbOverlay}>
                <Text style={styles.thumbLabel} numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
              {selected && (
                <View style={[styles.checkBadge, { backgroundColor: colors.primary }]}>
                  <Ionicons name="checkmark" size={12} color="#fff" />
                </View>
              )}
            </Pressable>
          );
        })}
      </ScrollView>

      <Text style={[styles.platformNote, { color: colors.textMuted }]}>
        Выбор фона сохраняется в профиле устройства. Замена фона камеры в реальном времени сейчас
        работает в Web и Desktop; нативная ML-сегментация для Android/iOS запланирована следующим
        этапом.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  sectionHint: {
    fontSize: 11,
  },
  modeRow: {
    flexDirection: "row",
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
  },
  modeBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  packTabs: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  packTab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: "center",
  },
  packTabText: {
    fontSize: 12,
    fontWeight: "600",
  },
  externalOnlyText: {
    fontSize: 12,
    fontWeight: "600",
  },
  railContent: {
    gap: 10,
    paddingVertical: 2,
  },
  thumbCard: {
    width: 132,
    height: 76,
    borderRadius: 10,
    borderWidth: 1.5,
    overflow: "hidden",
    position: "relative",
  },
  thumbImage: {
    width: "100%",
    height: "100%",
  },
  thumbOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 6,
    paddingVertical: 4,
    backgroundColor: "rgba(0,0,0,0.62)",
  },
  thumbLabel: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "600",
  },
  checkBadge: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  platformNote: {
    fontSize: 11,
    lineHeight: 15,
  },
});
