import Ionicons from "@expo/vector-icons/Ionicons";
import { type TrackReference, VideoTrack } from "@livekit/react-native";
import { useEffect, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RADII, TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { CallDurationText } from "../MeetingSubModals";
import type { ParticipantTrackBundle } from "./ParticipantTile";

export interface MinimizedVideoSource {
  key: string;
  label: string;
  trackRef: TrackReference;
  isLocal: boolean;
}

export function collectMinimizedVideoSources(
  screenRef: TrackReference | undefined,
  bundles: ParticipantTrackBundle[],
): MinimizedVideoSource[] {
  const sources: MinimizedVideoSource[] = [];
  if (screenRef) {
    sources.push({
      key: `screen-${screenRef.participant.identity}`,
      label: `Экран · ${screenRef.participant.name || screenRef.participant.identity}`,
      trackRef: screenRef,
      isLocal: screenRef.participant.isLocal,
    });
  }
  for (const b of bundles) {
    if (!b.isLocal && b.cameraEnabled && b.cameraTrackRef) {
      sources.push({
        key: `cam-${b.identity}`,
        label: b.name,
        trackRef: b.cameraTrackRef,
        isLocal: false,
      });
    }
  }
  const localB = bundles.find((b) => b.isLocal && b.cameraEnabled && b.cameraTrackRef);
  if (localB?.cameraTrackRef) {
    sources.push({ key: "cam-local", label: "Вы", trackRef: localB.cameraTrackRef, isLocal: true });
  }
  return sources;
}

const PIP_WIDTH = 176;
const PIP_HEIGHT = 124;

export function MinimizedCallOverlay({
  title,
  breakoutRoomName,
  recordingActive,
  startedAt,
  micEnabled,
  camEnabled,
  videoSources,
  onToggleMic,
  onToggleCam,
  onHangup,
  onExpand,
}: {
  title: string;
  breakoutRoomName?: string | null;
  recordingActive: boolean;
  startedAt: number;
  micEnabled: boolean;
  camEnabled: boolean;
  videoSources: MinimizedVideoSource[];
  onToggleMic: () => void;
  onToggleCam: () => void;
  onHangup: () => void;
  onExpand: () => void;
}) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const s = useStyles();

  const [sourceIndex, setSourceIndex] = useState(0);
  const [pipDismissed, setPipDismissed] = useState(false);
  const lastTapRef = useRef(0);

  const safeIdx = videoSources.length > 0 ? sourceIndex % videoSources.length : 0;
  const activeSource = videoSources[safeIdx];

  const initX = Math.max(12, width - PIP_WIDTH - 14);
  const initY = Math.max(66, height - PIP_HEIGHT - Math.max(insets.bottom, 16) - 82);
  const pos = useRef(new Animated.ValueXY({ x: initX, y: initY })).current;
  const currentPosRef = useRef({ x: initX, y: initY });
  const dragStartRef = useRef({ x: initX, y: initY });

  useEffect(() => {
    const id = pos.addListener((val) => {
      currentPosRef.current = val;
    });
    return () => pos.removeListener(id);
  }, [pos]);

  const boundsRef = useRef({ maxX: initX, minY: 58, maxY: initY });
  boundsRef.current = {
    maxX: Math.max(12, width - PIP_WIDTH - 12),
    minY: 58,
    maxY: Math.max(100, height - PIP_HEIGHT - Math.max(insets.bottom, 16) - 16),
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, g) => Math.abs(g.dx) > 5 || Math.abs(g.dy) > 5,
      onPanResponderGrant: () => {
        dragStartRef.current = { ...currentPosRef.current };
      },
      onPanResponderMove: (_evt, g) => {
        const b = boundsRef.current;
        const nx = Math.max(12, Math.min(b.maxX, dragStartRef.current.x + g.dx));
        const ny = Math.max(b.minY, Math.min(b.maxY, dragStartRef.current.y + g.dy));
        pos.setValue({ x: nx, y: ny });
      },
      onPanResponderRelease: () => {
        const b = boundsRef.current;
        const snapX = currentPosRef.current.x < b.maxX / 2 ? 12 : b.maxX;
        Animated.spring(pos, {
          toValue: { x: snapX, y: currentPosRef.current.y },
          useNativeDriver: false,
          friction: 7,
        }).start();
      },
    }),
  ).current;

  const handlePipTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      lastTapRef.current = 0;
      onExpand();
    } else {
      lastTapRef.current = now;
    }
  };

  return (
    <View pointerEvents="box-none" style={s.overlayRoot}>
      <View style={[s.topBar, { paddingTop: 6, minHeight: 52 }]}>
        <Pressable onPress={onExpand} style={s.topInfo} accessibilityLabel="Развернуть звонок">
          <View style={s.liveDot} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.barTitle} numberOfLines={1}>
              {title}
            </Text>
            <View style={s.barMetaRow}>
              <CallDurationText startedAt={startedAt} style={[s.barSub, TABULAR_NUMS]} />
              {breakoutRoomName ? (
                <Text style={s.barBadge} numberOfLines={1}>
                  · {breakoutRoomName}
                </Text>
              ) : null}
              {recordingActive ? <Text style={s.recTxt}>· REC</Text> : null}
            </View>
          </View>
        </Pressable>

        {pipDismissed && videoSources.length > 0 ? (
          <Pressable
            onPress={() => setPipDismissed(false)}
            style={s.barBtn}
            accessibilityLabel="Показать окно видео"
          >
            <Ionicons name="albums-outline" size={16} color="#ffffff" />
          </Pressable>
        ) : null}

        <Pressable
          onPress={onToggleMic}
          style={[s.barBtn, !micEnabled && s.barBtnDanger]}
          accessibilityLabel={micEnabled ? "Выключить микрофон" : "Включить микрофон"}
        >
          <Ionicons name={micEnabled ? "mic" : "mic-off"} size={16} color="#ffffff" />
        </Pressable>

        <Pressable
          onPress={onToggleCam}
          style={[s.barBtn, !camEnabled && { opacity: 0.65 }]}
          accessibilityLabel={camEnabled ? "Выключить камеру" : "Включить камеру"}
        >
          <Ionicons name={camEnabled ? "videocam" : "videocam-off"} size={16} color="#ffffff" />
        </Pressable>

        <Pressable onPress={onExpand} style={s.barBtn} accessibilityLabel="На весь экран">
          <Ionicons name="expand-outline" size={16} color="#ffffff" />
        </Pressable>

        <Pressable
          onPress={onHangup}
          style={[s.barBtn, s.barBtnDanger]}
          accessibilityLabel="Завершить"
        >
          <Ionicons
            name="call"
            size={16}
            color="#ffffff"
            style={{ transform: [{ rotate: "135deg" }] }}
          />
        </Pressable>
      </View>

      {!pipDismissed && activeSource ? (
        <Animated.View
          {...panResponder.panHandlers}
          style={[s.pipWindow, { left: pos.x, top: pos.y, borderColor: colors.borderStrong }]}
        >
          <Pressable onPress={handlePipTap} style={s.pipPress}>
            <VideoTrack
              trackRef={activeSource.trackRef}
              mirror={activeSource.isLocal}
              zOrder={2}
              objectFit="cover"
              style={s.pipVideo}
            />
          </Pressable>

          <Pressable
            onPress={() => setPipDismissed(true)}
            style={s.pipClose}
            hitSlop={6}
            accessibilityLabel="Скрыть мини-окно"
          >
            <Ionicons name="close" size={13} color="#ffffff" />
          </Pressable>

          <View style={s.pipFooter}>
            <Text style={s.pipName} numberOfLines={1}>
              {activeSource.label}
            </Text>
            {videoSources.length > 1 ? (
              <View style={s.pipCycle}>
                <Pressable
                  onPress={() =>
                    setSourceIndex((i) => (i - 1 + videoSources.length) % videoSources.length)
                  }
                  hitSlop={6}
                >
                  <Ionicons name="chevron-back" size={14} color="#ffffff" />
                </Pressable>
                <Text style={s.pipCount}>
                  {safeIdx + 1}/{videoSources.length}
                </Text>
                <Pressable
                  onPress={() => setSourceIndex((i) => (i + 1) % videoSources.length)}
                  hitSlop={6}
                >
                  <Ionicons name="chevron-forward" size={14} color="#ffffff" />
                </Pressable>
              </View>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  overlayRoot: { position: "absolute", inset: 0, zIndex: 90 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingBottom: 8,
    backgroundColor: colors.success,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.22)",
  },
  topInfo: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#ffffff" },
  barTitle: { color: "#ffffff", fontSize: 13, fontWeight: "700" },
  barMetaRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  barSub: { color: "rgba(255,255,255,0.92)", fontSize: 11, fontWeight: "600" },
  barBadge: { color: "#e0f2fe", fontSize: 11, fontWeight: "700" },
  recTxt: { color: "#fee2e2", fontSize: 10, fontWeight: "800" },
  barBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(0,0,0,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  barBtnDanger: { backgroundColor: colors.danger },
  pipWindow: {
    position: "absolute",
    width: PIP_WIDTH,
    height: PIP_HEIGHT,
    borderRadius: RADII.lg,
    overflow: "hidden",
    backgroundColor: "#000000",
    borderWidth: 1.5,
    elevation: 14,
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 10,
  },
  pipPress: { width: "100%", height: "100%" },
  pipVideo: { width: "100%", height: "100%" },
  pipClose: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.62)",
    alignItems: "center",
    justifyContent: "center",
  },
  pipFooter: {
    position: "absolute",
    left: 4,
    right: 4,
    bottom: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: RADII.sm,
    backgroundColor: "rgba(15,23,42,0.78)",
  },
  pipName: { flex: 1, color: "#ffffff", fontSize: 10, fontWeight: "700" },
  pipCycle: { flexDirection: "row", alignItems: "center", gap: 2 },
  pipCount: { color: "#ffffff", fontSize: 10, fontWeight: "700" },
}));
