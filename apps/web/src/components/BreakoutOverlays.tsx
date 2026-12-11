import { useEffect, useRef, useState } from "react";
import type { BreakoutHelpRequestDTO } from "@lsm/shared";
import {
  ArrowLeft,
  Clock,
  DoorOpen,
  HandHelping,
  Layers,
  Loader2,
  Megaphone,
  PhoneOff,
  X,
} from "lucide-react";
import { formatBreakoutCountdown } from "../lib/breakoutRooms";
import { useModalA11y } from "../lib/useModalA11y";

function useBreakoutTimerText(targetIso: string | null | undefined): string | null {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!targetIso) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [targetIso]);

  return formatBreakoutCountdown(targetIso, nowMs);
}

export interface BreakoutActiveBannerProps {
  activeRoomName: string | null;
  autoCloseAt?: string | null;
  closingEndsAt?: string | null;
  isClosing?: boolean;
  canManage: boolean;
  allowReturnToMain: boolean;
  helpRequested?: boolean;
  switchingRoom?: boolean;
  onAskHelp?: () => void;
  onOpenPanel?: () => void;
  onReturnToMain: () => void;
}

/**
 * Top video-stage status strip shown while the participant is inside a breakout room.
 */
export function BreakoutActiveBanner({
  activeRoomName,
  autoCloseAt = null,
  closingEndsAt = null,
  isClosing = false,
  canManage,
  allowReturnToMain,
  helpRequested = false,
  switchingRoom = false,
  onAskHelp,
  onOpenPanel,
  onReturnToMain,
}: BreakoutActiveBannerProps) {
  const countdown = useBreakoutTimerText(isClosing ? (closingEndsAt ?? autoCloseAt) : autoCloseAt);

  if (!activeRoomName) return null;

  const showReturnBtn = canManage || allowReturnToMain || isClosing;

  return (
    <div
      data-testid="breakout-active-banner"
      className="lsm-cinema-dark flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-[#12151C]/95 px-3 py-2 text-xs text-zinc-100 shadow-lg backdrop-blur-md"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-200">
          <DoorOpen className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate max-w-[180px] sm:max-w-[260px]">{activeRoomName}</span>
        </span>
        {countdown && (
          <span
            data-testid="breakout-active-timer"
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
              isClosing
                ? "border border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border border-white/10 bg-[#222630] text-zinc-200"
            }`}
          >
            <Clock className="h-3 w-3 shrink-0" />
            {countdown}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {!canManage && !helpRequested && onAskHelp && (
          <button
            type="button"
            data-testid="breakout-banner-ask-help-btn"
            disabled={switchingRoom}
            onClick={onAskHelp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 transition cursor-pointer"
          >
            <HandHelping className="h-3.5 w-3.5" />
            Позвать ведущего
          </button>
        )}

        {!canManage && helpRequested && (
          <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200">
            <HandHelping className="h-3.5 w-3.5" />
            Ведущий приглашён
          </span>
        )}

        {canManage && onOpenPanel && (
          <button
            type="button"
            data-testid="breakout-banner-open-panel-btn"
            onClick={onOpenPanel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#222630] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-[#2C313E] transition cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            Залы
          </button>
        )}

        {showReturnBtn && (
          <button
            type="button"
            data-testid="breakout-banner-return-main-btn"
            disabled={switchingRoom}
            onClick={onReturnToMain}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#222630] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-50 transition cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            В общий зал
          </button>
        )}
      </div>
    </div>
  );
}

export interface BreakoutBroadcastBannerProps {
  broadcast: {
    id?: string;
    senderName: string;
    message: string;
    sentAt?: string;
  } | null;
  onDismiss: () => void;
}

/**
 * Dismissible announcement banner broadcast by a meeting manager across breakout rooms.
 */
export function BreakoutBroadcastBanner({ broadcast, onDismiss }: BreakoutBroadcastBannerProps) {
  if (!broadcast) return null;

  return (
    <div
      data-testid="breakout-broadcast-banner"
      className="lsm-cinema-dark flex items-start justify-between gap-3 rounded-xl border border-sky-400/40 bg-sky-950/85 px-3.5 py-2.5 text-xs text-sky-50 shadow-lg backdrop-blur-md"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-sky-200">
            Объявление от {broadcast.senderName}
          </div>
          <div className="mt-0.5 break-words text-xs text-white">{broadcast.message}</div>
        </div>
      </div>
      <button
        type="button"
        data-testid="breakout-broadcast-dismiss-btn"
        onClick={onDismiss}
        aria-label="Закрыть объявление"
        className="shrink-0 rounded-lg p-1 text-sky-200/80 hover:bg-white/10 hover:text-white transition cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export interface BreakoutClosingBannerProps {
  visible: boolean;
  closingEndsAt: string | null;
  canManage: boolean;
  switchingRoom?: boolean;
  onReturnNow: () => void;
  onCloseImmediately?: () => void;
}

/**
 * Countdown warning banner shown in breakout rooms while a session is closing.
 */
export function BreakoutClosingBanner({
  visible,
  closingEndsAt,
  canManage,
  switchingRoom = false,
  onReturnNow,
  onCloseImmediately,
}: BreakoutClosingBannerProps) {
  const countdown = useBreakoutTimerText(visible ? closingEndsAt : null);

  if (!visible) return null;

  return (
    <div
      data-testid="breakout-closing-banner"
      className="lsm-cinema-dark flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/45 bg-amber-950/85 px-3.5 py-2 text-xs text-amber-50 shadow-lg backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 shrink-0 text-amber-300 animate-pulse" />
        <span className="font-medium">
          Сессионные залы закроются через{" "}
          <span className="font-mono font-semibold tabular-nums text-amber-200">
            {countdown ?? "00:00"}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="breakout-closing-return-now-btn"
          disabled={switchingRoom}
          onClick={onReturnNow}
          className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition cursor-pointer"
        >
          Вернуться сейчас
        </button>
        {canManage && onCloseImmediately && (
          <button
            type="button"
            data-testid="breakout-closing-immediate-btn"
            onClick={onCloseImmediately}
            className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/35 transition cursor-pointer"
          >
            Закрыть немедленно
          </button>
        )}
      </div>
    </div>
  );
}

export interface BreakoutSwitchingOverlayProps {
  switchingRoomLabel: string | null;
}

/**
 * Centered transition overlay displayed while LiveKit disconnects and reconnects to a room.
 */
export function BreakoutSwitchingOverlay({ switchingRoomLabel }: BreakoutSwitchingOverlayProps) {
  if (!switchingRoomLabel) return null;

  return (
    <div
      data-testid="breakout-switching-overlay"
      role="status"
      aria-live="polite"
      className="lsm-cinema-dark fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="animate-lsm-pop flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border border-white/12 bg-[#18191B] px-6 py-6 text-center text-zinc-100 shadow-2xl">
        <div className="flex h-11 w-11 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/15 text-sky-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-semibold text-white">
            Переход в «{switchingRoomLabel}»...
          </div>
          <div className="text-xs text-zinc-400">Подключение аудио и видеопотоков</div>
        </div>
      </div>
    </div>
  );
}

export interface BreakoutInviteModalProps {
  open: boolean;
  roomName: string;
  busy?: boolean;
  onAccept: () => void;
  onLater: () => void;
}

/**
 * Modal invitation shown to a participant when auto-move is disabled.
 */
export function BreakoutInviteModal({
  open,
  roomName,
  busy = false,
  onAccept,
  onLater,
}: BreakoutInviteModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalA11y({
    open,
    onClose: onLater,
    containerRef: dialogRef,
    disabled: busy,
  });

  if (!open) return null;

  return (
    <div
      data-testid="breakout-invite-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Приглашение в ${roomName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onLater();
      }}
      className="lsm-cinema-dark fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        className="animate-lsm-pop w-full max-w-sm rounded-2xl border border-white/12 bg-[#18191B] p-5 text-zinc-100 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/15 text-sky-400">
            <DoorOpen className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold text-white">Приглашение в сессионный зал</h3>
            <p className="text-xs leading-relaxed text-zinc-300">
              Ведущий приглашает вас в «<span className="font-semibold text-white">{roomName}</span>»
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="breakout-invite-later-btn"
            disabled={busy}
            onClick={onLater}
            className="rounded-xl border border-white/12 bg-[#222630] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#2C313E] disabled:opacity-50 transition cursor-pointer"
          >
            Позже
          </button>
          <button
            type="button"
            data-testid="breakout-invite-accept-btn"
            disabled={busy}
            onClick={onAccept}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Перейти
          </button>
        </div>
      </div>
    </div>
  );
}

export interface BreakoutHelpToastStackProps {
  requests: BreakoutHelpRequestDTO[];
  joiningRoomId?: string | null;
  onJoinRoom: (roomId: string) => void;
  onDismiss: (requestId: string) => void;
}

/**
 * Floating stack of open help requests from breakout rooms for meeting managers.
 */
export function BreakoutHelpToastStack({
  requests,
  joiningRoomId = null,
  onJoinRoom,
  onDismiss,
}: BreakoutHelpToastStackProps) {
  const openRequests = requests.filter((req) => req.status === "open");
  if (openRequests.length === 0) return null;

  return (
    <div
      data-testid="breakout-help-toast-stack"
      className="lsm-cinema-dark pointer-events-none fixed right-4 top-16 z-40 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {openRequests.map((req) => (
        <div
          key={req.id}
          data-testid="breakout-help-toast"
          className="pointer-events-auto animate-lsm-pop rounded-xl border border-amber-500/40 bg-[#18191B]/95 p-3 text-xs text-zinc-100 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <HandHelping className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="truncate font-semibold text-white">{req.requesterName}</div>
                <div className="mt-0.5 text-[11px] text-amber-200">
                  Просит помощи в «{req.roomName}»
                </div>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid={`breakout-help-toast-dismiss-${req.id}`}
              onClick={() => onDismiss(req.id)}
              className="rounded-lg border border-white/10 bg-[#222630] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-[#2C313E] transition cursor-pointer"
            >
              Позже
            </button>
            <button
              type="button"
              data-testid={`breakout-help-toast-join-${req.id}`}
              disabled={joiningRoomId === req.roomId}
              onClick={() => onJoinRoom(req.roomId)}
              className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition cursor-pointer"
            >
              Войти в {req.roomName}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export interface BreakoutLeavePopoverProps {
  open: boolean;
  activeRoomName?: string | null;
  switchingRoom?: boolean;
  onReturnToMain: () => void;
  onLeaveMeeting: () => void;
  onClose?: () => void;
}

/**
 * Leave menu popover shown above the Leave button when the user is currently in a breakout room.
 */
export function BreakoutLeavePopover({
  open,
  activeRoomName = null,
  switchingRoom = false,
  onReturnToMain,
  onLeaveMeeting,
  onClose,
}: BreakoutLeavePopoverProps) {
  useEffect(() => {
    if (!open || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      data-testid="breakout-leave-popover"
      role="menu"
      className="lsm-cinema-dark animate-lsm-popover absolute bottom-full left-1/2 z-50 mb-3 w-64 -translate-x-1/2 overflow-hidden rounded-2xl border border-white/15 bg-[#25272A] p-1.5 text-zinc-100 shadow-2xl shadow-black/80"
    >
      {activeRoomName && (
        <div className="px-3 py-1.5 text-[11px] text-zinc-400 truncate border-b border-white/[0.08] mb-1">
          Вы в «<span className="text-zinc-200 font-medium">{activeRoomName}</span>»
        </div>
      )}

      <button
        type="button"
        role="menuitem"
        data-testid="breakout-leave-to-main-btn"
        disabled={switchingRoom}
        onClick={onReturnToMain}
        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-zinc-100 hover:bg-white/[0.08] disabled:opacity-50 transition cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4 shrink-0 text-sky-400" />
        <span>Вернуться в общий зал</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="breakout-leave-meeting-btn"
        onClick={onLeaveMeeting}
        className="mt-0.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-rose-300 hover:bg-rose-500/20 hover:text-rose-200 transition cursor-pointer"
      >
        <PhoneOff className="h-4 w-4 shrink-0 text-rose-400" />
        <span>Покинуть всю встречу</span>
      </button>
    </div>
  );
}
