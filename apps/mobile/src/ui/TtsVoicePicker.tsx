import {
  findTtsVoicePreset,
  getDefaultVoiceForEngine,
  TTS_VOICE_CATALOG,
  type TtsEngine,
} from "@lsm/shared/client";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "./styles";

const ENGINES: readonly { id: TtsEngine; label: string }[] = [
  { id: "auto", label: "Авто" },
  { id: "teratts_v2", label: "TeraTTSv2" },
  { id: "silero_v5", label: "Silero v5" },
  { id: "piper", label: "Piper" },
  { id: "edge_neural", label: "Edge" },
  { id: "openai_compatible", label: "OpenAI / Qwen" },
  { id: "system_os", label: "System OS" },
  { id: "client_browser", label: "Браузер" },
];
const OPENAI_VOICES = ["alloy", "ash", "coral", "nova", "onyx", "shimmer"] as const;

function resolveNextEngineVoice(engId: TtsEngine, currentVoice: string): string {
  if (engId === "openai_compatible") return currentVoice || "alloy";
  if (engId === "system_os" || engId === "client_browser") return currentVoice;
  const cur = findTtsVoicePreset(currentVoice);
  if (engId !== "auto" && cur && cur.engine !== engId) return getDefaultVoiceForEngine(engId);
  return currentVoice || getDefaultVoiceForEngine(engId);
}

