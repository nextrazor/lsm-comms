import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { computeTilePopoverPosition } from "../src/components/meeting/tilePopoverPosition";
import { formatNoiseSuppressionModeLabel } from "../src/components/meeting/useRemoteAudioModeration";

test("formatNoiseSuppressionModeLabel formats all noise suppression modes", () => {
  assert.equal(formatNoiseSuppressionModeLabel("off"), "Выкл");
  assert.equal(formatNoiseSuppressionModeLabel("standard"), "Стандарт");
  assert.equal(formatNoiseSuppressionModeLabel("enhanced"), "Усиленный");
  assert.equal(formatNoiseSuppressionModeLabel("enhanced", 70), "Усиленный (70%)");
});

test("computeTilePopoverPosition anchors below side-strip button and clamps to viewport", () => {
  // Side-strip button near right edge of a 1440x900 desktop viewport
  const desktopPos = computeTilePopoverPosition(
    { left: 1384, right: 1412, top: 120, bottom: 144 },
    256,
    240,
    1440,
    900,
  );
  assert.deepEqual(desktopPos, { left: 1156, top: 150 });

  // Tile near bottom of side strip flips popover upward so it never clips off-screen
  const bottomPos = computeTilePopoverPosition(
    { left: 1384, right: 1412, top: 760, bottom: 784 },
    256,
    260,
    1440,
    900,
  );
  assert.deepEqual(bottomPos, { left: 1156, top: 494 });

  // Narrow mobile web viewport clamps left edge inside margin
  const narrowPos = computeTilePopoverPosition(
    { left: 140, right: 168, top: 90, bottom: 114 },
    256,
    200,
    375,
    667,
  );
  assert.deepEqual(narrowPos, { left: 8, top: 120 });

  // Very short viewport picks the larger vertical side and stays inside [margin, vh - h - margin]
  const shortAbovePos = computeTilePopoverPosition(
    { left: 500, right: 528, top: 180, bottom: 204 },
    256,
    260,
    800,
    300,
  );
  assert.deepEqual(shortAbovePos, { left: 272, top: 8 });

  const shortBelowPos = computeTilePopoverPosition(
    { left: 500, right: 528, top: 60, bottom: 84 },
    256,
    260,
    800,
    300,
  );
  assert.deepEqual(shortBelowPos, { left: 272, top: 32 });
});

test("CallParticipantTile and VideoStage keep volume, mute, and camera moderation controls on compact side-strip tiles", () => {
  const tileSrc = readFileSync(
    path.resolve(import.meta.dirname, "../src/components/meeting/CallParticipantTile.tsx"),
    "utf8",
  );
  const stageSrc = readFileSync(
    path.resolve(import.meta.dirname, "../src/components/meeting/VideoStage.tsx"),
    "utf8",
  );
  assert.match(tileSrc, /<Volume2\b/);
  assert.doesNotMatch(tileSrc, /SlidersHorizontal/);
  assert.doesNotMatch(tileSrc, /opacity-0\s+group-hover:opacity-100/);
  assert.match(tileSrc, /tile-mute-mic-btn-/);
  assert.match(tileSrc, /tile-mute-cam-btn-/);
  assert.match(tileSrc, /RemoteNoiseSuppressionControl/);
  // Compact side-strip tiles must not suppress volume or moderation buttons (only PiP does)
  assert.doesNotMatch(tileSrc, /const showVol = !isLocal && !compact/);
  assert.doesNotMatch(tileSrc, /canModerateParticipant && !isLocal && !compact/);
  // Popover must portal out of overflow-hidden tiles with cinema dark theme
  assert.match(tileSrc, /createPortal\(/);
  assert.match(tileSrc, /lsm-cinema-dark[^\n"]*fixed z-\[70\]/);
  // VideoStage must forward audio & moderation props to compact tiles (only skipping PiP)
  assert.doesNotMatch(stageSrc, /\.\.\.\(extra\?\.compact\s*\?/);
  assert.match(stageSrc, /\.\.\.\(extra\?\.pip\s*\?/);
});
