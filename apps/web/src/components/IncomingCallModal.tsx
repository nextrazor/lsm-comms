import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowRightLeft, Loader2, Phone, PhoneOff, Video, Volume2 } from "lucide-react";
import { useScreenWakeLock } from "../lib/screenWakeLock";
import { useModalA11y } from "../lib/useModalA11y";

export interface IncomingCallPayload {
  callId: string;
  conversationId: string;
  conversationTitle: string;
  callerName: string;
  callerAvatarUrl?: string | null;
  withVideo: boolean;
  callKind?: "direct_call" | "meeting";
  inviteId?: string | null;
  isCallWaiting?: boolean;
}

export interface IncomingCallModalProps {
  call: IncomingCallPayload | null;
  isCallWaiting?: boolean;
  busy?: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

function createRingtoneWavBlob(): Blob {
  const sampleRate = 22050;
  const durationSec = 2.4;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF / WAVE header
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  // Two gentle chime bursts: [0.0..0.38s] and [0.52..0.90s], then silence until 2.4s
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;

    const inFirst = t >= 0 && t < 0.38;
    const inSecond = t >= 0.52 && t < 0.9;

    if (inFirst || inSecond) {
      const localT = inFirst ? t : t - 0.52;
      const env = Math.min(1, localT / 0.025) * Math.min(1, (0.38 - localT) / 0.06);
      const f1 = inFirst ? 523.25 : 659.25; // C5 / E5
      const f2 = inFirst ? 659.25 : 783.99; // E5 / G5
      sample = (Math.sin(2 * Math.PI * f1 * t) * 0.55 + Math.sin(2 * Math.PI * f2 * t) * 0.45) * env * 0.28;
    }

    const pcm = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(pcm * 32767), true);
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const second = parts[1];
  if (!first) return "?";
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

function CallerAvatar({
  call,
  compact = false,
}: {
  call: IncomingCallPayload;
  compact?: boolean;
}) {
  const avatarClass = compact
    ? "relative h-12 w-12 rounded-full border border-sky-400/50 shadow"
    : "relative h-20 w-20 rounded-full border-2 border-sky-400/60 shadow-lg";
  const badgeClass = compact
    ? "absolute -bottom-0.5 -right-0.5 h-5 w-5 rounded-full bg-[#0e1621] border border-white/15 flex items-center justify-center text-sky-400 shadow"
    : "absolute -bottom-1 -right-1 h-8 w-8 rounded-full bg-[#0e1621] border border-white/15 flex items-center justify-center text-sky-400 shadow";
  const iconSize = compact ? "w-2.5 h-2.5" : "w-4 h-4";

  return (
    <div className="relative shrink-0">
      {call.callerAvatarUrl ? (
        <img
          src={call.callerAvatarUrl}
          alt={call.callerName}
          className={`${avatarClass} object-cover`}
        />
      ) : (
        <div
          className={`${avatarClass} bg-gradient-to-br from-[#3390ec] to-[#1d6bb8] flex items-center justify-center ${
            compact ? "text-sm" : "text-2xl"
          } font-bold text-white`}
        >
          {getInitials(call.callerName)}
        </div>
      )}
      <div className={badgeClass}>
        {call.withVideo ? <Video className={iconSize} /> : <Phone className={iconSize} />}
      </div>
    </div>
  );
}

function CallActionButtons({
  call,
  callWaiting,
  busy,
  acceptBtnRef,
  onAccept,
  onDecline,
  compact = false,
}: {
  call: IncomingCallPayload;
  callWaiting: boolean;
  busy: boolean;
  acceptBtnRef: RefObject<HTMLButtonElement | null>;
  onAccept: () => void;
  onDecline: () => void;
  compact?: boolean;
}) {
  const btnPadding = compact ? "rounded-xl px-3 py-2 text-xs" : "rounded-2xl px-4 py-3 text-sm";

  return (
    <div className={`w-full grid grid-cols-2 ${compact ? "mt-3.5 gap-2.5" : "mt-6 gap-3"}`}>
      <button
        type="button"
        data-testid="decline-call-btn"
        disabled={busy}
        onClick={onDecline}
        className={`inline-flex items-center justify-center gap-2 ${btnPadding} bg-red-600 hover:bg-red-500 active:scale-[0.98] disabled:opacity-50 font-semibold text-white shadow-lg shadow-red-950/40 transition`}
      >
        <span
          data-testid="incoming-call-decline-btn"
          className="inline-flex items-center justify-center gap-1.5"
        >
          <PhoneOff className="w-4 h-4" />
          Отклонить
        </span>
      </button>

      <button
        ref={acceptBtnRef}
        type="button"
        data-testid="accept-call-btn"
        disabled={busy}
        onClick={onAccept}
        className={`inline-flex items-center justify-center gap-2 ${btnPadding} bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-50 font-semibold text-white shadow-lg shadow-emerald-950/40 transition`}
      >
        <span
          data-testid="incoming-call-accept-btn"
          className="inline-flex items-center justify-center gap-1.5"
        >
          {busy ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : callWaiting ? (
            <ArrowRightLeft className="w-4 h-4" />
          ) : call.withVideo ? (
            <Video className="w-4 h-4" />
          ) : (
            <Phone className="w-4 h-4" />
          )}
          {callWaiting ? "Переключиться" : "Принять"}
        </span>
      </button>
    </div>
  );
}

export function IncomingCallModal({
  call,
  isCallWaiting,
  busy = false,
  onAccept,
  onDecline,
}: IncomingCallModalProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const acceptBtnRef = useRef<HTMLButtonElement>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const callWaiting = Boolean(isCallWaiting);
  const callWaitingRef = useRef(callWaiting);
  callWaitingRef.current = callWaiting;

  useScreenWakeLock(Boolean(call));
  useModalA11y({
    open: Boolean(call) && !callWaiting,
    onClose: () => {},
    containerRef: dialogRef,
    initialFocusRef: acceptBtnRef,
  });

  useEffect(() => {
    setAudioBlocked(false);
    if (!call) return;

    let cancelled = false;
    let blobUrl: string | null = null;
    const audioEl = audioRef.current;

    try {
      const blob = createRingtoneWavBlob();
      blobUrl = URL.createObjectURL(blob);
      if (audioEl) {
        audioEl.src = blobUrl;
        audioEl.loop = true;
        audioEl.volume = callWaitingRef.current ? 0.18 : 0.7;
        void audioEl
          .play()
          .then(() => {
            if (!cancelled) setAudioBlocked(false);
          })
          .catch(() => {
            if (!cancelled) setAudioBlocked(true);
          });
      }
    } catch {
      // Ignore audio synthesis errors in restricted environments.
    }

    let notification: Notification | null = null;
    if (
      typeof Notification !== "undefined" &&
      typeof document !== "undefined" &&
      document.hidden &&
      Notification.permission === "granted"
    ) {
      try {
        const notifTitle =
          call.callKind === "meeting"
            ? "Приглашение в созвон"
            : call.withVideo
              ? "Входящий видеозвонок"
              : "Входящий аудиозвонок";
        notification = new Notification(notifTitle, {
          body: `${call.callerName} — ${call.conversationTitle}`,
          tag: `call-${call.callId}`,
        });
        notification.onclick = () => {
          window.focus();
          notification?.close();
        };
      } catch {
        // Ignore notification errors.
      }
    }

    return () => {
      cancelled = true;
      if (audioEl) {
        audioEl.pause();
        audioEl.removeAttribute("src");
        audioEl.load();
      }
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
      if (notification) {
        notification.close();
      }
    };
  }, [call]);

  useEffect(() => {
    const audioEl = audioRef.current;
    if (audioEl) {
      audioEl.volume = callWaiting ? 0.18 : 0.7;
    }
  }, [callWaiting]);

  const handleEnableRingtone = () => {
    const audioEl = audioRef.current;
    if (audioEl) {
      audioEl.volume = callWaiting ? 0.22 : 0.75;
      void audioEl
        .play()
        .then(() => {
          setAudioBlocked(false);
        })
        .catch(() => {
          setAudioBlocked(false);
        });
    } else {
      setAudioBlocked(false);
    }
  };

  if (!call) return null;

  const callLabel =
    call.callKind === "meeting"
      ? "Приглашение в созвон"
      : call.withVideo
        ? "Входящий видеозвонок"
        : "Входящий аудиозвонок";

  return (
    <>
      <audio ref={audioRef} loop className="hidden" />
      {callWaiting ? (
        <div
          data-testid="incoming-call-modal"
          role="dialog"
          aria-modal="false"
          aria-label={callLabel}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[120] w-[400px] max-w-[calc(100vw-2rem)]"
        >
          <div
            ref={dialogRef}
            className="animate-lsm-pop rounded-2xl border border-emerald-400/35 bg-[#111924]/95 shadow-2xl shadow-black/60 backdrop-blur-xl p-4"
          >
            <div
              data-testid="incoming-call-waiting-banner"
              className="mb-3 flex items-start justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3 py-2"
            >
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  Входящий вызов
                </div>
                <div className="mt-0.5 text-[11px] text-amber-200/90">
                  При переключении текущий созвон будет завершён
                </div>
              </div>
              <span className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-sky-300">
                {call.withVideo ? <Video className="h-3 w-3" /> : <Phone className="h-3 w-3" />}
                {call.callKind === "meeting" ? "ВКС" : call.withVideo ? "Видео" : "Аудио"}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <CallerAvatar call={call} compact />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-bold text-slate-100 leading-snug">
                  {call.callerName}
                </h2>
                <p className="truncate text-xs text-slate-400 mt-0.5">
                  {call.conversationTitle}
                </p>
              </div>
            </div>

            {audioBlocked && (
              <button
                type="button"
                data-testid="incoming-call-unmute-btn"
                onClick={handleEnableRingtone}
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition"
              >
                <Volume2 className="h-3.5 w-3.5 text-sky-400" />
                Включить звук звонка
              </button>
            )}

            <CallActionButtons
              call={call}
              callWaiting
              busy={busy}
              acceptBtnRef={acceptBtnRef}
              onAccept={onAccept}
              onDecline={onDecline}
              compact
            />
          </div>
        </div>
      ) : (
        <div
          data-testid="incoming-call-modal"
          role="dialog"
          aria-modal="true"
          aria-label={callLabel}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-[#060b12]/80 backdrop-blur-md p-4"
        >
          <div
            ref={dialogRef}
            className="animate-lsm-pop w-full max-w-sm rounded-3xl border border-white/10 bg-[#17212b]/95 shadow-2xl p-6 text-center flex flex-col items-center"
          >
            {/* Ringing avatar halo */}
            <div className="relative mb-5 mt-2 flex items-center justify-center">
              <span className="absolute inline-flex h-28 w-28 rounded-full bg-[#3390ec]/20 animate-ping" />
              <span className="absolute inline-flex h-24 w-24 rounded-full bg-[#3390ec]/30 animate-pulse" />
              <CallerAvatar call={call} />
            </div>

            <p className="text-xs font-semibold uppercase tracking-wider text-sky-400 mb-1">
              {callLabel}
            </p>
            <h2 className="text-xl font-bold text-slate-100 leading-tight break-words max-w-full">
              {call.callerName}
            </h2>
            <p className="text-sm text-slate-400 mt-1 break-words max-w-full">
              {call.conversationTitle}
            </p>

            {audioBlocked && (
              <button
                type="button"
                data-testid="incoming-call-unmute-btn"
                onClick={handleEnableRingtone}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition"
              >
                <Volume2 className="h-3.5 w-3.5 text-sky-400" />
                Включить звук звонка
              </button>
            )}

            <CallActionButtons
              call={call}
              callWaiting={false}
              busy={busy}
              acceptBtnRef={acceptBtnRef}
              onAccept={onAccept}
              onDecline={onDecline}
            />
          </div>
        </div>
      )}
    </>
  );
}
