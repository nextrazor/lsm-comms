import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSilentKeepAliveWavDataUri,
  createBackgroundCallKeepAliveController,
} from "../src/lib/backgroundCallKeepAlive.ts";

class FakeEventTarget {
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, fn: () => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeAudioElement extends FakeEventTarget {
  src = "";
  loop = false;
  muted = true;
  volume = 1;
  preload = "";
  paused = true;
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  removed = false;
  playCalls = 0;
  pauseCalls = 0;
  shouldRejectPlay = false;

  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === "src") this.src = "";
  }

  load() {}

  remove() {
    this.removed = true;
  }

  async play() {
    this.playCalls += 1;
    if (this.shouldRejectPlay) {
      const err = new Error("NotAllowedError");
      err.name = "NotAllowedError";
      throw err;
    }
    this.paused = false;
    this.emit("playing");
  }

  pause() {
    this.pauseCalls += 1;
    this.paused = true;
    this.emit("pause");
  }
}

test("backgroundCallKeepAlive: generates valid non-zero 8kHz 16-bit mono PCM WAV data URI", () => {
  const uri = buildSilentKeepAliveWavDataUri();
  assert.ok(uri.startsWith("data:audio/wav;base64,"));
  assert.equal(buildSilentKeepAliveWavDataUri(), uri);

  const bytes = Buffer.from(uri.slice("data:audio/wav;base64,".length), "base64");
  assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(bytes.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(bytes.subarray(12, 16).toString("ascii"), "fmt ");
  assert.equal(bytes.readUInt16LE(20), 1); // PCM
  assert.equal(bytes.readUInt16LE(22), 1); // mono
  assert.equal(bytes.readUInt32LE(24), 8000); // 8kHz
  assert.equal(bytes.readUInt16LE(34), 16); // 16-bit
  assert.equal(bytes.subarray(36, 40).toString("ascii"), "data");
  assert.equal(bytes.readUInt32LE(40), 16000); // 1 sec * 8000 * 2 bytes

  // Contains sparse 1-LSB pulses so Chromium does not optimize away pure silence
  assert.equal(bytes.readInt16LE(44), 1);
  assert.equal(bytes.readInt16LE(44 + 160 * 2), -1);
});

test("backgroundCallKeepAlive: manages unmuted audio, MediaSession, Web Lock, gesture retry & cleanup", async () => {
  const origMediaMetadata = globalThis.MediaMetadata;
  class FakeMediaMetadata {
    title: string;
    artist: string;
    album: string;
    artwork: unknown[];
    constructor(init: { title?: string; artist?: string; album?: string; artwork?: unknown[] }) {
      this.title = init.title ?? "";
      this.artist = init.artist ?? "";
      this.album = init.album ?? "";
      this.artwork = init.artwork ?? [];
    }
  }
  Object.defineProperty(globalThis, "MediaMetadata", {
    value: FakeMediaMetadata,
    configurable: true,
  });

  try {
    const createdAudio: FakeAudioElement[] = [];
    const docTarget = new FakeEventTarget();
    const winTarget = new FakeEventTarget();
    let visState: "visible" | "hidden" = "visible";

    const fakeDoc = {
      get visibilityState() {
        return visState;
      },
      body: {
        appendChild: (_el: unknown) => {},
      },
      createElement: (tag: string) => {
        assert.equal(tag, "audio");
        const el = new FakeAudioElement();
        createdAudio.push(el);
        return el;
      },
      addEventListener: docTarget.addEventListener.bind(docTarget),
      removeEventListener: docTarget.removeEventListener.bind(docTarget),
    } as unknown as Document;

    const fakeWin = {
      addEventListener: winTarget.addEventListener.bind(winTarget),
      removeEventListener: winTarget.removeEventListener.bind(winTarget),
    } as unknown as Window;

    const actionHandlers = new Map<string, (() => void) | null>();
    const fakeMediaSession = {
      metadata: null as FakeMediaMetadata | null,
      playbackState: "none" as "none" | "paused" | "playing",
      setActionHandler: (action: string, handler: (() => void) | null) => {
        actionHandlers.set(action, handler);
      },
    };

    let lockResolved = false;
    let lockName = "";
    const fakeNav = {
      mediaSession: fakeMediaSession,
      locks: {
        request: async (name: string, cb: () => Promise<void>) => {
          lockName = name;
          await cb();
          lockResolved = true;
        },
      },
    } as unknown as Navigator;

    let resumeAudioCalls = 0;
    let hangupCalls = 0;

    const ctrl = createBackgroundCallKeepAliveController(
      {
        title: "Ежедневный синк",
        onResumeAudio: () => {
          resumeAudioCalls += 1;
        },
        onHangup: () => {
          hangupCalls += 1;
        },
      },
      { doc: fakeDoc, win: fakeWin, nav: fakeNav },
    );

    const ok = await ctrl.start();
    assert.equal(ok, true);
    assert.equal(createdAudio.length, 1);
    const audio = createdAudio[0];
    assert.ok(audio);
    assert.equal(audio.muted, false);
    assert.equal(audio.loop, true);
    assert.equal(audio.volume, 0.01);
    assert.equal(audio.paused, false);
    assert.equal(fakeMediaSession.playbackState, "playing");
    assert.equal(fakeMediaSession.metadata?.title, "Ежедневный синк");
    assert.equal(lockName, "lsm-comms-active-call");
    assert.equal(ctrl.getState().webLockHeld, true);

    // Updating title updates MediaSession metadata
    ctrl.updateTitle("Планирование спринта");
    assert.equal(fakeMediaSession.metadata?.title, "Планирование спринта");

    // MediaSession play and hangup handlers work
    actionHandlers.get("play")?.();
    assert.equal(resumeAudioCalls, 1);
    actionHandlers.get("hangup")?.();
    assert.equal(hangupCalls, 1);

    // Visibility return triggers resumeAudio
    visState = "hidden";
    docTarget.emit("visibilitychange");
    assert.equal(resumeAudioCalls, 1);
    visState = "visible";
    docTarget.emit("visibilitychange");
    assert.equal(resumeAudioCalls, 2);

    // Stop cleans up audio, MediaSession, listeners, and Web Lock
    ctrl.stop();
    await Promise.resolve();
    assert.equal(audio.removed, true);
    assert.equal(fakeMediaSession.metadata, null);
    assert.equal(fakeMediaSession.playbackState, "none");
    assert.equal(lockResolved, true);
    assert.equal(ctrl.getState().active, false);
    assert.equal(winTarget.listenerCount("pointerdown"), 0);
    assert.equal(docTarget.listenerCount("visibilitychange"), 0);

    // Autoplay blocked initially -> recovers on first user gesture
    const ctrl2 = createBackgroundCallKeepAliveController(
      { title: "Тест автоплея" },
      { doc: fakeDoc, win: winTarget as unknown as Window, nav: fakeNav },
    );
    const origCreate = fakeDoc.createElement;
    (fakeDoc as unknown as { createElement: (t: string) => FakeAudioElement }).createElement =
      () => {
        const el = new FakeAudioElement();
        el.shouldRejectPlay = true;
        createdAudio.push(el);
        return el;
      };
    try {
      const blocked = await ctrl2.start();
      assert.equal(blocked, false);
      const audio2 = createdAudio[1];
      assert.ok(audio2);
      assert.equal(audio2.paused, true);
      audio2.shouldRejectPlay = false;
      winTarget.emit("pointerdown");
      await Promise.resolve();
      assert.equal(audio2.paused, false);
      assert.equal(ctrl2.getState().active, true);
      ctrl2.stop();
    } finally {
      (fakeDoc as unknown as { createElement: typeof origCreate }).createElement = origCreate;
    }
  } finally {
    Object.defineProperty(globalThis, "MediaMetadata", {
      value: origMediaMetadata,
      configurable: true,
    });
  }
});
