import Ionicons from "@expo/vector-icons/Ionicons";
import { type MediaStream, RTCView } from "@livekit/react-native-webrtc";
import { Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

export function PreJoinPreviewStage({
  camOn,
  micOn,
  facing,
  previewStream,
  onFlipCamera,
  onToggleMic,
  onToggleCam,
}: {
  camOn: boolean;
  micOn: boolean;
  facing: "user" | "environment";
  previewStream: MediaStream | null;
  onFlipCamera: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <>
      <View style={s.previewBox}>
        {camOn && previewStream ? (
          <RTCView
            streamURL={previewStream.toURL()}
            mirror={facing === "user"}
            objectFit="cover"
            style={s.previewVideo}
          />
        ) : (
          <View style={s.previewPlaceholder}>
            <Ionicons
              name={camOn ? "videocam" : "videocam-off-outline"}
              size={46}
              color={colors.textDim}
            />
            <Text style={s.placeholderText}>
              {camOn
                ? "Запуск предпросмотра камеры..."
                : "Камера отключена — можно войти без видео"}
            </Text>
          </View>
        )}
        {camOn ? (
          <Pressable
            onPress={onFlipCamera}
            style={s.flipBtn}
            accessibilityLabel="Переключить камеру"
          >
            <Ionicons name="camera-reverse-outline" size={20} color="#ffffff" />
          </Pressable>
        ) : null}
      </View>

      <View style={s.togglesRow}>
        {[
          {
            key: "mic",
            active: micOn,
            onPress: onToggleMic,
            icon: micOn ? ("mic" as const) : ("mic-off" as const),
            label: micOn ? "Микрофон вкл" : "Микрофон выкл",
          },
          {
            key: "cam",
            active: camOn,
            onPress: onToggleCam,
            icon: camOn ? ("videocam" as const) : ("videocam-off" as const),
            label: camOn ? "Камера вкл" : "Камера выкл",
          },
        ].map((btn) => (
          <Pressable
            key={btn.key}
            onPress={btn.onPress}
            style={[s.toggleCard, !btn.active && s.toggleCardOff]}
          >
            <Ionicons
              name={btn.icon}
              size={22}
              color={btn.active ? colors.primaryText : colors.dangerText}
            />
            <Text style={[s.toggleLabel, !btn.active && { color: colors.dangerText }]}>
              {btn.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  previewBox: {
    height: 260,
    borderRadius: RADII.xl,
    overflow: "hidden",
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    position: "relative",
  },
  previewVideo: { width: "100%", height: "100%" },
  previewPlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 24,
  },
  placeholderText: { color: colors.textSecondary, fontSize: 13, textAlign: "center" },
  flipBtn: {
    position: "absolute",
    top: 12,
    right: 12,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  togglesRow: { flexDirection: "row", gap: 10 },
  toggleCard: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
  },
  toggleCardOff: { borderColor: colors.dangerBorder, backgroundColor: colors.dangerSurface },
  toggleLabel: { color: colors.primaryText, fontSize: 13, fontWeight: "700" },
}));
