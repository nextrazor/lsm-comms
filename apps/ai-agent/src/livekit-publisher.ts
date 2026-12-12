import { spawn } from "node:child_process";
import os from "node:os";
import type { AudioSource, LocalAudioTrack, Room } from "@livekit/rtc-node";

const SAMPLE_RATE = 48_000;
const CHANNELS = 1;
const SAMPLES_PER_FRAME = 960;
const GAIN = 1.45;
const PEAK = 31_128;
const MAX_FFMPEG_STDOUT_BYTES = 16 * 1024 * 1024;
const SILENCE_SAMPLES = new Int16Array(SAMPLES_PER_FRAME);

type RtcModule = typeof import("@livekit/rtc-node");
let rtcModulePromise: Promise<RtcModule> | null = null;
const loadRtcModule = (): Promise<RtcModule> =>
  (rtcModulePromise ??= import("@livekit/rtc-node").catch((err) => {
    rtcModulePromise = null;
    throw err;
  }));
export async function disposeRtcIfLoaded(): Promise<void> {
  if (!rtcModulePromise) return;
  try {
    await (await rtcModulePromise).dispose();
  } catch {}
}

function mimeToFfmpegInputFormat(mimeType: string): string | null {
  const lower = (mimeType || "").toLowerCase();
  return lower.includes("mpeg") || lower.includes("mp3")
    ? "mp3"
    : lower.includes("wav")
      ? "wav"
      : lower.includes("ogg") || lower.includes("opus")
        ? "ogg"
        : null;
}

export function parseWavMonoPcm16(
  buf: Buffer,
): { sampleRate: number; dataOffset: number; dataBytes: number } | null {
  if (
    buf.length < 44 ||
    buf.toString("ascii", 0, 4) !== "RIFF" ||
    buf.toString("ascii", 8, 12) !== "WAVE"
  )
    return null;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataLen = 0;
  for (let off = 12; off + 8 <= buf.length; ) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === "fmt " && size >= 16 && body + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(body);
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
    } else if (id === "data") {
      dataOffset = body;
      dataLen = Math.min(size, Math.max(0, buf.length - body));
      break;
    }
    const padded = size + (size % 2);
    if (body + padded <= off) break;
    off = body + padded;
  }
  const dataBytes = dataLen - (dataLen % 2);
  return audioFormat !== 1 ||
    channels !== CHANNELS ||
    bits !== 16 ||
    sampleRate <= 0 ||
    dataOffset < 0 ||
    dataBytes < 2
    ? null
    : { sampleRate, dataOffset, dataBytes };
}

const boostSample = (v: number) => {
  const b = v * GAIN;
  return b > PEAK ? PEAK : b < -PEAK ? -PEAK : Math.round(b);
};

async function tryDecodeWavMonoPcm16To48k(buf: Buffer): Promise<Int16Array | null> {
  const wav = parseWavMonoPcm16(buf);
  if (!wav) return null;
  const count = wav.dataBytes / 2;
  if (wav.sampleRate === SAMPLE_RATE) {
    if (count < SAMPLES_PER_FRAME) return null;
    const out = new Int16Array(count);
    for (let i = 0; i < count; i++) out[i] = boostSample(buf.readInt16LE(wav.dataOffset + i * 2));
    return out;
  }
  const rtc = await loadRtcModule();
  // AudioFrame.protoInfo() indexes data.buffer from offset 0, so copy into a standalone Int16Array.
  const inSamples = new Int16Array(count);
  if (os.endianness() === "LE")
    buf.copy(Buffer.from(inSamples.buffer), 0, wav.dataOffset, wav.dataOffset + wav.dataBytes);
  else for (let i = 0; i < count; i++) inSamples[i] = buf.readInt16LE(wav.dataOffset + i * 2);

  const resampler = new rtc.AudioResampler(
    wav.sampleRate,
    SAMPLE_RATE,
    CHANNELS,
    rtc.AudioResamplerQuality.MEDIUM,
  );
  let frames: ReturnType<typeof resampler.push>;
  try {
    frames = [
      ...resampler.push(new rtc.AudioFrame(inSamples, wav.sampleRate, CHANNELS, count)),
      ...resampler.flush(),
    ];
  } finally {
    resampler.close();
  }
  const total = frames.reduce((acc, f) => acc + f.data.length, 0);
  if (total < SAMPLES_PER_FRAME) return null;
  const out = new Int16Array(total);
  let pos = 0;
  for (const f of frames)
    for (let i = 0, src = f.data; i < src.length; i++) out[pos++] = boostSample(src[i]!);
  return out;
}

