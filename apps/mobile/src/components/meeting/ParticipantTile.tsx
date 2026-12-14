import Ionicons from "@expo/vector-icons/Ionicons";
import { type TrackReference, VideoTrack } from "@livekit/react-native";
import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { getAvatarColor, RADII, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import {
  isAgentParticipant,
  MOBILE_AUDIO_VOL_DEFAULT,
  MobileVolumeControl,
  parseAvatarFromMetadata,
} from "../MeetingSubModals";
import { MobileUserAvatar } from "../MobileUserAvatar";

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
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [volOpen, setVolOpen] = useState(false);
  const isAi = isAgentParticipant(item);
  const avatarBg = getAvatarColor(item.name);

  return (
    <Pressable
      onPress={() => {
        if (!item.isLocal && onChangePlayVolume) setVolOpen((v) => !v);
      }}
      style={[
        s.tile,
        fill && s.tileFill,
        item.isSpeaking && { borderColor: colors.success, borderWidth: 2 },
        isAi && !item.isSpeaking && { borderColor: colors.violetBorder },
      ]}
    >
      {item.cameraEnabled && item.cameraTrackRef ? (
        <VideoTrack
          trackRef={item.cameraTrackRef}
          mirror={item.isLocal}
          zOrder={zOrder}
          objectFit="cover"
          style={s.video}
        />
      ) : (
        <View style={s.avatarStage}>
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={item.name}
            avatarUrl={parseAvatarFromMetadata(item.metadata)}
            isAi={isAi}
            ring={item.isSpeaking}
            size={compact ? 42 : 64}
            fontSize={compact ? 15 : 22}
          />
        </View>
      )}

      {showCameraFlip && item.cameraEnabled && onFlipCamera ? (
        <Pressable onPress={onFlipCamera} style={s.flipBtn} accessibilityLabel="Переключить камеру">
          <Ionicons name="camera-reverse-outline" size={16} color="#ffffff" />
        </Pressable>
      ) : null}

      <View style={s.topLeftRow}>
        {handRaised ? (
          <View style={s.pillBadge}>
            <Text style={s.pillEmoji}>✋</Text>
          </View>
        ) : null}
        {recentReaction ? (
          <View style={s.pillBadge}>
            <Text style={s.pillEmoji}>{recentReaction}</Text>
          </View>
        ) : null}
        {isClownTarget ? (
          <View style={[s.pillBadge, s.clownBadge]}>
            <Text style={s.pillEmoji}>🤡</Text>
          </View>
        ) : null}
      </View>

      {volOpen && !item.isLocal && onChangePlayVolume ? (
        <View style={s.volPopover}>
          <MobileVolumeControl
            compact
            value={playVolume ?? MOBILE_AUDIO_VOL_DEFAULT}
            onChange={onChangePlayVolume}
          />
        </View>
      ) : null}

      <View style={s.footer}>
        <View style={[s.dot, { backgroundColor: item.isSpeaking ? colors.success : avatarBg }]} />
        <Text style={s.name} numberOfLines={1}>
          {item.name}
          {item.isLocal ? " (Вы)" : ""}
        </Text>
        {isAi ? (
          <View style={s.aiTag}>
            <Text style={s.aiTagTxt}>ИИ</Text>
          </View>
        ) : null}
        {!item.micEnabled ? <Ionicons name="mic-off" size={13} color={colors.danger} /> : null}
      </View>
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
  topLeftRow: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    gap: 4,
    zIndex: 4,
  },
  pillBadge: {
    backgroundColor: "rgba(15,23,42,0.78)",
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  clownBadge: { backgroundColor: "rgba(244,63,94,0.88)" },
  pillEmoji: { fontSize: 14 },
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
