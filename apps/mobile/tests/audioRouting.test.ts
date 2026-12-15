import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIO_RECOVERY_RETRY_DELAYS_MS,
  buildAndroidPreferredOutputList,
  buildMobileAudioSessionConfig,
  formatAudioRouteIcon,
  formatAudioRouteShortLabel,
  isHeadsetRoute,
  resolveEffectiveAudioRoute,
} from "../src/audioRouting.ts";

test("buildAndroidPreferredOutputList always prioritizes Bluetooth and wired headsets ahead of phone speakers", () => {
  assert.deepEqual(buildAndroidPreferredOutputList("auto"), [
    "bluetooth",
    "headset",
    "speaker",
    "earpiece",
  ]);
  assert.deepEqual(buildAndroidPreferredOutputList("speaker"), [
    "bluetooth",
    "headset",
    "speaker",
    "earpiece",
  ]);
  assert.deepEqual(buildAndroidPreferredOutputList("earpiece"), [
    "bluetooth",
    "headset",
    "earpiece",
    "speaker",
  ]);
});

test("buildMobileAudioSessionConfig keeps Android communication audioMode for Bluetooth SCO routing", () => {
  const autoCfg = buildMobileAudioSessionConfig("auto");
  assert.equal(autoCfg.android.audioTypeOptions.audioMode, "inCommunication");
  assert.equal(autoCfg.android.audioTypeOptions.audioAttributesUsageType, "voiceCommunication");
  assert.equal(autoCfg.android.preferredOutputList[0], "bluetooth");
  assert.equal(autoCfg.android.preferredOutputList[1], "headset");
  assert.equal(autoCfg.ios.defaultOutput, "speaker");

  const earpieceCfg = buildMobileAudioSessionConfig("earpiece");
  assert.equal(earpieceCfg.android.preferredOutputList[2], "earpiece");
  assert.equal(earpieceCfg.ios.defaultOutput, "earpiece");
});

test("resolveEffectiveAudioRoute auto-picks headphones, preserves manual selection across reconnects, and falls back cleanly", () => {
  // Auto-selects bluetooth when available
  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["speaker", "earpiece", "bluetooth"],
      manualRoute: null,
      pref: "auto",
    }),
    "bluetooth",
  );

  // Auto-selects wired headset when bluetooth is absent
  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["speaker", "headset"],
      manualRoute: null,
      pref: "earpiece",
    }),
    "headset",
  );

  // Respects user's manual override (e.g. explicitly switched to speaker while BT is connected)
  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["bluetooth", "speaker", "earpiece"],
      manualRoute: "speaker",
      pref: "auto",
    }),
    "speaker",
  );

  // Falls back to best available route when previously selected route is no longer present
  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["speaker", "earpiece"],
      manualRoute: "bluetooth",
      pref: "earpiece",
    }),
    "earpiece",
  );

  // iOS route resolution
  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["default", "force_speaker"],
      manualRoute: null,
      pref: "auto",
    }),
    "force_speaker",
  );
  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["default", "force_speaker"],
      manualRoute: null,
      pref: "earpiece",
    }),
    "default",
  );
});

test("audio route labels, icons, headset predicate, and recovery delays", () => {
  assert.equal(formatAudioRouteShortLabel("bluetooth"), "BT");
  assert.equal(formatAudioRouteShortLabel("headset"), "Наушн.");
  assert.equal(formatAudioRouteShortLabel("earpiece"), "Телефон");
  assert.equal(formatAudioRouteShortLabel("speaker"), "Динамик");

  assert.equal(formatAudioRouteIcon("bluetooth"), "bluetooth");
  assert.equal(formatAudioRouteIcon("headset"), "headset-outline");
  assert.equal(formatAudioRouteIcon("earpiece"), "ear-outline");
  assert.equal(formatAudioRouteIcon("speaker"), "volume-high-outline");

  assert.equal(isHeadsetRoute("bluetooth"), true);
  assert.equal(isHeadsetRoute("wired_headset"), true);
  assert.equal(isHeadsetRoute("speaker"), false);
  assert.ok(AUDIO_RECOVERY_RETRY_DELAYS_MS.length >= 2);
  assert.ok(AUDIO_RECOVERY_RETRY_DELAYS_MS.every((ms) => ms > 0));
});
