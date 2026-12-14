import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ScreenWakeLockState, useScreenWakeLock } from "./screenWakeLock";

interface BackgroundCallKeepAliveOptions {
  enabled: boolean;
  title?: string;
  onResumeAudio?: () => void;
  onHangup?: () => void;
}

interface BackgroundCallKeepAliveState {
  active: boolean;
  mediaSessionActive: boolean;
  webLockHeld: boolean;
  ensureActive: () => Promise<boolean>;
}

interface MediaSessionLike {
  metadata: MediaMetadata | null;
  playbackState: "none" | "paused" | "playing";
  setActionHandler?: (action: string, handler: (() => void) | null) => void;
}

interface LocksManagerLike {
  request: (name: string, callback: () => Promise<void>) => Promise<void>;
}

const WAV_SAMPLE_RATE = 8000;
const WAV_DURATION_SEC = 1;
const WAV_NUM_SAMPLES = WAV_SAMPLE_RATE * WAV_DURATION_SEC;
const WAV_BYTES_PER_SAMPLE = 2;
const WAV_DATA_SIZE = WAV_NUM_SAMPLES * WAV_BYTES_PER_SAMPLE;
const MAX_AUTO_RESUME_ATTEMPTS = 3;
const AUTO_RESUME_COOLDOWN_MS = 500;

let cachedSilentWavDataUri: string | null = null;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Generates a valid 1-second 8kHz mono 16-bit PCM WAV data URI with an inaudible
 * 1-LSB pulse (-90 dBFS, played at volume=0.01 -> ~-130 dBFS) so mobile browsers
 * treat the audio element as active non-silent media playback and keep the tab
 * & WebRTC pipeline alive in the background.
 */
export function buildSilentKeepAliveWavDataUri(): string {
  if (cachedSilentWavDataUri) return cachedSilentWavDataUri;
  const buffer = new ArrayBuffer(44 + WAV_DATA_SIZE);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + WAV_DATA_SIZE, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, WAV_SAMPLE_RATE, true);
  view.setUint32(28, WAV_SAMPLE_RATE * WAV_BYTES_PER_SAMPLE, true); // ByteRate
  view.setUint16(32, WAV_BYTES_PER_SAMPLE, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(view, 36, "data");
  view.setUint32(40, WAV_DATA_SIZE, true);

  // Sparse 1-LSB alternating pulse so Chromium does not optimize away a pure-zero buffer.
  for (let i = 0; i < WAV_NUM_SAMPLES; i += 160) {
    view.setInt16(44 + i * WAV_BYTES_PER_SAMPLE, (i / 160) % 2 === 0 ? 1 : -1, true);
  }

  cachedSilentWavDataUri = `data:audio/wav;base64,${bytesToBase64(new Uint8Array(buffer))}`;
  return cachedSilentWavDataUri;
}

export interface BackgroundCallKeepAliveController {
  start: () => Promise<boolean>;
  stop: () => void;
  updateTitle: (title: string) => void;
  getState: () => {
    active: boolean;
    mediaSessionActive: boolean;
    webLockHeld: boolean;
  };
}

export interface BackgroundKeepAliveEnv {
  doc?: Document | null;
  win?: Window | null;
  nav?: Navigator | null;
  onStateChange?: (state: {
    active: boolean;
    mediaSessionActive: boolean;
    webLockHeld: boolean;
  }) => void;
}

