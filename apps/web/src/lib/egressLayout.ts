import type { RecordingLayout } from "@lsm/shared/client";

export interface EgressParticipantView {
  identity: string;
  name: string;
  isSpeaking: boolean;
  audioLevel: number;
  isMicEnabled: boolean;
  hasCamera: boolean;
  isAiAgent: boolean;
  isExternal: boolean;
  avatarUrl: string | null;
  joinedAt: number;
  lastSpokeAt: number;
  isHandRaised: boolean;
  recentReaction: string | null;
}
export interface EgressScreenShareView {
  participantIdentity: string;
  participantName: string;
  trackSid: string;
  publishedAt: number;
}
type EgressSceneKind = "waiting" | "screen-share" | "whiteboard" | "gallery" | "speaker";
export interface ComputeEgressSceneInput {
  layout: RecordingLayout;
  participants: EgressParticipantView[];
  activeScreenShare: EgressScreenShareView | null;
  whiteboardActive?: boolean;
  primarySpeakerIdentity: string | null;
  viewportWidth: number;
  viewportHeight: number;
}
export interface EgressSceneModel {
  sceneKind: EgressSceneKind;
  layout: RecordingLayout;
  activeSpeakers: EgressParticipantView[];
  primarySpeaker: EgressParticipantView | null;
  screenShare: EgressScreenShareView | null;
  mainTile: EgressParticipantView | null;
  gridTiles: EgressParticipantView[];
  sidebarSpotlight: EgressParticipantView | null;
  sidebarTiles: EgressParticipantView[];
  stripTiles: EgressParticipantView[];
  overflowCount: number;
  totalParticipants: number;
  sidebarWidthPx: number;
  topBarHeightPx: number;
}

const MAX_GALLERY_TILES = 16;
const MAX_SPEAKER_STRIP_TILES = 6;

export function normalizeEgressLayout(raw?: string | null): RecordingLayout {
  const n = (raw ?? "").trim().toLowerCase();
  return n === "speaker" || n === "speaker-dark" || n === "speaker-light" || n === "active-speaker"
    ? "speaker"
    : "smart";
}

export function isHiddenRecorderParticipant(p: {
  identity: string;
  isLocal?: boolean;
  isHidden?: boolean;
}): boolean {
  return Boolean(p.isLocal || p.isHidden || p.identity.startsWith("EG_"));
}

const byAudioLevelDesc = (a: EgressParticipantView, b: EgressParticipantView) =>
  b.audioLevel !== a.audioLevel ? b.audioLevel - a.audioLevel : b.lastSpokeAt - a.lastSpokeAt;

export function resolvePrimarySpeakerIdentity(
  participants: EgressParticipantView[],
  prevPrimaryIdentity: string | null,
  preferredIdentity?: string | null,
): string | null {
  if (participants.length === 0) return null;
  const byId = new Map(participants.map((p) => [p.identity, p]));
  const speaking = participants.filter((p) => p.isSpeaking).sort(byAudioLevelDesc);
  if (speaking.length > 0) {
    if (prevPrimaryIdentity && byId.get(prevPrimaryIdentity)?.isSpeaking)
      return prevPrimaryIdentity;
    return speaking[0]!.identity;
  }
  if (prevPrimaryIdentity && byId.has(prevPrimaryIdentity)) return prevPrimaryIdentity;
  const spokeRecently = participants
    .filter((p) => p.lastSpokeAt > 0)
    .sort((a, b) => b.lastSpokeAt - a.lastSpokeAt);
  if (spokeRecently.length > 0) return spokeRecently[0]!.identity;
  if (preferredIdentity && byId.has(preferredIdentity)) return preferredIdentity;
  return participants.find((p) => p.hasCamera)?.identity ?? participants[0]!.identity;
}

function compareParticipantsForDisplay(
  a: EgressParticipantView,
  b: EgressParticipantView,
  opts: {
    primarySpeakerIdentity: string | null;
    presenterIdentity: string | null;
    prioritizePresenterCamera: boolean;
  },
): number {
  const rank = (p: EgressParticipantView): number => {
    if (p.isSpeaking && p.identity === opts.primarySpeakerIdentity) return 0;
    if (p.isSpeaking) return 1;
    if (p.identity === opts.primarySpeakerIdentity && p.lastSpokeAt > 0) return 2;
    if (opts.prioritizePresenterCamera && p.identity === opts.presenterIdentity && p.hasCamera)
      return 3;
    if (p.hasCamera) return 4;
    if (opts.prioritizePresenterCamera && p.identity === opts.presenterIdentity) return 5;
    return p.lastSpokeAt > 0 ? 6 : 7;
  };
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (a.isSpeaking && b.isSpeaking && b.audioLevel !== a.audioLevel)
    return b.audioLevel - a.audioLevel;
  if (b.lastSpokeAt !== a.lastSpokeAt) return b.lastSpokeAt - a.lastSpokeAt;
  return a.joinedAt !== b.joinedAt ? a.joinedAt - b.joinedAt : a.name.localeCompare(b.name);
}

