import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Text, View } from "react-native";
import { RADII, SPACING, useAppTheme } from "../../theme";
import { Badge, Btn, ChipGroup, createThemedStyles, ModalSheet } from "../../ui";

export function RecordingModal({
  visible,
  onClose,
  recordingActive,
  recordingMode,
  recordingLayout,
  recordingBusy,
  onStartRecording,
  onSwitchLayout,
  onStopRecording,
}: {
  visible: boolean;
  onClose: () => void;
  recordingActive: boolean;
  recordingMode?: "audio_video" | "audio_only" | null;
  recordingLayout: "smart" | "speaker" | null;
  recordingBusy: boolean;
  onStartRecording: (mode: "audio_video" | "audio_only", layout?: "smart" | "speaker") => void;
  onSwitchLayout: (layout: "smart" | "speaker") => void;
  onStopRecording: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [mode, setMode] = useState<"audio_video" | "audio_only">("audio_video");
  const [layout, setLayout] = useState<"smart" | "speaker">(recordingLayout ?? "smart");

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title="Запись встречи"
      subtitle={recordingActive ? "Запись идёт в облако сервера" : "Выберите формат записи"}
    >
      <View style={s.wrap}>
        {recordingActive ? (
          <View style={s.activeBox}>
            <View style={s.rowGap}>
              <Ionicons name="radio-button-on" size={18} color={colors.danger} />
              <Text style={s.secTitle}>
                Запись активна ({recordingMode === "audio_only" ? "только аудио" : "видео + аудио"})
              </Text>
              <Badge size="xs" tone="danger" label="REC" />
            </View>
            {recordingMode !== "audio_only" ? (
              <>
                <Text style={s.subLabel}>Раскладка записи</Text>
                <ChipGroup
                  value={recordingLayout ?? "smart"}
                  onChange={onSwitchLayout}
                  options={[
                    { id: "smart", label: "Умная сетка" },
                    { id: "speaker", label: "Докладчик" },
                  ]}
                />
              </>
            ) : null}
            <Btn
              variant="danger"
              icon="stop-circle-outline"
              label="Остановить запись"
              loading={recordingBusy}
              onPress={onStopRecording}
            />
          </View>
        ) : (
          <View style={s.wrap}>
            <Text style={s.subLabel}>Режим</Text>
            <ChipGroup
              value={mode}
              onChange={setMode}
              options={[
                { id: "audio_video", label: "Видео + аудио", icon: "videocam-outline" },
                { id: "audio_only", label: "Только аудио", icon: "mic-outline" },
              ]}
            />
            {mode === "audio_video" ? (
              <>
                <Text style={s.subLabel}>Композиция видео</Text>
                <ChipGroup
                  value={layout}
                  onChange={setLayout}
                  options={[
                    { id: "smart", label: "Умная сетка" },
                    { id: "speaker", label: "Крупный спикер" },
                  ]}
                />
              </>
            ) : null}
            <Btn
              variant="primary"
              icon="radio-button-on"
              label="Начать запись"
              loading={recordingBusy}
              onPress={() => onStartRecording(mode, mode === "audio_video" ? layout : undefined)}
            />
          </View>
        )}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.md },
  activeBox: {
    gap: 12,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8 },
  secTitle: { color: colors.text, fontSize: 13, fontWeight: "700", flex: 1 },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
}));
