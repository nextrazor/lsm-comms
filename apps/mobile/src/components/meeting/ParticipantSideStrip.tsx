import Ionicons from "@expo/vector-icons/Ionicons";
import type { ModerateMeetingInput } from "@lsm/shared/client";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import type { MobileNoiseSuppressionMode } from "../../storage";
import { RADII, TABULAR_NUMS } from "../../theme";
import { createThemedStyles } from "../../ui";
import { ParticipantTile, type ParticipantTrackBundle } from "./ParticipantTile";
import { computeSideStripTileHeight, computeSideStripWidth } from "./videoStageLayout";

export function ParticipantSideStrip({
  serverUrl,
  bundles,
  handRaisedMap,
  recentReactions,
  clownTargetIdentity,
  remotePlayVolumes,
  onChangeRemotePlayVolume,
  onFlipCamera,
  canModerate = false,
  remoteNoiseSuppressions,
  onModerate,
  onHide,
}: {
  serverUrl: string;
  bundles: ParticipantTrackBundle[];
  handRaisedMap: Record<string, boolean>;
  recentReactions: Record<string, string>;
  clownTargetIdentity?: string | null;
  remotePlayVolumes: Record<string, number>;
  onChangeRemotePlayVolume: (identity: string, val: number) => void;
  onFlipCamera: () => void;
  canModerate?: boolean;
  remoteNoiseSuppressions?: Record<string, { mode: MobileNoiseSuppressionMode; strength: number }>;
  onModerate?: (body: ModerateMeetingInput) => void;
  onHide: () => void;
}) {
  const s = useStyles();
  const { width } = useWindowDimensions();
  const stripWidth = computeSideStripWidth(width);
  const tileHeight = computeSideStripTileHeight(width);

  return (
    <View style={[s.stripWrap, { width: stripWidth }]} testID="participants-side-strip">
      <View style={s.headerRow}>
        <View style={s.countRow}>
          <Ionicons name="people-outline" size={13} color="#cbd5e1" />
          <Text style={[s.countTxt, TABULAR_NUMS]}>{bundles.length}</Text>
        </View>
        <Pressable
          onPress={onHide}
          style={s.hideBtn}
          accessibilityLabel="Скрыть список участников"
          testID="toggle-participants-strip-btn"
        >
          <Ionicons name="chevron-forward" size={14} color="#e2e8f0" />
        </Pressable>
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={s.scroll}
        contentContainerStyle={s.scrollContent}
      >
        {bundles.map((b) => (
          <View key={b.identity} style={{ height: tileHeight }}>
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
              canModerate={canModerate}
              remoteNoiseMode={remoteNoiseSuppressions?.[b.identity]?.mode}
              onModerate={onModerate}
            />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export function ParticipantSideStripExpandTab({
  count,
  onShow,
}: {
  count: number;
  onShow: () => void;
}) {
  const s = useStyles();
  return (
    <Pressable
      onPress={onShow}
      style={s.expandTab}
      accessibilityLabel="Показать список участников"
      testID="toggle-participants-strip-btn"
    >
      <Ionicons name="chevron-back" size={14} color="#cbd5e1" />
      <Ionicons name="people-outline" size={14} color="#7dd3fc" />
      <Text style={[s.expandTxt, TABULAR_NUMS]}>{count}</Text>
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  stripWrap: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "rgba(17,20,26,0.86)",
    padding: 6,
    gap: 6,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  countRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  countTxt: {
    color: "#e2e8f0",
    fontSize: 11,
    fontWeight: "700",
  },
  hideBtn: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: { flex: 1 },
  scrollContent: { gap: 6, paddingBottom: 2 },
  expandTab: {
    position: "absolute",
    right: 6,
    top: "42%",
    zIndex: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: RADII.md,
    backgroundColor: "rgba(15,23,42,0.88)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },
  expandTxt: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "700",
  },
}));
