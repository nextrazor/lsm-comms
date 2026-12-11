import assert from "node:assert/strict";
import test from "node:test";
import {
  computeEgressScene,
  isHiddenRecorderParticipant,
  normalizeEgressLayout,
  resolvePrimarySpeakerIdentity,
  type EgressParticipantView,
} from "../src/lib/egressLayout.js";

function makeParticipant(
  overrides: Partial<EgressParticipantView> & { identity: string; name: string },
): EgressParticipantView {
  return {
    isSpeaking: false,
    audioLevel: 0,
    isMicEnabled: true,
    hasCamera: false,
    isAiAgent: false,
    isExternal: false,
    avatarUrl: null,
    joinedAt: 1_000,
    lastSpokeAt: 0,
    isHandRaised: false,
    recentReaction: null,
    ...overrides,
  };
}

test("egressLayout: normalizeEgressLayout & hidden recorder filtering", () => {
  assert.equal(normalizeEgressLayout("smart"), "smart");
  assert.equal(normalizeEgressLayout("grid"), "smart");
  assert.equal(normalizeEgressLayout(""), "smart");
  assert.equal(normalizeEgressLayout(undefined), "smart");
  assert.equal(normalizeEgressLayout("speaker"), "speaker");
  assert.equal(normalizeEgressLayout("speaker-dark"), "speaker");
  assert.equal(normalizeEgressLayout("ACTIVE-SPEAKER"), "speaker");

  assert.equal(isHiddenRecorderParticipant({ identity: "EG_abc123" }), true);
  assert.equal(isHiddenRecorderParticipant({ identity: "user:1", isLocal: true }), true);
  assert.equal(isHiddenRecorderParticipant({ identity: "user:1", isHidden: true }), true);
  assert.equal(isHiddenRecorderParticipant({ identity: "user:1", isLocal: false }), false);
  assert.equal(isHiddenRecorderParticipant({ identity: "agent:plushkin" }), false);
});

test("egressLayout: empty room renders waiting slate instead of black screen", () => {
  const scene = computeEgressScene({
    layout: "smart",
    participants: [],
    activeScreenShare: null,
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });

  assert.equal(scene.sceneKind, "waiting");
  assert.equal(scene.totalParticipants, 0);
  assert.equal(scene.gridTiles.length, 0);
});

test("egressLayout: audio-only meeting renders all participant tiles with active speaker", () => {
  const participants = [
    makeParticipant({ identity: "user:a", name: "Алексей", joinedAt: 100 }),
    makeParticipant({
      identity: "user:b",
      name: "Мария",
      joinedAt: 200,
      isSpeaking: true,
      audioLevel: 0.8,
      lastSpokeAt: 5000,
    }),
    makeParticipant({ identity: "user:c", name: "Дмитрий", joinedAt: 300, isMicEnabled: false }),
    makeParticipant({ identity: "agent:p", name: "Плюшкин", joinedAt: 400, isAiAgent: true }),
  ];

  const scene = computeEgressScene({
    layout: "smart",
    participants,
    activeScreenShare: null,
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });

  assert.equal(scene.sceneKind, "gallery");
  assert.equal(scene.gridTiles.length, 4);
  // Stable tile order when <= 16 participants so tiles don't jump when speakers change
  assert.deepEqual(
    scene.gridTiles.map((p) => p.identity),
    ["user:a", "user:b", "user:c", "agent:p"],
  );
  assert.equal(scene.activeSpeakers.length, 1);
  assert.equal(scene.activeSpeakers[0]!.identity, "user:b");
  assert.equal(scene.primarySpeaker?.identity, "user:b");
  assert.equal(scene.overflowCount, 0);
});