export function TtsVoicePicker({
  engine,
  voice,
  onSelect,
  showEngineTabs = true,
  compact = false,
  disabled = false,
  testIdPrefix = "settings-tts",
  ttsSpeed,
  onChangeSpeed,
  ttsApiUrl,
  onChangeApiUrl,
  ttsModel,
  onChangeModel,
  ttsApiKey,
  onChangeApiKey,
  hasTtsApiKey = false,
  piperModelPath,
  onChangePiperModelPath,
  onPreviewVoice,
  previewBusy = false,
}: {
  engine: TtsEngine;
  voice: string;
  onSelect: (engine: TtsEngine, voice: string) => void;
  showEngineTabs?: boolean;
  compact?: boolean;
  disabled?: boolean;
  testIdPrefix?: string;
  ttsSpeed?: number;
  onChangeSpeed?: (speed: number) => void;
  ttsApiUrl?: string;
  onChangeApiUrl?: (value: string) => void;
  ttsModel?: string;
  onChangeModel?: (value: string) => void;
  ttsApiKey?: string;
  onChangeApiKey?: (value: string) => void;
  hasTtsApiKey?: boolean;
  piperModelPath?: string;
  onChangePiperModelPath?: (value: string) => void;
  onPreviewVoice?: () => void;
  previewBusy?: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const preset = findTtsVoicePreset(voice);
  const filtered = showEngineTabs
    ? TTS_VOICE_CATALOG.filter((v) =>
        engine === "auto"
          ? v.engine === "teratts_v2" || v.engine === "silero_v5"
          : v.engine === engine,
      )
    : TTS_VOICE_CATALOG;
  const chipItems =
    engine === "openai_compatible" && showEngineTabs
      ? OPENAI_VOICES.map((ov) => ({ id: ov, label: ov, targetEngine: engine }))
      : filtered.map((v) => ({
          id: v.id,
          label: v.shortLabel,
          targetEngine: showEngineTabs ? engine : v.engine,
        }));
  const inputProps = {
    editable: !disabled,
    placeholderTextColor: colors.textDim,
    autoCapitalize: "none" as const,
    autoCorrect: false,
    style: s.input,
  };

  const voiceChips = chipItems.map((item) => {
    const sel = voice.toLowerCase() === item.id.toLowerCase();
    return (
      <Pressable
        key={item.id}
        testID={`${testIdPrefix}-voice-${item.id}`}
        disabled={disabled}
        onPress={() => onSelect(item.targetEngine, item.id)}
        style={({ pressed }) => [
          s.pill,
          {
            backgroundColor: sel ? colors.successSurface : colors.surfaceSubtle,
            borderColor: sel ? colors.success : colors.border,
          },
          pressed && { opacity: 0.72 },
        ]}
      >
        <Text style={[s.pillText, { color: sel ? colors.successText : colors.text }]}>
          {item.label}
        </Text>
      </Pressable>
    );
  });

  const stepSpeed = (delta: number) => {
    if (!onChangeSpeed) return;
    const base = typeof ttsSpeed === "number" && Number.isFinite(ttsSpeed) ? ttsSpeed : 1.0;
    onChangeSpeed(Math.max(0.7, Math.min(1.5, Math.round((base + delta) * 10) / 10)));
  };

  return (
    <View style={s.root}>
      {showEngineTabs ? (
        <View style={s.wrapRow}>
          {ENGINES.map((eng) => {
            const active = engine === eng.id;
            return (
              <Pressable
                key={eng.id}
                testID={`${testIdPrefix}-engine-${eng.id}`}
                disabled={disabled}
                onPress={() => onSelect(eng.id, resolveNextEngineVoice(eng.id, voice))}
                style={({ pressed }) => [
                  s.pill,
                  {
                    backgroundColor: active ? colors.violetSurface : colors.surfaceSubtle,
                    borderColor: active ? colors.violetBorder : colors.border,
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
      ) : null}

      {voiceChips.length > 0 ? (
        compact ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.hRow}
          >
            {voiceChips}
          </ScrollView>
        ) : (
          <View style={s.wrapRow}>{voiceChips}</View>
        )
      ) : (
        <Text style={s.meta}>
          {engine === "system_os"
            ? "Системный синтез ОС (SAPI / say / espeak-ng)"
            : "Браузерный/клиентский синтез (Speech API / expo-speech)"}
        </Text>
      )}

      {!compact ? (
        <View style={s.controlsCol}>
          <View style={s.inlineRow}>
            <TextInput
              {...inputProps}
              value={voice}
              onChangeText={(next) => onSelect(engine, next)}
              placeholder="ID голоса (напр. ru_m5, eugene, alloy)"
              style={[s.input, { flex: 1 }]}
            />
            {onPreviewVoice ? (
              <Pressable
                disabled={disabled || previewBusy}
                onPress={onPreviewVoice}
                style={[s.previewBtn, (disabled || previewBusy) && { opacity: 0.55 }]}
              >
                {previewBusy ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={s.previewBtnText}>Тест</Text>
                )}
              </Pressable>
            ) : null}
          </View>
          {typeof ttsSpeed === "number" && onChangeSpeed ? (
            <View style={s.speedRow}>
              <Text style={s.meta}>Скорость: {ttsSpeed.toFixed(1)}x</Text>
              <View style={s.speedBtns}>
                <Pressable
                  disabled={disabled || ttsSpeed <= 0.7}
                  onPress={() => stepSpeed(-0.1)}
                  style={s.stepBtn}
                >
                  <Text style={s.stepTxt}>−</Text>
                </Pressable>
                <Pressable disabled={disabled} onPress={() => onChangeSpeed(1.0)} style={s.stepBtn}>
                  <Text style={s.stepTxt}>1.0x</Text>
                </Pressable>
                <Pressable
                  disabled={disabled || ttsSpeed >= 1.5}
                  onPress={() => stepSpeed(0.1)}
                  style={s.stepBtn}
                >
                  <Text style={s.stepTxt}>+</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {engine === "openai_compatible" && onChangeApiUrl && onChangeModel && onChangeApiKey ? (
            <View style={s.extraFields}>
              <TextInput
                {...inputProps}
                value={ttsApiUrl ?? ""}
                onChangeText={onChangeApiUrl}
                placeholder="OpenAI TTS URL (https://.../v1/audio/speech)"
              />
              <TextInput
                {...inputProps}
                value={ttsModel ?? ""}
                onChangeText={onChangeModel}
                placeholder="Модель TTS (напр. qwen3-tts, tts-1)"
              />
              <TextInput
                {...inputProps}
                value={ttsApiKey ?? ""}
                onChangeText={onChangeApiKey}
                secureTextEntry
                placeholder={hasTtsApiKey ? "Ключ сохранён (оставьте пустым)" : "TTS API Key"}
              />
            </View>
          ) : null}
          {engine === "piper" && onChangePiperModelPath ? (
            <TextInput
              {...inputProps}
              value={piperModelPath ?? ""}
              onChangeText={onChangePiperModelPath}
              placeholder="Путь к .onnx модели Piper (опционально)"
            />
          ) : null}
          {preset ? (
            <Text style={s.meta}>
              {Math.round(preset.sampleRateHz / 100) / 10} кГц · {preset.licenseNote}
            </Text>
          ) : null}
        </View>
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
  controlsCol: { gap: 8, marginTop: 2 },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: {
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    paddingHorizontal: 10,
    fontSize: 12.5,
    color: colors.text,
  },
  previewBtn: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primarySurface,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 68,
  },
  previewBtnText: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  speedRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  speedBtns: { flexDirection: "row", alignItems: "center", gap: 6 },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  stepTxt: { color: colors.text, fontSize: 12, fontWeight: "700" },
  extraFields: { gap: 6 },
}));
