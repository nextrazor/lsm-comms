import assert from "node:assert/strict";
import test from "node:test";
import {
  clampNoiseSuppressionStrength,
  NOISE_SUPPRESSION_STRENGTH_DEFAULT,
} from "../src/constants.js";
import { moderateMeetingSchema } from "../src/schemas.js";

test("moderateMeetingSchema accepts set_participant_noise_suppression with valid mode and strength", () => {
  const parsed = moderateMeetingSchema.parse({
    action: "set_participant_noise_suppression",
    identity: "user:u-42",
    noiseSuppressionMode: "enhanced",
    noiseSuppressionStrength: 75,
  });
  assert.equal(parsed.action, "set_participant_noise_suppression");
  assert.equal(parsed.identity, "user:u-42");
  assert.equal(parsed.noiseSuppressionMode, "enhanced");
  assert.equal(parsed.noiseSuppressionStrength, 75);
});

test("moderateMeetingSchema rejects invalid noise suppression mode or out-of-range strength", () => {
  const badMode = moderateMeetingSchema.safeParse({
    action: "set_participant_noise_suppression",
    identity: "user:u-42",
    noiseSuppressionMode: "ultra",
  });
  assert.equal(badMode.success, false);

  const badStrength = moderateMeetingSchema.safeParse({
    action: "set_participant_noise_suppression",
    identity: "user:u-42",
    noiseSuppressionMode: "enhanced",
    noiseSuppressionStrength: 150,
  });
  assert.equal(badStrength.success, false);
});

test("clampNoiseSuppressionStrength clamps to 0..100 and falls back on non-finite values", () => {
  assert.equal(clampNoiseSuppressionStrength(-10), 0);
  assert.equal(clampNoiseSuppressionStrength(120), 100);
  assert.equal(clampNoiseSuppressionStrength(64.6), 65);
  assert.equal(clampNoiseSuppressionStrength(Number.NaN), NOISE_SUPPRESSION_STRENGTH_DEFAULT);
  assert.equal(clampNoiseSuppressionStrength("bad"), NOISE_SUPPRESSION_STRENGTH_DEFAULT);
});
