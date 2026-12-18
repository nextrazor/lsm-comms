import assert from "node:assert/strict";
import test from "node:test";
import {
  computeAnchoredMorphPosition,
  getUpdateBubbleDimensions,
  resolveDesktopUpdateBubbleStage,
  resolveMobileUpdateBubbleStage,
  resolveUpdateBubbleTransition,
  resolveWebUpdateBubbleStage,
  shouldTriggerUpdateBubbleCelebration,
  shouldTriggerUpdateBubbleErrorShake,
  UPDATE_BUBBLE_ORB_SIZE,
  UPDATE_BUBBLE_PILL_HEIGHT,
  UPDATE_BUBBLE_PILL_WIDTH,
} from "../src/update-bubble-transition.js";

test("stage resolvers map Desktop, Web, and Mobile states into unified bubble stages", () => {
  assert.equal(resolveDesktopUpdateBubbleStage("idle"), null);
  assert.equal(resolveDesktopUpdateBubbleStage("checking"), null);
  assert.equal(resolveDesktopUpdateBubbleStage("up-to-date"), null);
  assert.equal(resolveDesktopUpdateBubbleStage("available"), "pill");
  assert.equal(resolveDesktopUpdateBubbleStage("downloading"), "downloading");
  assert.equal(resolveDesktopUpdateBubbleStage("verifying"), "verifying");
  assert.equal(resolveDesktopUpdateBubbleStage("downloaded", false), "ready");
  assert.equal(resolveDesktopUpdateBubbleStage("downloaded", true), "deferred");
  assert.equal(resolveDesktopUpdateBubbleStage("installing"), "installing");
  assert.equal(resolveDesktopUpdateBubbleStage("error"), "error");

  assert.equal(resolveWebUpdateBubbleStage("idle"), null);
  assert.equal(resolveWebUpdateBubbleStage("updating"), "verifying");
  assert.equal(resolveWebUpdateBubbleStage("deferred"), "deferred");
  assert.equal(resolveWebUpdateBubbleStage("loop_blocked"), "ready");

  assert.equal(resolveMobileUpdateBubbleStage("idle"), null);
  assert.equal(resolveMobileUpdateBubbleStage("available"), "pill");
  assert.equal(resolveMobileUpdateBubbleStage("downloading"), "downloading");
  assert.equal(resolveMobileUpdateBubbleStage("ready", false), "ready");
  assert.equal(resolveMobileUpdateBubbleStage("ready", true), "deferred");
  assert.equal(resolveMobileUpdateBubbleStage("permission_needed", false), "ready");
  assert.equal(resolveMobileUpdateBubbleStage("permission_needed", true), "deferred");
  assert.equal(resolveMobileUpdateBubbleStage("error"), "error");
});

test("resolveUpdateBubbleTransition classifies initial mount, morphs, celebrations, retries, and errors", () => {
  assert.equal(resolveUpdateBubbleTransition(null, "pill"), "enter");
  assert.equal(resolveUpdateBubbleTransition(null, "downloading"), "enter");
  assert.equal(resolveUpdateBubbleTransition("downloading", "downloading"), "none");

  assert.equal(resolveUpdateBubbleTransition("pill", "downloading"), "pill-to-orb");
  assert.equal(resolveUpdateBubbleTransition("downloading", "verifying"), "to-verifying");
  assert.equal(resolveUpdateBubbleTransition("verifying", "ready"), "to-ready");
  assert.equal(resolveUpdateBubbleTransition("verifying", "deferred"), "to-deferred");
  assert.equal(resolveUpdateBubbleTransition("ready", "installing"), "to-installing");
  assert.equal(resolveUpdateBubbleTransition("downloading", "error"), "to-error");
  assert.equal(resolveUpdateBubbleTransition("error", "downloading"), "retry");
  assert.equal(resolveUpdateBubbleTransition("error", "pill"), "orb-to-pill");

  assert.equal(shouldTriggerUpdateBubbleCelebration("to-ready"), true);
  assert.equal(shouldTriggerUpdateBubbleCelebration("to-deferred"), true);
  assert.equal(shouldTriggerUpdateBubbleCelebration("pill-to-orb"), false);
  assert.equal(shouldTriggerUpdateBubbleCelebration("enter"), false);

  assert.equal(shouldTriggerUpdateBubbleErrorShake("to-error"), true);
  assert.equal(shouldTriggerUpdateBubbleErrorShake("retry"), false);
});

test("getUpdateBubbleDimensions returns pill size only for pill stage and orb size for all orb stages", () => {
  assert.deepEqual(getUpdateBubbleDimensions("pill"), {
    width: UPDATE_BUBBLE_PILL_WIDTH,
    height: UPDATE_BUBBLE_PILL_HEIGHT,
  });
  for (const stage of [
    "downloading",
    "verifying",
    "ready",
    "deferred",
    "installing",
    "error",
  ] as const) {
    assert.deepEqual(getUpdateBubbleDimensions(stage), {
      width: UPDATE_BUBBLE_ORB_SIZE,
      height: UPDATE_BUBBLE_ORB_SIZE,
    });
  }
});

test("computeAnchoredMorphPosition keeps right edge anchored on right half and left edge on left half", () => {
  // Pill on right side of 1280x800 viewport collapses toward right edge and centers vertically
  const rightCollapsed = computeAnchoredMorphPosition({
    pos: { x: 1104, y: 56 },
    prevWidth: 160,
    prevHeight: 40,
    nextWidth: 52,
    nextHeight: 52,
    viewportWidth: 1280,
    viewportHeight: 800,
    margin: 12,
  });
  assert.deepEqual(rightCollapsed, { x: 1212, y: 50 });

  // Expanding back from orb on right side restores the exact pill origin
  const rightExpanded = computeAnchoredMorphPosition({
    pos: rightCollapsed,
    prevWidth: 52,
    prevHeight: 52,
    nextWidth: 160,
    nextHeight: 40,
    viewportWidth: 1280,
    viewportHeight: 800,
    margin: 12,
  });
  assert.deepEqual(rightExpanded, { x: 1104, y: 56 });

  // Pill on left side keeps left edge anchored while centering vertically
  const leftCollapsed = computeAnchoredMorphPosition({
    pos: { x: 24, y: 120 },
    prevWidth: 160,
    prevHeight: 40,
    nextWidth: 52,
    nextHeight: 52,
    viewportWidth: 1280,
    viewportHeight: 800,
    margin: 12,
  });
  assert.deepEqual(leftCollapsed, { x: 24, y: 114 });

  // Clamps within top/bottom margins when near viewport border
  const clampedTop = computeAnchoredMorphPosition({
    pos: { x: 20, y: 12 },
    prevWidth: 160,
    prevHeight: 40,
    nextWidth: 52,
    nextHeight: 52,
    viewportWidth: 400,
    viewportHeight: 600,
    margin: 12,
    bottomMargin: 76,
  });
  assert.deepEqual(clampedTop, { x: 20, y: 12 });
});
