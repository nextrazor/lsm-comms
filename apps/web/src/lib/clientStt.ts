import {
  type ClientSttMode,
  DEFAULT_WAKE_WORDS,
  detectWakeWord,
  type TranscriptSource,
} from "@lsm/shared/client";
import { encodePcm16WavBase64, getAudioContextCtor } from "./soundEffects";

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: { isFinal: boolean; 0: { transcript: string; confidence: number } };
  };
}
interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

type ClientSttActiveEngine = "server_vad" | "web_speech" | "off";
interface ServerSttAudioChunkPayload {
  audioBase64: string;
  mimeType: "audio/wav";
  language: string;
  startedAt: string;
  endedAt: string;
}
interface ServerSttChunkResponse {
  text?: string | null;
  engine?: string;
  model?: string;
  latencyMs?: number;
  ignored?: boolean;
}
export interface LocalSttCallbacks {
  onInterim: (text: string, wakeDetected: boolean) => void;
  onFinal: (u: {
    text: string;
    source: TranscriptSource;
    confidence: number | null;
    wakeWordDetected: boolean;
    wakeCommand: string | null;
    startedAt: string;
    endedAt: string;
  }) => void;
  onAudioChunk?: (chunk: ServerSttAudioChunkPayload) => Promise<ServerSttChunkResponse | undefined>;
  shouldSuppressCapture?: () => boolean;
  onStatusChange: (s: {
    state: "idle" | "loading_model" | "listening" | "error";
    engine: ClientSttActiveEngine;
    detail?: string;
    progress?: number;
  }) => void;
}

function getBrowserSpeechCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
export function isWebSpeechSupported(): boolean {
  return getBrowserSpeechCtor() !== null;
}
function isDesktopClient(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { lsmDesktop?: { isDesktop?: boolean } }).lsmDesktop?.isDesktop)
  );
}

function computeTextSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  const minLen = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
  return maxLen === 0 ? 1 : prefix / maxLen;
}

const STT_WORKLET_NAME = "lsm-stt-vad-processor";
const STT_WORKLET_SOURCE = `class LsmSttVadProcessor extends AudioWorkletProcessor{constructor(){super();this._b=new Float32Array(4096);this._p=0;}process(inputs){const ch=inputs[0]&&inputs[0][0];if(!ch)return true;let i=0;while(i<ch.length){const n=Math.min(4096-this._p,ch.length-i);this._b.set(ch.subarray(i,i+n),this._p);this._p+=n;i+=n;if(this._p>=4096){const out=this._b;this._b=new Float32Array(4096);this._p=0;this.port.postMessage(out.buffer,[out.buffer]);}}return true;}}registerProcessor("${STT_WORKLET_NAME}",LsmSttVadProcessor);`;

export class ClientLocalSttController {
  private mode: ClientSttMode = "off";
  private wakeWords: readonly string[] = DEFAULT_WAKE_WORDS;
  private serverSttAvailable = true;
  private callbacks: LocalSttCallbacks;
  private running = false;
  private runId = 0;
  private recognition: BrowserSpeechRecognition | null = null;
  private restartTimer: number | null = null;
  private interimCommitTimer: number | null = null;
  private utteranceStartedAt: string | null = null;
  private lastMicTrack: MediaStreamTrack | null = null;
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private ownsMediaStream = false;
  private workletNode: AudioWorkletNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private preRollChunks: Float32Array[] = [];
  private pcmChunks: Float32Array[] = [];
  private isSpeechActive = false;
  private lastVoiceMs = 0;
  private speechStartMs = 0;
  private inFlightChunks = 0;
  private consecutiveServerErrors = 0;
  private noiseFloorRms = 0.004;
  private chunkMinRms = Infinity;
  private vadStartedAt = 0;

  constructor(callbacks: LocalSttCallbacks) {
    this.callbacks = callbacks;
  }
  public setWakeWords(words: readonly string[]): void {
    this.wakeWords = words.length > 0 ? words : DEFAULT_WAKE_WORDS;
  }
  public setServerSttAvailable(available: boolean): void {
    this.serverSttAvailable = available;
  }