export async function decodeAudioToPcm48k(
  audioInput: string | Buffer,
  audioMimeType: string,
): Promise<Int16Array | null> {
  if (!audioInput?.length) return null;
  const inputBuf = typeof audioInput === "string" ? Buffer.from(audioInput, "base64") : audioInput;
  if (inputBuf.length < 64) return null;
  const fmt = mimeToFfmpegInputFormat(audioMimeType);
  if (fmt === "wav" || inputBuf.toString("ascii", 0, 4) === "RIFF") {
    const fast = await tryDecodeWavMonoPcm16To48k(inputBuf);
    if (fast) return fast;
  }
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    ...(fmt ? ["-f", fmt] : []),
    "-i",
    "pipe:0",
    "-af",
    "volume=1.45,alimiter=limit=0.95",
    "-f",
    "s16le",
    "-ar",
    String(SAMPLE_RATE),
    "-ac",
    String(CHANNELS),
    "pipe:1",
  ];
  return new Promise<Int16Array | null>((resolve) => {
    const child = spawn("ffmpeg", args, { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";
    let totalBytes = 0;
    let settled = false;
    const finish = (res: Int16Array | null) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      finish(null);
    }, 15_000);
    timer.unref?.();
    child.stdout.on("data", (d: Buffer) => {
      totalBytes += d.length;
      if (totalBytes > MAX_FFMPEG_STDOUT_BYTES) {
        try {
          child.kill("SIGKILL");
        } catch {}
        console.warn("[plushkin:lk-audio] ffmpeg decode exceeded 16 MB stdout cap");
        return finish(null);
      }
      chunks.push(d);
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 512) stderr += d.toString();
    });
    child.stdin.on("error", () => {});
    child.on("error", (err) => {
      console.warn("[plushkin:lk-audio] ffmpeg decode spawn error:", err.message);
      finish(null);
    });
    child.on("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        console.warn(`[plushkin:lk-audio] ffmpeg decode exited ${code}: ${stderr.trim()}`);
        return finish(null);
      }
      const raw = Buffer.concat(chunks);
      const usable = raw.length - (raw.length % 2);
      if (usable < SAMPLES_PER_FRAME * 2) return finish(null);
      const aligned = raw.byteOffset % 2 === 0 ? raw : Uint8Array.from(raw.subarray(0, usable));
      finish(new Int16Array(aligned.buffer, aligned.byteOffset, usable / 2));
    });
    child.stdin.write(inputBuf);
    child.stdin.end();
  });
}

function toWsUrl(raw?: string | null): string | null {
  const s = (raw || "").trim().replace(/\/+$/, "");
  return s.startsWith("http://")
    ? `ws://${s.slice(7)}`
    : s.startsWith("https://")
      ? `wss://${s.slice(8)}`
      : s.startsWith("ws://") || s.startsWith("wss://")
        ? s
        : null;
}

export const resolveLivekitWsUrls = (publicUrl?: string | null): string[] =>
  Array.from(
    new Set(
      [
        toWsUrl(process.env.PLUSHKIN_LIVEKIT_URL),
        toWsUrl(process.env.LIVEKIT_HOST),
        toWsUrl(publicUrl),
      ].filter((u): u is string => Boolean(u)),
    ),
  );

async function closeResources(
  room: Room | null,
  track: LocalAudioTrack | null,
  source: AudioSource | null,
): Promise<void> {
  if (track?.sid && room?.isConnected)
    await room.localParticipant?.unpublishTrack(track.sid, true).catch(() => {});
  if (track) await track.close(true).catch(() => {});
  else if (source) await source.close().catch(() => {});
  await room?.disconnect().catch(() => {});
}

