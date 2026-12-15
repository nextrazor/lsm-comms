import assert from "node:assert/strict";
import test from "node:test";
import {
  DEVICE_CHANGE_RETRY_DELAYS_MS,
  detectNewlyConnectedHeadset,
  findPreferredHeadsetDevice,
  formatAudioPermissionError,
  getHeadsetPriorityScore,
  isHeadsetDevice,
  isMobileAudioEnvironment,
  normalizeDeviceLabel,
  partitionMediaDevices,
  requestAudioDevicePermission,
  resolveAudioDeviceSelection,
} from "../src/lib/mediaDevices.js";

function fakeDevice(
  kind: MediaDeviceKind,
  deviceId: string,
  label: string,
  groupId = "g1",
): MediaDeviceInfo {
  return {
    kind,
    deviceId,
    label,
    groupId,
    toJSON() {
      return { kind, deviceId, label, groupId };
    },
  };
}

test("partitionMediaDevices detects hidden audio devices before permission and strips empty-id placeholders", () => {
  const res = partitionMediaDevices([
    fakeDevice("audioinput", "", ""),
    fakeDevice("videoinput", "", ""),
    fakeDevice("audiooutput", "", ""),
  ]);

  assert.equal(res.needsAudioPermission, true);
  assert.deepEqual(res.audioInputs, []);
  assert.deepEqual(res.videoInputs, []);
  assert.deepEqual(res.audioOutputs, []);
});

test("partitionMediaDevices preserves Windows Bluetooth A2DP/HFP endpoints and deduplicates by kind+id", () => {
  const res = partitionMediaDevices([
    fakeDevice("audioinput", "default", "По умолчанию — Микрофон (Realtek)"),
    fakeDevice("audioinput", "bt-hfp-mic", "Головной телефон (WH-1000XM4 Hands-Free AG Audio)"),
    fakeDevice("audioinput", "bt-hfp-mic", "Головной телефон (WH-1000XM4 Hands-Free AG Audio)"),
    fakeDevice("audiooutput", "default", "По умолчанию — Динамики (Realtek)"),
    fakeDevice("audiooutput", "bt-stereo", "Наушники (WH-1000XM4 Stereo)"),
    fakeDevice("audiooutput", "bt-hfp-out", "Головной телефон (WH-1000XM4 Hands-Free AG Audio)"),
    fakeDevice("videoinput", "cam-1", "Integrated Webcam"),
  ]);

  assert.equal(res.needsAudioPermission, false);
  assert.deepEqual(
    res.audioInputs.map((d) => d.deviceId),
    ["default", "bt-hfp-mic"],
  );
  assert.deepEqual(
    res.audioOutputs.map((d) => d.deviceId),
    ["default", "bt-stereo", "bt-hfp-out"],
  );
  assert.deepEqual(
    res.videoInputs.map((d) => d.deviceId),
    ["cam-1"],
  );
});

test("partitionMediaDevices does not flag needsAudioPermission when system has no audio devices", () => {
  const res = partitionMediaDevices([fakeDevice("videoinput", "cam-1", "USB Camera")]);
  assert.equal(res.needsAudioPermission, false);
  assert.equal(res.videoInputs.length, 1);
});

test("requestAudioDevicePermission stops probe tracks immediately after unlocking permission", async () => {
  let stoppedCount = 0;
  const fakeStream = {
    getTracks() {
      return [
        {
          stop() {
            stoppedCount += 1;
          },
        },
        {
          stop() {
            stoppedCount += 1;
          },
        },
      ];
    },
  } as unknown as MediaStream;

  const res = await requestAudioDevicePermission(
    {
      async getUserMedia(constraints) {
        assert.deepEqual(constraints, { audio: true });
        return fakeStream;
      },
    },
    true,
  );

  assert.deepEqual(res, { ok: true });
  assert.equal(stoppedCount, 2);
});

test("requestAudioDevicePermission maps insecure, unavailable, denied, and not-found errors", async () => {
  assert.deepEqual(await requestAudioDevicePermission(undefined, false), {
    ok: false,
    reason: "insecure",
  });
  assert.deepEqual(await requestAudioDevicePermission(undefined, true), {
    ok: false,
    reason: "unavailable",
  });

  const deniedErr = new Error("Permission denied");
  deniedErr.name = "NotAllowedError";
  assert.deepEqual(
    await requestAudioDevicePermission(
      {
        async getUserMedia() {
          throw deniedErr;
        },
      },
      true,
    ),
    { ok: false, reason: "denied" },
  );

  const notFoundErr = new Error("No mic");
  notFoundErr.name = "NotFoundError";
  assert.deepEqual(
    await requestAudioDevicePermission(
      {
        async getUserMedia() {
          throw notFoundErr;
        },
      },
      true,
    ),
    { ok: false, reason: "not-found" },
  );
});

test("formatAudioPermissionError returns distinct messages and retry delays are positive", () => {
  const reasons = ["insecure", "denied", "not-found", "unavailable", "error"] as const;
  const messages = new Set(reasons.map((r) => formatAudioPermissionError(r)));
  assert.equal(messages.size, reasons.length);
  assert.ok(DEVICE_CHANGE_RETRY_DELAYS_MS.every((ms) => ms > 0));
});