  public async start(
    mode: ClientSttMode,
    existingMicTrack?: MediaStreamTrack | null,
  ): Promise<void> {
    this.stop();
    const normalizedMode: ClientSttMode = mode === "whisper_local" ? "server_vad" : mode;
    this.mode = normalizedMode;
    this.lastMicTrack = existingMicTrack ?? null;
    if (normalizedMode === "off") {
      this.callbacks.onStatusChange({
        state: "idle",
        engine: "off",
        detail: "Распознавание речи выключено",
      });
      return;
    }
    const currentRunId = ++this.runId;
    this.running = true;
    if (normalizedMode === "server_vad") {
      await this.startServerVad(existingMicTrack, currentRunId);
      return;
    }
    if (normalizedMode === "web_speech") {
      if (!this.startWebSpeech(currentRunId)) {
        this.callbacks.onStatusChange({
          state: "error",
          engine: "off",
          detail: "Браузерный SpeechRecognition не поддерживается — выберите «Серверный STT (VAD)»",
        });
      }
      return;
    }
    if (this.serverSttAvailable && this.callbacks.onAudioChunk) {
      await this.startServerVad(existingMicTrack, currentRunId);
      return;
    }
    if (!isDesktopClient() && this.startWebSpeech(currentRunId)) return;
    this.callbacks.onStatusChange({
      state: "error",
      engine: "off",
      detail: "Серверный STT отключён в Админ-панели. Включите его или используйте текстовый ввод.",
    });
  }

