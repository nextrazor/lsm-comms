import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { formatNoiseSuppressionModeLabel } from "../src/components/meeting/useRemoteAudioModeration";

test("formatNoiseSuppressionModeLabel formats all noise suppression modes", () => {
  assert.equal(formatNoiseSuppressionModeLabel("off"), "Выкл");
  assert.equal(formatNoiseSuppressionModeLabel("standard"), "Стандарт");
  assert.equal(formatNoiseSuppressionModeLabel("enhanced"), "Усиленный");
  assert.equal(formatNoiseSuppressionModeLabel("enhanced", 70), "Усиленный (70%)");
});

test("CallParticipantTile uses Volume2 icon, stays visible without hover, and exposes mic/cam moderation buttons", () => {
  const tileSrc = readFileSync(
    path.resolve(import.meta.dirname, "../src/components/meeting/CallParticipantTile.tsx"),
    "utf8",
  );
  assert.match(tileSrc, /<Volume2\b/);
  assert.doesNotMatch(tileSrc, /SlidersHorizontal/);
  assert.doesNotMatch(tileSrc, /opacity-0\s+group-hover:opacity-100/);
  assert.match(tileSrc, /tile-mute-mic-btn-/);
  assert.match(tileSrc, /tile-mute-cam-btn-/);
  assert.match(tileSrc, /RemoteNoiseSuppressionControl/);
});
