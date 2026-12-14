import type { AttachmentTranscriptStatus } from "./types.js";

export type VoiceTranscriptDisplayPhase = "idle" | "loading" | "completed" | "empty" | "failed";

export interface VoiceTranscriptSnapshot {
  status?: AttachmentTranscriptStatus | null;
  text?: string | null;
  error?: string | null;
  updatedAt?: string | null;
}

export interface VoiceTranscriptViewState {
  phase: VoiceTranscriptDisplayPhase;
  text: string | null;
  error: string | null;
  hasCachedResult: boolean;
  canRetry: boolean;
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function pickActiveSnapshot(
  propState: VoiceTranscriptSnapshot,
  localState: VoiceTranscriptSnapshot | null,
): VoiceTranscriptSnapshot {
  if (!localState?.status) return propState;
  if (!propState.status) return localState;
  const propMs = parseTimestampMs(propState.updatedAt);
  const localMs = parseTimestampMs(localState.updatedAt);
  if (propMs > localMs) return propState;
  return localState;
}

export function resolveVoiceTranscriptState(
  propState: VoiceTranscriptSnapshot,
  localState: VoiceTranscriptSnapshot | null,
  requestInFlight: boolean,
): VoiceTranscriptViewState {
  if (requestInFlight) {
    return { phase: "loading", text: null, error: null, hasCachedResult: false, canRetry: false };
  }
  const active = pickActiveSnapshot(propState, localState);
  if (active.status === "pending") {
    return { phase: "loading", text: null, error: null, hasCachedResult: false, canRetry: false };
  }
  if (active.status === "completed") {
    const trimmed = (active.text ?? "").trim();
    return trimmed.length > 0
      ? { phase: "completed", text: trimmed, error: null, hasCachedResult: true, canRetry: false }
      : { phase: "empty", text: "", error: null, hasCachedResult: true, canRetry: true };
  }
  if (active.status === "failed") {
    return {
      phase: "failed",
      text: null,
      error: active.error?.trim() || "Не удалось расшифровать голосовое сообщение",
      hasCachedResult: false,
      canRetry: true,
    };
  }
  return { phase: "idle", text: null, error: null, hasCachedResult: false, canRetry: false };
}

export function resolveVoiceTranscribeClick(
  state: VoiceTranscriptViewState,
  currentlyExpanded: boolean,
): { nextExpanded: boolean; shouldFetch: boolean; forceRetry: boolean } {
  if (state.phase === "loading") {
    return { nextExpanded: !currentlyExpanded, shouldFetch: false, forceRetry: false };
  }
  if (state.hasCachedResult) {
    return { nextExpanded: !currentlyExpanded, shouldFetch: false, forceRetry: false };
  }
  return {
    nextExpanded: true,
    shouldFetch: true,
    forceRetry: state.phase === "failed",
  };
}
