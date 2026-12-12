import {
  type AgentSpeechEventDTO,
  type BargeInPlaybackState,
  computeTextSimilarity,
  sanitizeTextForSpeech,
} from "@lsm/shared/client";

export class AgentAudioPlayer {
  private muted = false;
  private sinkId = "";
  private playSeq = 0;
  private currentAudio: HTMLAudioElement | null = null;
  private currentBlobUrl: string | null = null;
  private watchdogTimer: number | null = null;
  private isPlaying = false;
  private playingViaLivekit = false;
  private currentPriority: "direct" | "heartbeat" | null = null;
  private startedAtMs = 0;
  private lastSpokenText = "";
  private lastEndedAt = 0;
  private onSpeakingChange?: (speaking: boolean, speechId: string | null) => void;

  constructor(onSpeakingChange?: (speaking: boolean, speechId: string | null) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }
  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }
  public setSinkId(deviceId?: string | null): void {
    this.sinkId = deviceId ?? "";
    const audio = this.currentAudio as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (audio && typeof audio.setSinkId === "function" && this.sinkId)
      void audio.setSinkId(this.sinkId).catch(() => {});
  }
  public getIsPlaying(): boolean {
    return this.isPlaying;
  }
  public getPlaybackState(): BargeInPlaybackState {
    return {
      isPlaying: this.isPlaying,
      priority: this.currentPriority,
      startedAtMs: this.startedAtMs,
    };
  }
  public finishLivekitPlayback(): void {
    if (this.playingViaLivekit) this.stop();
  }
  public isLikelyOwnEcho(transcript: string): boolean {
    if (!this.lastSpokenText || (!this.isPlaying && Date.now() - this.lastEndedAt > 2_500))
      return false;
    return computeTextSimilarity(this.lastSpokenText, transcript) >= 0.55;
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }
  private finishSpeakingState(): void {
    this.playingViaLivekit = false;
    this.currentPriority = null;
    this.startedAtMs = 0;
    if (this.isPlaying) {
      this.isPlaying = false;
      this.lastEndedAt = Date.now();
      this.onSpeakingChange?.(false, null);
    }
  }

  public stop(): void {
    this.playSeq++;
    this.clearWatchdog();
    this.playingViaLivekit = false;
    if (this.currentAudio) {
      const audio = this.currentAudio;
      this.currentAudio = null;
      try {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {
        /* ignore */
      }
    }
    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    this.finishSpeakingState();
  }

  public play(event: AgentSpeechEventDTO): void {
    const cleanText = sanitizeTextForSpeech(event.text) || event.text.trim();
    const priority = event.priority ?? "direct";
    if (event.deliveredViaLivekit) {
      this.stop();
      this.lastSpokenText = cleanText;
      if (!this.muted) {
        const seq = this.playSeq;
        this.playingViaLivekit = true;
        this.isPlaying = true;
        this.currentPriority = priority;
        this.startedAtMs = Date.now();
        this.onSpeakingChange?.(true, event.speechId);
        if (typeof window !== "undefined") {
          this.watchdogTimer = window.setTimeout(
            () => {
              if (seq === this.playSeq && this.isPlaying) this.finishSpeakingState();
            },
            Math.min(25_000, Math.max(1_800, cleanText.length * 65)),
          );
        }
      }
      return;
    }
    if (this.muted) return;
    this.stop();
    const seq = ++this.playSeq;
    this.lastSpokenText = cleanText;
    this.currentPriority = priority;
    this.startedAtMs = Date.now();

    if (event.audioBase64 && event.audioMimeType) {
      try {
        const bin = atob(event.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: event.audioMimeType }));
        this.currentBlobUrl = url;
        const audio = new Audio(url) as HTMLAudioElement & {
          setSinkId?: (id: string) => Promise<void>;
        };
        if (this.sinkId && typeof audio.setSinkId === "function")
          void audio.setSinkId(this.sinkId).catch(() => {});
        this.currentAudio = audio;
        this.isPlaying = true;
        this.onSpeakingChange?.(true, event.speechId);
        let fallbackTriggered = false;
        const cleanup = () => {
          this.clearWatchdog();
          audio.onended = null;
          audio.onerror = null;
          if (this.currentBlobUrl === url) {
            URL.revokeObjectURL(url);
            this.currentBlobUrl = null;
          }
          if (this.currentAudio === audio) this.currentAudio = null;
          if (seq === this.playSeq && this.isPlaying) this.finishSpeakingState();
        };
        const triggerFallback = () => {
          if (fallbackTriggered) return;
          fallbackTriggered = true;
          cleanup();
          if (!this.muted && seq === this.playSeq)
            this.speakWithBrowserSynthesis(cleanText, event.speechId, seq);
        };
        audio.onended = cleanup;
        audio.onerror = triggerFallback;
        if (typeof window !== "undefined")
          this.watchdogTimer = window.setTimeout(() => {
            if (seq === this.playSeq && this.isPlaying) cleanup();
          }, 30_000);
        void audio.play().catch(triggerFallback);
        return;
      } catch {
        /* fallback */
      }
    }
    this.speakWithBrowserSynthesis(cleanText, event.speechId, seq);
  }

  private speakWithBrowserSynthesis(text: string, speechId: string, seq: number): void {
    if (
      this.muted ||
      seq !== this.playSeq ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    )
      return;
    const clean = sanitizeTextForSpeech(text) || text.trim();
    if (!clean) return;
    const finishSpeaking = () => {
      this.clearWatchdog();
      if (seq === this.playSeq) this.finishSpeakingState();
    };
    try {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = "ru-RU";
      utter.rate = 1.04;
      const voices = window.speechSynthesis.getVoices();
      const ruVoice =
        voices.find(
          (v) =>
            v.lang.toLowerCase().startsWith("ru") &&
            /dmitri|svetlana|milena|yuri|irina|google|microsoft/i.test(v.name),
        ) ?? voices.find((v) => v.lang.toLowerCase().startsWith("ru"));
      if (ruVoice) utter.voice = ruVoice;
      utter.onstart = () => {
        if (seq === this.playSeq) {
          this.isPlaying = true;
          this.onSpeakingChange?.(true, speechId);
        }
      };
      utter.onend = finishSpeaking;
      utter.onerror = finishSpeaking;
      this.isPlaying = true;
      this.onSpeakingChange?.(true, speechId);
      this.watchdogTimer = window.setTimeout(
        () => {
          if (seq !== this.playSeq) return;
          if (!window.speechSynthesis.speaking) finishSpeaking();
          else this.watchdogTimer = window.setTimeout(finishSpeaking, 6_000);
        },
        Math.min(25_000, Math.max(6_000, clean.length * 140)),
      );
      window.speechSynthesis.speak(utter);
    } catch {
      finishSpeaking();
    }
  }
}
