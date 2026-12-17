import assert from "node:assert/strict";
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
