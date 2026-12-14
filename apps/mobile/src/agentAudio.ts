import {
  type BargeInPlaybackState,
  FloorBargeInTracker,
  type FloorSpeakerSample,
  sanitizeTextForSpeech,
} from "@lsm/shared/client";
import { type AudioPlayer, createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import * as Speech from "expo-speech";
import type { AgentSpeechEventDTO } from "./types";

export {
  FloorBargeInTracker as MobileFloorBargeInTracker,
  type FloorSpeakerSample as MobileFloorSpeakerSample,
};

const extForMime = (m: string) =>
  m.toLowerCase().includes("mpeg") || m.toLowerCase().includes("mp3")
    ? "mp3"
    : m.toLowerCase().includes("ogg")
      ? "ogg"
      : "wav";
const safeIgnore = (fn: () => void): void => {
  try {
    fn();
  } catch {
    /* ignore */
  }
};

/** Native mobile audio player for Plushkin's spoken replies via expo-audio with expo-speech fallback. */
export class MobileAgentAudioPlayer {
  private muted = false;
  private playSeq = 0;
  private currentPlayer: AudioPlayer | null = null;
  private currentSub: { remove(): void } | null = null;
  private currentFile: File | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private isPlaying = false;
  private livekitPlaying = false;
  private currentPriority: "direct" | "heartbeat" | null = null;
  private startedAtMs = 0;

  constructor(private onSpeakingChange?: (speaking: boolean, speechId: string | null) => void) {}

  public getIsPlaying = (): boolean => this.isPlaying;
  public getPlaybackState = (): BargeInPlaybackState => ({
    isPlaying: this.isPlaying,
    priority: this.currentPriority,
    startedAtMs: this.startedAtMs,
  });

  private clearTimer(): void {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private setSpeaking(speaking: boolean, speechId: string | null): void {
    if (!speaking) {
      this.currentPriority = null;
      this.startedAtMs = 0;
    }
    if (this.isPlaying === speaking && (!speaking || speechId === null)) return;
    this.isPlaying = speaking;
    this.onSpeakingChange?.(speaking, speechId);
  }

  public stopSpeakingTimer(): void {
    this.clearTimer();
    if (!this.livekitPlaying) return;
    this.livekitPlaying = false;
    this.setSpeaking(false, null);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  public stop(): void {
    this.playSeq++;
    this.clearTimer();
    this.livekitPlaying = false;
    this.cleanupNativePlayer();
    safeIgnore(() => {
      void Speech.stop().catch(() => {});
    });
    this.setSpeaking(false, null);
  }

  private cleanupNativePlayer(): void {
    const { currentSub: sub, currentPlayer: player, currentFile: file } = this;
    this.currentSub = null;
    this.currentPlayer = null;
    this.currentFile = null;
    safeIgnore(() => sub?.remove());
    safeIgnore(() => player?.pause());
    safeIgnore(() => player?.remove());
    safeIgnore(() => {
      if (file?.exists) file.delete();
    });
  }

  public play(event: AgentSpeechEventDTO): void {
    const cleanText = sanitizeTextForSpeech(event.text, 420) || event.text.trim();
    const priority = event.priority ?? "direct";
    if (event.deliveredViaLivekit) {
      this.stop();
      if (this.muted) return;
      const seq = this.playSeq;
      this.livekitPlaying = true;
      this.currentPriority = priority;
      this.startedAtMs = Date.now();
      this.setSpeaking(true, event.speechId);
      const ms = Math.min(25_000, Math.max(1_800, cleanText.length * 65));
      this.watchdogTimer = setTimeout(() => {
        this.watchdogTimer = null;
        if (seq === this.playSeq && this.livekitPlaying) {
          this.livekitPlaying = false;
          this.setSpeaking(false, null);
        }
      }, ms);
      return;
    }
    if (this.muted) return;
    this.stop();
    const seq = ++this.playSeq;
    this.currentPriority = priority;
    this.startedAtMs = Date.now();
    if (
      event.audioBase64 &&
      event.audioMimeType &&
      this.playBase64Audio(event.audioBase64, event.audioMimeType, seq, cleanText, event.speechId)
    )
      return;
    if (cleanText) this.speakViaNativeTts(cleanText, seq, event.speechId);
  }

  /** Play server-synthesized TTS audio (e.g., DM read-aloud or voice test) with Speech fallback. */
  public playSynthesizedAudio(
    audioBase64: string,
    mimeType: string,
    fallbackText = "",
    speechId = `tts-${Date.now()}`,
  ): void {
    if (this.muted) return;
    this.stop();
    const seq = ++this.playSeq;
    this.currentPriority = "direct";
    this.startedAtMs = Date.now();
    const clean = sanitizeTextForSpeech(fallbackText, 2200) || fallbackText.trim();
    if (
      audioBase64 &&
      mimeType &&
      this.playBase64Audio(audioBase64, mimeType, seq, clean, speechId)
    )
      return;
    if (clean) this.speakViaNativeTts(clean, seq, speechId);
  }

  /** Speak text directly via native Speech engine (fallback when server TTS unavailable). */
  public playTextSpeech(text: string, maxChars = 2200, speechId = `speech-${Date.now()}`): void {
    if (this.muted) return;
    const clean = sanitizeTextForSpeech(text, maxChars) || text.trim().slice(0, maxChars);
    if (!clean) return;
    this.stop();
    this.currentPriority = "direct";
    this.startedAtMs = Date.now();
    this.speakViaNativeTts(clean, ++this.playSeq, speechId);
  }

  private playBase64Audio(
    base64: string,
    mimeType: string,
    seq: number,
    fallbackText: string,
    speechId: string,
  ): boolean {
    try {
      const file = new File(
        Paths.cache,
        `plushkin-tts-${Date.now()}-${seq}.${extForMime(mimeType)}`,
      );
      file.create({ overwrite: true });
      file.write(base64, { encoding: "base64" });
      if (seq !== this.playSeq) {
        safeIgnore(() => {
          if (file.exists) file.delete();
        });
        return true;
      }
      const player = createAudioPlayer(file.uri);
      this.currentFile = file;
      this.currentPlayer = player;
      this.setSpeaking(true, speechId);
      const maxWaitMs = Math.max(30_000, Math.min(180_000, (fallbackText.length || 300) * 100));
      this.watchdogTimer = setTimeout(() => {
        this.watchdogTimer = null;
        if (seq === this.playSeq) {
          this.cleanupNativePlayer();
          this.setSpeaking(false, null);
        }
      }, maxWaitMs);
      this.currentSub = player.addListener("playbackStatusUpdate", (status) => {
        if (seq === this.playSeq && status.didJustFinish) {
          this.clearTimer();
          this.cleanupNativePlayer();
          this.setSpeaking(false, null);
        }
      });
      player.play();
      return true;
    } catch {
      this.clearTimer();
      this.cleanupNativePlayer();
      this.setSpeaking(false, null);
      if (seq === this.playSeq && fallbackText) this.speakViaNativeTts(fallbackText, seq, speechId);
      return false;
    }
  }

  private speakViaNativeTts(text: string, seq: number, speechId: string): void {
    if (seq !== this.playSeq) return;
    const finish = () => {
      if (seq !== this.playSeq) return;
      this.clearTimer();
      this.setSpeaking(false, null);
    };
    try {
      this.setSpeaking(true, speechId);
      const ms = Math.min(120_000, Math.max(6_000, text.length * 140));
      this.watchdogTimer = setTimeout(() => {
        this.watchdogTimer = null;
        finish();
      }, ms);
      Speech.speak(text, {
        language: "ru-RU",
        rate: 1.0,
        onDone: finish,
        onStopped: finish,
        onError: finish,
      });
    } catch {
      finish();
    }
  }
}