test("egressLayout: Zoom Side-by-Side screen share prioritizes active speaker & presenter camera", () => {
  const participants = [
    makeParticipant({ identity: "user:1", name: "Audio One", joinedAt: 100 }),
    makeParticipant({ identity: "user:2", name: "Audio Two", joinedAt: 200 }),
    makeParticipant({
      identity: "user:presenter",
      name: "Presenter Cam",
      joinedAt: 300,
      hasCamera: true,
    }),
    makeParticipant({
      identity: "user:cam2",
      name: "Other Cam",
      joinedAt: 400,
      hasCamera: true,
    }),
    makeParticipant({
      identity: "user:speaker",
      name: "Active Speaker",
      joinedAt: 500,
      isSpeaking: true,
      audioLevel: 0.9,
      lastSpokeAt: 9_000,
    }),
    makeParticipant({ identity: "user:6", name: "Audio Three", joinedAt: 600 }),
  ];

  const smartScene = computeEgressScene({
    layout: "smart",
    participants,
    activeScreenShare: {
      participantIdentity: "user:presenter",
      participantName: "Presenter Cam",
      trackSid: "TR_screen",
      publishedAt: 8_000,
    },
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });

  assert.equal(smartScene.sceneKind, "screen-share");
  assert.equal(smartScene.sidebarSpotlight, null);
  assert.equal(smartScene.sidebarTiles.length, 4); // 4 tiles on 720p
  assert.equal(smartScene.overflowCount, 2);
  // Active speaker first, then presenter's camera, then other camera
  assert.equal(smartScene.sidebarTiles[0]!.identity, "user:speaker");
  assert.equal(smartScene.sidebarTiles[1]!.identity, "user:presenter");
  assert.equal(smartScene.sidebarTiles[2]!.identity, "user:cam2");
  // Sidebar takes ~19% width leaving ~81% unobstructed for screen share
  assert.ok(smartScene.sidebarWidthPx >= 220 && smartScene.sidebarWidthPx <= 260);

  // Speaker layout during screen share highlights active speaker in spotlight + compact secondary tiles
  const speakerScene = computeEgressScene({
    layout: "speaker",
    participants,
    activeScreenShare: {
      participantIdentity: "user:presenter",
      participantName: "Presenter Cam",
      trackSid: "TR_screen",
      publishedAt: 8_000,
    },
    primarySpeakerIdentity: null,
    viewportWidth: 1920,
    viewportHeight: 1080,
  });

  assert.equal(speakerScene.sceneKind, "screen-share");
  assert.equal(speakerScene.sidebarSpotlight?.identity, "user:speaker");
  assert.equal(speakerScene.sidebarTiles.length, 3); // 3 secondary on 1080p
  assert.equal(speakerScene.sidebarTiles[0]!.identity, "user:presenter");
  assert.equal(speakerScene.overflowCount, 2);
});

test("egressLayout: primary speaker hysteresis prevents jitter during crosstalk", () => {
  const p1 = makeParticipant({
    identity: "user:1",
    name: "Speaker 1",
    isSpeaking: true,
    audioLevel: 0.6,
    lastSpokeAt: 5_000,
  });
  const p2 = makeParticipant({
    identity: "user:2",
    name: "Speaker 2",
    isSpeaking: true,
    audioLevel: 0.85,
    lastSpokeAt: 5_100,
  });

  // Previous speaker is still speaking -> keep them steady
  assert.equal(resolvePrimarySpeakerIdentity([p1, p2], "user:1"), "user:1");

  // Once previous speaker stops -> switch to active speaker p2
  const p1Silent = { ...p1, isSpeaking: false, audioLevel: 0 };
  assert.equal(resolvePrimarySpeakerIdentity([p1Silent, p2], "user:1"), "user:2");

  // When both go silent -> keep sticky speaker p2
  const p2Silent = { ...p2, isSpeaking: false, audioLevel: 0 };
  assert.equal(resolvePrimarySpeakerIdentity([p1Silent, p2Silent], "user:2"), "user:2");
});

test("egressLayout: speaker mode without screen share & large grid overflow promotion", () => {
  const many: EgressParticipantView[] = Array.from({ length: 18 }, (_, i) =>
    makeParticipant({
      identity: `user:${i + 1}`,
      name: `User ${i + 1}`,
      joinedAt: 1000 + i * 10,
      isSpeaking: i === 17,
      audioLevel: i === 17 ? 0.9 : 0,
      lastSpokeAt: i === 17 ? 9999 : 0,
    }),
  );

  // Gallery overflow promotes the 18th participant who is speaking into visible 16 tiles
  const gallery = computeEgressScene({
    layout: "smart",
    participants: many,
    activeScreenShare: null,
    primarySpeakerIdentity: null,
    viewportWidth: 1920,
    viewportHeight: 1080,
  });
  assert.equal(gallery.sceneKind, "gallery");
  assert.equal(gallery.gridTiles.length, 16);
  assert.equal(gallery.overflowCount, 2);
  assert.equal(gallery.gridTiles[0]!.identity, "user:18");

  // Speaker mode puts active speaker on hero stage + 6 strip tiles + 11 overflow
  const speaker = computeEgressScene({
    layout: "speaker",
    participants: many,
    activeScreenShare: null,
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(speaker.sceneKind, "speaker");
  assert.equal(speaker.mainTile?.identity, "user:18");
  assert.equal(speaker.stripTiles.length, 6);
  assert.equal(speaker.overflowCount, 11);
});
