import { Pause, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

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
}: {
  src: string;
  durationSec?: number | null;
  waveform?: number[] | null;
  isOutgoing?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const prevSrcRef = useRef(src);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState<number>(durationSec ?? 0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);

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

  return (
    <div
      data-testid="voice-message-player"
      className="flex min-w-[190px] w-full max-w-[300px] items-center gap-2.5 py-0.5"
    >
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
        className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform active:scale-95 ${isOutgoing ? "bg-white text-accent hover:bg-sky-50" : "bg-accent text-white hover:bg-accent-hover"}`}
      >
        {playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="ml-0.5 h-4 w-4 fill-current" />
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div
          className="flex h-7 items-end gap-[2px] focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 rounded"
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
                className={`block w-full rounded-full transition-colors ${bar.position < activeBars ? (isOutgoing ? "bg-white" : "bg-sky-400") : isOutgoing ? "bg-white/35 hover:bg-white/55" : "bg-slate-500/60 hover:bg-slate-400/80"}`}
              />
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className={isOutgoing ? "text-sky-100/85" : "text-slate-400"}>
            {playing || currentTime > 0
              ? `${formatDuration(currentTime)} / ${formatDuration(effectiveDuration)}`
              : formatDuration(effectiveDuration)}
          </span>
          <button
            type="button"
            data-testid="voice-speed-btn"
            onClick={handleCycleSpeed}
            title="Скорость воспроизведения"
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${isOutgoing ? "bg-white/15 text-white hover:bg-white/25" : "bg-white/10 text-slate-200 hover:bg-white/15"}`}
          >
            {playbackRate}x
          </button>
        </div>
      </div>
    </div>
  );
}