async function captureSilenceFrames(
  rtc: RtcModule,
  source: AudioSource,
  count: number,
  shouldAbort?: () => boolean,
): Promise<boolean> {
  const silenceFrame = new rtc.AudioFrame(
    SILENCE_SAMPLES,
    SAMPLE_RATE,
    CHANNELS,
    SAMPLES_PER_FRAME,
  );
  for (let i = 0; i < count; i++) {
    if (shouldAbort?.()) return false;
    await source.captureFrame(silenceFrame);
    if (shouldAbort?.()) return false;
  }
  return true;
}

export class LivekitVoicePublisher {
  private readonly urls: string[];
  private readonly token: string;
  private readonly roomName: string;
  private readonly identity: string;
  private readonly sessionId: string;
  private rtc: RtcModule | null = null;
  private room: Room | null = null;
  private source: AudioSource | null = null;
  private track: LocalAudioTrack | null = null;
  private connectInFlight: Promise<boolean> | null = null;
  private speakTail: Promise<void> = Promise.resolve();
  private speakGen = 0;
  private disposed = false;

  constructor(opts: {
    urls: string[];
    token: string;
    roomName: string;
    identity?: string;
    sessionId: string;
  }) {
    this.urls = opts.urls;
    this.token = opts.token;
    this.roomName = opts.roomName;
    this.identity = opts.identity || "agent:plushkin";
    this.sessionId = opts.sessionId;
  }

  public isConnected = () =>
    Boolean(!this.disposed && this.room?.isConnected && this.source && this.track);

  public async connect(timeoutMs = 5_000): Promise<boolean> {
    if (this.disposed) return false;
    if (this.isConnected()) return true;
    if (this.connectInFlight !== null) return this.connectInFlight;
    this.connectInFlight = (async () => {
      if (!this.token || !this.urls.length) return false;
      const rtc = await loadRtcModule();
      this.rtc = rtc;
      for (const url of this.urls) {
        if (this.disposed) return false;
        const room = new rtc.Room();
        let source: AudioSource | null = null;
        let track: LocalAudioTrack | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let timedOut = false;
        try {
          const cp = room.connect(url, this.token, { autoSubscribe: false, dynacast: false });
          try {
            await Promise.race([
              cp,
              new Promise<never>((_, rej) => {
                timer = setTimeout(() => {
                  timedOut = true;
                  rej(new Error(`LiveKit connect timeout (${timeoutMs}ms)`));
                }, timeoutMs);
                timer.unref?.();
              }),
            ]);
          } finally {
            if (timer) clearTimeout(timer);
            if (timedOut || this.disposed)
              void cp.then(() => room.disconnect().catch(() => {})).catch(() => {});
          }
          if (this.disposed || !room.localParticipant)
            throw new Error(this.disposed ? "Disposed" : "Missing localParticipant");
          source = new rtc.AudioSource(SAMPLE_RATE, CHANNELS, 200);
          track = rtc.LocalAudioTrack.createAudioTrack("plushkin-voice", source);
          await room.localParticipant.publishTrack(
            track,
            new rtc.TrackPublishOptions({ source: rtc.TrackSource.SOURCE_MICROPHONE, dtx: true }),
          );
          if (!(await captureSilenceFrames(rtc, source, 5, () => this.disposed))) {
            await closeResources(room, track, source);
            return false;
          }
          room.on(rtc.RoomEvent.Disconnected, () => {
            if (this.room === room) {
              const t = this.track;
              const s = this.source;
              this.room = this.track = this.source = null;
              this.speakGen += 1;
              void closeResources(null, t, s);
            }
          });
          if (this.disposed) {
            await closeResources(room, track, source);
            return false;
          }
          this.room = room;
          this.source = source;
          this.track = track;
          console.info(
            `[plushkin:lk-audio] Connected session=${this.sessionId.slice(0, 8)} room=${this.roomName} identity=${this.identity} url=${url}`,
          );
          return true;
        } catch (err) {
          console.warn(
            `[plushkin:lk-audio] Failed connecting to ${url} for room=${this.roomName}:`,
            err instanceof Error ? err.message : String(err),
          );
          await closeResources(room, track, source);
        }
      }
      return false;
    })().finally(() => {
      this.connectInFlight = null;
    });
    return this.connectInFlight;
  }

