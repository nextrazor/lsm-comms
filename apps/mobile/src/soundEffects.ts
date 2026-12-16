import { type AudioPlayer, createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { isMobileCallAudioActive, playRegisteredCallTone } from "./callAudioState";
import { getSoundEnabled, isSoundEnabledSync, subscribeSoundEnabled } from "./storage";

interface ToneStep {
  freq: number;
  freqEnd?: number;
  start: number;
  dur: number;
  peak: number;
}

const PROFILES = {
  invite: [
    { freq: 523.25, start: 0, dur: 0.13, peak: 0.22 },
    { freq: 659.25, start: 0.1, dur: 0.14, peak: 0.24 },
    { freq: 783.99, start: 0.2, dur: 0.2, peak: 0.24 },
  ],
  missed: [
    { freq: 659.25, start: 0, dur: 0.14, peak: 0.24 },
    { freq: 440, start: 0.14, dur: 0.22, peak: 0.22 },
  ],
  alert: [
    { freq: 783.99, start: 0, dur: 0.12, peak: 0.24 },
    { freq: 1046.5, start: 0.12, dur: 0.18, peak: 0.24 },
  ],
  message: [
    { freq: 880, start: 0, dur: 0.11, peak: 0.24 },
    { freq: 1174.66, start: 0.09, dur: 0.16, peak: 0.24 },
  ],
  lobby: [{ freq: 880, freqEnd: 1174.66, start: 0, dur: 0.22, peak: 0.08 }],
  recording: [{ freq: 659.25, freqEnd: 880, start: 0, dur: 0.18, peak: 0.06 }],
  recording_stop: [{ freq: 659.25, freqEnd: 523.25, start: 0, dur: 0.16, peak: 0.055 }],
  mic_mute: [{ freq: 520, freqEnd: 340, start: 0, dur: 0.09, peak: 0.07 }],
  mic_unmute: [{ freq: 440, freqEnd: 660, start: 0, dur: 0.09, peak: 0.07 }],
  call_waiting: [
    { freq: 523.25, start: 0, dur: 0.11, peak: 0.15 },
    { freq: 659.25, start: 0.15, dur: 0.12, peak: 0.15 },
  ],
  ringback: [
    { freq: 440, start: 0, dur: 0.35, peak: 0.14 },
    { freq: 440, start: 0.65, dur: 0.35, peak: 0.14 },
  ],
} as const satisfies Record<string, readonly ToneStep[]>;

export type MobileSoundProfile = keyof typeof PROFILES;

const SAMPLE_RATE = 16_000;
const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const base64Cache = new Map<MobileSoundProfile, string>();
const uriCache = new Map<MobileSoundProfile, string>();

let soundHydrated = false;
let soundEnabledLocal = isSoundEnabledSync();
subscribeSoundEnabled((next) => {
  soundHydrated = true;
  soundEnabledLocal = next;
});

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out +=
      B64_CHARS.charAt((triplet >> 18) & 63) +
      B64_CHARS.charAt((triplet >> 12) & 63) +
      (i + 1 < bytes.length ? B64_CHARS.charAt((triplet >> 6) & 63) : "=") +
      (i + 2 < bytes.length ? B64_CHARS.charAt(triplet & 63) : "=");
  }
  return out;
}

export function encodePcm16WavBuffer(
  sampleRate: number,
  numSamples: number,
  sampleAt: (index: number) => number,
): ArrayBuffer {
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, sampleAt(i)));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return buffer;
}

