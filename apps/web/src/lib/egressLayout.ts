import type { RecordingLayout } from "@lsm/shared";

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

export type EgressSceneKind = "waiting" | "screen-share" | "gallery" | "speaker";

export interface ComputeEgressSceneInput {
  layout: RecordingLayout;
  participants: EgressParticipantView[];
  activeScreenShare: EgressScreenShareView | null;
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
  /** Used in `speaker` scene without screen share */
  mainTile: EgressParticipantView | null;
  /** Used in `gallery` scene */
  gridTiles: EgressParticipantView[];
  /** Used in `screen-share` scene right sidebar */
  sidebarSpotlight: EgressParticipantView | null;
  sidebarTiles: EgressParticipantView[];
  /** Used in `speaker` scene bottom filmstrip */
  stripTiles: EgressParticipantView[];
  overflowCount: number;
  totalParticipants: number;
  sidebarWidthPx: number;
  topBarHeightPx: number;
}

const MAX_GALLERY_TILES = 16;
const MAX_SPEAKER_STRIP_TILES = 6;

/**
 * Normalizes any LiveKit Egress layout string into a supported RecordingLayout.
 * Falls back to `"smart"` (Zoom Gallery + Side-by-Side Screen Share).
 */
export function normalizeEgressLayout(raw?: string | null): RecordingLayout {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (
    normalized === "speaker" ||
    normalized === "speaker-dark" ||
    normalized === "speaker-light" ||
    normalized === "active-speaker"
  ) {
    return "speaker";
  }
  return "smart";
}

/**
 * Returns true if the participant is a hidden Egress recorder bot that must not appear
 * as a visible tile inside the recorded video.
 */
export function isHiddenRecorderParticipant(params: {
  identity: string;
  isLocal?: boolean;
  isHidden?: boolean;
}): boolean {
  if (params.isLocal) return true;
  if (params.isHidden) return true;
  if (params.identity.startsWith("EG_")) return true;
  return false;
}

/**
 * Resolves the sticky primary speaker so the stage does not flicker rapidly on short
 * coughs or brief crosstalk.
 */
export function resolvePrimarySpeakerIdentity(
  participants: EgressParticipantView[],
  prevPrimaryIdentity: string | null,
  preferredIdentity?: string | null,
): string | null {
  if (participants.length === 0) return null;

  const byId = new Map(participants.map((p) => [p.identity, p]));
  const speaking = participants
    .filter((p) => p.isSpeaking)
    .sort((a, b) => {
      if (b.audioLevel !== a.audioLevel) return b.audioLevel - a.audioLevel;
      return b.lastSpokeAt - a.lastSpokeAt;
    });

  if (speaking.length > 0) {
    // Hysteresis: keep previous primary speaker if they are still actively talking
    if (prevPrimaryIdentity) {
      const prev = byId.get(prevPrimaryIdentity);
      if (prev && prev.isSpeaking) {
        return prev.identity;
      }
    }
    return speaking[0]!.identity;
  }

  // Nobody speaking right now: retain previous sticky speaker if still in the room
  if (prevPrimaryIdentity && byId.has(prevPrimaryIdentity)) {
    return prevPrimaryIdentity;
  }

  // Otherwise pick the most recent speaker
  const spokeRecently = participants
    .filter((p) => p.lastSpokeAt > 0)
    .sort((a, b) => b.lastSpokeAt - a.lastSpokeAt);
  if (spokeRecently.length > 0) {
    return spokeRecently[0]!.identity;
  }

  // Prefer presenter or someone with camera on
  if (preferredIdentity && byId.has(preferredIdentity)) {
    return preferredIdentity;
  }

  const withCamera = participants.find((p) => p.hasCamera);
  if (withCamera) return withCamera.identity;

  return participants[0]!.identity;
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
    if (opts.prioritizePresenterCamera && p.identity === opts.presenterIdentity && p.hasCamera) {
      return 3;
    }
    if (p.hasCamera) return 4;
    if (opts.prioritizePresenterCamera && p.identity === opts.presenterIdentity) return 5;
    if (p.lastSpokeAt > 0) return 6;
    return 7;
  };

  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;

  if (a.isSpeaking && b.isSpeaking && b.audioLevel !== a.audioLevel) {
    return b.audioLevel - a.audioLevel;
  }
  if (b.lastSpokeAt !== a.lastSpokeAt) {
    return b.lastSpokeAt - a.lastSpokeAt;
  }
  if (a.joinedAt !== b.joinedAt) {
    return a.joinedAt - b.joinedAt;
  }
  return a.name.localeCompare(b.name);
}

/**
 * Computes the complete Zoom-inspired broadcast scene for LiveKit RoomComposite Egress.
 *
 * - Never produces an empty black screen: renders participant avatar/camera cards ("кубики")
 *   with active-speaker highlights, or a clean waiting slate if the room is empty.
 * - When a screen share is active, switches automatically to a non-overlapping Side-by-Side
 *   stage (~80-82% width for the shared screen, ~18-20% right sidebar for speaker/cameras).
 */
