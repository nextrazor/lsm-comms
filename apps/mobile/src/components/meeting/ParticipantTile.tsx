import Ionicons from "@expo/vector-icons/Ionicons";
import { type TrackReference, VideoTrack } from "@livekit/react-native";
import type { ModerateMeetingInput } from "@lsm/shared/client";
import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { MobileNoiseSuppressionMode } from "../../storage";
import { getAvatarColor, RADII, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ModalSheet } from "../../ui";
import {
  isAgentParticipant,
  MOBILE_AUDIO_VOL_DEFAULT,
  MobileVolumeControl,
  parseAvatarFromMetadata,
} from "../MeetingSubModals";
import { MobileUserAvatar } from "../MobileUserAvatar";
import { MobileZoomableVideo } from "./MobileZoomableVideo";

export interface ParticipantTrackBundle {
  identity: string;
  name: string;
  metadata?: string | null;
  isLocal: boolean;
  cameraTrackRef?: TrackReference;
  cameraEnabled: boolean;
  micEnabled: boolean;
  isSpeaking: boolean;
}

const REMOTE_NS_MODES: Array<{ id: MobileNoiseSuppressionMode; label: string }> = [
  { id: "off", label: "Выкл" },
  { id: "standard", label: "Стандарт" },
  { id: "enhanced", label: "Усил." },
];

