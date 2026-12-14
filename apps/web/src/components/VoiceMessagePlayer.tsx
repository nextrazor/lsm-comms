import {
  type AttachmentTranscriptStatus,
  resolveVoiceTranscribeClick,
  resolveVoiceTranscriptState,
  type VoiceTranscriptSnapshot,
} from "@lsm/shared/client";
import { ArrowRight, Check, ChevronUp, Copy, Loader2, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";

let activeVoiceAudio: HTMLAudioElement | null = null;
const DEFAULT_WAVEFORM = [
  24, 42, 68, 52, 34, 78, 92, 60, 44, 30, 56, 84, 72, 48, 36, 66, 88, 54, 40, 28, 62, 76, 50, 38,
  64, 46, 32, 22,
];

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function VoiceMessagePlayer({
  src,
  durationSec,
  waveform,
  isOutgoing = false,
  attachmentId,
  token,
  transcript,
  transcriptStatus,
  transcriptError,
  transcriptUpdatedAt,
}: {
  src: string;
  durationSec?: number | null;
  waveform?: number[] | null;
  isOutgoing?: boolean;
  attachmentId?: string;
  token?: string;
  transcript?: string | null;
  transcriptStatus?: AttachmentTranscriptStatus | null;
  transcriptError?: string | null;
  transcriptUpdatedAt?: string | null;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const prevSrcRef = useRef(src);
  const prevAttachmentIdRef = useRef(attachmentId);
  const mountedRef = useRef(true);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState<number>(durationSec ?? 0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);
  const [requestInFlight, setRequestInFlight] = useState(false);
  const [localTranscript, setLocalTranscript] = useState<VoiceTranscriptSnapshot | null>(null);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const canTranscribe = Boolean(attachmentId && token);
  const transcriptState = useMemo(
    () =>
      resolveVoiceTranscriptState(
        {
          status: transcriptStatus ?? null,
          text: transcript ?? null,
          error: transcriptError ?? null,
          updatedAt: transcriptUpdatedAt ?? null,
        },
        localTranscript,
        requestInFlight,
      ),
    [
      transcriptStatus,
      transcript,
      transcriptError,
      transcriptUpdatedAt,
      localTranscript,
      requestInFlight,
    ],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevAttachmentIdRef.current === attachmentId) return;
    prevAttachmentIdRef.current = attachmentId;
    setLocalTranscript(null);
    setTranscriptExpanded(false);
    setRequestInFlight(false);
    setCopiedTranscript(false);
  }, [attachmentId]);

  async function requestTranscription(force = false) {
    if (!attachmentId || !token || requestInFlight) return;
    setTranscriptExpanded(true);
    setRequestInFlight(true);
    try {
      const res = await api.transcribeAttachment(token, attachmentId, force ? { force: true } : {});
      if (!mountedRef.current) return;
      setLocalTranscript({
        status: res.attachment.transcriptStatus ?? "completed",
        text: res.attachment.transcript ?? "",
        error: res.attachment.transcriptError ?? null,
        updatedAt: res.attachment.transcriptUpdatedAt ?? new Date().toISOString(),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setLocalTranscript({
        status: "failed",
        text: null,
        error: err instanceof Error ? err.message : "Не удалось расшифровать голосовое сообщение",
        updatedAt: new Date().toISOString(),
      });
    } finally {
      if (mountedRef.current) setRequestInFlight(false);
    }
  }

  function handleTranscribeToggle() {
    const action = resolveVoiceTranscribeClick(transcriptState, transcriptExpanded);
    setTranscriptExpanded(action.nextExpanded);
    if (action.shouldFetch) void requestTranscription(action.forceRetry);
  }

  function handleCopyTranscript() {
    if (!transcriptState.text) return;
    void navigator.clipboard?.writeText(transcriptState.text).then(() => {
      if (!mountedRef.current) return;
      setCopiedTranscript(true);
      window.setTimeout(() => {
        if (mountedRef.current) setCopiedTranscript(false);
      }, 1500);
    });
  }

  const bars = useMemo(() => {
    const raw = waveform && waveform.length >= 6 ? waveform.slice(0, 36) : DEFAULT_WAVEFORM;
    return raw.map((amp, position) => ({
      id: `bar-${position + 1}-${raw.length}`,
      amp,
      position,
    }));
  }, [waveform]);

  useEffect(() => {
    if (prevSrcRef.current !== src) {
      prevSrcRef.current = src;
      const audio = audioRef.current;
      if (audio) {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          /* ignore */
        }
        if (activeVoiceAudio === audio) activeVoiceAudio = null;
      }
      setPlaying(false);
      setCurrentTime(0);
      setTotalDuration(durationSec && durationSec > 0 ? durationSec : 0);
    } else if (durationSec && durationSec > 0 && totalDuration === 0) {
      setTotalDuration(durationSec);
    }
  }, [src, durationSec, totalDuration]);

  useEffect(
    () => () => {
      const audio = audioRef.current;
      if (audio) {
        try {
          audio.pause();
        } catch {
          /* ignore */
        }
        if (activeVoiceAudio === audio) activeVoiceAudio = null;
      }
    },
    [],
  );

  function handleTogglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) return audio.pause();
    if (activeVoiceAudio && activeVoiceAudio !== audio) {
      try {
        activeVoiceAudio.pause();
      } catch {
        /* ignore */
      }
    }
    activeVoiceAudio = audio;
    audio.playbackRate = playbackRate;
    void audio.play().catch(() => setPlaying(false));
  }

  function handleCycleSpeed() {
    const nextRate: 1 | 1.5 | 2 = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
    setPlaybackRate(nextRate);
    if (audioRef.current) audioRef.current.playbackRate = nextRate;
  }

  const effectiveDuration = totalDuration > 0 ? totalDuration : (durationSec ?? 0);
  const activeBars = Math.round(
    (effectiveDuration > 0 ? Math.min(1, currentTime / effectiveDuration) : 0) * bars.length,
  );

  const showTranscriptBox = transcriptExpanded && canTranscribe;
  const transcribeBtnTitle =
    transcriptState.phase === "loading"
      ? "Расшифровывается…"
      : transcriptExpanded
        ? "Скрыть расшифровку"
        : transcriptState.hasCachedResult
          ? "Показать расшифровку"
          : "Расшифровать голосовое в текст";

  return (
    <div data-testid="voice-message-player" className="flex w-full min-w-[210px] flex-col py-0.5">
      <div className="flex w-full max-w-[320px] items-center gap-2.5">
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0 && d < 86400) setTotalDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        />
        <button
          type="button"
          data-testid="voice-play-btn"
          onClick={handleTogglePlay}
          aria-label={playing ? "Пауза" : "Воспроизвести голосовое"}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform active:scale-95 ${isOutgoing ? "bg-accent text-white hover:bg-accent-hover dark:bg-white dark:text-accent dark:hover:bg-sky-50" : "bg-accent text-white hover:bg-accent-hover"}`}
        >
          {playing ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div
            className="flex h-7 items-end gap-[2px] rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400"
            role="slider"
            tabIndex={0}
            aria-label="Позиция воспроизведения"
            aria-valuemin={0}
            aria-valuemax={Math.round(effectiveDuration)}
            aria-valuenow={Math.round(currentTime)}
            onKeyDown={(e) => {
              const audio = audioRef.current;
              if (
                !audio ||
                effectiveDuration <= 0 ||
                (e.key !== "ArrowRight" && e.key !== "ArrowLeft")
              )
                return;
              e.preventDefault();
              audio.currentTime = Math.max(
                0,
                Math.min(effectiveDuration, audio.currentTime + (e.key === "ArrowRight" ? 5 : -5)),
              );
              setCurrentTime(audio.currentTime);
            }}
          >
            {bars.map((bar) => (
              <button
                key={bar.id}
                type="button"
                tabIndex={-1}
                className="flex h-full flex-1 items-end focus:outline-none"
                onClick={() => {
                  const audio = audioRef.current;
                  if (!audio) return;
                  const dur =
                    Number.isFinite(audio.duration) && audio.duration > 0
                      ? audio.duration
                      : totalDuration;
                  if (dur <= 0) return;
                  audio.currentTime = (bar.position / bars.length) * dur;
                  setCurrentTime(audio.currentTime);
                }}
              >
                <span
                  style={{ height: `${Math.max(16, Math.min(100, bar.amp))}%` }}
                  className={`block w-full rounded-full transition-colors ${bar.position < activeBars ? (isOutgoing ? "bg-accent dark:bg-white" : "bg-sky-400") : isOutgoing ? "bg-sky-700/30 hover:bg-sky-700/50 dark:bg-white/35 dark:hover:bg-white/55" : "bg-slate-500/50 hover:bg-slate-400/80"}`}
                />
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className={isOutgoing ? "text-fg/75 dark:text-sky-100/85" : "text-fg-muted"}>
              {playing || currentTime > 0
                ? `${formatDuration(currentTime)} / ${formatDuration(effectiveDuration)}`
                : formatDuration(effectiveDuration)}
            </span>
            <button
              type="button"
              data-testid="voice-speed-btn"
              onClick={handleCycleSpeed}
              title="Скорость воспроизведения"
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${isOutgoing ? "bg-sky-600/15 text-fg hover:bg-sky-600/25 dark:bg-white/15 dark:text-white dark:hover:bg-white/25" : "bg-tint-strong text-fg-secondary hover:bg-surface-hover"}`}
            >
              {playbackRate}x
            </button>
          </div>
        </div>

        {canTranscribe && (
          <button
            type="button"
            data-testid="voice-transcribe-btn"
            onClick={handleTranscribeToggle}
            title={transcribeBtnTitle}
            aria-label={transcribeBtnTitle}
            aria-expanded={showTranscriptBox}
            className={`inline-flex h-8 shrink-0 items-center justify-center gap-0.5 rounded-lg px-2 text-[11px] font-bold tracking-tight transition-all active:scale-95 ${
              isOutgoing
                ? showTranscriptBox
                  ? "bg-accent/25 text-accent ring-1 ring-accent/35 dark:bg-white/25 dark:text-white dark:ring-white/30"
                  : "bg-accent/15 text-accent hover:bg-accent/25 dark:bg-white/15 dark:text-white dark:hover:bg-white/25"
                : showTranscriptBox
                  ? "bg-accent/20 text-accent ring-1 ring-accent/35"
                  : "bg-accent-soft text-accent hover:bg-accent/20"
            }`}
          >
            {transcriptState.phase === "loading" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : showTranscriptBox ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <>
                <ArrowRight className="h-3 w-3 stroke-[2.5]" />
                <span>A</span>
              </>
            )}
          </button>
        )}
      </div>

      {showTranscriptBox && (
        <div
          data-testid="voice-transcript-box"
          className={`mt-2 max-w-[360px] border-t pt-2 text-[13px] leading-[1.45] ${
            isOutgoing
              ? "border-sky-600/20 text-[var(--lsm-bubble-out-text)] dark:border-white/15"
              : "border-line text-fg"
          }`}
        >
          {transcriptState.phase === "loading" && (
            <div className="flex items-center gap-2 text-xs opacity-80">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span>Расшифровываем голосовое сообщение…</span>
            </div>
          )}

          {transcriptState.phase === "completed" && transcriptState.text && (
            <div className="flex items-start justify-between gap-2">
              <p
                data-testid="voice-transcript-text"
                className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words"
              >
                {transcriptState.text}
              </p>
              <button
                type="button"
                data-testid="voice-transcript-copy-btn"
                onClick={handleCopyTranscript}
                title={copiedTranscript ? "Скопировано" : "Скопировать текст"}
                aria-label={copiedTranscript ? "Скопировано" : "Скопировать текст"}
                className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors ${
                  isOutgoing
                    ? "text-fg/65 hover:bg-sky-600/15 hover:text-fg dark:text-white/70 dark:hover:bg-white/15 dark:hover:text-white"
                    : "text-fg-muted hover:bg-surface-hover hover:text-fg"
                }`}
              >
                {copiedTranscript ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          )}

          {transcriptState.phase === "empty" && (
            <div className="flex items-center justify-between gap-2 text-xs opacity-80">
              <span className="italic">Речь не распознана</span>
              <button
                type="button"
                data-testid="voice-transcript-retry-btn"
                onClick={() => void requestTranscription(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium underline-offset-2 hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                Повторить
              </button>
            </div>
          )}

          {transcriptState.phase === "failed" && (
            <div className="flex items-start justify-between gap-2 text-xs">
              <span className="min-w-0 flex-1 text-red-500 dark:text-red-300">
                {transcriptState.error}
              </span>
              <button
                type="button"
                data-testid="voice-transcript-retry-btn"
                onClick={() => void requestTranscription(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium underline-offset-2 hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                Повторить
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
