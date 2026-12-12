import { spawn } from "node:child_process";
import { AudioFrame, AudioSource, LocalAudioTrack, Room, RoomEvent, TrackPublishOptions, TrackSource } from "@livekit/rtc-node";

const SAMPLE_RATE = 48_000;
const CHANNELS = 1;
const SAMPLES_PER_FRAME = 960; // 20 ms at 48 kHz

function mimeToFfmpegInputFormat(mimeType: string): string | null {
  const lower = (mimeType || "").toLowerCase();
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("wav")) return "wav";
  if (lower.includes("ogg") || lower.includes("opus")) return "ogg";
  return null;
}

function tryDecodeWav48kMonoPcm16(buf: Buffer): Int16Array | null {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
  let audioFormat = 0, channels = 0, sampleRate = 0, bits = 0, dataOffset = -1, dataLen = 0;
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
  if (audioFormat !== 1 || channels !== CHANNELS || sampleRate !== SAMPLE_RATE || bits !== 16 || dataOffset < 0) return null;
  const usable = dataLen - (dataLen % 2);
  if (usable < SAMPLES_PER_FRAME * 2) return null;
  const out = new Int16Array(usable / 2);
  const peak = 31128;
  for (let i = 0; i < out.length; i++) {
    const boosted = buf.readInt16LE(dataOffset + i * 2) * 1.45;
    out[i] = boosted > peak ? peak : boosted < -peak ? -peak : Math.round(boosted);
  }
  return out;
}

