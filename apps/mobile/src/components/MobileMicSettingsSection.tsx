import {
  DEFAULT_MIC_HOTKEYS,
  formatMicHotkeyLabel,
  type MicHotkeysConfig,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import {
  getMicHotkeysConfig,
  type MobileNoiseSuppressionMode,
  saveMicHotkeysConfig,
} from "../storage";
import { createThemedStyles, SegmentedTabs } from "../ui";

const MOBILE_HOTKEY_PRESETS: ReadonlyArray<{ id: string | null; label: string }> = [
  { id: "KeyM", label: "M" },
  { id: "Ctrl+Shift+KeyM", label: "Ctrl+Shift+M" },
  { id: "Alt+KeyM", label: "Alt+M" },
  { id: null, label: "Выкл" },
];

export interface MobileMicSettingsSectionProps {
  noiseMode: MobileNoiseSuppressionMode;
  onChangeNoiseMode: (mode: MobileNoiseSuppressionMode) => void;
}

export function MobileMicSettingsSection({
  noiseMode,
  onChangeNoiseMode,
}: MobileMicSettingsSectionProps) {
  const s = useStyles();
  const [hotkeys, setHotkeys] = useState<MicHotkeysConfig>({ ...DEFAULT_MIC_HOTKEYS });

  useEffect(() => {
    void getMicHotkeysConfig().then(setHotkeys);
  }, []);

  const updateInAppHotkey = (nextInApp: string | null) => {
    const next: MicHotkeysConfig = { ...hotkeys, inApp: nextInApp };
    setHotkeys(next);
    void saveMicHotkeysConfig(next);
  };

  const osName = Platform.OS === "ios" ? "iOS" : "Android";

  return (
    <View style={s.section} testID="settings-mic-section">
      <Text style={s.secTitle}>Микрофон и шумоподавление</Text>
      <SegmentedTabs
        value={noiseMode}
        onChange={onChangeNoiseMode}
        options={[
          { id: "off", label: "Выкл", testID: "settings-ns-off" },
          { id: "standard", label: "Стандарт", testID: "settings-ns-standard" },
          { id: "enhanced", label: "Усиленный", testID: "settings-ns-enhanced" },
        ]}
      />
      <Text style={s.meta}>
        {noiseMode === "off"
          ? "Без фильтрации — чистый сигнал микрофона."
          : noiseMode === "standard"
            ? "Встроенное шумоподавление WebRTC для повседневных звонков."
            : "Аппаратная изоляция голоса ОС (Voice Isolation + режим голосовой связи)."}
      </Text>

      <View style={s.divider} />

      <Text style={s.subTitle}>Горячие клавиши микрофона</Text>
      <Text style={s.meta}>
        Клавиша для внешней клавиатуры:{" "}
        <Text style={s.strong}>{formatMicHotkeyLabel(hotkeys.inApp, Platform.OS)}</Text>
      </Text>
      <View style={s.presetRow}>
        {MOBILE_HOTKEY_PRESETS.map((preset) => {
          const active = hotkeys.inApp === preset.id;
          return (
            <Pressable
              key={preset.id ?? "off"}
              testID={`settings-mic-hotkey-${preset.id ?? "off"}`}
              onPress={() => updateInAppHotkey(preset.id)}
              style={[s.chip, active && s.chipActive]}
            >
              <Text style={[s.chipText, active && s.chipTextActive]}>{preset.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={s.note}>
        {`Ограничение ${osName}: мобильные ОС не разрешают фоновый глобальный перехват клавиш, когда приложение не в фокусе. Для быстрого отключения микрофона в фоне используйте кнопку микрофона на Bluetooth-гарнитуре или системную панель активного звонка. Настраиваемый системный хоткей вне фокуса доступен в Desktop-приложении LSM.Comms.`}
      </Text>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  section: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 14,
    gap: 10,
  },
  secTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  subTitle: { color: colors.text, fontSize: 13, fontWeight: "600" },
  meta: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  strong: { color: colors.text, fontWeight: "700" },
  note: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  divider: {
    height: 1,
    backgroundColor: colors.surfaceBorder,
    marginVertical: 2,
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.surfaceAlt,
  },
  chipActive: {
    backgroundColor: colors.primarySurface,
    borderColor: colors.primary,
  },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.primaryText },
}));