export function createBackgroundCallKeepAliveController(
  opts: {
    title?: string;
    onResumeAudio?: () => void;
    onHangup?: () => void;
  } = {},
  env: BackgroundKeepAliveEnv = {},
): BackgroundCallKeepAliveController {
  const doc = env.doc !== undefined ? env.doc : typeof document !== "undefined" ? document : null;
  const win = env.win !== undefined ? env.win : typeof window !== "undefined" ? window : null;
  const nav = env.nav !== undefined ? env.nav : typeof navigator !== "undefined" ? navigator : null;

  let currentTitle = opts.title?.trim() || "Активный звонок";
  let started = false;
  let intentionallyStopping = false;
  let audioEl: HTMLAudioElement | null = null;
  let audioPlaying = false;
  let mediaSessionActive = false;
  let webLockHeld = false;
  let releaseWebLock: (() => void) | null = null;
  let autoResumeAttempts = 0;
  let lastAutoResumeAt = 0;
  let listenersAttached = false;

  const emitState = () => {
    env.onStateChange?.({
      active: audioPlaying,
      mediaSessionActive,
      webLockHeld,
    });
  };

  const getMediaSession = (): MediaSessionLike | null => {
    if (!nav || !("mediaSession" in nav)) return null;
    return (nav as unknown as { mediaSession?: MediaSessionLike }).mediaSession ?? null;
  };

  const applyMediaSession = () => {
    const ms = getMediaSession();
    if (!ms) return;
    try {
      if (typeof MediaMetadata !== "undefined") {
        ms.metadata = new MediaMetadata({
          title: currentTitle,
          artist: "LSM.Comms",
          album: "Активный звонок",
          artwork: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          ],
        });
      }
      ms.playbackState = "playing";
      mediaSessionActive = true;
    } catch {
      mediaSessionActive = false;
    }

    const bindAction = (action: string, handler: (() => void) | null) => {
      try {
        ms.setActionHandler?.(action, handler);
      } catch {
        /* action unsupported in this browser */
      }
    };

    bindAction("play", () => {
      if (!started) return;
      autoResumeAttempts = 0;
      void ensureAudioPlaying();
      opts.onResumeAudio?.();
    });
    bindAction("pause", () => {
      if (!started) return;
      // Keep the call audio session active when the OS or lock screen sends pause.
      try {
        ms.playbackState = "playing";
      } catch {
        /* ignore */
      }
      void ensureAudioPlaying();
    });
    if (opts.onHangup) {
      bindAction("hangup", () => {
        if (!started) return;
        opts.onHangup?.();
      });
    }
    emitState();
  };

  const clearMediaSession = () => {
    const ms = getMediaSession();
    if (!ms) return;
    const clearAction = (action: string) => {
      try {
        ms.setActionHandler?.(action, null);
      } catch {
        /* ignore */
      }
    };
    clearAction("play");
    clearAction("pause");
    if (opts.onHangup) clearAction("hangup");
    try {
      ms.metadata = null;
      ms.playbackState = "none";
    } catch {
      /* ignore */
    }
    mediaSessionActive = false;
  };

  const acquireWebLock = () => {
    if (webLockHeld || releaseWebLock || !nav) return;
    const locks = (nav as unknown as { locks?: LocksManagerLike }).locks;
    if (!locks || typeof locks.request !== "function") return;
    try {
      void locks
        .request("lsm-comms-active-call", () => {
          if (!started) return Promise.resolve();
          webLockHeld = true;
          emitState();
          return new Promise<void>((resolve) => {
            releaseWebLock = () => {
              releaseWebLock = null;
              webLockHeld = false;
              resolve();
              emitState();
            };
          });
        })
        .catch(() => {
          webLockHeld = false;
          releaseWebLock = null;
        });
    } catch {
      /* ignore */
    }
  };

  const freeWebLock = () => {
    const rel = releaseWebLock;
    releaseWebLock = null;
    webLockHeld = false;
    rel?.();
  };

  const ensureAudioElement = (): HTMLAudioElement | null => {
    if (!doc) return null;
    if (audioEl) return audioEl;
    const el = doc.createElement("audio");
    el.src = buildSilentKeepAliveWavDataUri();
    el.loop = true;
    el.muted = false;
    el.volume = 0.01;
    el.preload = "auto";
    el.setAttribute("playsinline", "");
    el.setAttribute("webkit-playsinline", "");
    el.setAttribute("aria-hidden", "true");
    el.setAttribute("data-testid", "background-call-audio-keepalive");
    el.style.display = "none";
    el.addEventListener("playing", () => {
      if (!started || audioEl !== el) return;
      audioPlaying = true;
      autoResumeAttempts = 0;
      applyMediaSession();
      emitState();
    });
    el.addEventListener("pause", () => {
      if (audioEl !== el) return;
      audioPlaying = false;
      emitState();
      if (!started || intentionallyStopping) return;
      const now = Date.now();
      if (
        autoResumeAttempts < MAX_AUTO_RESUME_ATTEMPTS &&
        now - lastAutoResumeAt >= AUTO_RESUME_COOLDOWN_MS
      ) {
        autoResumeAttempts += 1;
        lastAutoResumeAt = now;
        void ensureAudioPlaying();
      }
    });
    doc.body?.appendChild(el);
    audioEl = el;
    return el;
  };

  const ensureAudioPlaying = async (): Promise<boolean> => {
    if (!started || intentionallyStopping) return false;
    const el = ensureAudioElement();
    if (!el) return false;
    try {
      if (el.paused) {
        await el.play();
      }
      audioPlaying = !el.paused;
      if (audioPlaying) {
        applyMediaSession();
      }
      emitState();
      return audioPlaying;
    } catch {
      audioPlaying = false;
      emitState();
      return false;
    }
  };

  const onGesture = () => {
    if (!started) return;
    autoResumeAttempts = 0;
    if (!audioPlaying) {
      void ensureAudioPlaying();
    }
  };

  const onForeground = () => {
    if (!started || !doc || doc.visibilityState !== "visible") return;
    autoResumeAttempts = 0;
    void ensureAudioPlaying();
    opts.onResumeAudio?.();
  };

  const attachListeners = () => {
    if (listenersAttached || !win || !doc) return;
    listenersAttached = true;
    win.addEventListener("pointerdown", onGesture, { passive: true });
    win.addEventListener("touchstart", onGesture, { passive: true });
    win.addEventListener("click", onGesture, { passive: true });
    win.addEventListener("keydown", onGesture, { passive: true });
    win.addEventListener("pageshow", onForeground);
    doc.addEventListener("visibilitychange", onForeground);
  };

  const detachListeners = () => {
    if (!listenersAttached || !win || !doc) return;
    listenersAttached = false;
    win.removeEventListener("pointerdown", onGesture);
    win.removeEventListener("touchstart", onGesture);
    win.removeEventListener("click", onGesture);
    win.removeEventListener("keydown", onGesture);
    win.removeEventListener("pageshow", onForeground);
    doc.removeEventListener("visibilitychange", onForeground);
  };

  const start = async (): Promise<boolean> => {
    started = true;
    intentionallyStopping = false;
    attachListeners();
    acquireWebLock();
    applyMediaSession();
    return ensureAudioPlaying();
  };

  const stop = () => {
    started = false;
    intentionallyStopping = true;
    detachListeners();
    freeWebLock();
    clearMediaSession();
    if (audioEl) {
      const el = audioEl;
      audioEl = null;
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
      } catch {
        /* ignore */
      }
      try {
        el.remove();
      } catch {
        /* ignore */
      }
    }
    audioPlaying = false;
    emitState();
  };

  const updateTitle = (title: string) => {
    const next = title.trim() || "Активный звонок";
    if (next === currentTitle) return;
    currentTitle = next;
    if (started) applyMediaSession();
  };

  return {
    start,
    stop,
    updateTitle,
    getState: () => ({
      active: audioPlaying,
      mediaSessionActive,
      webLockHeld,
    }),
  };
}

