import assert from "node:assert/strict";
import test from "node:test";
import { buildDemoScenario } from "../src/components/egressDemoScenarios.js";
import { computeEgressScene, type EgressParticipantView } from "../src/lib/egressLayout.js";

function makeParticipant(
  o: Partial<EgressParticipantView> & { identity: string; name: string },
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
    ...o,
  };
}

test("egressLayout: whiteboardActive switches scene to side-by-side whiteboard in smart & speaker layouts", () => {
  const participants = [
    makeParticipant({
      identity: "user:1",
      name: "Олег",
      hasCamera: true,
      isSpeaking: true,
      audioLevel: 0.9,
    }),
    makeParticipant({ identity: "user:2", name: "Анна", hasCamera: true, joinedAt: 2_000 }),
    makeParticipant({ identity: "user:3", name: "Пётр", joinedAt: 3_000 }),
    makeParticipant({ identity: "user:4", name: "Елена", joinedAt: 4_000 }),
    makeParticipant({ identity: "user:5", name: "Игорь", joinedAt: 5_000 }),
    makeParticipant({ identity: "user:6", name: "Сергей", joinedAt: 6_000 }),
  ];

  const smartScene = computeEgressScene({
    layout: "smart",
    participants,
    activeScreenShare: null,
    whiteboardActive: true,
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(smartScene.sceneKind, "whiteboard");
  assert.equal(smartScene.sidebarTiles.length, 4);
  assert.equal(smartScene.overflowCount, 2);

  const speakerScene = computeEgressScene({
    layout: "speaker",
    participants,
    activeScreenShare: null,
    whiteboardActive: true,
    primarySpeakerIdentity: "user:1",
    viewportWidth: 1920,
    viewportHeight: 1080,
  });
  assert.equal(speakerScene.sceneKind, "whiteboard");
  assert.equal(speakerScene.sidebarSpotlight?.identity, "user:1");
  assert.equal(speakerScene.sidebarTiles.length, 3);
  assert.equal(speakerScene.overflowCount, 2);

  const emptyWhiteboardScene = computeEgressScene({
    layout: "smart",
    participants: [],
    activeScreenShare: null,
    whiteboardActive: true,
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(emptyWhiteboardScene.sceneKind, "whiteboard");
});

test("egressLayout: screen-share takes precedence over active whiteboard", () => {
  const participants = [
    makeParticipant({ identity: "user:1", name: "Олег", hasCamera: true }),
    makeParticipant({ identity: "user:2", name: "Анна", hasCamera: true }),
  ];
  const scene = computeEgressScene({
    layout: "smart",
    participants,
    activeScreenShare: {
      participantIdentity: "user:2",
      participantName: "Анна",
      trackSid: "screen-1",
      publishedAt: 1_500,
    },
    whiteboardActive: true,
    primarySpeakerIdentity: null,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(scene.sceneKind, "screen-share");
  assert.equal(scene.screenShare?.participantIdentity, "user:2");

  const smartDemo = buildDemoScenario("whiteboard_smart");
  assert.equal(smartDemo.whiteboardDemo, true);
  assert.ok(smartDemo.participants.length >= 2);
  const speakerDemo = buildDemoScenario("whiteboard_speaker");
  assert.equal(speakerDemo.whiteboardDemo, true);
});
