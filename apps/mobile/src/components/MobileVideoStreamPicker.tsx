import Ionicons from "@expo/vector-icons/Ionicons";
import { formatVideoBitrateMbps } from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";
import {
  buildMobileVideoConfigFromPreset,
  inferMobileContentHint,
  MOBILE_EXTRA_PRESETS,
  MOBILE_PRIMARY_PRESETS,
  MOBILE_VIDEO_CODECS,
  MOBILE_VIDEO_COMPRESSIONS,
  MOBILE_VIDEO_FRAMERATES,
  MOBILE_VIDEO_RESOLUTIONS,
  type MobileVideoCodecPreference,
  type MobileVideoCompressionLevel,
  type MobileVideoFrameRateOption,
  type MobileVideoResolutionId,
  type MobileVideoStreamConfig,
  matchMobilePresetId,
  resolveMobileVideoProfile,
} from "../videoPresets";

interface MobileVideoStreamPickerProps {
  config: MobileVideoStreamConfig;
  onChange: (next: MobileVideoStreamConfig) => void;
  applying?: boolean;
  testIDPrefix?: string;
}

const PRIMARY_IDS = new Set<string>(MOBILE_PRIMARY_PRESETS.map((p) => p.id));

export function MobileVideoStreamPicker({
  config,
  onChange,
  applying = false,
  testIDPrefix = "mobile-video",
}: MobileVideoStreamPickerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const profile = useMemo(() => resolveMobileVideoProfile(config), [config]);
  const [advancedOpen, setAdvancedOpen] = useState(
    () => !PRIMARY_IDS.has(config.presetId) || config.codec !== "auto",
  );

  const update = (
    patch: Partial<MobileVideoStreamConfig>,
    resolution = config.resolution,
    frameRate = config.frameRate,
    compression = config.compression,
  ) => {
    const matched = matchMobilePresetId(resolution, frameRate, compression);
    if (matched !== "custom")
      return onChange(buildMobileVideoConfigFromPreset(matched, config.codec));
    const inferred = inferMobileContentHint(resolution, frameRate);
    onChange({ ...config, ...patch, presetId: "custom", ...inferred });
  };

  const renderSection = <T extends string | number>(
    title: string,
    items: readonly { id: T; label: string; testID: string }[],
    activeId: T,
    onPick: (id: T) => void,
    smallPad = false,
  ) => (
    <View style={s.sec}>
      <Text style={s.secTitle}>{title}</Text>
      <View style={s.wrap}>
        {items.map((it) => {
          const active = activeId === it.id;
          return (
            <Pressable
              key={String(it.id)}
              testID={it.testID}
              disabled={applying}
              onPress={() => onPick(it.id)}
              style={({ pressed }) => [
                smallPad ? s.smChip : s.chip,
                active && s.chipActive,
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text style={[s.chipText, active && s.chipTextActive]}>{it.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const summary =
    profile.presetId === "active"
      ? "720p 60 fps с низкой компрессией — максимально плавная картинка."
      : profile.presetId === "universal"
        ? "1080p 30 fps — баланс чёткости и плавности для ежедневных созвонов."
        : profile.presetId === "clean_text"
          ? "4K 12 fps (VP9) — повышенная резкость для документов и мелких деталей."
          : `${profile.label} (${profile.resLabel} · ${profile.frameRate} fps · ${profile.codec.toUpperCase()})`;

  return (
    <View style={s.root}>
      <View style={s.header}>
        <View style={s.titleRow}>
          <Ionicons name="videocam-outline" size={16} color={colors.primary} />
          <Text style={s.title}>Стриминг видео</Text>
        </View>
        {applying ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Text testID={`${testIDPrefix}-summary`} style={s.summaryBadge}>
            до {formatVideoBitrateMbps(profile.maxBitrateBps)} · {profile.codec.toUpperCase()}
          </Text>
        )}
      </View>

      <View style={s.primaryRow}>
        {MOBILE_PRIMARY_PRESETS.map((preset) => {
          const active = config.presetId === preset.id;
          return (
            <Pressable
              key={preset.id}
              testID={`${testIDPrefix}-preset-${preset.id}`}
              disabled={applying}
              onPress={() => onChange(buildMobileVideoConfigFromPreset(preset.id, config.codec))}
              style={({ pressed }) => [
                s.primaryCard,
                active && s.chipActive,
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text numberOfLines={1} style={[s.primaryLabel, active && { color: colors.primary }]}>
                {preset.label}
              </Text>
              <Text numberOfLines={1} style={[s.primaryBadge, active && { color: colors.primary }]}>
                {preset.badge}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={s.desc}>{summary}</Text>

      <Pressable
        testID={`${testIDPrefix}-advanced-toggle`}
        onPress={() => setAdvancedOpen((p) => !p)}
        style={({ pressed }) => [s.advToggle, pressed && { opacity: 0.72 }]}
      >
        <Text style={s.advText}>Расширенные настройки (4K, FPS, сжатие, кодек)</Text>
        <Ionicons
          name={advancedOpen ? "chevron-up" : "chevron-down"}
          size={15}
          color={colors.textMuted}
        />
      </Pressable>

      {advancedOpen ? (
        <View testID={`${testIDPrefix}-advanced-section`} style={s.advSection}>
          {renderSection(
            "Дополнительные пресеты",
            MOBILE_EXTRA_PRESETS.map((p) => ({
              id: p.id,
              label: `${p.shortLabel} (${p.badge})`,
              testID: `${testIDPrefix}-preset-${p.id}`,
            })),
            config.presetId,
            (id) => {
              if (id !== "custom") onChange(buildMobileVideoConfigFromPreset(id, config.codec));
            },
            true,
          )}
          {renderSection(
            `Разрешение (${profile.width}×${profile.height})`,
            MOBILE_VIDEO_RESOLUTIONS.map((r) => ({
              id: r.id,
              label: r.shortLabel,
              testID: `${testIDPrefix}-res-${r.id}`,
            })),
            config.resolution,
            (resolution: MobileVideoResolutionId) =>
              update({ resolution }, resolution, config.frameRate, config.compression),
          )}
          {renderSection(
            `Частота кадров (${config.frameRate} fps)`,
            MOBILE_VIDEO_FRAMERATES.map((fps) => ({
              id: fps,
              label: `${fps} fps`,
              testID: `${testIDPrefix}-fps-${fps}`,
            })),
            config.frameRate,
            (frameRate: MobileVideoFrameRateOption) =>
              update({ frameRate }, config.resolution, frameRate, config.compression),
          )}
          {renderSection(
            "Уровень сжатия",
            MOBILE_VIDEO_COMPRESSIONS.map((c) => ({
              id: c.id,
              label: c.shortLabel,
              testID: `${testIDPrefix}-comp-${c.id}`,
            })),
            config.compression,
            (compression: MobileVideoCompressionLevel) =>
              update({ compression }, config.resolution, config.frameRate, compression),
          )}
          {renderSection(
            `Кодек (${config.codec === "auto" ? `Авто → ${profile.codec.toUpperCase()}` : profile.codec.toUpperCase()})`,
            MOBILE_VIDEO_CODECS.map((c) => ({
              id: c.id,
              label: c.label,
              testID: `${testIDPrefix}-codec-${c.id}`,
            })),
            config.codec,
            (codec: MobileVideoCodecPreference) => onChange({ ...config, codec }),
          )}
          <Text style={s.desc}>
            Если сенсор смартфона не поддерживает 4K или 60 fps, система мягко подберёт ближайший
            аппаратный режим.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 10 },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { color: colors.text, fontSize: 13, fontWeight: "700" },
  summaryBadge: { color: colors.primary, fontSize: 11.5, fontWeight: "600" },
  primaryRow: { flexDirection: "row", gap: 6 },
  primaryCard: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 7,
    borderRadius: 11,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 2,
  },
  primaryLabel: { color: colors.text, fontSize: 12, fontWeight: "700" },
  primaryBadge: { color: colors.textMuted, fontSize: 10.5, fontWeight: "600" },
  desc: { color: colors.textMuted, fontSize: 11, lineHeight: 16 },
  advToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 11,
    borderRadius: 10,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  advText: { flex: 1, color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  advSection: { gap: 10, paddingTop: 4, borderTopWidth: 1, borderColor: colors.surfaceBorder },
  sec: { gap: 5 },
  secTitle: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  smChip: {
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  chipActive: { backgroundColor: colors.primarySurface, borderColor: colors.primary },
  chipText: { color: colors.text, fontSize: 11, fontWeight: "500" },
  chipTextActive: { color: colors.primary, fontWeight: "700" },
}));