function synthesizeStepsPcm(steps: readonly ToneStep[]): Float32Array {
  let maxEnd = 0.1;
  for (const s of steps) maxEnd = Math.max(maxEnd, s.start + s.dur + 0.02);
  const totalSamples = Math.ceil(maxEnd * SAMPLE_RATE);
  const out = new Float32Array(totalSamples);

  for (const step of steps) {
    const startIdx = Math.max(0, Math.floor(step.start * SAMPLE_RATE));
    const endIdx = Math.min(totalSamples, Math.ceil((step.start + step.dur) * SAMPLE_RATE));
    const attackSec = Math.min(0.015, step.dur * 0.25);
    const glideDur = Math.min(0.09, step.dur);
    let phase = 0;

    for (let i = startIdx; i < endIdx; i += 1) {
      const localT = (i - startIdx) / SAMPLE_RATE;
      const frac = step.dur > 0 ? Math.min(1, localT / step.dur) : 1;
      let instFreq = step.freq;
      if (step.freqEnd && step.freqEnd > 0) {
        const glideProgress = glideDur > 0 ? Math.min(1, localT / glideDur) : 1;
        instFreq = step.freq * (step.freqEnd / step.freq) ** glideProgress;
      }
      phase += (2 * Math.PI * instFreq) / SAMPLE_RATE;
      const envIn = attackSec > 0 ? Math.min(1, localT / attackSec) : 1;
      const envOut = Math.max(0, 1 - frac) ** 1.4;
      out[i] = (out[i] ?? 0) + Math.sin(phase) * step.peak * envIn * envOut;
    }
  }
  return out;
}

export function encodeToneProfileWavBase64(profile: MobileSoundProfile): string {
  const cached = base64Cache.get(profile);
  if (cached) return cached;
  const pcm = synthesizeStepsPcm(PROFILES[profile]);
  const buf = encodePcm16WavBuffer(SAMPLE_RATE, pcm.length, (i) => pcm[i] ?? 0);
  const encoded = bytesToBase64(new Uint8Array(buf));
  base64Cache.set(profile, encoded);
  return encoded;
}

function ensureProfileWavUri(profile: MobileSoundProfile): string | null {
  const cached = uriCache.get(profile);
  if (cached) return cached;
  try {
    const file = new File(Paths.cache, `lsm-sfx-${profile}-v1.wav`);
    if (!file.exists || (file.size ?? 0) < 64) {
      file.create({ overwrite: true });
      file.write(encodeToneProfileWavBase64(profile), { encoding: "base64" });
    }
    uriCache.set(profile, file.uri);
    return file.uri;
  } catch {
    return null;
  }
}

let activePlayer: AudioPlayer | null = null;
let activeSub: { remove(): void } | null = null;
let activeTimer: ReturnType<typeof setTimeout> | null = null;

function releaseActivePlayer(): void {
  if (activeTimer !== null) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
  try {
    activeSub?.remove();
  } catch {
    /* ignore */
  }
  activeSub = null;
  try {
    activePlayer?.pause();
    activePlayer?.remove();
  } catch {
    /* ignore */
  }
  activePlayer = null;
}

export async function playToneProfile(
  profile: MobileSoundProfile,
  opts?: { force?: boolean },
): Promise<void> {
  if (!opts?.force) {
    if (!soundHydrated) {
      soundHydrated = true;
      soundEnabledLocal = await getSoundEnabled().catch(() => true);
    }
    if (!soundEnabledLocal) return;
  }

  if (isMobileCallAudioActive()) {
    // Never spin up expo-audio ExoPlayer / MediaSession / STREAM_MUSIC AudioFocus during an active call.
    playRegisteredCallTone(profile);
    return;
  }

  const uri = ensureProfileWavUri(profile);
  if (!uri) return;

  try {
    releaseActivePlayer();
    const player = createAudioPlayer(uri);
    activePlayer = player;
    activeSub = player.addListener("playbackStatusUpdate", (status) => {
      if (status.didJustFinish && activePlayer === player) {
        releaseActivePlayer();
      }
    });
    activeTimer = setTimeout(() => {
      if (activePlayer === player) releaseActivePlayer();
    }, 3000);
    (activeTimer as unknown as { unref?: () => void }).unref?.();
    player.play();
  } catch {
    releaseActivePlayer();
  }
}

export function stopToneProfile(): void {
  releaseActivePlayer();
}