test("headset detection ranks Bluetooth above wired and ignores built-in speakerphone/earpiece", () => {
  assert.equal(
    normalizeDeviceLabel("По умолчанию — Наушники (AirPods Pro)"),
    "наушники (airpods pro)",
  );
  assert.equal(normalizeDeviceLabel("Default - Bluetooth headset"), "bluetooth headset");

  assert.equal(getHeadsetPriorityScore("Speakerphone"), 0);
  assert.equal(getHeadsetPriorityScore("Built-in Microphone"), 0);
  assert.equal(getHeadsetPriorityScore("Phone earpiece"), 0);
  assert.equal(getHeadsetPriorityScore("Wired headset"), 2);
  assert.equal(getHeadsetPriorityScore("Проводная гарнитура"), 2);
  assert.equal(getHeadsetPriorityScore("Bluetooth headset"), 3);
  assert.equal(getHeadsetPriorityScore("AirPods Pro"), 3);
  assert.equal(getHeadsetPriorityScore("Galaxy Buds2 Pro"), 3);
  assert.equal(getHeadsetPriorityScore("Головной телефон (WH-1000XM4 Hands-Free)"), 3);
  assert.equal(getHeadsetPriorityScore("Головной телефон"), 3);

  const devices = [
    fakeDevice("audioinput", "default", "Default - Speakerphone"),
    fakeDevice("audioinput", "spk-1", "Speakerphone"),
    fakeDevice("audioinput", "wired-1", "Wired headset"),
    fakeDevice("audioinput", "bt-1", "Bluetooth headset"),
  ];
  assert.equal(isHeadsetDevice(devices[1]), false);
  assert.equal(isHeadsetDevice(devices[2]), true);
  assert.equal(findPreferredHeadsetDevice(devices)?.deviceId, "bt-1");

  const wiredOnly = [devices[0]!, devices[1]!, devices[2]!];
  assert.equal(findPreferredHeadsetDevice(wiredOnly)?.deviceId, "wired-1");

  const speakerOnly = [devices[0]!, devices[1]!];
  assert.equal(findPreferredHeadsetDevice(speakerOnly), null);
});

test("detectNewlyConnectedHeadset flags newly attached headphones and ignores existing ones", () => {
  const before = [
    fakeDevice("audioinput", "default", "Default"),
    fakeDevice("audioinput", "spk", "Speakerphone"),
  ];
  const afterBt = [...before, fakeDevice("audioinput", "bt-new", "Galaxy Buds2 Pro")];
  assert.equal(detectNewlyConnectedHeadset(before, afterBt)?.deviceId, "bt-new");
  assert.equal(detectNewlyConnectedHeadset(afterBt, afterBt), null);

  // Same headset with rotated deviceId (e.g. after BT profile switch) is matched by label
  const rotatedSame = [...before, fakeDevice("audioinput", "bt-rotated", "Galaxy Buds2 Pro")];
  assert.equal(detectNewlyConnectedHeadset(afterBt, rotatedSame), null);
});

test("resolveAudioDeviceSelection auto-picks headset on mobile, rebinds rotated IDs by label, and preserves missing selection", () => {
  const devicesWithBt = [
    fakeDevice("audioinput", "default", "Default"),
    fakeDevice("audioinput", "spk-1", "Speakerphone"),
    fakeDevice("audioinput", "bt-new-id", "AirPods Pro"),
  ];

  // Auto mode on mobile selects connected headphones automatically
  assert.deepEqual(
    resolveAudioDeviceSelection({
      devices: devicesWithBt,
      preferredDeviceId: "",
      autoPreferHeadset: true,
    }),
    {
      deviceId: "bt-new-id",
      label: "AirPods Pro",
      source: "auto-headset",
      reboundDeviceId: false,
    },
  );

  // Auto mode on desktop leaves system default unless hot-plugged
  assert.deepEqual(
    resolveAudioDeviceSelection({
      devices: devicesWithBt,
      preferredDeviceId: "",
      autoPreferHeadset: false,
    }),
    {
      deviceId: "",
      label: "",
      source: "default",
      reboundDeviceId: false,
    },
  );

  // Rotated deviceId after cellular call interruption rebinds cleanly by normalized label
  assert.deepEqual(
    resolveAudioDeviceSelection({
      devices: devicesWithBt,
      preferredDeviceId: "bt-old-id",
      preferredDeviceLabel: "Default - AirPods Pro",
      autoPreferHeadset: true,
    }),
    {
      deviceId: "bt-new-id",
      label: "AirPods Pro",
      source: "label",
      reboundDeviceId: true,
    },
  );

  // Temporarily missing headset returns fallback "" while preserving remembered label
  assert.deepEqual(
    resolveAudioDeviceSelection({
      devices: [fakeDevice("audioinput", "spk-1", "Speakerphone")],
      preferredDeviceId: "bt-old-id",
      preferredDeviceLabel: "AirPods Pro",
      autoPreferHeadset: true,
    }),
    {
      deviceId: "",
      label: "AirPods Pro",
      source: "missing-fallback",
      reboundDeviceId: false,
    },
  );
});

test("isMobileAudioEnvironment detects mobile UAs and coarse pointers", () => {
  assert.equal(
    isMobileAudioEnvironment(
      { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0" },
      { matchMedia: () => ({ matches: false }) },
    ),
    true,
  );
  assert.equal(
    isMobileAudioEnvironment(
      { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)" },
      { matchMedia: () => ({ matches: false }) },
    ),
    true,
  );
  assert.equal(
    isMobileAudioEnvironment(
      { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
      { matchMedia: () => ({ matches: true }) },
    ),
    true,
  );
  assert.equal(
    isMobileAudioEnvironment(
      { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      { matchMedia: () => ({ matches: false }) },
    ),
    false,
  );
});