  public stop(): void {
    this.running = false;
    this.runId++;
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.interimCommitTimer !== null) {
      window.clearTimeout(this.interimCommitTimer);
      this.interimCommitTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.onerror = null;
        this.recognition.onresult = null;
        this.recognition.stop();
      } catch {
        /* ignore */
      }
      this.recognition = null;
    }
    this.teardownAudioPipeline();
    this.callbacks.onInterim("", false);
    this.callbacks.onStatusChange({ state: "idle", engine: "off" });
  }

  private teardownAudioPipeline(): void {
    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        /* ignore */
      }
      this.workletNode = null;
    }
    if (this.processorNode) {
      try {
        this.processorNode.onaudioprocess = null;
        this.processorNode.disconnect();
      } catch {
        /* ignore */
      }
      this.processorNode = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.ownsMediaStream && this.mediaStream)
      for (const t of this.mediaStream.getTracks()) t.stop();
    this.mediaStream = null;
    this.ownsMediaStream = false;
    this.preRollChunks = [];
    this.pcmChunks = [];
    this.isSpeechActive = false;
    this.inFlightChunks = 0;
    this.consecutiveServerErrors = 0;
    this.noiseFloorRms = 0.004;
  }

  private startWebSpeech(runId: number): boolean {
    const Ctor = getBrowserSpeechCtor();
    if (!Ctor) return false;
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "ru-RU";
      let quickErrorCount = 0;
      let lastStartMs = Date.now();
      let lastInterimText = "";
      let lastCommittedText = "";
      let lastCommittedAt = 0;

      const clearInterimTimer = () => {
        if (this.interimCommitTimer !== null) {
          window.clearTimeout(this.interimCommitTimer);
          this.interimCommitTimer = null;
        }
      };
      const isDuplicateCommit = (text: string): boolean => {
        if (!lastCommittedText || Date.now() - lastCommittedAt > 3_500) return false;
        const normNew = text.trim().toLowerCase().replace(/ё/g, "е");
        const normPrev = lastCommittedText.trim().toLowerCase().replace(/ё/g, "е");
        if (normNew === normPrev || normPrev.startsWith(normNew)) return true;
        if (normNew.startsWith(normPrev) && normNew.length - normPrev.length <= 3) return true;
        return (
          computeTextSimilarity(normPrev, normNew) >= 0.9 &&
          Math.abs(normNew.length - normPrev.length) <= 8
        );
      };
      const commitTranscript = (rawText: string, confidence: number | null) => {
        const text = rawText.trim();
        if (text.length < 2) return;
        clearInterimTimer();
        lastInterimText = "";
        this.callbacks.onInterim("", false);
        if (isDuplicateCommit(text)) {
          this.utteranceStartedAt = null;
          return;
        }
        const wake = detectWakeWord(text, this.wakeWords);
        const endedAt = new Date().toISOString();
        const startedAt = this.utteranceStartedAt ?? endedAt;
        this.utteranceStartedAt = null;
        lastCommittedText = text;
        lastCommittedAt = Date.now();
        this.callbacks.onFinal({
          text,
          source: "client_webspeech",
          confidence,
          wakeWordDetected: wake.matched,
          wakeCommand: wake.matched ? wake.command : null,
          startedAt,
          endedAt,
        });
      };
      const detachRecognition = () => {
        clearInterimTimer();
        try {
          rec.onend = null;
          rec.onerror = null;
          rec.onresult = null;
          rec.stop();
        } catch {
          /* ignore */
        }
        if (this.recognition === rec) this.recognition = null;
      };

      rec.onresult = (event) => {
        if (!this.running || runId !== this.runId) return;
        quickErrorCount = 0;
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = res?.[0]?.transcript?.trim() ?? "";
          if (!res || !transcript) continue;
          if (!this.utteranceStartedAt) this.utteranceStartedAt = new Date().toISOString();
          if (res.isFinal)
            commitTranscript(
              transcript,
              typeof res[0].confidence === "number" ? res[0].confidence : null,
            );
          else interim += (interim ? " " : "") + transcript;
        }
        if (interim) {
          lastInterimText = interim;
          const wake = detectWakeWord(interim, this.wakeWords);
          this.callbacks.onInterim(interim, wake.matched);
          clearInterimTimer();
          if (wake.matched) {
            this.interimCommitTimer = window.setTimeout(() => {
              this.interimCommitTimer = null;
              if (this.running && runId === this.runId && lastInterimText.trim().length >= 2)
                commitTranscript(lastInterimText, null);
            }, 950);
          }
        }
      };

      rec.onerror = (ev) => {
        if (!this.running || runId !== this.runId) return;
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          detachRecognition();
          this.running = false;
          this.callbacks.onStatusChange({
            state: "error",
            engine: "web_speech",
            detail: "Нет доступа к микрофону для распознавания речи",
          });
          return;
        }
        if (ev.error === "network" || ev.error === "audio-capture") {
          detachRecognition();
          if (this.mode === "auto" && this.serverSttAvailable && this.callbacks.onAudioChunk)
            void this.startServerVad(this.lastMicTrack, runId);
          else {
            this.running = false;
            this.callbacks.onStatusChange({
              state: "error",
              engine: "web_speech",
              detail:
                ev.error === "network"
                  ? "Браузерный STT недоступен (network). Выберите «Серверный STT (VAD)»."
                  : "Не удалось захватить микрофон для браузерного STT.",
            });
          }
          return;
        }
        if (Date.now() - lastStartMs < 1500) quickErrorCount++;
      };

      rec.onend = () => {
        if (!this.running || runId !== this.runId) return;
        if (lastInterimText.trim().length >= 2) commitTranscript(lastInterimText, null);
        if (quickErrorCount >= 4) {
          detachRecognition();
          if (this.mode === "auto" && this.serverSttAvailable && this.callbacks.onAudioChunk)
            void this.startServerVad(this.lastMicTrack, runId);
          else {
            this.running = false;
            this.callbacks.onStatusChange({
              state: "error",
              engine: "web_speech",
              detail: "Браузерный STT прерывается. Выберите «Серверный STT (VAD)».",
            });
          }
          return;
        }
        this.restartTimer = window.setTimeout(() => {
          this.restartTimer = null;
          if (!this.running || runId !== this.runId) return;
          lastStartMs = Date.now();
          try {
            rec.start();
          } catch {
            if (++quickErrorCount >= 4) {
              detachRecognition();
              this.running = false;
              this.callbacks.onStatusChange({
                state: "error",
                engine: "web_speech",
                detail: "Не удалось перезапустить браузерный STT.",
              });
            }
          }
        }, 300);
      };

      this.recognition = rec;
      rec.start();
      this.callbacks.onStatusChange({
        state: "listening",
        engine: "web_speech",
        detail: "Браузерный STT (ru-RU) активен",
      });
      return true;
    } catch {
      return false;
    }
  }

  private async startServerVad(
    existingMicTrack: MediaStreamTrack | null | undefined,
    runId: number,
  ): Promise<void> {
    if (!this.callbacks.onAudioChunk) {
      this.callbacks.onStatusChange({
        state: "error",
        engine: "server_vad",
        detail: "Обработчик отправки аудио на сервер не подключён",
      });
      return;
    }
    try {
      const ownsStream = !(existingMicTrack && existingMicTrack.readyState === "live");
      const capturedStream = ownsStream
        ? await navigator.mediaDevices.getUserMedia({ audio: true })
        : new MediaStream([existingMicTrack]);
      if (!this.running || runId !== this.runId) {
        if (ownsStream) for (const t of capturedStream.getTracks()) t.stop();
        return;
      }
      this.mediaStream = capturedStream;
      this.ownsMediaStream = ownsStream;
      const AudioCtx = getAudioContextCtor();
      if (!AudioCtx) throw new Error("AudioContext unavailable");
      const audioCtx = new AudioCtx();
      this.audioCtx = audioCtx;
      if (audioCtx.state === "suspended") await audioCtx.resume().catch(() => {});

      const source = audioCtx.createMediaStreamSource(this.mediaStream);
      const TARGET_SAMPLE_RATE = 16_000;
      const srcRate = audioCtx.sampleRate || 48_000;
      const downsampleTo16k = (input: Float32Array): Float32Array => {
        if (srcRate === TARGET_SAMPLE_RATE) return new Float32Array(input);
        const ratio = srcRate / TARGET_SAMPLE_RATE;
        const outLen = Math.max(1, Math.floor(input.length / ratio));
        const out = new Float32Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const srcIdx = i * ratio;
          const idx0 = Math.floor(srcIdx);
          const idx1 = Math.min(input.length - 1, idx0 + 1);
          const frac = srcIdx - idx0;
          out[i] = input[idx0]! * (1 - frac) + input[idx1]! * frac;
        }
        return out;
      };

      const SILENCE_HANGOVER_MS = 500;
      const MAX_CHUNK_MS = 7_000;
      const MIN_SPEECH_SEC = 0.32;
      const MIN_RMS_THRESHOLD = 0.011;
      const PRE_ROLL_MAX_CHUNKS = 3;
      this.vadStartedAt = Date.now();
      this.chunkMinRms = Infinity;

      const flushChunk = (endedAtMs: number) => {
        const chunks = this.pcmChunks;
        const speechStart = this.speechStartMs;
        this.pcmChunks = [];
        this.isSpeechActive = false;
        this.chunkMinRms = Infinity;
        const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
        if (
          chunks.length === 0 ||
          totalLen < TARGET_SAMPLE_RATE * MIN_SPEECH_SEC ||
          this.inFlightChunks >= 2 ||
          this.callbacks.shouldSuppressCapture?.()
        ) {
          this.callbacks.onInterim("", false);
          return;
        }
        const merged = new Float32Array(totalLen);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        this.inFlightChunks++;
        this.callbacks.onInterim("Распознавание на сервере...", false);
        void this.callbacks
          .onAudioChunk?.({
            audioBase64: encodePcm16WavBase64(merged, TARGET_SAMPLE_RATE),
            mimeType: "audio/wav",
            language: "ru",
            startedAt: new Date(speechStart).toISOString(),
            endedAt: new Date(endedAtMs).toISOString(),
          })
          .then((res) => {
            if (!this.running || runId !== this.runId) return;
            this.consecutiveServerErrors = 0;
            this.callbacks.onInterim("", false);
            if (res?.engine)
              this.callbacks.onStatusChange({
                state: "listening",
                engine: "server_vad",
                detail: `Серверный STT (${res.engine}${typeof res.latencyMs === "number" ? ` · ${res.latencyMs} мс` : ""})`,
              });
          })
          .catch((err) => {
            if (!this.running || runId !== this.runId) return;
            this.consecutiveServerErrors++;
            this.callbacks.onInterim("", false);
            const msg = err instanceof Error ? err.message : "Ошибка серверного STT";
            if (this.consecutiveServerErrors >= 3) {
              if (this.mode === "auto" && !isDesktopClient() && isWebSpeechSupported()) {
                this.teardownAudioPipeline();
                if (this.startWebSpeech(runId)) return;
              }
              this.callbacks.onStatusChange({
                state: "error",
                engine: "server_vad",
                detail: `Серверный STT недоступен: ${msg}`,
              });
            }
          })
          .finally(() => {
            this.inFlightChunks = Math.max(0, this.inFlightChunks - 1);
          });
      };

      const processAudioFrame = (input: Float32Array) => {
        if (!this.running || runId !== this.runId || input.length === 0) return;
        if (this.callbacks.shouldSuppressCapture?.()) {
          if (this.isSpeechActive) {
            this.pcmChunks = [];
            this.isSpeechActive = false;
            this.callbacks.onInterim("", false);
          }
          return;
        }
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i]! * input[i]!;
        const rms = Math.sqrt(sumSq / input.length);
        const now = Date.now();
        const frame16k = downsampleTo16k(input);
        const dynamicThreshold = Math.max(MIN_RMS_THRESHOLD, this.noiseFloorRms * 2.35);
        if (rms >= dynamicThreshold) {
          if (!this.isSpeechActive) {
            this.isSpeechActive = true;
            this.speechStartMs = now;
            this.chunkMinRms = rms;
            if (this.preRollChunks.length > 0) {
              this.pcmChunks.push(...this.preRollChunks);
              this.preRollChunks = [];
            }
            this.callbacks.onInterim("Слушаю фразу (VAD)...", false);
          } else this.chunkMinRms = Math.min(this.chunkMinRms, rms);
          this.lastVoiceMs = now;
        } else if (!this.isSpeechActive) {
          const alpha = now - this.vadStartedAt < 1200 ? 0.18 : 0.04;
          this.noiseFloorRms = this.noiseFloorRms * (1 - alpha) + Math.min(rms, 0.045) * alpha;
          this.preRollChunks.push(frame16k);
          if (this.preRollChunks.length > PRE_ROLL_MAX_CHUNKS) this.preRollChunks.shift();
        } else this.chunkMinRms = Math.min(this.chunkMinRms, rms);

        if (this.isSpeechActive) {
          this.pcmChunks.push(frame16k);
          const silentTooLong = now - this.lastVoiceMs >= SILENCE_HANGOVER_MS;
          const chunkTooLong = now - this.speechStartMs >= MAX_CHUNK_MS;
          if (silentTooLong || chunkTooLong) {
            if (
              chunkTooLong &&
              Number.isFinite(this.chunkMinRms) &&
              this.chunkMinRms >= dynamicThreshold * 0.85
            ) {
              this.noiseFloorRms = Math.min(
                0.045,
                Math.max(this.noiseFloorRms, this.chunkMinRms * 1.12),
              );
            }
            flushChunk(now);
          }
        }
      };

      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      let processingNode: AudioNode | null = null;
      if (
        typeof AudioWorkletNode !== "undefined" &&
        audioCtx.audioWorklet &&
        typeof URL.createObjectURL === "function"
      ) {
        const workletUrl = URL.createObjectURL(
          new Blob([STT_WORKLET_SOURCE], { type: "application/javascript" }),
        );
        try {
          await audioCtx.audioWorklet.addModule(workletUrl);
          if (!this.running || runId !== this.runId) return;
          const worklet = new AudioWorkletNode(audioCtx, STT_WORKLET_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 1,
          });
          worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) =>
            processAudioFrame(new Float32Array(ev.data));
          this.workletNode = worklet;
          processingNode = worklet;
        } catch {
          processingNode = null;
        } finally {
          URL.revokeObjectURL(workletUrl);
        }
      }

      if (!processingNode) {
        if (!this.running || runId !== this.runId) return;
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        this.processorNode = processor;
        processor.onaudioprocess = (ev) => processAudioFrame(ev.inputBuffer.getChannelData(0));
        processingNode = processor;
      }

      source.connect(processingNode);
      processingNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
      this.callbacks.onStatusChange({
        state: "listening",
        engine: "server_vad",
        detail: "Серверный STT активен (VAD · 0% в тишине)",
      });
    } catch (err) {
      this.teardownAudioPipeline();
      if (!this.running || runId !== this.runId) return;
      const msg = err instanceof Error ? err.message : "Не удалось запустить захват микрофона";
      if (this.mode === "auto" && !isDesktopClient() && this.startWebSpeech(runId)) return;
      this.callbacks.onStatusChange({
        state: "error",
        engine: "server_vad",
        detail: `${msg}. Попробуйте «Браузерный STT» или текстовый ввод.`,
      });
    }
  }
}