export const ParticipantTile = memo(function ParticipantTile({
  serverUrl,
  item,
  compact = false,
  fill = false,
  zOrder = 0,
  handRaised = false,
  recentReaction,
  isClownTarget = false,
  playVolume,
  onChangePlayVolume,
  showCameraFlip = false,
  onFlipCamera,
  canModerate = false,
  remoteNoiseMode,
  onModerate,
  zoomable = false,
  onZoomStateChange,
  onExpandZoom,
}: {
  serverUrl: string;
  item: ParticipantTrackBundle;
  compact?: boolean;
  fill?: boolean;
  zOrder?: number;
  handRaised?: boolean;
  recentReaction?: string;
  isClownTarget?: boolean;
  playVolume?: number;
  onChangePlayVolume?: (val: number) => void;
  showCameraFlip?: boolean;
  onFlipCamera?: () => void;
  canModerate?: boolean;
  remoteNoiseMode?: MobileNoiseSuppressionMode;
  onModerate?: (body: ModerateMeetingInput) => void;
  zoomable?: boolean;
  onZoomStateChange?: (isZoomed: boolean) => void;
  onExpandZoom?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [volOpen, setVolOpen] = useState(false);
  const isAi = isAgentParticipant(item);
  const avatarBg = getAvatarColor(item.name);
  const showSoundBtn = !item.isLocal && Boolean(onChangePlayVolume);
  const showModControls = canModerate && !item.isLocal && !isAi && Boolean(onModerate);
  const hasActiveVideo = Boolean(item.cameraEnabled && item.cameraTrackRef);
  const useInlineZoom = Boolean(zoomable && hasActiveVideo);
  const showExpandZoomBtn = Boolean(!zoomable && !compact && hasActiveVideo && onExpandZoom);
  const hasTopRightButton =
    (showCameraFlip && item.cameraEnabled && Boolean(onFlipCamera)) || showSoundBtn;

  const tileStyle = [
    s.tile,
    fill && s.tileFill,
    compact && fill && s.compactFillTile,
    item.isSpeaking && { borderColor: colors.success, borderWidth: 2 },
    isAi && !item.isSpeaking && { borderColor: colors.violetBorder },
  ];

  const innerContent = (
    <>
      {hasActiveVideo && item.cameraTrackRef ? (
        useInlineZoom ? (
          <MobileZoomableVideo
            enabled
            resetKey={`${item.identity}-${item.cameraTrackRef.publication?.trackSid ?? "cam"}`}
            onZoomStateChange={onZoomStateChange}
            controlsBottomOffset={42}
            onSingleTap={() => {
              if (!item.isLocal && onChangePlayVolume) setVolOpen((v) => !v);
            }}
          >
            <VideoTrack
              trackRef={item.cameraTrackRef}
              mirror={item.isLocal}
              zOrder={zOrder}
              objectFit="cover"
              style={s.video}
            />
          </MobileZoomableVideo>
        ) : (
          <VideoTrack
            trackRef={item.cameraTrackRef}
            mirror={item.isLocal}
            zOrder={zOrder}
            objectFit="cover"
            style={s.video}
          />
        )
      ) : (
        <View style={s.avatarStage}>
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={item.name}
            avatarUrl={parseAvatarFromMetadata(item.metadata)}
            isAi={isAi}
            ring={item.isSpeaking}
            size={compact ? 34 : 64}
            fontSize={compact ? 13 : 22}
          />
        </View>
      )}

      {showCameraFlip && item.cameraEnabled && onFlipCamera ? (
        <Pressable onPress={onFlipCamera} style={s.flipBtn} accessibilityLabel="Переключить камеру">
          <Ionicons name="camera-reverse-outline" size={16} color="#ffffff" />
        </Pressable>
      ) : null}

      {showSoundBtn ? (
        <Pressable
          onPress={() => setVolOpen((v) => !v)}
          hitSlop={compact ? 4 : undefined}
          style={[s.soundBtn, compact && s.soundBtnCompact, volOpen && s.soundBtnActive]}
          accessibilityLabel={`Настройки звука ${item.name}`}
          testID={`tile-volume-btn-${item.identity}`}
        >
          <Ionicons
            name={volOpen ? "volume-high" : "volume-high-outline"}
            size={compact ? 12 : 15}
            color="#ffffff"
          />
        </Pressable>
      ) : null}

      {showExpandZoomBtn && onExpandZoom ? (
        <Pressable
          onPress={onExpandZoom}
          style={[s.zoomExpandBtn, hasTopRightButton && s.zoomExpandBtnOffset]}
          accessibilityLabel={`Увеличить видео ${item.name}`}
        >
          <Ionicons name="scan-outline" size={14} color="#ffffff" />
        </Pressable>
      ) : null}

      <View style={[s.topLeftRow, compact && s.topLeftRowCompact]}>
        {handRaised ? (
          <View style={[s.pillBadge, compact && s.pillBadgeCompact]}>
            <Text style={[s.pillEmoji, compact && s.pillEmojiCompact]}>✋</Text>
          </View>
        ) : null}
        {recentReaction ? (
          <View style={[s.pillBadge, compact && s.pillBadgeCompact]}>
            <Text style={[s.pillEmoji, compact && s.pillEmojiCompact]}>{recentReaction}</Text>
          </View>
        ) : null}
        {isClownTarget ? (
          <View style={[s.pillBadge, compact && s.pillBadgeCompact, s.clownBadge]}>
            <Text style={[s.pillEmoji, compact && s.pillEmojiCompact]}>🤡</Text>
          </View>
        ) : null}
      </View>

      {volOpen && !compact && !item.isLocal && onChangePlayVolume ? (
        <View style={s.volPopover}>
          <MobileVolumeControl
            compact
            value={playVolume ?? MOBILE_AUDIO_VOL_DEFAULT}
            onChange={onChangePlayVolume}
          />
          {showModControls && onModerate ? (
            <View style={s.nsBox}>
              <Text style={s.nsLabel}>Шумодав участника</Text>
              <View style={s.nsRow}>
                {REMOTE_NS_MODES.map((m) => {
                  const active = (remoteNoiseMode ?? "standard") === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      onPress={() =>
                        onModerate({
                          action: "set_participant_noise_suppression",
                          identity: item.identity,
                          noiseSuppressionMode: m.id,
                        })
                      }
                      style={[s.nsBtn, active && s.nsBtnActive]}
                    >
                      <Text style={[s.nsBtnTxt, active && s.nsBtnTxtActive]}>{m.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {volOpen && compact && !item.isLocal && onChangePlayVolume ? (
        <ModalSheet
          visible
          onClose={() => setVolOpen(false)}
          title={item.name}
          subtitle={isAi ? "ИИ-агент" : "Настройки звука и управление"}
          testID={`tile-volume-sheet-${item.identity}`}
        >
          <View style={s.sheetBody}>
            <MobileVolumeControl
              label="Громкость (для меня)"
              value={playVolume ?? MOBILE_AUDIO_VOL_DEFAULT}
              onChange={onChangePlayVolume}
            />
            {showModControls && onModerate ? (
              <>
                <View style={s.sheetActionsRow}>
                  <Btn
                    size="sm"
                    variant="secondary"
                    icon={item.micEnabled ? "mic-off-outline" : "mic-off"}
                    label={item.micEnabled ? "Выкл. микрофон" : "Микрофон выкл."}
                    disabled={!item.micEnabled}
                    onPress={() =>
                      onModerate({ action: "mute_participant", identity: item.identity })
                    }
                    style={s.sheetActionBtn}
                  />
                  <Btn
                    size="sm"
                    variant="secondary"
                    icon={item.cameraEnabled ? "videocam-off-outline" : "videocam-off"}
                    label={item.cameraEnabled ? "Выкл. камеру" : "Камера выкл."}
                    disabled={!item.cameraEnabled}
                    onPress={() => onModerate({ action: "mute_video", identity: item.identity })}
                    style={s.sheetActionBtn}
                  />
                </View>
                <View style={s.nsBox}>
                  <Text style={s.nsLabel}>Шумодав участника</Text>
                  <View style={s.nsRow}>
                    {REMOTE_NS_MODES.map((m) => {
                      const active = (remoteNoiseMode ?? "standard") === m.id;
                      return (
                        <Pressable
                          key={m.id}
                          onPress={() =>
                            onModerate({
                              action: "set_participant_noise_suppression",
                              identity: item.identity,
                              noiseSuppressionMode: m.id,
                            })
                          }
                          style={[s.nsBtn, s.sheetNsBtn, active && s.nsBtnActive]}
                        >
                          <Text style={[s.nsBtnTxt, s.sheetNsBtnTxt, active && s.nsBtnTxtActive]}>
                            {m.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </>
            ) : null}
          </View>
        </ModalSheet>
      ) : null}

      <View style={[s.footer, compact && s.footerCompact]}>
        {showModControls && onModerate ? (
          <View style={[s.modIcons, compact && s.modIconsCompact]}>
            <Pressable
              disabled={!item.micEnabled}
              hitSlop={compact ? 3 : undefined}
              onPress={() => onModerate({ action: "mute_participant", identity: item.identity })}
              style={[s.modIconBtn, compact && s.modIconBtnCompact]}
              accessibilityLabel={`Выключить микрофон ${item.name}`}
              testID={`tile-mute-mic-btn-${item.identity}`}
            >
              <Ionicons
                name={item.micEnabled ? "mic" : "mic-off"}
                size={compact ? 12 : 14}
                color={
                  item.micEnabled ? (item.isSpeaking ? colors.success : "#ffffff") : colors.danger
                }
              />
            </Pressable>
            <Pressable
              disabled={!item.cameraEnabled}
              hitSlop={compact ? 3 : undefined}
              onPress={() => onModerate({ action: "mute_video", identity: item.identity })}
              style={[s.modIconBtn, compact && s.modIconBtnCompact]}
              accessibilityLabel={`Выключить камеру ${item.name}`}
              testID={`tile-mute-cam-btn-${item.identity}`}
            >
              <Ionicons
                name={item.cameraEnabled ? "videocam" : "videocam-off"}
                size={compact ? 12 : 14}
                color={item.cameraEnabled ? "#ffffff" : colors.textDim}
              />
            </Pressable>
          </View>
        ) : (
          <View style={[s.dot, { backgroundColor: item.isSpeaking ? colors.success : avatarBg }]} />
        )}
        <Text style={s.name} numberOfLines={1}>
          {item.name}
          {item.isLocal ? " (Вы)" : ""}
        </Text>
        {isAi ? (
          <View style={s.aiTag}>
            <Text style={s.aiTagTxt}>ИИ</Text>
          </View>
        ) : null}
        {!showModControls && !item.micEnabled ? (
          <Ionicons name="mic-off" size={13} color={colors.danger} />
        ) : null}
      </View>
    </>
  );

  if (useInlineZoom) {
    return <View style={tileStyle}>{innerContent}</View>;
  }

  return (
    <Pressable
      onPress={() => {
        if (!item.isLocal && onChangePlayVolume) setVolOpen((v) => !v);
      }}
      style={tileStyle}
    >
      {innerContent}
    </Pressable>
  );
});

const useStyles = createThemedStyles((colors) => ({
  tile: {
    flex: 1,
    minHeight: 112,
    borderRadius: RADII.lg,
    overflow: "hidden",
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    position: "relative",
  },
  tileFill: { width: "100%", height: "100%" },
  compactFillTile: { minHeight: 0 },
  video: { width: "100%", height: "100%" },
  avatarStage: { flex: 1, alignItems: "center", justifyContent: "center" },
  flipBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 4,
  },
  soundBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "rgba(15,23,42,0.72)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 5,
  },
  soundBtnActive: {
    borderColor: colors.accent,
    backgroundColor: "rgba(15,23,42,0.9)",
  },
  soundBtnCompact: {
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 7,
  },
  zoomExpandBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "rgba(15,23,42,0.72)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 5,
  },
  zoomExpandBtnOffset: {
    right: 44,
  },
  nsBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 6,
  },
  nsLabel: { color: colors.warningText, fontSize: 11, fontWeight: "700" },
  nsRow: { flexDirection: "row", gap: 4 },
  nsBtn: {
    flex: 1,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "rgba(255,255,255,0.06)",
    alignItems: "center",
  },
  nsBtnActive: {
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
  },
  nsBtnTxt: { color: "#e4e4e7", fontSize: 10, fontWeight: "600" },
  nsBtnTxtActive: { color: colors.warningText, fontWeight: "700" },
  modIcons: { flexDirection: "row", alignItems: "center", gap: 4 },
  modIconsCompact: { gap: 3 },
  modIconBtn: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  modIconBtnCompact: {
    width: 20,
    height: 20,
    borderRadius: 5,
  },
  topLeftRow: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    gap: 4,
    zIndex: 4,
  },
  topLeftRowCompact: {
    top: 4,
    left: 4,
    gap: 3,
  },
  pillBadge: {
    backgroundColor: "rgba(15,23,42,0.78)",
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pillBadgeCompact: {
    borderRadius: 9,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  clownBadge: { backgroundColor: "rgba(244,63,94,0.88)" },
  pillEmoji: { fontSize: 14 },
  pillEmojiCompact: { fontSize: 11 },
  sheetBody: { gap: 12 },
  sheetActionsRow: { flexDirection: "row", gap: 8 },
  sheetActionBtn: { flex: 1 },
  sheetNsBtn: {
    paddingVertical: 7,
    backgroundColor: colors.surfaceSubtle,
  },
  sheetNsBtnTxt: {
    color: colors.textSecondary,
    fontSize: 11,
  },
  volPopover: {
    position: "absolute",
    left: 8,
    right: 8,
    bottom: 34,
    padding: 8,
    borderRadius: RADII.md,
    backgroundColor: "rgba(15,23,42,0.92)",
    borderWidth: 1,
    borderColor: colors.borderStrong,
    zIndex: 5,
  },
  footer: {
    position: "absolute",
    left: 6,
    right: 6,
    bottom: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(15,23,42,0.72)",
    borderRadius: RADII.sm,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  footerCompact: {
    left: 4,
    right: 4,
    bottom: 4,
    gap: 3,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  name: { flex: 1, color: "#ffffff", fontSize: 11, fontWeight: "700" },
  aiTag: {
    backgroundColor: colors.violetSurface,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  aiTagTxt: { color: colors.violetText, fontSize: 10, fontWeight: "700" },
}));
