import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAppTheme } from "../theme";
import {
  buildMobileVideoConfigFromPreset,
  formatMobileBitrate,
  inferMobileContentHint,
  matchMobilePresetId,
  MOBILE_EXTRA_PRESETS,
  MOBILE_PRIMARY_PRESETS,
  MOBILE_VIDEO_CODECS,
  MOBILE_VIDEO_COMPRESSIONS,
  MOBILE_VIDEO_FRAMERATES,
  MOBILE_VIDEO_RESOLUTIONS,
  resolveMobileVideoProfile,
  type MobileVideoCodecPreference,
  type MobileVideoCompressionLevel,
  type MobileVideoFrameRateOption,
  type MobileVideoResolutionId,
  type MobileVideoStreamConfig,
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
  const profile = useMemo(() => resolveMobileVideoProfile(config), [config]);
  const hasAdvancedSelection = !PRIMARY_IDS.has(config.presetId) || config.codec !== "auto";
  const [advancedOpen, setAdvancedOpen] = useState(hasAdvancedSelection);

  const handleResolution = (resolution: MobileVideoResolutionId) => {
    const matched = matchMobilePresetId(resolution, config.frameRate, config.compression);
    if (matched !== "custom") {
      onChange(buildMobileVideoConfigFromPreset(matched, config.codec));
      return;
    }
    const inferred = inferMobileContentHint(resolution, config.frameRate);
    onChange({
      ...config,
      presetId: "custom",
      resolution,
      contentHint: inferred.contentHint,
      degradationPreference: inferred.degradationPreference,
    });
  };

  const handleFrameRate = (frameRate: MobileVideoFrameRateOption) => {
    const matched = matchMobilePresetId(config.resolution, frameRate, config.compression);
    if (matched !== "custom") {
      onChange(buildMobileVideoConfigFromPreset(matched, config.codec));
      return;
    }
    const inferred = inferMobileContentHint(config.resolution, frameRate);
    onChange({
      ...config,
      presetId: "custom",
      frameRate,
      contentHint: inferred.contentHint,
      degradationPreference: inferred.degradationPreference,
    });
  };

  const handleCompression = (compression: MobileVideoCompressionLevel) => {
    const matched = matchMobilePresetId(config.resolution, config.frameRate, compression);
    if (matched !== "custom") {
      onChange(buildMobileVideoConfigFromPreset(matched, config.codec));
      return;
    }
    onChange({
      ...config,
      presetId: "custom",
      compression,
    });
  };

  const handleCodec = (codec: MobileVideoCodecPreference) => {
    onChange({
      ...config,
      codec,
    });
  };

  return (
    <View style={{ gap: 10 }}>
      {/* Header badge */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="videocam-outline" size={16} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: "700" }}>
            Стриминг видео
          </Text>
        </View>
        {applying ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Text
            testID={`${testIDPrefix}-summary`}
            style={{ color: colors.primary, fontSize: 11.5, fontWeight: "600" }}
          >
            до {formatMobileBitrate(profile.maxBitrateBps)} · {profile.codec.toUpperCase()}
          </Text>
        )}
      </View>

      {/* Primary 3 Standard Presets: Активный, Универсальный, Чистый текст */}
      <View style={{ flexDirection: "row", gap: 6 }}>
        {MOBILE_PRIMARY_PRESETS.map((preset) => {
          const active = config.presetId === preset.id;
          return (
            <Pressable
              key={preset.id}
              testID={`${testIDPrefix}-preset-${preset.id}`}
              disabled={applying}
              onPress={() => onChange(buildMobileVideoConfigFromPreset(preset.id, config.codec))}
              style={({ pressed }) => [
                {
                  flex: 1,
                  paddingVertical: 9,
                  paddingHorizontal: 7,
                  borderRadius: 11,
                  backgroundColor: active ? colors.primarySurface : colors.bg,
                  borderWidth: 1,
                  borderColor: active ? colors.primary : colors.surfaceBorder,
                  gap: 2,
                },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: active ? colors.primary : colors.text,
                  fontSize: 12,
                  fontWeight: "700",
                }}
              >
                {preset.label}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: active ? colors.primary : colors.textMuted,
                  fontSize: 10.5,
                  fontWeight: "600",
                }}
              >
                {preset.badge}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={{ color: colors.textMuted, fontSize: 11.5, lineHeight: 16 }}>
        {profile.presetId === "active"
          ? "720p 60 fps с низкой компрессией — максимально плавная картинка."
          : profile.presetId === "universal"
            ? "1080p 30 fps — баланс чёткости и плавности для ежедневных созвонов."
            : profile.presetId === "clean_text"
              ? "4K 12 fps (VP9) — повышенная резкость для документов и мелких деталей."
              : `${profile.label} (${profile.resLabel} · ${profile.frameRate} fps · ${profile.codec.toUpperCase()})`}
      </Text>

      {/* Progressive disclosure toggle for extra presets & manual settings */}
      <Pressable
        testID={`${testIDPrefix}-advanced-toggle`}
        onPress={() => setAdvancedOpen((prev) => !prev)}
        style={({ pressed }) => [
          {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingVertical: 9,
            paddingHorizontal: 11,
            borderRadius: 10,
            backgroundColor:
              hasAdvancedSelection && !advancedOpen ? colors.primarySurface : colors.bg,
            borderWidth: 1,
            borderColor:
              hasAdvancedSelection && !advancedOpen ? colors.primary : colors.surfaceBorder,
          },
          pressed && { opacity: 0.72 },
        ]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1 }}>
          <Ionicons
            name="options-outline"
            size={15}
            color={hasAdvancedSelection && !advancedOpen ? colors.primary : colors.textMuted}
          />
          <Text
            numberOfLines={1}
            style={{
              color: hasAdvancedSelection && !advancedOpen ? colors.primary : colors.text,
              fontSize: 12,
              fontWeight: "600",
            }}
          >
            {hasAdvancedSelection && !advancedOpen
              ? `Настройки: ${profile.label}`
              : "Расширенные настройки"}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {!advancedOpen && !hasAdvancedSelection && (
            <Text style={{ color: colors.textMuted, fontSize: 11 }}>доп. пресеты, FPS</Text>
          )}
          <Ionicons
            name={advancedOpen ? "chevron-up" : "chevron-down"}
            size={16}
            color={colors.textMuted}
          />
        </View>
      </Pressable>

      {/* Collapsible Advanced Settings */}
      {advancedOpen && (
        <View
          testID={`${testIDPrefix}-advanced-section`}
          style={{
            gap: 10,
            paddingTop: 4,
            borderTopWidth: 1,
            borderColor: colors.surfaceBorder,
          }}
        >
          {/* Extra specialized presets */}
          <View style={{ gap: 5 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: "600" }}>
              Дополнительные пресеты
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {MOBILE_EXTRA_PRESETS.map((preset) => {
                const active = config.presetId === preset.id;
                return (
                  <Pressable
                    key={preset.id}
                    testID={`${testIDPrefix}-preset-${preset.id}`}
                    disabled={applying}
                    onPress={() =>
                      onChange(buildMobileVideoConfigFromPreset(preset.id, config.codec))
                    }
                    style={({ pressed }) => [
                      {
                        paddingVertical: 5,
                        paddingHorizontal: 9,
                        borderRadius: 8,
                        backgroundColor: active ? colors.primarySurface : colors.bg,
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.surfaceBorder,
                      },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.primary : colors.textMuted,
                        fontSize: 11,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      {preset.shortLabel} ({preset.badge})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Resolution chips */}
          <View style={{ gap: 5 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: "600" }}>
              Разрешение ({profile.width}×{profile.height})
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {MOBILE_VIDEO_RESOLUTIONS.map((res) => {
                const active = config.resolution === res.id;
                return (
                  <Pressable
                    key={res.id}
                    testID={`${testIDPrefix}-res-${res.id}`}
                    disabled={applying}
                    onPress={() => handleResolution(res.id)}
                    style={({ pressed }) => [
                      {
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 9,
                        backgroundColor: active ? colors.primarySurface : colors.bg,
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.surfaceBorder,
                      },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.primary : colors.text,
                        fontSize: 11.5,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      {res.shortLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* FPS chips */}
          <View style={{ gap: 5 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: "600" }}>
              Частота кадров ({config.frameRate} fps)
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {MOBILE_VIDEO_FRAMERATES.map((fps) => {
                const active = config.frameRate === fps;
                return (
                  <Pressable
                    key={fps}
                    testID={`${testIDPrefix}-fps-${fps}`}
                    disabled={applying}
                    onPress={() => handleFrameRate(fps)}
                    style={({ pressed }) => [
                      {
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 9,
                        backgroundColor: active ? colors.primarySurface : colors.bg,
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.surfaceBorder,
                      },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.primary : colors.text,
                        fontSize: 11.5,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      {fps} fps
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Compression */}
          <View style={{ gap: 5 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: "600" }}>
              Компрессия
            </Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {MOBILE_VIDEO_COMPRESSIONS.map((item) => {
                const active = config.compression === item.id;
                return (
                  <Pressable
                    key={item.id}
                    testID={`${testIDPrefix}-comp-${item.id}`}
                    disabled={applying}
                    onPress={() => handleCompression(item.id)}
                    style={({ pressed }) => [
                      {
                        flex: 1,
                        paddingVertical: 7,
                        borderRadius: 9,
                        alignItems: "center",
                        backgroundColor: active ? colors.successSurface : colors.bg,
                        borderWidth: 1,
                        borderColor: active ? colors.success : colors.surfaceBorder,
                      },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.successText : colors.text,
                        fontSize: 11.5,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Codec */}
          <View style={{ gap: 5 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: "600" }}>
              Кодек (
              {config.codec === "auto"
                ? `Авто → ${profile.codec.toUpperCase()}`
                : profile.codec.toUpperCase()}
              )
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {MOBILE_VIDEO_CODECS.map((item) => {
                const active = config.codec === item.id;
                return (
                  <Pressable
                    key={item.id}
                    testID={`${testIDPrefix}-codec-${item.id}`}
                    disabled={applying}
                    onPress={() => handleCodec(item.id)}
                    style={({ pressed }) => [
                      {
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 9,
                        backgroundColor: active ? colors.primarySurface : colors.bg,
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.surfaceBorder,
                      },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.primary : colors.text,
                        fontSize: 11,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <Text style={{ color: colors.textMuted, fontSize: 11, lineHeight: 16 }}>
            Если сенсор смартфона не поддерживает 4K или 60 fps, система мягко подберёт ближайший
            аппаратный режим.
          </Text>
        </View>
      )}
    </View>
  );
}
