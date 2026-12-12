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

const sanitizeTextForSpeechMobile = (text: string) => sanitizeTextForSpeech(text, 420);

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  return lower.includes("mpeg") || lower.includes("mp3")
    ? "mp3"
    : lower.includes("ogg")
      ? "ogg"
      : "wav";
}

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
  private onSpeakingChange?: (speaking: boolean, speechId: string | null) => void;

  constructor(onSpeakingChange?: (speaking: boolean, speechId: string | null) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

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
    if (this.livekitPlaying) {
      this.livekitPlaying = false;
      this.setSpeaking(false, null);
    }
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
    try {
      void Speech.stop().catch(() => {});
    } catch {
      /* ignore */
    }
    this.setSpeaking(false, null);
  }

  private cleanupNativePlayer(): void {
    try {
      this.currentSub?.remove();
    } catch {
      /* ignore */
    }
    this.currentSub = null;
    try {
      this.currentPlayer?.pause();
      this.currentPlayer?.remove();
    } catch {
      /* ignore */
    }
    this.currentPlayer = null;
    const f = this.currentFile;
    this.currentFile = null;
    try {
      if (f?.exists) f.delete();
    } catch {
      /* ignore */
    }
  }

  public play(event: AgentSpeechEventDTO): void {
    const cleanText = sanitizeTextForSpeechMobile(event.text) || event.text.trim();
    const priority = event.priority ?? "direct";
    if (event.deliveredViaLivekit) {
      this.stop();
      if (!this.muted) {
        const seq = this.playSeq;
        this.livekitPlaying = true;
        this.currentPriority = priority;
        this.startedAtMs = Date.now();
        this.setSpeaking(true, event.speechId);
        this.watchdogTimer = setTimeout(
          () => {
            this.watchdogTimer = null;
            if (seq === this.playSeq && this.livekitPlaying) {
              this.livekitPlaying = false;
              this.setSpeaking(false, null);
            }
          },
          Math.min(25_000, Math.max(1_800, cleanText.length * 65)),
        );
      }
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
        `plushkin-tts-${Date.now()}-${seq}.${extensionForMime(mimeType)}`,
      );
      file.create({ overwrite: true });
      file.write(base64, { encoding: "base64" });
      if (seq !== this.playSeq) {
        try {
          file.delete();
        } catch {
          /* ignore */
        }
        return true;
      }
      const player = createAudioPlayer(file.uri);
      this.currentFile = file;
      this.currentPlayer = player;
      this.setSpeaking(true, speechId);
      this.watchdogTimer = setTimeout(() => {
        this.watchdogTimer = null;
        if (seq === this.playSeq) {
          this.cleanupNativePlayer();
          this.setSpeaking(false, null);
        }
      }, 30_000);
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
      if (seq === this.playSeq) {
        this.clearTimer();
        this.setSpeaking(false, null);
      }
    };
    try {
      this.setSpeaking(true, speechId);
      this.watchdogTimer = setTimeout(
        () => {
          this.watchdogTimer = null;
          finish();
        },
        Math.min(25_000, Math.max(6_000, text.length * 140)),
      );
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