function useBackgroundCallKeepAlive(
  opts: BackgroundCallKeepAliveOptions,
): BackgroundCallKeepAliveState {
  const [state, setState] = useState({
    active: false,
    mediaSessionActive: false,
    webLockHeld: false,
  });
  const callbacksRef = useRef({
    onResumeAudio: opts.onResumeAudio,
    onHangup: opts.onHangup,
  });
  callbacksRef.current = {
    onResumeAudio: opts.onResumeAudio,
    onHangup: opts.onHangup,
  };
  const titleRef = useRef(opts.title);
  titleRef.current = opts.title;
  const controllerRef = useRef<BackgroundCallKeepAliveController | null>(null);

  useEffect(() => {
    if (!opts.enabled) {
      controllerRef.current?.stop();
      controllerRef.current = null;
      return;
    }
    const ctrl = createBackgroundCallKeepAliveController(
      {
        title: titleRef.current,
        onResumeAudio: () => callbacksRef.current.onResumeAudio?.(),
        onHangup: callbacksRef.current.onHangup
          ? () => callbacksRef.current.onHangup?.()
          : undefined,
      },
      { onStateChange: setState },
    );
    controllerRef.current = ctrl;
    void ctrl.start();
    return () => {
      ctrl.stop();
      if (controllerRef.current === ctrl) controllerRef.current = null;
    };
  }, [opts.enabled]);

  useEffect(() => {
    if (opts.title !== undefined) {
      controllerRef.current?.updateTitle(opts.title);
    }
  }, [opts.title]);

  const ensureActive = useCallback(async () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return false;
    return ctrl.start();
  }, []);

  return useMemo(
    () => ({
      active: state.active,
      mediaSessionActive: state.mediaSessionActive,
      webLockHeld: state.webLockHeld,
      ensureActive,
    }),
    [state.active, state.mediaSessionActive, state.webLockHeld, ensureActive],
  );
}

export function useMeetingKeepAlive(
  room: { startAudio: () => Promise<void> },
  title?: string,
): ScreenWakeLockState {
  const wakeLock = useScreenWakeLock(true);
  const bg = useBackgroundCallKeepAlive({
    enabled: true,
    title,
    onResumeAudio: () => {
      void room.startAudio().catch(() => {});
    },
  });
  const wakeLockReacquire = wakeLock.reacquire;
  const ensureBg = bg.ensureActive;
  const reacquire = useCallback(async () => {
    await Promise.all([wakeLockReacquire(), ensureBg()]);
  }, [wakeLockReacquire, ensureBg]);

  return useMemo(
    () => ({
      active: wakeLock.active,
      mode: wakeLock.mode,
      reacquire,
    }),
    [wakeLock.active, wakeLock.mode, reacquire],
  );
}
