import Ionicons from "@expo/vector-icons/Ionicons";
import { type TrackReference, VideoTrack } from "@livekit/react-native";
import type { ModerateMeetingInput } from "@lsm/shared/client";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import type { MobileNoiseSuppressionMode } from "../../storage";
import { RADII, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { MOBILE_SCREEN_AUDIO_VOL_MIN, MobileVolumeControl } from "../MeetingSubModals";
import { ParticipantTile, type ParticipantTrackBundle } from "./ParticipantTile";

export type VideoViewMode = "grid" | "speaker";

export function VideoStage({
  serverUrl,
  bundles,
  screenShareTrackRef,
  screenShareOwnerName,
  screenShareVolume,
  onChangeScreenShareVolume,
  screenFullscreen,
  onToggleScreenFullscreen,
  viewMode,
  handRaisedMap,
  recentReactions,
  clownTargetIdentity,
  remotePlayVolumes,
  onChangeRemotePlayVolume,
  onFlipCamera,
  canModerate = false,
  remoteNoiseSuppressions,
  onModerate,
}: {
  serverUrl: string;
  bundles: ParticipantTrackBundle[];
  screenShareTrackRef?: TrackReference;
  screenShareOwnerName?: string;
  screenShareVolume: number;
  onChangeScreenShareVolume: (val: number) => void;
  screenFullscreen: boolean;
  onToggleScreenFullscreen: () => void;
  viewMode: VideoViewMode;
  handRaisedMap: Record<string, boolean>;
  recentReactions: Record<string, string>;
  clownTargetIdentity?: string | null;
  remotePlayVolumes: Record<string, number>;
  onChangeRemotePlayVolume: (identity: string, val: number) => void;
  onFlipCamera: () => void;
  canModerate?: boolean;
  remoteNoiseSuppressions?: Record<string, { mode: MobileNoiseSuppressionMode; strength: number }>;
  onModerate?: (body: ModerateMeetingInput) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { width, height } = useWindowDimensions();

  const localBundle = bundles.find((b) => b.isLocal);
  const remoteBundles = bundles.filter((b) => !b.isLocal);

  if (screenShareTrackRef) {
    return (
      <View style={s.stage}>
        <View style={s.screenStage}>
          <VideoTrack
            trackRef={screenShareTrackRef}
            objectFit="contain"
            zOrder={0}
            style={s.screenVideo}
          />
          <View style={s.screenToolbar}>
            <Text style={s.screenTitle} numberOfLines={1}>
              Экран: {screenShareOwnerName ?? "Участник"}
            </Text>
            {!screenShareTrackRef.participant.isLocal ? (
              <MobileVolumeControl
                compact
                min={MOBILE_SCREEN_AUDIO_VOL_MIN}
                value={screenShareVolume}
                onChange={onChangeScreenShareVolume}
              />
            ) : null}
            <Pressable
              onPress={onToggleScreenFullscreen}
              style={s.expandBtn}
              accessibilityLabel="На весь экран"
            >
              <Ionicons
                name={screenFullscreen ? "contract-outline" : "expand-outline"}
                size={18}
                color="#ffffff"
              />
            </Pressable>
          </View>
        </View>

        {!screenFullscreen ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={s.stripScroll}
            contentContainerStyle={s.stripRow}
          >
            {bundles.map((b) => (
              <View key={b.identity} style={s.stripTileWrap}>
                <ParticipantTile
                  serverUrl={serverUrl}
                  item={b}
                  compact
                  fill
                  handRaised={Boolean(handRaisedMap[b.identity])}
                  recentReaction={recentReactions[b.identity]}
                  isClownTarget={clownTargetIdentity === b.identity}
                  playVolume={remotePlayVolumes[b.identity]}
                  onChangePlayVolume={(v) => onChangeRemotePlayVolume(b.identity, v)}
                  showCameraFlip={b.isLocal}
                  onFlipCamera={onFlipCamera}
                />
              </View>
            ))}
          </ScrollView>
        ) : null}
      </View>
    );
  }

  // 1-on-1 call: fullscreen remote participant + floating 104x144 mirrored local PiP
  if (bundles.length === 2 && remoteBundles[0] && localBundle && viewMode !== "grid") {
    const remote = remoteBundles[0];
    return (
      <View style={s.stage}>
        <ParticipantTile
          serverUrl={serverUrl}
          item={remote}
          fill
          zOrder={0}
          handRaised={Boolean(handRaisedMap[remote.identity])}
          recentReaction={recentReactions[remote.identity]}
          isClownTarget={clownTargetIdentity === remote.identity}
          playVolume={remotePlayVolumes[remote.identity]}
          onChangePlayVolume={(v) => onChangeRemotePlayVolume(remote.identity, v)}
          canModerate={canModerate}
          remoteNoiseMode={remoteNoiseSuppressions?.[remote.identity]?.mode}
          onModerate={onModerate}
        />
        <View style={s.localPipWrap}>
          <ParticipantTile
            serverUrl={serverUrl}
            item={localBundle}
            compact
            fill
            zOrder={1}
            handRaised={Boolean(handRaisedMap[localBundle.identity])}
            recentReaction={recentReactions[localBundle.identity]}
            isClownTarget={clownTargetIdentity === localBundle.identity}
            showCameraFlip
            onFlipCamera={onFlipCamera}
          />
        </View>
      </View>
    );
  }

  // Speaker view for 3+ participants
  if (viewMode === "speaker" && bundles.length > 1) {
    const primary = remoteBundles.find((b) => b.isSpeaking) ?? remoteBundles[0] ?? bundles[0];
    const others = bundles.filter((b) => b.identity !== primary?.identity);
    if (primary) {
      return (
        <View style={s.stage}>
          <View style={{ flex: 1 }}>
            <ParticipantTile
              serverUrl={serverUrl}
              item={primary}
              fill
              zOrder={0}
              handRaised={Boolean(handRaisedMap[primary.identity])}
              recentReaction={recentReactions[primary.identity]}
              isClownTarget={clownTargetIdentity === primary.identity}
              playVolume={remotePlayVolumes[primary.identity]}
              onChangePlayVolume={(v) => onChangeRemotePlayVolume(primary.identity, v)}
              showCameraFlip={primary.isLocal}
              onFlipCamera={onFlipCamera}
              canModerate={canModerate}
              remoteNoiseMode={remoteNoiseSuppressions?.[primary.identity]?.mode}
              onModerate={onModerate}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={s.stripScroll}
            contentContainerStyle={s.stripRow}
          >
            {others.map((b) => (
              <View key={b.identity} style={s.stripTileWrap}>
                <ParticipantTile
                  serverUrl={serverUrl}
                  item={b}
                  compact
                  fill
                  handRaised={Boolean(handRaisedMap[b.identity])}
                  recentReaction={recentReactions[b.identity]}
                  isClownTarget={clownTargetIdentity === b.identity}
                  playVolume={remotePlayVolumes[b.identity]}
                  onChangePlayVolume={(v) => onChangeRemotePlayVolume(b.identity, v)}
                  showCameraFlip={b.isLocal}
                  onFlipCamera={onFlipCamera}
                />
              </View>
            ))}
          </ScrollView>
        </View>
      );
    }
  }

  // Grid mode (or solo waiting stage)
  const cols = bundles.length <= 1 ? 1 : bundles.length <= 4 ? 2 : width > 650 ? 3 : 2;
  const rows = Math.max(1, Math.ceil(bundles.length / cols));
  const availHeight = Math.max(240, height - 210);
  const tileHeight = Math.max(128, Math.floor((availHeight - (rows - 1) * 8) / rows));

  return (
    <ScrollView contentContainerStyle={s.gridWrap} showsVerticalScrollIndicator={false}>
      <View style={[s.gridInner, { backgroundColor: colors.bg }]}>
        {bundles.map((b) => (
          <View
            key={b.identity}
            style={{
              width: cols === 1 ? "100%" : cols === 2 ? "48.8%" : "32%",
              height: bundles.length === 1 ? Math.max(300, availHeight - 16) : tileHeight,
            }}
          >
            <ParticipantTile
              serverUrl={serverUrl}
              item={b}
              fill
              compact={bundles.length > 4}
              handRaised={Boolean(handRaisedMap[b.identity])}
              recentReaction={recentReactions[b.identity]}
              isClownTarget={clownTargetIdentity === b.identity}
              playVolume={remotePlayVolumes[b.identity]}
              onChangePlayVolume={(v) => onChangeRemotePlayVolume(b.identity, v)}
              showCameraFlip={b.isLocal}
              onFlipCamera={onFlipCamera}
              canModerate={canModerate}
              remoteNoiseMode={remoteNoiseSuppressions?.[b.identity]?.mode}
              onModerate={onModerate}
            />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  stage: { flex: 1, padding: 8, gap: 8, position: "relative" },
  screenStage: {
    flex: 1,
    borderRadius: RADII.lg,
    overflow: "hidden",
    backgroundColor: "#000000",
    borderWidth: 1,
    borderColor: colors.borderStrong,
    position: "relative",
  },
  screenVideo: { width: "100%", height: "100%" },
  screenToolbar: {
    position: "absolute",
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.md,
    backgroundColor: "rgba(15,23,42,0.82)",
  },
  screenTitle: { flex: 1, color: "#ffffff", fontSize: 12, fontWeight: "700" },
  expandBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  stripScroll: { flexGrow: 0, maxHeight: 118 },
  stripRow: { gap: 8, paddingVertical: 2 },
  stripTileWrap: { width: 104, height: 112 },
  localPipWrap: {
    position: "absolute",
    right: 16,
    bottom: 16,
    width: 104,
    height: 144,
    borderRadius: RADII.lg,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  gridWrap: { flexGrow: 1, padding: 8 },
  gridInner: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
}));
