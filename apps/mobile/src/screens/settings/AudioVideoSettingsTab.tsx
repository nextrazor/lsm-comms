import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { MobileMicSettingsSection } from "../../components/MobileMicSettingsSection";
import { MobileVideoStreamPicker } from "../../components/MobileVideoStreamPicker";
import { MobileVirtualBackgroundPicker } from "../../components/MobileVirtualBackgroundPicker";
import { playToneProfile } from "../../soundEffects";
import {
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getAudioOutputPreference,
  getDefaultOutgoingMicVolume,
  getNoiseSuppressionMode,
  getNoiseSuppressionStrength,
  getVideoStreamConfig,
  type MobileAudioOutputPreference,
  type MobileNoiseSuppressionMode,
  saveAudioOutputPreference,
  saveDefaultOutgoingMicVolume,
  saveNoiseSuppressionMode,
  saveNoiseSuppressionStrength,
  saveVideoStreamConfig,
} from "../../storage";
import { type ThemeMode, useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import { Btn, Card, createThemedStyles, SectionHeader, SegmentedTabs } from "../../ui";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
} from "../../videoPresets";
import {
  DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  loadMobileVirtualBackground,
  type MobileVirtualBackgroundSelection,
  saveMobileVirtualBackground,
} from "../../virtualBackgrounds";

const THEME_OPTIONS: ReadonlyArray<{ id: ThemeMode; label: string }> = [
  { id: "system", label: "Система" },
  { id: "dark", label: "Тёмная" },
  { id: "light", label: "Светлая" },
];

const ROUTE_OPTIONS: ReadonlyArray<{ id: MobileAudioOutputPreference; label: string }> = [
  { id: "auto", label: "Авто" },
  { id: "speaker", label: "Динамик" },
  { id: "earpiece", label: "Разговорный" },
];

function LevelStepper({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (next: number) => void;
}) {
  const s = useStyles();
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <View style={s.stepBox}>
      <View style={s.rowBetween}>
        <Text style={s.label}>{label}</Text>
        <Text style={s.valTxt}>
          {value}
          {suffix}
        </Text>
      </View>
      <View style={s.track}>
        <View style={[s.fill, { width: `${pct}%` }]} />
      </View>
      <View style={s.stepActions}>
        <Pressable
          disabled={value <= min}
          onPress={() => onChange(Math.max(min, value - step))}
          style={[s.stepBtn, value <= min && { opacity: 0.4 }]}
        >
          <Text style={s.stepBtnTxt}>
            −{step}
            {suffix}
          </Text>
        </Pressable>
        <Pressable
          disabled={value >= max}
          onPress={() => onChange(Math.min(max, value + step))}
          style={[s.stepBtn, value >= max && { opacity: 0.4 }]}
        >
          <Text style={s.stepBtnTxt}>
            +{step}
            {suffix}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function AudioVideoSettingsTab({
  serverUrl,
  user,
}: {
  serverUrl: string;
  user: PublicUser;
}) {
  const { mode, setMode } = useAppTheme();
  const s = useStyles();
  const allowMeme = user.role !== "guest";

  const [noiseMode, setNoiseMode] = useState<MobileNoiseSuppressionMode>(
    DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  );
  const [noiseStrength, setNoiseStrength] = useState(60);
  const [micVolume, setMicVolume] = useState(100);
  const [audioRoute, setAudioRoute] = useState<MobileAudioOutputPreference>("auto");
  const [videoCfg, setVideoCfg] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const [virtualBg, setVirtualBg] = useState<MobileVirtualBackgroundSelection>(
    DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  );
  const [soundTested, setSoundTested] = useState(false);

  useEffect(() => {
    void getNoiseSuppressionMode().then(setNoiseMode);
    void getNoiseSuppressionStrength().then(setNoiseStrength);
    void getDefaultOutgoingMicVolume().then(setMicVolume);
    void getAudioOutputPreference().then(setAudioRoute);
    void getVideoStreamConfig().then(setVideoCfg);
    void loadMobileVirtualBackground(allowMeme).then(setVirtualBg);
  }, [allowMeme]);

  const handleTestSound = () => {
    setSoundTested(true);
    void playToneProfile("alert", { force: true }).finally(() => {
      setTimeout(() => setSoundTested(false), 1400);
    });
  };

  return (
    <View style={s.root}>
      <Card>
        <SectionHeader title="Оформление" />
        <SegmentedTabs
          value={mode}
          onChange={setMode}
          options={THEME_OPTIONS.map((t) => ({ id: t.id, label: t.label }))}
        />
      </Card>

      <Card>
        <SectionHeader title="Аудио и микрофон" />
        <LevelStepper
          label="Громкость исходящего микрофона"
          value={micVolume}
          min={10}
          max={150}
          step={10}
          suffix="%"
          onChange={(next) => {
            setMicVolume(next);
            void saveDefaultOutgoingMicVolume(next);
          }}
        />
        <MobileMicSettingsSection
          noiseMode={noiseMode}
          onChangeNoiseMode={(next) => {
            setNoiseMode(next);
            void saveNoiseSuppressionMode(next);
          }}
        />
        {noiseMode !== "off" ? (
          <LevelStepper
            label="Интенсивность шумоподавления"
            value={noiseStrength}
            min={0}
            max={100}
            step={10}
            suffix="%"
            onChange={(next) => {
              setNoiseStrength(next);
              void saveNoiseSuppressionStrength(next);
            }}
          />
        ) : null}
        <View style={s.routeBlock}>
          <Text style={s.label}>Предпочитаемый вывод звука</Text>
          <SegmentedTabs
            value={audioRoute}
            onChange={(next) => {
              setAudioRoute(next);
              void saveAudioOutputPreference(next);
            }}
            options={ROUTE_OPTIONS.map((r) => ({ id: r.id, label: r.label }))}
          />
          <Text style={s.routeHint}>
            Bluetooth и проводные наушники определяются и подключаются автоматически в любом режиме.
          </Text>
        </View>
        <Btn
          testID="settings-av-test-sound"
          label={soundTested ? "Звук воспроизведён" : "Тест звука"}
          icon="volume-high-outline"
          variant="secondary"
          onPress={handleTestSound}
        />
      </Card>

      <Card>
        <SectionHeader title="Виртуальный фон по умолчанию" />
        <MobileVirtualBackgroundPicker
          serverUrl={serverUrl}
          selection={virtualBg}
          allowMemeBackgrounds={allowMeme}
          onChange={(next) => {
            void saveMobileVirtualBackground(next, allowMeme).then(setVirtualBg);
          }}
        />
      </Card>

      <Card>
        <SectionHeader title="Качество видеопотока" />
        <MobileVideoStreamPicker
          config={videoCfg}
          onChange={(next) => {
            setVideoCfg(next);
            void saveVideoStreamConfig(next);
          }}
        />
      </Card>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 12 },
  stepBox: { gap: 6 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  label: { color: colors.textMuted, fontSize: 12.5, fontWeight: "600" },
  valTxt: { color: colors.text, fontSize: 12.5, fontWeight: "700" },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.inputBg, overflow: "hidden" },
  fill: { height: 7, borderRadius: 4, backgroundColor: colors.primary },
  stepActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  stepBtnTxt: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
  routeBlock: { gap: 6, marginTop: 4 },
  routeHint: { color: colors.textMuted, fontSize: 11.5, lineHeight: 16 },
}));