export async function decodeAudioToPcm48k(audioBase64: string, audioMimeType: string): Promise<Int16Array | null> {
  if (!audioBase64) return null;
  const inputBuf = Buffer.from(audioBase64, "base64");
  if (inputBuf.length < 64) return null;
  const fmt = mimeToFfmpegInputFormat(audioMimeType);
  if (fmt === "wav" || inputBuf.toString("ascii", 0, 4) === "RIFF") {
    const fast = tryDecodeWav48kMonoPcm16(inputBuf);
    if (fast) return fast;
  }
  const args = ["-hide_banner", "-loglevel", "error", ...(fmt ? ["-f", fmt] : []), "-i", "pipe:0", "-af", "volume=1.45,alimiter=limit=0.95", "-f", "s16le", "-ar", String(SAMPLE_RATE), "-ac", String(CHANNELS), "pipe:1"];
  return new Promise<Int16Array | null>((resolve) => {
    const child = spawn("ffmpeg", args, { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "", settled = false;
    const finish = (res: Int16Array | null) => { if (!settled) { settled = true; clearTimeout(timer); resolve(res); } };
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} finish(null); }, 15_000);
    timer.unref?.();
    child.stdout.on("data", (d: Buffer) => chunks.push(d));
    child.stderr.on("data", (d: Buffer) => { if (stderr.length < 512) stderr += d.toString(); });
    child.stdin.on("error", () => {});
    child.on("error", (err) => { console.warn("[plushkin:lk-audio] ffmpeg decode spawn error:", err.message); finish(null); });
    child.on("close", (code) => {
      if (code !== 0) { console.warn(`[plushkin:lk-audio] ffmpeg decode exited ${code}: ${stderr.trim()}`); return finish(null); }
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
  if (s.startsWith("http://")) return `ws://${s.slice(7)}`;
  if (s.startsWith("https://")) return `wss://${s.slice(8)}`;
  return s.startsWith("ws://") || s.startsWith("wss://") ? s : null;
}

export function resolveLivekitWsUrls(publicUrl?: string | null): string[] {
  return Array.from(new Set([toWsUrl(process.env.PLUSHKIN_LIVEKIT_URL), toWsUrl(process.env.LIVEKIT_HOST), toWsUrl(publicUrl)].filter((u): u is string => Boolean(u))));
}

async function closeResources(room: Room | null, track: LocalAudioTrack | null, source: AudioSource | null): Promise<void> {
  if (track?.sid && room?.isConnected) await room.localParticipant?.unpublishTrack(track.sid, true).catch(() => {});
  if (track) await track.close(true).catch(() => {});
  else if (source) await source.close().catch(() => {});
  await room?.disconnect().catch(() => {});
}

async function captureSilenceFrames(source: AudioSource, count: number, shouldAbort?: () => boolean): Promise<boolean> {
  for (let i = 0; i < count; i++) {
    if (shouldAbort?.()) return false;
    await source.captureFrame(new AudioFrame(new Int16Array(SAMPLES_PER_FRAME), SAMPLE_RATE, CHANNELS, SAMPLES_PER_FRAME));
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
  private room: Room | null = null;
  private source: AudioSource | null = null;
  private track: LocalAudioTrack | null = null;
  private connectInFlight: Promise<boolean> | null = null;
  private speakTail: Promise<void> = Promise.resolve();
  private speakGen = 0;
  private disposed = false;

  constructor(opts: { urls: string[]; token: string; roomName: string; identity?: string; sessionId: string }) {
    this.urls = opts.urls;
    this.token = opts.token;
    this.roomName = opts.roomName;
    this.identity = opts.identity || "agent:plushkin";
    this.sessionId = opts.sessionId;
  }

  public isConnected = () => Boolean(!this.disposed && this.room?.isConnected && this.source && this.track);

  public async connect(timeoutMs = 5_000): Promise<boolean> {
    if (this.disposed) return false;
    if (this.isConnected()) return true;
    if (this.connectInFlight) return this.connectInFlight;
    this.connectInFlight = (async () => {
      if (!this.token || !this.urls.length) return false;
      for (const url of this.urls) {
        if (this.disposed) return false;
        const room = new Room();
        let source: AudioSource | null = null, track: LocalAudioTrack | null = null, timer: ReturnType<typeof setTimeout> | null = null, timedOut = false;
        try {
          const cp = room.connect(url, this.token, { autoSubscribe: false, dynacast: false });
          try {
            await Promise.race([cp, new Promise<never>((_, rej) => { timer = setTimeout(() => { timedOut = true; rej(new Error(`LiveKit connect timeout (${timeoutMs}ms)`)); }, timeoutMs); timer.unref?.(); })]);
          } finally {
            if (timer) clearTimeout(timer);
            if (timedOut || this.disposed) void cp.then(() => room.disconnect().catch(() => {})).catch(() => {});
          }
          if (this.disposed || !room.localParticipant) throw new Error(this.disposed ? "Disposed" : "Missing localParticipant");
          source = new AudioSource(SAMPLE_RATE, CHANNELS);
          track = LocalAudioTrack.createAudioTrack("plushkin-voice", source);
          await room.localParticipant.publishTrack(track, new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE, dtx: true }));
          if (!(await captureSilenceFrames(source, 5, () => this.disposed))) { await closeResources(room, track, source); return false; }
          room.on(RoomEvent.Disconnected, () => {
            if (this.room === room) {
              const t = this.track, s = this.source;
              this.room = this.track = this.source = null;
              this.speakGen += 1;
              void closeResources(null, t, s);
            }
          });
          if (this.disposed) { await closeResources(room, track, source); return false; }
          this.room = room; this.source = source; this.track = track;
          console.info(`[plushkin:lk-audio] Connected session=${this.sessionId.slice(0, 8)} room=${this.roomName} identity=${this.identity} url=${url}`);
          return true;
        } catch (err) {
          console.warn(`[plushkin:lk-audio] Failed connecting to ${url} for room=${this.roomName}:`, err instanceof Error ? err.message : String(err));
          await closeResources(room, track, source);
        }
      }
      return false;
    })().finally(() => { this.connectInFlight = null; });
    return this.connectInFlight;
  }

  public stopSpeaking(): void {
    this.speakGen += 1;
    try { this.source?.clearQueue(); } catch {}
  }

  public speakPcm(pcm16: Int16Array, shouldAbort?: () => boolean): Promise<{ completed: boolean; durationMs: number }> {
    this.stopSpeaking();
    const myGen = this.speakGen;
    const run = async (): Promise<{ completed: boolean; durationMs: number }> => {
      const startedAt = Date.now();
      const source = this.source;
      if (!source || !this.isConnected()) return { completed: false, durationMs: Date.now() - startedAt };
      const isAborted = () => myGen !== this.speakGen || this.disposed || !this.isConnected() || Boolean(shouldAbort?.());
      const abortOut = () => { try { source.clearQueue(); } catch {} return { completed: false, durationMs: Date.now() - startedAt }; };
      try {
        if (!(await captureSilenceFrames(source, 3, isAborted))) return abortOut();
        for (let off = 0; off < pcm16.length; off += SAMPLES_PER_FRAME) {
          if (isAborted()) return abortOut();
          const end = Math.min(off + SAMPLES_PER_FRAME, pcm16.length);
          const frame = end - off === SAMPLES_PER_FRAME ? pcm16.slice(off, end) : (() => { const f = new Int16Array(SAMPLES_PER_FRAME); f.set(pcm16.subarray(off, end)); return f; })();
          await source.captureFrame(new AudioFrame(frame, SAMPLE_RATE, CHANNELS, SAMPLES_PER_FRAME));
        }
        if (!(await captureSilenceFrames(source, 8, isAborted))) return abortOut();
        await source.waitForPlayout();
        return { completed: !isAborted(), durationMs: Date.now() - startedAt };
      } catch (err) {
        console.warn(`[plushkin:lk-audio] Playback error session=${this.sessionId.slice(0, 8)}:`, err instanceof Error ? err.message : String(err));
        return abortOut();
      }
    };
    return new Promise((resolve) => {
      this.speakTail = this.speakTail.then(async () => resolve(await run()));
    });
  }

  public async disconnect(): Promise<void> {
    this.disposed = true;
    this.stopSpeaking();
    if (this.connectInFlight) await Promise.race([this.connectInFlight.catch(() => {}), new Promise<void>((r) => setTimeout(r, 1_500).unref?.())]);
    const room = this.room, track = this.track, source = this.source;
    this.room = this.track = this.source = null;
    await closeResources(room, track, source);
  }
}