export function computeEgressScene(input: ComputeEgressSceneInput): EgressSceneModel {
  const { layout, participants, activeScreenShare, viewportWidth, viewportHeight } = input;
  const totalParticipants = participants.length;
  const isFullHd = viewportHeight >= 900 || viewportWidth >= 1600;
  const topBarHeightPx = isFullHd ? 44 : 36;

  const activeSpeakers = participants
    .filter((p) => p.isSpeaking)
    .sort((a, b) => {
      if (b.audioLevel !== a.audioLevel) return b.audioLevel - a.audioLevel;
      return b.lastSpokeAt - a.lastSpokeAt;
    });

  const primarySpeakerId = resolvePrimarySpeakerIdentity(
    participants,
    input.primarySpeakerIdentity,
    activeScreenShare?.participantIdentity ?? null,
  );
  const primarySpeaker =
    (primarySpeakerId ? participants.find((p) => p.identity === primarySpeakerId) : null) ?? null;

  // Sidebar width stays ~18-20% so the shared screen always gets ~80-82% width
  const rawSidebar =
    layout === "speaker" ? Math.round(viewportWidth * 0.2) : Math.round(viewportWidth * 0.19);
  const sidebarWidthPx = Math.max(220, Math.min(layout === "speaker" ? 380 : 352, rawSidebar));

  if (totalParticipants === 0 && !activeScreenShare) {
    return {
      sceneKind: "waiting",
      layout,
      activeSpeakers: [],
      primarySpeaker: null,
      screenShare: null,
      mainTile: null,
      gridTiles: [],
      sidebarSpotlight: null,
      sidebarTiles: [],
      stripTiles: [],
      overflowCount: 0,
      totalParticipants: 0,
      sidebarWidthPx,
      topBarHeightPx,
    };
  }

  // Case 1: Screen Share active -> Zoom Side-by-Side (unobstructed primary screen + right sidebar)
  if (activeScreenShare) {
    const sorted = [...participants].sort((a, b) =>
      compareParticipantsForDisplay(a, b, {
        primarySpeakerIdentity: primarySpeakerId,
        presenterIdentity: activeScreenShare.participantIdentity,
        prioritizePresenterCamera: true,
      }),
    );

    if (layout === "speaker") {
      // Spotlight active speaker (or presenter if nobody spoke yet) + up to 2 compact secondary tiles
      const spotlight =
        primarySpeaker ??
        sorted.find((p) => p.identity === activeScreenShare.participantIdentity) ??
        sorted[0] ??
        null;
      const others = spotlight ? sorted.filter((p) => p.identity !== spotlight.identity) : sorted;
      const maxSecondary = isFullHd ? 3 : 2;
      const sidebarTiles = others.slice(0, maxSecondary);
      const shownCount = (spotlight ? 1 : 0) + sidebarTiles.length;
      return {
        sceneKind: "screen-share",
        layout,
        activeSpeakers,
        primarySpeaker,
        screenShare: activeScreenShare,
        mainTile: null,
        gridTiles: [],
        sidebarSpotlight: spotlight,
        sidebarTiles,
        stripTiles: [],
        overflowCount: Math.max(0, totalParticipants - shownCount),
        totalParticipants,
        sidebarWidthPx,
        topBarHeightPx,
      };
    }

    // `smart` layout during screen share: vertical filmstrip of up to 4-5 prioritized participant tiles
    const maxSidebarTiles = isFullHd ? 5 : 4;
    const sidebarTiles = sorted.slice(0, maxSidebarTiles);
    return {
      sceneKind: "screen-share",
      layout,
      activeSpeakers,
      primarySpeaker,
      screenShare: activeScreenShare,
      mainTile: null,
      gridTiles: [],
      sidebarSpotlight: null,
      sidebarTiles,
      stripTiles: [],
      overflowCount: Math.max(0, totalParticipants - sidebarTiles.length),
      totalParticipants,
      sidebarWidthPx,
      topBarHeightPx,
    };
  }

  // Case 2: No screen share + `speaker` layout -> Large active speaker + compact bottom strip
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
      sceneKind: "speaker",
      layout,
      activeSpeakers,
      primarySpeaker,
      screenShare: null,
      mainTile: primarySpeaker,
      gridTiles: [],
      sidebarSpotlight: null,
      sidebarTiles: [],
      stripTiles,
      overflowCount: Math.max(0, others.length - stripTiles.length),
      totalParticipants,
      sidebarWidthPx,
      topBarHeightPx,
    };
  }

  // Case 3: Gallery View (`smart`, or single-participant `speaker`) -> Adaptive 16:9 grid
  const sortedForGrid = [...participants].sort((a, b) =>
    compareParticipantsForDisplay(a, b, {
      primarySpeakerIdentity: primarySpeakerId,
      presenterIdentity: null,
      prioritizePresenterCamera: false,
    }),
  );

  // Keep visible grid order stable when total <= MAX_GALLERY_TILES so tiles don't jump around
  // every time a different person speaks; only sort/promote when there is overflow pagination.
  const gridTiles =
    totalParticipants <= MAX_GALLERY_TILES
      ? [...participants].sort((a, b) => {
          if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
          return a.name.localeCompare(b.name);
        })
      : sortedForGrid.slice(0, MAX_GALLERY_TILES);

  return {
    sceneKind: "gallery",
    layout,
    activeSpeakers,
    primarySpeaker,
    screenShare: null,
    mainTile: null,
    gridTiles,
    sidebarSpotlight: null,
    sidebarTiles: [],
    stripTiles: [],
    overflowCount: Math.max(0, totalParticipants - gridTiles.length),
    totalParticipants,
    sidebarWidthPx,
    topBarHeightPx,
  };
}
