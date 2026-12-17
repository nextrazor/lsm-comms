import type { IncomingCallPayload } from "@lsm/shared/client";
import { ArrowRightLeft, Layers, Loader2, Phone, PhoneOff, Video, Volume2 } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { getDesktopBridge } from "../lib/desktopBridge";
import { loadSavedMediaConfig } from "../lib/mediaPrefs";
import { getCachedBrowserPushEndpoint } from "../lib/pushClient";
import { useScreenWakeLock } from "../lib/screenWakeLock";
import { encodePcm16WavBlob } from "../lib/soundEffects";
import { getInitials } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";

export type { IncomingCallPayload };

export interface IncomingCallModalProps {
  call: IncomingCallPayload | null;
  isCallWaiting?: boolean;
  activeCallTitle?: string | null;
  canOpenSecondCall?: boolean;
  busy?: boolean;
  soundEnabled?: boolean;
  onAccept: () => void;
  onAcceptAsSecond?: () => void;
  onDecline: () => void;
}

const createRingtoneWavBlob = () =>
  encodePcm16WavBlob(22050, 2.4, (t) => {
    const first = t >= 0 && t < 0.38;
    const second = t >= 0.52 && t < 0.9;
    if (!first && !second) return 0;
    const localT = first ? t : t - 0.52;
    const env = Math.min(1, localT / 0.025) * Math.min(1, (0.38 - localT) / 0.06);
    return (
      (Math.sin(2 * Math.PI * (first ? 523.25 : 659.25) * t) * 0.55 +
        Math.sin(2 * Math.PI * (first ? 659.25 : 783.99) * t) * 0.45) *
      env *
      0.28
    );
  });

function CallerAvatar({ call, compact = false }: { call: IncomingCallPayload; compact?: boolean }) {
  const avatarCls = compact
    ? "relative h-12 w-12 rounded-full border border-sky-400/50 shadow"
    : "relative h-20 w-20 rounded-full border-2 border-sky-400/60 shadow-lg";
  const badgeCls = compact
    ? "absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-line-strong bg-canvas text-sky-400 shadow"
    : "absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full border border-line-strong bg-canvas text-sky-400 shadow";
  const Icon = call.withVideo ? Video : Phone;
  return (
    <div className="relative shrink-0">
      {call.callerAvatarUrl ? (
        <img
          src={call.callerAvatarUrl}
          alt={call.callerName}
          className={`${avatarCls} object-cover`}
        />
      ) : (
        <div
          className={`${avatarCls} flex items-center justify-center bg-gradient-to-br from-accent to-accent-hover font-bold text-white ${compact ? "text-sm" : "text-2xl"}`}
        >
          {getInitials(call.callerName)}
        </div>
      )}
      <div className={badgeCls}>
        <Icon className={compact ? "h-2.5 w-2.5" : "h-4 w-4"} />
      </div>
    </div>
  );
}

