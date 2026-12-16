import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIO_RECOVERY_RETRY_DELAYS_MS,
  buildAndroidPreferredOutputList,
  buildAudioDevicesFromIds,
  buildFallbackAudioDevices,
  buildMobileAudioSessionConfig,
  formatAudioRouteIcon,
  formatAudioRouteLongLabel,
  formatAudioRouteShortLabel,
  inferAudioOutputKind,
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

test("inferAudioOutputKind, device list normalization, and native Android dev:<id>:<kind> IDs", () => {
  assert.equal(inferAudioOutputKind("dev:42:bluetooth"), "bluetooth");
  assert.equal(inferAudioOutputKind("dev:7:headset"), "headset");
  assert.equal(inferAudioOutputKind("usb_headset"), "headset");
  assert.equal(inferAudioOutputKind("earpiece"), "earpiece");
  assert.equal(inferAudioOutputKind("speaker"), "speaker");
  assert.equal(inferAudioOutputKind("force_speaker"), "force_speaker");
  assert.equal(inferAudioOutputKind("default"), "default");

  assert.equal(formatAudioRouteLongLabel("bluetooth"), "Bluetooth-гарнитура");
  assert.equal(formatAudioRouteLongLabel("headset"), "Проводная гарнитура");
  assert.equal(formatAudioRouteLongLabel("speaker"), "Громкая связь (динамик)");
  assert.equal(formatAudioRouteLongLabel("earpiece"), "Телефон (ушной динамик)");

  assert.equal(
    resolveEffectiveAudioRoute({
      availableOutputs: ["speaker", "earpiece", "dev:14:bluetooth"],
      manualRoute: null,
      pref: "auto",
    }),
    "dev:14:bluetooth",
  );

  const devices = buildAudioDevicesFromIds(["speaker", "earpiece", "speaker", ""], "earpiece");
  assert.equal(devices.length, 2);
  assert.equal(devices[0]?.id, "speaker");
  assert.equal(devices[0]?.isActive, false);
  assert.equal(devices[1]?.id, "earpiece");
  assert.equal(devices[1]?.isActive, true);

  const fallback = buildFallbackAudioDevices("speaker");
  assert.deepEqual(
    fallback.map((d) => ({ id: d.id, active: d.isActive })),
    [
      { id: "speaker", active: true },
      { id: "earpiece", active: false },
    ],
  );
});
