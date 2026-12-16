import assert from "node:assert/strict";
import test from "node:test";
import { isMobileCallAudioActive, setMobileCallAudioActive } from "../src/callAudioState.ts";
import {
  classifyMicEnableError,
  isLocalMicTrackHealthy,
  needsMicTrackRecreation,
} from "../src/meetingMicControl.ts";

test("isLocalMicTrackHealthy detects missing, muted, ended, and live tracks accurately", () => {
  assert.equal(isLocalMicTrackHealthy(null), false);
  assert.equal(isLocalMicTrackHealthy(undefined), false);
  assert.equal(isLocalMicTrackHealthy({ isMuted: false, track: undefined }), false);
  assert.equal(
    isLocalMicTrackHealthy({
      isMuted: true,
      track: { mediaStreamTrack: { readyState: "live", muted: false } },
    }),
    false,
  );
  assert.equal(
    isLocalMicTrackHealthy({
      isMuted: false,
      track: { mediaStreamTrack: { readyState: "ended", muted: false } },
    }),
    false,
  );
  assert.equal(
    isLocalMicTrackHealthy({
      isMuted: false,
      track: { mediaStreamTrack: { readyState: "live", muted: true } },
    }),
    false,
  );
  assert.equal(
    isLocalMicTrackHealthy({
      isMuted: false,
      track: { mediaStreamTrack: { readyState: "live", muted: false } },
    }),
    true,
  );
});

test("needsMicTrackRecreation flags ended or OS-muted underlying MediaStreamTrack", () => {
  assert.equal(needsMicTrackRecreation(null), false);
  assert.equal(
    needsMicTrackRecreation({
      track: { mediaStreamTrack: { readyState: "live", muted: false } },
    }),
    false,
  );
  assert.equal(
    needsMicTrackRecreation({
      track: { mediaStreamTrack: { readyState: "ended", muted: false } },
    }),
    true,
  );
  assert.equal(
    needsMicTrackRecreation({
      track: { mediaStreamTrack: { readyState: "live", muted: true } },
    }),
    true,
  );
});

test("classifyMicEnableError maps permission states and runtime errors to actionable advice", () => {
  const blocked = classifyMicEnableError(null, "blocked");
  assert.equal(blocked.shouldOpenSettings, true);
  assert.match(blocked.body, /Android/i);

  const denied = classifyMicEnableError(null, "denied");
  assert.equal(denied.shouldOpenSettings, true);

  const secErr = classifyMicEnableError(new Error("SecurityError: Permission denied."), "granted");
  assert.equal(secErr.shouldOpenSettings, true);

  const busy = classifyMicEnableError(new Error("NotReadableError: audio record busy"), "granted");
  assert.equal(busy.shouldOpenSettings, false);
  assert.match(busy.title, /занят/i);

  const disc = classifyMicEnableError(new Error("room is disconnected"), "granted");
  assert.equal(disc.shouldOpenSettings, false);
  assert.match(disc.title, /соединения/i);

  const fallback = classifyMicEnableError(new Error("unknown glitch"), "granted");
  assert.equal(fallback.shouldOpenSettings, false);
  assert.match(fallback.title, /микрофон/i);
});

test("callAudioState tracks active call audio lifecycle cleanly", () => {
  setMobileCallAudioActive(false);
  assert.equal(isMobileCallAudioActive(), false);
  setMobileCallAudioActive(true);
  assert.equal(isMobileCallAudioActive(), true);
  setMobileCallAudioActive(false);
  assert.equal(isMobileCallAudioActive(), false);
});