function buildSideBySideScene(opts: {
  base: EgressSceneModel;
  sceneKind: "screen-share" | "whiteboard";
  participants: EgressParticipantView[];
  layout: RecordingLayout;
  isFullHd: boolean;
  primarySpeakerId: string | null;
  primarySpeaker: EgressParticipantView | null;
  activeScreenShare: EgressScreenShareView | null;
}): EgressSceneModel {
  const sorted = [...opts.participants].sort((a, b) =>
    compareParticipantsForDisplay(a, b, {
      primarySpeakerIdentity: opts.primarySpeakerId,
      presenterIdentity: opts.activeScreenShare?.participantIdentity ?? null,
      prioritizePresenterCamera: Boolean(opts.activeScreenShare),
    }),
  );
  if (opts.layout === "speaker") {
    const spotlight =
      opts.primarySpeaker ??
      (opts.activeScreenShare
        ? sorted.find((p) => p.identity === opts.activeScreenShare?.participantIdentity)
        : undefined) ??
      sorted[0] ??
      null;
    const sidebarTiles = (
      spotlight ? sorted.filter((p) => p.identity !== spotlight.identity) : sorted
    ).slice(0, opts.isFullHd ? 3 : 2);
    return {
      ...opts.base,
      sceneKind: opts.sceneKind,
      screenShare: opts.activeScreenShare,
      sidebarSpotlight: spotlight,
      sidebarTiles,
      overflowCount: Math.max(
        0,
        opts.participants.length - (spotlight ? 1 : 0) - sidebarTiles.length,
      ),
    };
  }
  const sidebarTiles = sorted.slice(0, opts.isFullHd ? 5 : 4);
  return {
    ...opts.base,
    sceneKind: opts.sceneKind,
    screenShare: opts.activeScreenShare,
    sidebarTiles,
    overflowCount: Math.max(0, opts.participants.length - sidebarTiles.length),
  };
}

export function computeEgressScene(input: ComputeEgressSceneInput): EgressSceneModel {
  const {
    layout,
    participants,
    activeScreenShare,
    whiteboardActive,
    viewportWidth,
    viewportHeight,
  } = input;
  const totalParticipants = participants.length;
  const isFullHd = viewportHeight >= 900 || viewportWidth >= 1600;
  const topBarHeightPx = isFullHd ? 44 : 36;
  const activeSpeakers = participants.filter((p) => p.isSpeaking).sort(byAudioLevelDesc);
  const primarySpeakerId = resolvePrimarySpeakerIdentity(
    participants,
    input.primarySpeakerIdentity,
    activeScreenShare?.participantIdentity ?? null,
  );
  const primarySpeaker =
    (primarySpeakerId ? participants.find((p) => p.identity === primarySpeakerId) : null) ?? null;
  const rawSidebar = Math.round(viewportWidth * (layout === "speaker" ? 0.2 : 0.19));
  const sidebarWidthPx = Math.max(220, Math.min(layout === "speaker" ? 380 : 352, rawSidebar));
  const base: EgressSceneModel = {
    sceneKind: "waiting",
    layout,
    activeSpeakers,
    primarySpeaker,
    screenShare: null,
    mainTile: null,
    gridTiles: [],
    sidebarSpotlight: null,
    sidebarTiles: [],
    stripTiles: [],
    overflowCount: 0,
    totalParticipants,
    sidebarWidthPx,
    topBarHeightPx,
  };

  if (totalParticipants === 0 && !activeScreenShare && !whiteboardActive)
    return { ...base, primarySpeaker: null, activeSpeakers: [] };

  if (activeScreenShare) {
    return buildSideBySideScene({
      base,
      sceneKind: "screen-share",
      participants,
      layout,
      isFullHd,
      primarySpeakerId,
      primarySpeaker,
      activeScreenShare,
    });
  }

  if (whiteboardActive) {
    return buildSideBySideScene({
      base,
      sceneKind: "whiteboard",
      participants,
      layout,
      isFullHd,
      primarySpeakerId,
      primarySpeaker,
      activeScreenShare: null,
    });
  }

  if (layout === "speaker" && totalParticipants > 1 && primarySpeaker) {
    const others = participants
      .filter((p) => p.identity !== primarySpeaker.identity)
      .sort((a, b) =>
        compareParticipantsForDisplay(a, b, {
          primarySpeakerIdentity: null,
          presenterIdentity: null,
          prioritizePresenterCamera: false,
        }),
      );
    const stripTiles = others.slice(0, MAX_SPEAKER_STRIP_TILES);
    return {
      ...base,
      sceneKind: "speaker",
      mainTile: primarySpeaker,
      stripTiles,
      overflowCount: Math.max(0, others.length - stripTiles.length),
    };
  }

  const gridTiles =
    totalParticipants <= MAX_GALLERY_TILES
      ? [...participants].sort((a, b) =>
          a.joinedAt !== b.joinedAt ? a.joinedAt - b.joinedAt : a.name.localeCompare(b.name),
        )
      : [...participants]
          .sort((a, b) =>
            compareParticipantsForDisplay(a, b, {
              primarySpeakerIdentity: primarySpeakerId,
              presenterIdentity: null,
              prioritizePresenterCamera: false,
            }),
          )
          .slice(0, MAX_GALLERY_TILES);
  return {
    ...base,
    sceneKind: "gallery",
    gridTiles,
    overflowCount: Math.max(0, totalParticipants - gridTiles.length),
  };
}
