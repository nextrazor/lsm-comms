export interface ToneStep {
  freq: number;
  freqEnd?: number;
  start: number;
  dur: number;
  peak: number;
}

const PROFILES: Record<string, ToneStep[]> = {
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
  lobby: [{ freq: 880, freqEnd: 1174.66, start: 0, dur: 0.22, peak: 0.065 }],
  recording: [{ freq: 659.25, freqEnd: 880, start: 0, dur: 0.18, peak: 0.045 }],
  recording_stop: [{ freq: 659.25, freqEnd: 523.25, start: 0, dur: 0.16, peak: 0.04 }],
};

let sharedCtx: AudioContext | null = null;
let suspendTimer: number | null = null;

export function getAudioContextCtor(): typeof AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  );
}

function getSharedToneContext(): AudioContext | null {
  if (sharedCtx && sharedCtx.state !== "closed") return sharedCtx;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  sharedCtx = new Ctor();
  return sharedCtx;
}

export function playToneProfile(profile: keyof typeof PROFILES): void {
  try {
    const ctx = getSharedToneContext();
    const steps = PROFILES[profile];
    if (!ctx || !steps) return;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    if (suspendTimer !== null) window.clearTimeout(suspendTimer);

    const now = ctx.currentTime;
    let maxEnd = 0;
    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(step.freq, now + step.start);
      if (step.freqEnd) osc.frequency.exponentialRampToValueAtTime(step.freqEnd, now + step.start + 0.09);
      gain.gain.setValueAtTime(0.001, now + step.start);
      gain.gain.exponentialRampToValueAtTime(step.peak, now + step.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + step.start + step.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try { osc.disconnect(); gain.disconnect(); } catch { /* ignore */ }
      };
      osc.start(now + step.start);
      osc.stop(now + step.start + step.dur + 0.02);
      maxEnd = Math.max(maxEnd, step.start + step.dur + 0.02);
    }

    suspendTimer = window.setTimeout(() => {
      suspendTimer = null;
      if (sharedCtx?.state === "running") void sharedCtx.suspend().catch(() => {});
    }, Math.round(maxEnd * 1000) + 1000);
  } catch {
    // Ignore autoplay restrictions
  }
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
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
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
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, sampleAt(i)));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return buffer;
}

export function encodePcm16WavBlob(
  sampleRate: number,
  durationSec: number,
  sampleAtTime: (t: number) => number,
): Blob {
  const numSamples = Math.floor(sampleRate * durationSec);
  return new Blob([encodePcm16WavBuffer(sampleRate, numSamples, (i) => sampleAtTime(i / sampleRate))], {
    type: "audio/wav",
  });
}

export function encodePcm16WavBase64(samples: Float32Array, sampleRate = 16_000): string {
  const buffer = encodePcm16WavBuffer(sampleRate, samples.length, (i) => samples[i] ?? 0);
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(binary);
}
