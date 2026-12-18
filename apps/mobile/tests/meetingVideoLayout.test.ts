import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  computeSideStripTileHeight,
  computeSideStripWidth,
  shouldShowExpandStripTab,
  shouldShowSideStrip,
} from "../src/components/meeting/videoStageLayout.js";

test("mobile videoStageLayout computes side strip geometry and hide/show states", () => {
  assert.equal(computeSideStripWidth(390), 96);
  assert.equal(computeSideStripWidth(768), 136);
  assert.equal(computeSideStripTileHeight(390), 82);
  assert.equal(computeSideStripTileHeight(768), 96);

  assert.equal(
    shouldShowSideStrip({
      participantCount: 3,
      stripHidden: false,
      screenFullscreen: false,
      isMainZoomed: false,
    }),
    true,
  );
  assert.equal(
    shouldShowExpandStripTab({
      participantCount: 3,
      stripHidden: false,
      screenFullscreen: false,
      isMainZoomed: false,
    }),
    false,
  );

  // When manually hidden, strip collapses and expand tab appears
  assert.equal(
    shouldShowSideStrip({
      participantCount: 3,
      stripHidden: true,
      screenFullscreen: false,
      isMainZoomed: false,
    }),
    false,
  );
  assert.equal(
    shouldShowExpandStripTab({
      participantCount: 3,
      stripHidden: true,
      screenFullscreen: false,
      isMainZoomed: false,
    }),
    true,
  );

  // Fullscreen or active zoom hides both strip and expand tab so video owns 100% viewport
  assert.equal(
    shouldShowSideStrip({
      participantCount: 3,
      stripHidden: false,
      screenFullscreen: true,
      isMainZoomed: false,
    }),
    false,
  );
  assert.equal(
    shouldShowExpandStripTab({
      participantCount: 3,
      stripHidden: true,
      screenFullscreen: false,
      isMainZoomed: true,
    }),
    false,
  );
  assert.equal(
    shouldShowSideStrip({
      participantCount: 0,
      stripHidden: false,
      screenFullscreen: false,
      isMainZoomed: false,
    }),
    false,
  );
});

test("mobile side strip forwards moderation and sound controls to compact participant tiles", () => {
  const stripSrc = readFileSync(
    path.resolve(import.meta.dirname, "../src/components/meeting/ParticipantSideStrip.tsx"),
    "utf8",
  );
  const stageSrc = readFileSync(
    path.resolve(import.meta.dirname, "../src/components/meeting/VideoStage.tsx"),
    "utf8",
  );
  const tileSrc = readFileSync(
    path.resolve(import.meta.dirname, "../src/components/meeting/ParticipantTile.tsx"),
    "utf8",
  );

  // Side strip must forward moderation props to each ParticipantTile
  assert.match(stripSrc, /canModerate=\{canModerate\}/);
  assert.match(stripSrc, /onModerate=\{onModerate\}/);
  assert.match(stripSrc, /remoteNoiseMode=\{remoteNoiseSuppressions\?\.\[b\.identity\]\?\.mode\}/);

  // VideoStage must pass moderation props into ParticipantSideStrip (screen share + speaker)
  const stripCalls = stageSrc.match(/<ParticipantSideStrip\b[\s\S]*?\/>/g) ?? [];
  assert.equal(stripCalls.length, 2);
  for (const call of stripCalls) {
    assert.match(call, /canModerate=\{canModerate\}/);
    assert.match(call, /onModerate=\{onModerate\}/);
    assert.match(call, /remoteNoiseSuppressions=\{remoteNoiseSuppressions\}/);
  }

  // Compact ParticipantTile must keep sound, mute mic, and mute cam controls + ModalSheet
  assert.doesNotMatch(tileSrc, /const showSoundBtn = !item\.isLocal && !compact/);
  assert.doesNotMatch(
    tileSrc,
    /const showModControls = canModerate && !item\.isLocal && !isAi && !compact/,
  );
  assert.match(tileSrc, /tile-volume-btn-/);
  assert.match(tileSrc, /tile-mute-mic-btn-/);
  assert.match(tileSrc, /tile-mute-cam-btn-/);
  assert.match(tileSrc, /<ModalSheet\b/);
  assert.match(tileSrc, /tile-volume-sheet-/);
});
