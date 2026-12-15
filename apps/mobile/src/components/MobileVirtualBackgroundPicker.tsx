import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";
import {
  getMobileVirtualBackgroundsByPack,
  isMobileMemeBackground,
  MOBILE_VIRTUAL_BACKGROUND_PACK_META,
  type MobileVirtualBackgroundPack,
  type MobileVirtualBackgroundSelection,
  resolveMobileVirtualBackgroundUrl,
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
  const s = useStyles();
  const [pack, setPack] = useState<MobileVirtualBackgroundPack>(() =>
    allowMemeBackgrounds && isMobileMemeBackground(selection.presetId) ? "meme" : "serious",
  );
  const effectivePack: MobileVirtualBackgroundPack = allowMemeBackgrounds ? pack : "serious";
  const presets = useMemo(() => getMobileVirtualBackgroundsByPack(effectivePack), [effectivePack]);

  return (
    <View style={s.container}>
      <View style={s.headerRow}>
        <Text style={s.title}>Виртуальный фон</Text>
        <Text style={s.hint}>
          {MOBILE_VIRTUAL_BACKGROUND_PACK_META[effectivePack].audienceLabel}
        </Text>
      </View>
      <View style={s.modeRow}>
        {[
          { id: "none" as const, label: "Без фона", icon: "ban-outline" as const },
          { id: "blur" as const, label: "Размытие", icon: "sparkles-outline" as const },
        ].map((m) => {
          const active = selection.mode === m.id;
          return (
            <Pressable
              key={m.id}
              testID={`${testIDPrefix}-mode-${m.id}`}
              onPress={() => onChange({ mode: m.id, presetId: null })}
              style={({ pressed }) => [
                s.modeBtn,
                active && s.modeActive,
                pressed && { opacity: 0.78 },
              ]}
            >
              <Ionicons
                name={m.icon}
                size={15}
                color={active ? colors.primary : colors.textMuted}
              />
              <Text style={[s.modeText, active && s.modeTextActive]}>{m.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {allowMemeBackgrounds ? (
        <View style={s.packTabs}>
          {(["serious", "meme"] as const).map((packId) => {
            const active = effectivePack === packId;
            return (
              <Pressable
                key={packId}
                testID={`${testIDPrefix}-pack-${packId}`}
                onPress={() => setPack(packId)}
                style={[s.packTab, active && s.packTabActive]}
              >
                <Text style={[s.packTabText, active && { color: "#fff" }]}>
                  {MOBILE_VIRTUAL_BACKGROUND_PACK_META[packId].label} (
                  {getMobileVirtualBackgroundsByPack(packId).length})
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Text testID={`${testIDPrefix}-pack-external-only`} style={s.externalOnly}>
          {MOBILE_VIRTUAL_BACKGROUND_PACK_META.serious.label} (
          {getMobileVirtualBackgroundsByPack("serious").length})
        </Text>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}>
        {presets.map((item) => {
          const selected = selection.mode === "image" && selection.presetId === item.id;
          return (
            <Pressable
              key={item.id}
              testID={`${testIDPrefix}-preset-${item.id}`}
              onPress={() => onChange({ mode: "image", presetId: item.id })}
              style={({ pressed }) => [
                s.thumbCard,
                selected && { borderColor: colors.primary },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Image
                source={{ uri: resolveMobileVirtualBackgroundUrl(serverUrl, item.thumbUrl) }}
                style={s.thumbImg}
                resizeMode="cover"
                resizeMethod="resize"
              />
              <View style={s.thumbOverlay}>
                <Text style={s.thumbLabel} numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
              {selected ? (
                <View style={s.checkBadge}>
                  <Ionicons name="checkmark" size={12} color="#fff" />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <Text style={s.note}>
        Выбор фона сохраняется в профиле устройства. Замена фона камеры в реальном времени сейчас
        работает в Web и Desktop; нативная ML-сегментация для Android/iOS запланирована следующим
        этапом.
      </Text>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { gap: 10 },
  headerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  title: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  hint: { color: colors.textMuted, fontSize: 11 },
  modeRow: { flexDirection: "row", gap: 8 },
  modeBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: colors.bg,
    borderColor: colors.surfaceBorder,
  },
  modeActive: { backgroundColor: colors.primarySurface, borderColor: colors.primary },
  modeText: { color: colors.text, fontSize: 12.5, fontWeight: "600" },
  modeTextActive: { color: colors.primary },
  packTabs: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.bg,
    padding: 3,
    gap: 4,
  },
  packTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    borderRadius: 7,
  },
  packTabActive: { backgroundColor: colors.primary },
  packTabText: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
  externalOnly: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  rail: { gap: 8, paddingVertical: 2 },
  thumbCard: {
    width: 124,
    height: 74,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.bg,
    overflow: "hidden",
    position: "relative",
  },
  thumbImg: { width: "100%", height: "100%" },
  thumbOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(2, 6, 23, 0.72)",
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  thumbLabel: { color: "#fff", fontSize: 10.5, fontWeight: "600" },
  checkBadge: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  note: { color: colors.textMuted, fontSize: 11, lineHeight: 15 },
}));