function CallActionButtons({
  call,
  callWaiting,
  canOpenSecondCall = false,
  busy,
  acceptBtnRef,
  onAccept,
  onAcceptAsSecond,
  onDecline,
  compact = false,
}: {
  call: IncomingCallPayload;
  callWaiting: boolean;
  canOpenSecondCall?: boolean;
  busy: boolean;
  acceptBtnRef: RefObject<HTMLButtonElement | null>;
  onAccept: () => void;
  onAcceptAsSecond?: () => void;
  onDecline: () => void;
  compact?: boolean;
}) {
  const pad = compact ? "rounded-xl px-3 py-2 text-xs" : "rounded-2xl px-4 py-3 text-sm";
  const showSecondBtn = callWaiting && canOpenSecondCall && Boolean(onAcceptAsSecond);
  return (
    <div className={compact ? "mt-3.5 flex flex-col gap-2" : "mt-6 w-full"}>
      <div className={`grid w-full grid-cols-2 ${compact ? "gap-2" : "gap-3"}`}>
        <button
          type="button"
          data-testid="decline-call-btn"
          disabled={busy}
          onClick={onDecline}
          className={`inline-flex items-center justify-center gap-2 ${pad} bg-red-600 font-semibold text-white shadow-lg shadow-red-950/40 transition hover:bg-red-500 active:scale-[0.98] disabled:opacity-50`}
        >
          <span
            data-testid="incoming-call-decline-btn"
            className="inline-flex items-center justify-center gap-1.5"
          >
            <PhoneOff className="h-4 w-4" />
            Отклонить
          </span>
        </button>
        <button
          ref={acceptBtnRef}
          type="button"
          data-testid="accept-call-btn"
          disabled={busy}
          onClick={onAccept}
          className={`inline-flex items-center justify-center gap-2 ${pad} bg-emerald-600 font-semibold text-white shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-50`}
        >
          <span
            data-testid="incoming-call-accept-btn"
            className="inline-flex items-center justify-center gap-1.5"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : callWaiting ? (
              <ArrowRightLeft className="h-4 w-4" />
            ) : call.withVideo ? (
              <Video className="h-4 w-4" />
            ) : (
              <Phone className="h-4 w-4" />
            )}
            {callWaiting ? "Переключиться" : "Принять"}
          </span>
        </button>
      </div>
      {showSecondBtn && (
        <button
          type="button"
          data-testid="accept-second-call-btn"
          disabled={busy}
          onClick={onAcceptAsSecond}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/20 px-3 py-2 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/30 active:scale-[0.99] disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Layers className="h-3.5 w-3.5" />
          )}
          Открыть вторым звонком (удержать текущий)
        </button>
      )}
    </div>
  );
}