  public stopSpeaking(): void {
    this.speakGen += 1;
    try {
      this.source?.clearQueue();
    } catch {}
  }

  public speakStream(
    pcmIterable: Iterable<Int16Array> | AsyncIterable<Int16Array>,
    shouldAbort?: () => boolean,
  ): Promise<{ completed: boolean; durationMs: number }> {
    this.stopSpeaking();
    const myGen = this.speakGen;
    const run = async (): Promise<{ completed: boolean; durationMs: number }> => {
      const startedAt = Date.now();
      const source = this.source;
      const rtc = this.rtc;
      if (!source || !rtc || !this.isConnected())
        return { completed: false, durationMs: Date.now() - startedAt };
      const isAborted = () =>
        myGen !== this.speakGen || this.disposed || !this.isConnected() || Boolean(shouldAbort?.());
      const abortOut = () => {
        try {
          source.clearQueue();
        } catch {}
        return { completed: false, durationMs: Date.now() - startedAt };
      };
      const scratch = new Int16Array(SAMPLES_PER_FRAME);
      const frame = new rtc.AudioFrame(scratch, SAMPLE_RATE, CHANNELS, SAMPLES_PER_FRAME);
      let carry = 0;
      let leadSent = false;
      try {
        for await (const pcm16 of pcmIterable) {
          if (isAborted()) return abortOut();
          if (!pcm16.length) continue;
          if (!leadSent) {
            if (!(await captureSilenceFrames(rtc, source, 3, isAborted))) return abortOut();
            leadSent = true;
          }
          let off = 0;
          if (carry > 0) {
            const take = Math.min(SAMPLES_PER_FRAME - carry, pcm16.length);
            scratch.set(pcm16.subarray(0, take), carry);
            carry += take;
            off += take;
            if (carry === SAMPLES_PER_FRAME) {
              if (isAborted()) return abortOut();
              await source.captureFrame(frame);
              carry = 0;
            }
          }
          while (off + SAMPLES_PER_FRAME <= pcm16.length) {
            if (isAborted()) return abortOut();
            scratch.set(pcm16.subarray(off, off + SAMPLES_PER_FRAME));
            await source.captureFrame(frame);
            off += SAMPLES_PER_FRAME;
          }
          if (off < pcm16.length) {
            scratch.set(pcm16.subarray(off));
            carry = pcm16.length - off;
          }
        }
        if (!leadSent) return { completed: false, durationMs: Date.now() - startedAt };
        if (carry > 0) {
          if (isAborted()) return abortOut();
          scratch.fill(0, carry);
          await source.captureFrame(frame);
        }
        if (!(await captureSilenceFrames(rtc, source, 8, isAborted))) return abortOut();
        await source.waitForPlayout();
        return { completed: !isAborted(), durationMs: Date.now() - startedAt };
      } catch (err) {
        console.warn(
          `[plushkin:lk-audio] Playback error session=${this.sessionId.slice(0, 8)}:`,
          err instanceof Error ? err.message : String(err),
        );
        return abortOut();
      }
    };
    return new Promise((resolve) => {
      this.speakTail = this.speakTail.then(async () => resolve(await run()));
    });
  }

  public speakPcm = (pcm16: Int16Array, shouldAbort?: () => boolean) =>
    this.speakStream([pcm16], shouldAbort);

  public async disconnect(): Promise<void> {
    this.disposed = true;
    this.stopSpeaking();
    if (this.connectInFlight !== null)
      await Promise.race([
        this.connectInFlight.catch(() => {}),
        new Promise<void>((r) => setTimeout(r, 1_500).unref?.()),
      ]);
    const room = this.room;
    const track = this.track;
    const source = this.source;
    this.room = this.track = this.source = null;
    await closeResources(room, track, source);
  }
}
