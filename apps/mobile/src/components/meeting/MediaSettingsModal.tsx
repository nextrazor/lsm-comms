import {
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
} from "@lsm/shared/client";
import { useState } from "react";
import { Text, View } from "react-native";
import type { MobileNoiseSuppressionMode } from "../../storage";
import { RADII, SPACING } from "../../theme";
import { Btn, createThemedStyles, ModalSheet, SegmentedTabs, SwitchRow } from "../../ui";
import type { MobileVideoStreamConfig } from "../../videoPresets";
import type { MobileVirtualBackgroundSelection } from "../../virtualBackgrounds";
import { MobileVideoStreamPicker } from "../MobileVideoStreamPicker";
import { MobileVirtualBackgroundPicker } from "../MobileVirtualBackgroundPicker";

export interface MediaSettingsPanelProps {
  serverUrl: string;
  noiseMode: MobileNoiseSuppressionMode;
  onChangeNoiseMode: (mode: MobileNoiseSuppressionMode) => void;
  noiseStrength?: number;
  onChangeNoiseStrength?: (val: number) => void;
  defaultMicVolume?: number;
  onChangeDefaultMicVolume?: (val: number) => void;
  videoConfig: MobileVideoStreamConfig;
  onChangeVideoConfig: (next: MobileVideoStreamConfig) => void;
  applyingVideo?: boolean;
  bgSelection: MobileVirtualBackgroundSelection;
  onChangeBgSelection: (next: MobileVirtualBackgroundSelection) => void;
  allowMemeBackgrounds: boolean;
  testIDPrefix?: string;
}

export function MediaSettingsPanel({
  serverUrl,
  noiseMode,
  onChangeNoiseMode,
  noiseStrength = 70,
  onChangeNoiseStrength,
  defaultMicVolume,
  onChangeDefaultMicVolume,
  videoConfig,
  onChangeVideoConfig,
  applyingVideo = false,
  bgSelection,
  onChangeBgSelection,
  allowMemeBackgrounds,
  testIDPrefix = "media",
}: MediaSettingsPanelProps) {
  const s = useStyles();

  return (
    <View style={s.panel}>
      {defaultMicVolume !== undefined && onChangeDefaultMicVolume ? (
        <View style={s.block}>
          <Text style={s.label}>Громкость микрофона по умолчанию: {defaultMicVolume}%</Text>
          <View style={s.row}>
            <Btn
              size="xs"
              variant="secondary"
              label="-10%"
              disabled={defaultMicVolume <= AUDIO_VOLUME_MIN_PERCENT}
              onPress={() =>
                onChangeDefaultMicVolume(clampAudioVolumePercent(defaultMicVolume - 10))
              }
            />
            <Btn
              size="xs"
              variant="secondary"
              label="100%"
              onPress={() => onChangeDefaultMicVolume(100)}
            />
            <Btn
              size="xs"
              variant="secondary"
              label="+10%"
              disabled={defaultMicVolume >= AUDIO_VOLUME_MAX_PERCENT}
              onPress={() =>
                onChangeDefaultMicVolume(clampAudioVolumePercent(defaultMicVolume + 10))
              }
            />
          </View>
        </View>
      ) : null}

      <View style={s.block}>
        <Text style={s.label}>Шумоподавление микрофона</Text>
        <SegmentedTabs
          value={noiseMode}
          onChange={onChangeNoiseMode}
          options={[
            { id: "off", label: "Выкл" },
            { id: "standard", label: "Стандарт" },
            { id: "enhanced", label: "Усилен." },
          ]}
        />
        {noiseMode !== "off" && onChangeNoiseStrength ? (
          <View style={s.row}>
            <Text style={s.subLabel}>Сила:</Text>
            {[35, 70, 100].map((val) => (
              <Btn
                key={val}
                size="xs"
                variant={noiseStrength === val ? "primary" : "secondary"}
                label={`${val}%`}
                onPress={() => onChangeNoiseStrength(val)}
              />
            ))}
          </View>
        ) : null}
      </View>

      <MobileVideoStreamPicker
        config={videoConfig}
        onChange={onChangeVideoConfig}
        applying={applyingVideo}
        testIDPrefix={`${testIDPrefix}-video`}
      />

      <MobileVirtualBackgroundPicker
        serverUrl={serverUrl}
        selection={bgSelection}
        allowMemeBackgrounds={allowMemeBackgrounds}
        onChange={onChangeBgSelection}
        testIDPrefix={`${testIDPrefix}-bg`}
      />
    </View>
  );
}

interface MediaSettingsModalProps extends MediaSettingsPanelProps {
  visible: boolean;
  onClose: () => void;
  canManageRoom?: boolean;
  lobbyEnabled?: boolean;
  onToggleLobby?: (enabled: boolean) => void;
  breakoutRoomsEnabled?: boolean;
  onToggleBreakoutRooms?: (enabled: boolean) => void;
  roomToggleBusy?: boolean;
}

export function MediaSettingsModal({
  visible,
  onClose,
  canManageRoom = false,
  lobbyEnabled = false,
  onToggleLobby,
  breakoutRoomsEnabled = false,
  onToggleBreakoutRooms,
  roomToggleBusy = false,
  ...panelProps
}: MediaSettingsModalProps) {
  const s = useStyles();
  const [tab, setTab] = useState<"media" | "room">("media");

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title="Настройки звонка"
      subtitle="Звук, видео и управление комнатой"
    >
      <View style={s.modalBody}>
        {canManageRoom ? (
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              { id: "media", label: "Звук и видео", icon: "mic-outline" },
              { id: "room", label: "Комната", icon: "shield-outline" },
            ]}
          />
        ) : null}

        {tab === "room" && canManageRoom ? (
          <View style={s.panel}>
            {onToggleLobby ? (
              <SwitchRow
                label="Зал ожидания (лобби)"
                subtitle="Новые гости ждут подтверждения ведущего"
                icon="shield-checkmark-outline"
                value={lobbyEnabled}
                disabled={roomToggleBusy}
                onValueChange={onToggleLobby}
              />
            ) : null}
            {onToggleBreakoutRooms ? (
              <SwitchRow
                label="Сессионные залы (Breakout)"
                subtitle="Разделение участников на отдельные комнаты"
                icon="grid-outline"
                value={breakoutRoomsEnabled}
                disabled={roomToggleBusy}
                onValueChange={onToggleBreakoutRooms}
              />
            ) : null}
          </View>
        ) : (
          <MediaSettingsPanel {...panelProps} />
        )}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  modalBody: { gap: SPACING.md },
  panel: { gap: SPACING.md },
  block: {
    gap: 8,
    padding: 10,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  label: { color: colors.text, fontSize: 12, fontWeight: "700" },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600", alignSelf: "center" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
}));
