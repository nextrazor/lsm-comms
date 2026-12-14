import assert from "node:assert/strict";
import test from "node:test";
import {
  DEVICE_CHANGE_RETRY_DELAYS_MS,
  formatAudioPermissionError,
  partitionMediaDevices,
  requestAudioDevicePermission,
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
