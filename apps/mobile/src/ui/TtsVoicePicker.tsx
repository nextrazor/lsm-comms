import {
  findTtsVoicePreset,
  getDefaultVoiceForEngine,
  TTS_VOICE_CATALOG,
  type TtsEngine,
} from "@lsm/shared/client";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "./styles";

const ENGINES: readonly { id: TtsEngine; label: string }[] = [
  { id: "auto", label: "Авто" },
  { id: "teratts_v2", label: "TeraTTSv2" },
  { id: "silero_v5", label: "Silero v5" },
  { id: "piper", label: "Piper" },
  { id: "edge_neural", label: "Edge" },
];

export function TtsVoicePicker({
  engine,
  voice,
  onSelect,
  showEngineTabs = true,
  compact = false,
  disabled = false,
  testIdPrefix = "settings-tts",
}: {
  engine: TtsEngine;
  voice: string;
  onSelect: (engine: TtsEngine, voice: string) => void;
  showEngineTabs?: boolean;
  compact?: boolean;
  disabled?: boolean;
  testIdPrefix?: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const filtered = showEngineTabs
    ? TTS_VOICE_CATALOG.filter((v) =>
        engine === "auto"
          ? v.engine === "teratts_v2" || v.engine === "silero_v5"
          : v.engine === engine,
      )
    : TTS_VOICE_CATALOG;
  const preset = findTtsVoicePreset(voice);

  const voiceChips = filtered.map((v) => {
    const selected = voice.toLowerCase() === v.id.toLowerCase();
    return (
      <Pressable
        key={v.id}
        testID={`${testIdPrefix}-voice-${v.id}`}
        disabled={disabled}
        onPress={() => onSelect(showEngineTabs ? engine : v.engine, v.id)}
        style={({ pressed }) => [
          s.pill,
          {
            backgroundColor: selected ? colors.successSurface : colors.bg,
            borderColor: selected ? colors.success : colors.surfaceBorder,
          },
          pressed && { opacity: 0.72 },
        ]}
      >
        <Text style={[s.pillText, { color: selected ? colors.successText : colors.text }]}>
          {v.shortLabel}
        </Text>
      </Pressable>
    );
  });

  return (
    <View style={s.root}>
      {showEngineTabs && (
        <View style={s.wrapRow}>
          {ENGINES.map((eng) => {
            const active = engine === eng.id;
            return (
              <Pressable
                key={eng.id}
                testID={`${testIdPrefix}-engine-${eng.id}`}
                disabled={disabled}
                onPress={() => {
                  const cur = findTtsVoicePreset(voice);
                  const nextVoice =
                    eng.id !== "auto" && cur && cur.engine !== eng.id
                      ? getDefaultVoiceForEngine(eng.id)
                      : voice;
                  onSelect(eng.id, nextVoice);
                }}
                style={({ pressed }) => [
                  s.pill,
                  {
                    backgroundColor: active ? colors.violetSurface : colors.bg,
                    borderColor: active ? colors.violet : colors.surfaceBorder,
                  },
                  pressed && { opacity: 0.72 },
                ]}
              >
                <Text style={[s.pillText, { color: active ? colors.violetText : colors.text }]}>
                  {eng.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {compact ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.hRow}
        >
          {voiceChips}
        </ScrollView>
      ) : (
        <View style={s.wrapRow}>{voiceChips}</View>
      )}
      {!compact && preset ? (
        <Text style={s.meta}>
          {Math.round(preset.sampleRateHz / 100) / 10} кГц · {preset.licenseNote}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 8 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  hRow: { flexDirection: "row", gap: 6, paddingTop: 4 },
  pill: {
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pillText: { fontSize: 11.5, fontWeight: "600" },
  meta: { color: colors.textMuted, fontSize: 11.5 },
}));