export function IncomingCallModal({
  call,
  isCallWaiting,
  activeCallTitle,
  canOpenSecondCall = false,
  busy = false,
  soundEnabled = true,
  onAccept,
  onAcceptAsSecond,
  onDecline,
}: IncomingCallModalProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const acceptBtnRef = useRef<HTMLButtonElement>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const callWaiting = Boolean(isCallWaiting);
  const callWaitingRef = useRef(callWaiting);
  callWaitingRef.current = callWaiting;
  const callRef = useRef(call);
  callRef.current = call;
  const activeCallId = call?.callId ?? null;

  useScreenWakeLock(Boolean(call));
  useModalA11y({
    open: Boolean(call) && !callWaiting,
    onClose: () => {},
    containerRef: dialogRef,
    initialFocusRef: acceptBtnRef,
  });

  useEffect(() => {
    setAudioBlocked(false);
    const activeCall = callRef.current;
    if (!activeCall || !activeCallId) return;
    let cancelled = false;
    let blobUrl: string | null = null;
    let notification: Notification | null = null;
    const audioEl = audioRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (soundEnabled && audioEl) {
      try {
        blobUrl = URL.createObjectURL(createRingtoneWavBlob());
        audioEl.src = blobUrl;
        audioEl.loop = true;
        audioEl.volume = callWaitingRef.current ? 0.18 : 0.7;
        const savedOut = loadSavedMediaConfig().audioOutputDeviceId;
        if (savedOut && typeof audioEl.setSinkId === "function") {
          void audioEl.setSinkId(savedOut).catch(() => {});
        }
        void audioEl
          .play()
          .then(() => {
            if (!cancelled) setAudioBlocked(false);
          })
          .catch(() => {
            if (!cancelled) setAudioBlocked(true);
          });
      } catch {
        /* ignore */
      }
    }
    if (
      !getDesktopBridge() &&
      !getCachedBrowserPushEndpoint() &&
      typeof Notification !== "undefined" &&
      typeof document !== "undefined" &&
      document.hidden &&
      Notification.permission === "granted"
    ) {
      try {
        notification = new Notification(
          activeCall.callKind === "meeting"
            ? "Приглашение в созвон"
            : activeCall.withVideo
              ? "Входящий видеозвонок"
              : "Входящий аудиозвонок",
          {
            body: `${activeCall.callerName} — ${activeCall.conversationTitle}`,
            tag: `call-${activeCall.callId}`,
          },
        );
        notification.onclick = () => {
          window.focus();
          notification?.close();
        };
      } catch {
        /* ignore */
      }
    }
    return () => {
      cancelled = true;
      if (audioEl) {
        audioEl.pause();
        audioEl.removeAttribute("src");
        audioEl.load();
      }
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      notification?.close();
    };
  }, [activeCallId, soundEnabled]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = callWaiting ? 0.18 : 0.7;
  }, [callWaiting]);
  if (!call) return null;

  const callLabel =
    call.callKind === "meeting"
      ? "Приглашение в созвон"
      : call.withVideo
        ? "Входящий видеозвонок"
        : "Входящий аудиозвонок";
  const unmuteBtn = audioBlocked && (
    <button
      type="button"
      data-testid="incoming-call-unmute-btn"
      onClick={() => {
        const el = audioRef.current;
        if (el) {
          el.volume = callWaiting ? 0.22 : 0.75;
          void el
            .play()
            .catch(() => {})
            .finally(() => setAudioBlocked(false));
        } else setAudioBlocked(false);
      }}
      className={`mt-3 inline-flex items-center justify-center gap-1.5 border border-sky-500/40 bg-sky-500/15 px-3 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition ${callWaiting ? "w-full rounded-xl py-1.5" : "rounded-full py-1"}`}
    >
      <Volume2 className="h-3.5 w-3.5 text-sky-400" />
      Включить звук звонка
    </button>
  );

  return (
    <>
      <audio ref={audioRef} loop className="hidden" />
      {callWaiting ? (
        <div
          data-testid="incoming-call-modal"
          role="dialog"
          aria-modal="false"
          aria-label={callLabel}
          className="fixed left-1/2 top-4 z-[120] w-[400px] max-w-[calc(100vw-2rem)] -translate-x-1/2"
        >
          <div
            ref={dialogRef}
            className="animate-lsm-pop rounded-2xl border border-emerald-400/35 bg-surface-subtle/95 p-4 shadow-2xl shadow-black/60 backdrop-blur-xl"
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
                  {activeCallTitle
                    ? `Идёт «${activeCallTitle}». «Переключиться» завершит текущий созвон.`
                    : "При переключении текущий созвон будет завершён"}
                  {canOpenSecondCall
                    ? " Либо откройте вторым звонком, чтобы удержать текущий."
                    : ""}
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-tint-strong px-2 py-0.5 text-[10px] font-medium text-sky-300">
                {call.withVideo ? <Video className="h-3 w-3" /> : <Phone className="h-3 w-3" />}
                {call.callKind === "meeting" ? "ВКС" : call.withVideo ? "Видео" : "Аудио"}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <CallerAvatar call={call} compact />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-bold leading-snug text-fg">
                  {call.callerName}
                </h2>
                <p className="mt-0.5 truncate text-xs text-fg-muted">{call.conversationTitle}</p>
              </div>
            </div>
            {unmuteBtn}
            <CallActionButtons
              call={call}
              callWaiting
              canOpenSecondCall={canOpenSecondCall}
              busy={busy}
              acceptBtnRef={acceptBtnRef}
              onAccept={onAccept}
              onAcceptAsSecond={onAcceptAsSecond}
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
          className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim p-4 backdrop-blur-md"
        >
          <div
            ref={dialogRef}
            className="animate-lsm-pop flex w-full max-w-sm flex-col items-center rounded-3xl border border-line-strong bg-surface/95 p-6 text-center shadow-2xl"
          >
            <div className="relative mb-5 mt-2 flex items-center justify-center">
              <span className="absolute inline-flex h-28 w-28 animate-ping rounded-full bg-accent/20" />
              <span className="absolute inline-flex h-24 w-24 animate-pulse rounded-full bg-accent/30" />
              <CallerAvatar call={call} />
            </div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-sky-400">
              {callLabel}
            </p>
            <h2 className="max-w-full break-words text-xl font-bold leading-tight text-fg">
              {call.callerName}
            </h2>
            <p className="mt-1 max-w-full break-words text-sm text-fg-muted">
              {call.conversationTitle}
            </p>
            {unmuteBtn}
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
