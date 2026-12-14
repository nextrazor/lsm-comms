import { ConnectionState } from "livekit-client";
import {
  AlertTriangle,
  Check,
  ChevronUp,
  Circle,
  CircleDot,
  Hand,
  Layers,
  LayoutGrid,
  Link2,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  MoreVertical,
  Phone,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  SmilePlus,
  Sparkles,
  Timer,
  User,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Volume2,
  WifiOff,
  X,
} from "lucide-react";
import { lazy, memo, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { formatCallDuration } from "../../lib/dateTime";
import { recordRecentEmoji } from "../../lib/emojiStorage";
import { useAudioLevel } from "../../lib/mediaStudio";
import { getVideoResolutionSpec } from "../../lib/videoStreaming";
import { BreakoutLeavePopover } from "../BreakoutOverlays";
import { CALL_REACTION_EMOJIS } from "../CallReactionsLayer";
import type { DeviceSettingsPopoverProps } from "../DeviceSettingsPopover";
import { useDismissible } from "../ui/Primitives";
import { useMeetingCtx } from "./MeetingContext";
import { MeetingMoreMenu } from "./MeetingMoreMenu";
import {
  IDLE_AUDIO_LEVEL,
  MINI_METER_INDICES,
  type OpenPopover,
  useIsDesktopCall,
} from "./meetingTypes";

const DeviceSettingsPopover = lazy(() =>
  import("../DeviceSettingsPopover").then((m) => ({ default: m.DeviceSettingsPopover })),
);
const FullEmojiPicker = lazy(() =>
  import("../FullEmojiPicker").then((m) => ({ default: m.FullEmojiPicker })),
);

const CallDurationBadge = memo(function CallDurationBadge({ startedAt }: { startedAt: number }) {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
  );
  useEffect(() => {
    const sync = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    let id: number | null = null;
    const syncTimer = () => {
      if (document.hidden) {
        if (id !== null) {
          window.clearInterval(id);
          id = null;
        }
      } else {
        sync();
        if (id === null) id = window.setInterval(sync, 1000);
      }
    };
    syncTimer();
    document.addEventListener("visibilitychange", syncTimer);
    return () => {
      document.removeEventListener("visibilitychange", syncTimer);
      if (id !== null) window.clearInterval(id);
    };
  }, [startedAt]);
  const hrs = Math.floor(elapsedSec / 3600);
  const mins = Math.floor((elapsedSec % 3600) / 60);
  const secs = elapsedSec % 60;
  const formatted =
    hrs > 0
      ? `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return (
    <div
      className="inline-flex items-center gap-1 sm:gap-1.5 px-1 sm:px-2 text-[11px] sm:text-[13px] font-medium tabular-nums text-zinc-300 sm:text-zinc-200 shrink-0"
      title={`Длительность звонка: ${formatCallDuration(elapsedSec)}`}
    >
      <Timer className="hidden sm:block h-3.5 w-3.5 text-zinc-400" />
      <span>{formatted}</span>
    </div>
  );
});

const MicLevelMeter = memo(function MicLevelMeter({
  track,
  enabled,
}: {
  track: MediaStreamTrack | null;
  enabled: boolean;
}) {
  const micLevel = useAudioLevel(enabled ? track : null, enabled);
  const isLocalSpeaking = enabled && micLevel.level > 0.08;
  return (
    <>
      {isLocalSpeaking && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 bottom-0 h-[2.5px] rounded-t-full bg-emerald-400/95 shadow-[0_0_6px_rgba(52,211,153,0.85)]"
        />
      )}
      <span data-testid="in-call-mic-level" aria-hidden="true" className="sr-only">
        {MINI_METER_INDICES.map((barIdx) => (
          <span key={barIdx}>{Math.round((micLevel.bars[barIdx] ?? 0) * 100)}</span>
        ))}
      </span>
    </>
  );
});

const MicSettingsPopover = memo(function MicSettingsPopover({
  micStreamTrack,
  open,
  ...props
}: Omit<DeviceSettingsPopoverProps, "kind" | "micLevel"> & {
  micStreamTrack: MediaStreamTrack | null;
}) {
  const micLevel = useAudioLevel(open ? micStreamTrack : null, open && props.micEnabled);
  return open ? (
    <Suspense fallback={null}>
      <DeviceSettingsPopover kind="mic" open={open} micLevel={micLevel} {...props} />
    </Suspense>
  ) : null;
});

function ToolbarSplitBtn(p: {
  testId: string;
  chevronTestId: string;
  active: boolean;
  busy: boolean;
  disabled: boolean;
  title: string;
  chevronLabel: string;
  chevronTitle: string;
  popoverOpen: boolean;
  activeBg: string;
  activeHoverBg: string;
  inactiveBg?: string;
  inactiveHoverBg?: string;
  label: string;
  hideOnMobile?: boolean;
  hideChevronOnMobile?: boolean;
  popover: ReactNode;
  children: ReactNode;
  onToggle: () => void;
  onTogglePopover: () => void;
}) {
  return (
    <div
      className={`relative ${p.hideOnMobile ? "hidden sm:flex" : "flex"} flex-col items-center gap-1`}
    >
      {p.popover}
      <div
        className={`inline-flex h-12 sm:h-11 items-center overflow-hidden rounded-xl border transition ${p.active ? `${p.activeBg} border-white/[0.20]` : `${p.inactiveBg ?? "bg-transparent text-zinc-400"} border-white/[0.10]`}`}
      >
        <button
          type="button"
          data-testid={p.testId}
          data-active={p.active ? "true" : "false"}
          aria-pressed={p.active}
          onClick={p.onToggle}
          disabled={p.busy || p.disabled}
          title={p.title}
          className={`relative inline-flex h-full items-center justify-center gap-1.5 px-3.5 transition disabled:opacity-40 cursor-pointer ${p.active ? p.activeHoverBg : (p.inactiveHoverBg ?? "hover:bg-white/[0.06] hover:text-zinc-200")}`}
        >
          {p.children}
        </button>
        <button
          type="button"
          data-testid={p.chevronTestId}
          aria-expanded={p.popoverOpen}
          aria-label={p.chevronLabel}
          title={p.chevronTitle}
          onClick={(e) => {
            e.stopPropagation();
            p.onTogglePopover();
          }}
          className={`${p.hideChevronOnMobile ? "hidden sm:inline-flex" : "inline-flex"} h-full w-9 sm:w-8 items-center justify-center border-l border-white/12 transition cursor-pointer ${p.popoverOpen ? "bg-accent/25 text-blue-200" : p.active ? `${p.activeHoverBg} text-white/90` : "hover:bg-white/[0.06] text-zinc-400 hover:text-zinc-200"}`}
        >
          <ChevronUp
            className={`h-3.5 w-3.5 transition-transform duration-150 ${p.popoverOpen ? "rotate-180" : ""}`}
          />
        </button>
      </div>
      <span className="text-[10px] sm:text-[11px] font-medium text-zinc-300 whitespace-nowrap">
        {p.label}
      </span>
    </div>
  );
}

export function MeetingHeaderAndBanners() {
  const c = useMeetingCtx();
  const isDesktopCall = useIsDesktopCall();
  const { session, canMinimize, onMinimize, directCallId, directCallRinging } = c.outerProps;
  const [recMenuOpen, setRecMenuOpen] = useState(false);
  const recMenuRef = useRef<HTMLDivElement | null>(null);
  useDismissible(recMenuOpen, () => setRecMenuOpen(false), [recMenuRef]);
  useEffect(() => {
    if (c.recordingActive) setRecMenuOpen(false);
  }, [c.recordingActive]);

  const isConn = c.connectionState === ConnectionState.Connected;
  const showReconnect =
    c.reconnectPhase === "reconnecting" ||
    c.reconnectPhase === "offline" ||
    c.reconnectPhase === "duplicate" ||
    (!isConn && c.reconnectPhase === "disconnected");
  const togglePanel = (p: "chat" | "participants" | "plushkin" | "breakouts") =>
    c.setRightPanel((prev) => (prev === p ? null : p));

  return (
    <>
      <header className="lsm-cinema-dark relative z-30 flex h-13 shrink-0 items-center justify-between gap-1.5 sm:gap-3 border-b border-white/[0.07] bg-surface-subtle px-2.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5 overflow-hidden">
          {canMinimize && onMinimize && (
            <button
              type="button"
              data-testid="minimize-call-btn"
              onClick={() => {
                c.setOpenPopover(null);
                setRecMenuOpen(false);
                onMinimize();
              }}
              title="Свернуть созвон (перейти к чатам и встречам)"
              aria-label="Свернуть созвон"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.1] hover:text-white transition cursor-pointer"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Свернуть</span>
            </button>
          )}
          <h1 className="truncate text-[14px] sm:text-[15px] font-semibold tracking-tight text-white">
            {c.meetingTitle}
          </h1>
          <span className="sm:hidden h-3.5 w-px shrink-0 bg-white/15" aria-hidden="true" />
          {c.reconnectPhase === "offline" ? (
            <span
              data-testid="rtc-status"
              data-connection-phase="offline"
              title="Нет сети"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300"
            >
              <WifiOff className="h-3 w-3" />
              <span className="hidden sm:inline">Нет сети</span>
            </span>
          ) : isConn && c.reconnectPhase !== "reconnecting" ? (
            <span
              data-testid="rtc-status"
              data-connection-phase={c.reconnectPhase}
              title="Стабильное подключение"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full sm:bg-emerald-500/10 sm:px-2 sm:py-0.5 text-[11px] font-medium text-emerald-400"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span className="hidden sm:inline">Подключено</span>
            </span>
          ) : c.reconnectPhase === "reconnecting" ||
            c.connectionState === ConnectionState.Reconnecting ||
            c.connectionState === ConnectionState.Connecting ? (
            <span
              data-testid="rtc-status"
              data-connection-phase={c.reconnectPhase}
              title={
                c.connectionState === ConnectionState.Reconnecting ||
                c.reconnectPhase === "reconnecting"
                  ? "Переподключение..."
                  : "Подключение..."
              }
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300"
            >
              <RefreshCw className="h-3 w-3 animate-spin" />
              <span className="hidden sm:inline">
                {c.connectionState === ConnectionState.Reconnecting ||
                c.reconnectPhase === "reconnecting"
                  ? "Переподключение..."
                  : "Подключение..."}
              </span>
            </span>
          ) : (
            <span
              data-testid="rtc-status"
              data-connection-phase={c.reconnectPhase}
              title="Отключено"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
              <span className="hidden sm:inline">Отключено</span>
            </span>
          )}
          <span
            data-testid="wake-lock-status"
            data-wake-lock-active={c.wakeLock.active ? "true" : "false"}
            data-wake-lock-mode={c.wakeLock.mode}
            className="sr-only"
          >
            {c.wakeLock.active ? "Экран удерживается активным" : "Удержание экрана не активно"}
          </span>
          {directCallRinging && c.participants.length < 2 && (
            <span
              data-testid="direct-call-ringing-badge"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white/[0.07] px-2.5 py-0.5 text-xs font-medium text-zinc-200 animate-pulse"
            >
              <Phone className="h-3 w-3 text-emerald-400" />
              <span className="hidden sm:inline">Вызов собеседника...</span>
              <span className="sm:hidden">Вызов...</span>
            </span>
          )}
          {c.recordingActive && (
            <span
              data-testid="recording-active-badge"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-rose-500/20 px-2 py-0.5 text-[11px] font-medium text-rose-200"
            >
              <Circle className="h-2 w-2 fill-rose-500 text-rose-500 animate-pulse" />
              {c.recordingMode === "audio_only"
                ? "REC • Аудио"
                : c.recordingLayout === "speaker"
                  ? "REC • Спикер"
                  : "REC • Сетка"}
            </span>
          )}
          {c.aiActive && c.plushkin.activeAgent && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-zinc-200">
              <Sparkles className="h-3 w-3 text-blue-400" />
              <span className="hidden sm:inline">{c.plushkin.activeAgent.displayName}</span>
            </span>
          )}
          {!c.canPlayAudio && isConn && (
            <button
              {...c.startAudioProps}
              data-testid="unlock-audio-btn-header"
              className="hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Включить звук
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 text-zinc-200">
          <CallDurationBadge startedAt={c.callStartedAt} />
          <span className="hidden sm:block mx-1.5 h-4 w-px bg-white/18" aria-hidden="true" />
          {c.isEmployee && c.userToken && (
            <button
              type="button"
              data-testid="invite-to-call-btn"
              onClick={() => c.setInviteModalOpen(true)}
              title="Позвонить коллеге и добавить в созвон"
              aria-label="Позвонить коллеге и добавить в созвон"
              className={`relative hidden sm:inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition cursor-pointer ${c.inviteModalOpen || c.ringingInvites.length > 0 ? "border-sky-400/35 bg-sky-500/20 text-sky-300 hover:bg-sky-500/30" : "border-white/[0.09] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09]"}`}
            >
              <UserPlus className="h-[16px] w-[16px]" />
              <span className="hidden md:inline">Пригласить</span>
              {c.ringingInvites.length > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold text-white animate-pulse">
                  {c.ringingInvites.length}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            data-testid="copy-invite-link-btn"
            onClick={c.onCopyInviteLink}
            title={c.copied ? "Ссылка скопирована" : "Скопировать ссылку на встречу"}
            aria-label={c.copied ? "Ссылка скопирована" : "Скопировать ссылку на встречу"}
            className={`hidden sm:inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border text-xs font-medium transition cursor-pointer ${c.copied ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-400" : "border-white/[0.09] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09]"}`}
          >
            {c.copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
          </button>
          {!isDesktopCall && (
            <>
              <button
                type="button"
                data-testid="participant-count"
                onClick={() => togglePanel("participants")}
                title="Участники (P)"
                className={`relative inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2 text-[13px] font-medium transition cursor-pointer ${c.rightPanel === "participants" ? "border-white/20 bg-white/14 text-white" : "border-white/[0.09] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09]"}`}
              >
                <Users className="h-[18px] w-[18px]" />
                <span className="sr-only">Участников: </span>
                <span className="tabular-nums">{c.participants.length}</span>
                {c.isHost && c.lobbyRequests.length > 0 && (
                  <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-400" />
                )}
              </button>
              <button
                type="button"
                data-testid="toggle-chat-btn"
                onClick={() => togglePanel("chat")}
                title="Чат (C)"
                aria-label={
                  c.unreadChatCount > 0 ? `Чат (непрочитанных: ${c.unreadChatCount})` : "Чат"
                }
                className={`relative inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border text-[13px] font-medium transition cursor-pointer ${c.rightPanel === "chat" ? "border-white/20 bg-white/14 text-white" : "border-white/[0.09] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09]"}`}
              >
                <MessageCircle className="h-[17px] w-[17px]" />
                {c.unreadChatCount > 0 && (
                  <span
                    data-testid="meeting-chat-unread-badge"
                    className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold leading-none text-white shadow ring-2 ring-surface tabular-nums"
                  >
                    {c.unreadChatCount > 99 ? "99+" : c.unreadChatCount}
                  </span>
                )}
              </button>
            </>
          )}
          {c.showBreakoutButton && (
            <button
              type="button"
              data-testid="toggle-breakouts-btn"
              onClick={() => togglePanel("breakouts")}
              title="Сессионные залы"
              aria-label="Сессионные залы"
              className={`relative hidden sm:inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition cursor-pointer ${c.rightPanel === "breakouts" ? "bg-white/[0.14] text-white" : c.isBreakoutActive ? "bg-sky-500/15 text-sky-200 hover:bg-sky-500/25" : "text-zinc-300 hover:bg-white/[0.08] hover:text-white"}`}
            >
              <Layers className="h-[17px] w-[17px]" />
              <span className="hidden md:inline">Залы</span>
              {c.isBreakoutActive && (c.breakout.breakoutSession?.rooms.length ?? 0) > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500/30 px-1 text-[10px] font-semibold tabular-nums text-sky-100">
                  {c.breakout.breakoutSession?.rooms.length}
                </span>
              )}
              {c.canModerateMeeting && c.openHelpRequests.length > 0 && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-400" />
              )}
            </button>
          )}
          {c.isHost && (
            <div ref={recMenuRef} className="relative hidden sm:block">
              <button
                type="button"
                data-testid="toggle-recording-btn"
                onClick={() =>
                  c.recordingActive && c.recordingMode === "audio_only"
                    ? c.onStopRecording()
                    : setRecMenuOpen((p) => !p)
                }
                disabled={c.recordingBusy}
                title={
                  c.recordingActive
                    ? c.recordingMode === "audio_only"
                      ? "Остановить запись"
                      : "Управление видеозаписью (раскладка / стоп)"
                    : "Начать серверную запись"
                }
                aria-label={c.recordingActive ? "Управление записью" : "Начать запись"}
                aria-expanded={recMenuOpen}
                className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition cursor-pointer disabled:opacity-40 ${c.recordingActive ? "border-rose-500/40 bg-rose-500/20 text-rose-400 hover:bg-rose-500/30" : recMenuOpen ? "border-white/20 bg-white/14 text-white" : "border-white/[0.09] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09]"}`}
              >
                <CircleDot
                  className={`h-[17px] w-[17px] ${c.recordingActive ? "animate-pulse" : ""}`}
                />
                <span className="hidden lg:inline">
                  {c.recordingActive ? "Идёт запись" : "Запись"}
                </span>
              </button>
              {recMenuOpen && (
                <div
                  data-testid="recording-mode-menu"
                  className="animate-lsm-popover absolute right-0 top-11 z-50 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-white/12 bg-surface/95 p-2 shadow-2xl backdrop-blur-xl"
                >
                  {c.recordingActive ? (
                    <>
                      <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Раскладка видеозаписи
                      </div>
                      <div className="space-y-1">
                        {[
                          {
                            layout: "smart" as const,
                            id: "smart",
                            label: "Сетка + экран",
                            hint: "Плитки участников, при шаре — экран 80% + колонка",
                            icon: <LayoutGrid className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />,
                            activeCls: "bg-sky-500/18 text-sky-100 ring-1 ring-sky-400/30",
                            checkCls: "text-sky-400",
                          },
                          {
                            layout: "speaker" as const,
                            id: "speaker",
                            label: "Активный докладчик",
                            hint: "Крупно говорящий, при шаре — экран + спикер",
                            icon: <Users className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />,
                            activeCls:
                              "bg-emerald-500/18 text-emerald-100 ring-1 ring-emerald-400/30",
                            checkCls: "text-emerald-400",
                          },
                        ].map((opt) => {
                          const selected = (c.recordingLayout ?? "smart") === opt.layout;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`switch-recording-layout-${opt.id}-btn`}
                              disabled={c.recordingBusy || c.recordingLayout === opt.layout}
                              onClick={() => {
                                setRecMenuOpen(false);
                                c.onChangeRecordingLayout(opt.layout);
                              }}
                              className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition cursor-pointer disabled:opacity-70 ${selected ? opt.activeCls : "hover:bg-white/[0.08] text-zinc-200"}`}
                            >
                              {opt.icon}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1.5 text-xs font-medium">
                                  <span>{opt.label}</span>
                                  {selected && <Check className={`h-3.5 w-3.5 ${opt.checkCls}`} />}
                                </div>
                                <div className="text-[11px] text-zinc-400">{opt.hint}</div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-2 border-t border-white/10 pt-2">
                        <button
                          type="button"
                          data-testid="stop-recording-menu-btn"
                          disabled={c.recordingBusy}
                          onClick={() => {
                            setRecMenuOpen(false);
                            c.onStopRecording();
                          }}
                          className="flex w-full items-center justify-center gap-2 rounded-lg bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/30 cursor-pointer disabled:opacity-50"
                        >
                          <CircleDot className="h-3.5 w-3.5" />
                          Остановить запись
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Серверная запись встречи
                      </div>
                      <div className="space-y-1">
                        {[
                          {
                            testId: "start-recording-audio-video-btn",
                            mode: "audio_video" as const,
                            layout: "smart" as const,
                            icon: <LayoutGrid className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />,
                            title: "Видео • Сетка + экран",
                            hint: "MP4 • плитки с говорящим, при шаре — экран 80% + колонка",
                            badgeCls: "bg-sky-500/20 text-sky-300",
                            isDef:
                              (session.meeting.recordingMode ?? "audio_video") === "audio_video" &&
                              (session.meeting.recordingLayout ?? "smart") === "smart",
                          },
                          {
                            testId: "start-recording-speaker-btn",
                            mode: "audio_video" as const,
                            layout: "speaker" as const,
                            icon: <Video className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />,
                            title: "Видео • Активный докладчик",
                            hint: "MP4 • крупно спикер + лента, при шаре — экран + спикер",
                            badgeCls: "bg-indigo-500/20 text-indigo-300",
                            isDef:
                              (session.meeting.recordingMode ?? "audio_video") === "audio_video" &&
                              session.meeting.recordingLayout === "speaker",
                          },
                          {
                            testId: "start-recording-audio-only-btn",
                            mode: "audio_only" as const,
                            layout: undefined,
                            icon: <Mic className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />,
                            title: "Только звук",
                            hint: "MP3 • только аудиодорожка на сервере",
                            badgeCls: "bg-emerald-500/20 text-emerald-300",
                            isDef: session.meeting.recordingMode === "audio_only",
                          },
                        ].map((opt) => (
                          <button
                            key={opt.testId}
                            type="button"
                            data-testid={opt.testId}
                            disabled={c.recordingBusy}
                            onClick={() => {
                              setRecMenuOpen(false);
                              c.onStartRecording(opt.mode, opt.layout);
                            }}
                            className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/[0.08] cursor-pointer disabled:opacity-50"
                          >
                            {opt.icon}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
                                <span>{opt.title}</span>
                                {opt.isDef && (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] ${opt.badgeCls}`}
                                  >
                                    по умолч.
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-400">{opt.hint}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            data-testid="open-media-settings"
            onClick={() => {
              c.setOpenPopover(null);
              c.setMediaModalOpen(true);
            }}
            title="Настройки"
            aria-label="Настройки"
            className={`relative hidden sm:inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border transition cursor-pointer ${c.mediaModalOpen ? "border-white/20 bg-white/14 text-white" : "border-white/[0.09] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09]"}`}
          >
            <Settings className="h-[18px] w-[18px]" />
            {c.mediaConfig.backgroundEffect.mode !== "none" && (
              <span
                aria-hidden="true"
                className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-sky-400"
              />
            )}
          </button>
        </div>
      </header>

      {c.isHost && !directCallId && c.lobbyRequests.length > 0 && (
        <div
          data-testid="lobby-banner"
          className="mx-5 mb-2 flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-950/50 px-4 py-2.5 text-xs text-amber-100 shrink-0"
        >
          {c.lobbyRequests.map((req) => (
            <div key={req.id} className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2">
                <Shield className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  Гость <strong className="text-white">{req.displayName}</strong> ожидает допуска во
                  встречу
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="lobby-admit-btn"
                  disabled={c.resolvingLobbyId === req.id}
                  onClick={() => c.onAdmitGuest(req.id)}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 transition cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  Допустить
                </button>
                <button
                  type="button"
                  data-testid="lobby-reject-btn"
                  disabled={c.resolvingLobbyId === req.id}
                  onClick={() => c.onRejectGuest(req.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-950/60 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-900/60 disabled:opacity-50 transition cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  Отклонить
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!c.canPlayAudio && isConn && (
        <div
          data-testid="unlock-audio-banner"
          className="mx-3 sm:mx-5 mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/75 px-3.5 py-2 text-xs text-amber-100 shrink-0"
        >
          <span className="inline-flex items-center gap-2">
            <Volume2 className="h-4 w-4 shrink-0 text-amber-400" />
            <span>Браузер приостановил звук собеседников</span>
          </span>
          <button
            {...c.startAudioProps}
            data-testid="unlock-audio-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition cursor-pointer"
          >
            <Volume2 className="h-3.5 w-3.5" />
            Включить звук
          </button>
        </div>
      )}
      {showReconnect && (
        <div
          data-testid="reconnect-banner"
          data-reconnect-phase={c.reconnectPhase}
          role="status"
          className={`lsm-cinema-dark mx-3 sm:mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs shrink-0 ${c.reconnectPhase === "offline" || c.reconnectPhase === "duplicate" ? "border-rose-500/35 bg-rose-950/75 text-rose-100" : "border-amber-500/35 bg-amber-950/70 text-amber-100"}`}
        >
          <span className="inline-flex items-center gap-2">
            {c.reconnectPhase === "offline" ? (
              <WifiOff className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${c.reconnectPhase === "reconnecting" || c.reconnectBusy ? "animate-spin text-amber-300" : "text-rose-300"}`}
              />
            )}
            <span>
              {c.reconnectMessage ||
                (c.reconnectPhase === "offline"
                  ? "Нет подключения к интернету — переподключимся автоматически при появлении сети."
                  : c.reconnectPhase === "reconnecting"
                    ? c.reconnectAttempt > 0
                      ? `Связь прервалась — автоматическое переподключение (попытка ${c.reconnectAttempt})…`
                      : "Восстанавливаем соединение со звонком…"
                    : "Соединение прервано.")}
            </span>
          </span>
          <button
            type="button"
            data-testid="manual-reconnect-btn"
            onClick={c.onManualReconnect}
            disabled={c.reconnectBusy}
            className="inline-flex items-center gap-1.5 rounded-full bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${c.reconnectBusy ? "animate-spin" : ""}`} />
            {c.reconnectPhase === "duplicate" ? "Вернуть звонок сюда" : "Переподключиться"}
          </button>
        </div>
      )}
      {c.actionError && (
        <div
          role="alert"
          data-testid="call-action-error"
          className="lsm-cinema-dark mx-3 sm:mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-950/80 px-3.5 py-2 text-xs text-rose-200 shrink-0"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            {c.actionError}
          </span>
          <div className="flex items-center gap-2">
            {c.micRecoveryPrompt && isConn && (
              <button
                type="button"
                data-testid="retry-mic-btn"
                disabled={c.micBusy}
                onClick={c.handleRestartMic}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50 transition cursor-pointer"
              >
                <Mic className="h-3 w-3" />
                {c.micBusy ? "Включаем..." : "Повторить"}
              </button>
            )}
            <button
              type="button"
              onClick={c.clearActionError}
              className="text-rose-300 hover:text-white underline cursor-pointer"
            >
              Скрыть
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function MeetingToolbar() {
  const c = useMeetingCtx();
  const isDesktopCall = useIsDesktopCall();
  const connected = c.connectionState === ConnectionState.Connected;
  const togglePanel = (p: "chat" | "participants" | "plushkin" | "breakouts") =>
    c.setRightPanel((prev) => (prev === p ? null : p));
  const togglePopover = (t: Exclude<OpenPopover, null>) =>
    c.setOpenPopover((prev) => (prev === t ? null : t));
  const layoutModes = [
    ["grid", "Сетка", LayoutGrid],
    ["speaker", "Докладчик", User],
  ] as const;

  return (
    <footer
      ref={c.bottomBarRef}
      className="lsm-cinema-dark relative flex sm:grid sm:grid-cols-[1fr_auto_1fr] shrink-0 items-center justify-center gap-2 border-t border-white/[0.07] bg-surface-subtle px-3 sm:px-6 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-3.5"
    >
      <div className="hidden sm:flex items-center gap-2 sm:justify-self-start">
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            data-testid="raise-hand-btn"
            data-active={c.handRaised ? "true" : "false"}
            aria-pressed={c.handRaised}
            onClick={c.toggleRaiseHand}
            disabled={!connected}
            title={c.handRaised ? "Опустить руку (H)" : "Поднять руку (H)"}
            aria-label={c.handRaised ? "Опустить руку" : "Поднять руку"}
            className={`flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] transition active:scale-95 disabled:opacity-40 cursor-pointer ${c.handRaised ? "border-amber-400/50 bg-amber-500 text-zinc-950 hover:bg-amber-400" : "bg-surface-elevated text-zinc-100 hover:bg-surface-hover"}`}
          >
            <Hand className="h-[18px] w-[18px]" />
          </button>
          <span className="hidden sm:block text-[11px] font-medium text-zinc-300 whitespace-nowrap">
            Рука
          </span>
        </div>
        <div className="relative flex flex-col items-center gap-1">
          {c.openPopover === "reactions" && (
            <div
              data-testid="call-reactions-tray"
              className="animate-lsm-popover absolute bottom-full left-0 z-50 mb-3 flex flex-col items-start gap-2"
            >
              {c.showFullCallEmojiPicker && (
                <Suspense fallback={null}>
                  <FullEmojiPicker
                    compact
                    onSelect={(emoji) => {
                      c.sendReaction(emoji);
                      c.setShowFullCallEmojiPicker(false);
                      c.setOpenPopover(null);
                    }}
                    onClose={() => c.setShowFullCallEmojiPicker(false)}
                  />
                </Suspense>
              )}
              <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-surface px-2 py-1.5 shadow-2xl shadow-black/80">
                {CALL_REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    data-testid={`call-react-${emoji}`}
                    onClick={() => {
                      recordRecentEmoji(emoji);
                      c.sendReaction(emoji);
                      c.setOpenPopover(null);
                    }}
                    title={`Реакция ${emoji}`}
                    aria-label={`Реакция ${emoji}`}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-xl transition-transform duration-150 hover:scale-120 hover:bg-white/10 active:scale-95 cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="call-react-more-btn"
                  title="Все эмодзи"
                  aria-label="Выбрать любую реакцию из полного набора эмодзи"
                  aria-expanded={c.showFullCallEmojiPicker}
                  onClick={() => c.setShowFullCallEmojiPicker((x) => !x)}
                  className={`ml-0.5 flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${c.showFullCallEmojiPicker ? "border-sky-400/50 bg-sky-500/20 text-sky-200" : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/15 hover:text-white"}`}
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          <button
            type="button"
            data-testid="call-reactions-btn"
            aria-expanded={c.openPopover === "reactions"}
            onClick={() => togglePopover("reactions")}
            disabled={!connected}
            title="Реакция"
            aria-label="Реакция"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] transition active:scale-95 disabled:opacity-40 cursor-pointer ${c.openPopover === "reactions" ? "border-white/20 bg-white/15 text-white" : "bg-surface-elevated text-zinc-100 hover:bg-surface-hover"}`}
          >
            <SmilePlus className="h-[18px] w-[18px]" />
          </button>
          <span className="hidden sm:block text-[11px] font-medium text-zinc-300 whitespace-nowrap">
            Реакция
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2.5 sm:justify-self-center">
        <ToolbarSplitBtn
          testId="toggle-mic"
          chevronTestId={isDesktopCall ? "mic-settings-chevron" : "mic-settings-chevron-desktop"}
          active={c.isMicrophoneEnabled}
          busy={c.micBusy}
          disabled={!connected}
          title={`${c.isMicrophoneEnabled ? "Выключить микрофон" : "Включить микрофон"}${c.micHotkeyLabel ? ` (${c.micHotkeyLabel})` : ""}`}
          chevronLabel="Настройки микрофона и выбор источника"
          chevronTitle="Настройки микрофона и выбор источника"
          popoverOpen={c.openPopover === "mic"}
          activeBg="bg-[#323a4b] text-white"
          activeHoverBg="hover:bg-[#3d465a]"
          inactiveBg="bg-rose-600/90 text-white"
          inactiveHoverBg="hover:bg-rose-500"
          label="Микрофон"
          hideChevronOnMobile
          onToggle={c.toggleMic}
          onTogglePopover={() => togglePopover("mic")}
          popover={
            <MicSettingsPopover
              open={c.openPopover === "mic"}
              onClose={() => c.setOpenPopover(null)}
              config={c.mediaConfig}
              onChangeConfig={c.onModalConfigChange}
              micEnabled={c.isMicrophoneEnabled}
              micStreamTrack={c.micStreamTrack}
              noiseBusy={c.noiseBusy}
              noiseWarning={c.noiseWarning}
              micBusy={c.micBusy}
              onRestartMic={c.handleRestartMic}
              onOpenFullSettings={() => c.setMediaModalOpen(true)}
            />
          }
        >
          {c.isMicrophoneEnabled ? (
            <Mic className="h-[18px] w-[18px]" />
          ) : (
            <MicOff className="h-[18px] w-[18px]" />
          )}
          <span className="sr-only">
            {c.isMicrophoneEnabled ? "Микрофон вкл" : "Микрофон выкл"}
          </span>
          <MicLevelMeter track={c.micStreamTrack} enabled={c.isMicrophoneEnabled} />
        </ToolbarSplitBtn>

        <ToolbarSplitBtn
          testId="toggle-camera"
          chevronTestId="camera-settings-chevron"
          active={c.isCameraEnabled}
          busy={c.camBusy}
          disabled={!connected}
          title={c.isCameraEnabled ? "Выключить камеру (V)" : "Включить камеру (V)"}
          chevronLabel="Настройки камеры и выбор источника"
          chevronTitle="Настройки камеры и выбор источника"
          popoverOpen={c.openPopover === "camera"}
          activeBg="bg-[#323a4b] text-white"
          activeHoverBg="hover:bg-[#3d465a]"
          inactiveBg="bg-rose-600/90 text-white"
          inactiveHoverBg="hover:bg-rose-500"
          label="Камера"
          hideChevronOnMobile
          onToggle={c.toggleCamera}
          onTogglePopover={() => togglePopover("camera")}
          popover={
            c.openPopover === "camera" ? (
              <Suspense fallback={null}>
                <DeviceSettingsPopover
                  kind="camera"
                  open
                  onClose={() => c.setOpenPopover(null)}
                  config={c.mediaConfig}
                  onChangeConfig={c.onModalConfigChange}
                  micEnabled={c.isMicrophoneEnabled}
                  micLevel={IDLE_AUDIO_LEVEL}
                  cameraEnabled={c.isCameraEnabled}
                  cameraVideoTrack={c.localCamVideoTrack ?? null}
                  effectBusy={c.effectBusy}
                  streamBusy={c.camStreamBusy}
                  streamWarning={c.streamWarning}
                  onOpenFullSettings={() => c.setMediaModalOpen(true)}
                />
              </Suspense>
            ) : null
          }
        >
          {c.isCameraEnabled ? (
            <Video className="h-[18px] w-[18px]" />
          ) : (
            <VideoOff className="h-[18px] w-[18px]" />
          )}
          <span className="sr-only">{c.isCameraEnabled ? "Камера вкл" : "Включить камеру"}</span>
        </ToolbarSplitBtn>

        <ToolbarSplitBtn
          testId="toggle-screen"
          chevronTestId="screen-settings-chevron"
          hideOnMobile
          active={c.isScreenShareEnabled}
          busy={c.screenBusy}
          disabled={!connected}
          title={`${c.isScreenShareEnabled ? "Остановить демонстрацию" : "Демонстрация экрана"} (S) · ${c.resolvedScreenProfile.label} (${getVideoResolutionSpec(c.resolvedScreenProfile.resolutionId).shortLabel} ${c.resolvedScreenProfile.frameRate}fps)`}
          chevronLabel="Настройки качества демонстрации экрана"
          chevronTitle="Настройки разрешения, частоты кадров и пресета показа экрана"
          popoverOpen={c.openPopover === "screen"}
          activeBg="bg-blue-600 text-white"
          activeHoverBg="hover:bg-blue-500"
          label="Экран"
          onToggle={c.toggleScreenShare}
          onTogglePopover={() => togglePopover("screen")}
          popover={
            c.openPopover === "screen" ? (
              <Suspense fallback={null}>
                <DeviceSettingsPopover
                  kind="screen"
                  open
                  onClose={() => c.setOpenPopover(null)}
                  config={c.mediaConfig}
                  onChangeConfig={c.onModalConfigChange}
                  micEnabled={c.isMicrophoneEnabled}
                  micLevel={IDLE_AUDIO_LEVEL}
                  screenShareEnabled={c.isScreenShareEnabled}
                  screenVideoTrack={c.localScreenVideoTrack ?? null}
                  streamBusy={c.screenStreamBusy}
                  streamWarning={c.streamWarning}
                  onStartScreenShare={c.toggleScreenShare}
                  onOpenFullSettings={() => c.setMediaModalOpen(true)}
                />
              </Suspense>
            ) : null
          }
        >
          {c.isScreenShareEnabled ? (
            <MonitorOff className="h-[18px] w-[18px]" />
          ) : (
            <MonitorUp className="h-[18px] w-[18px]" />
          )}
          {c.isScreenShareEnabled && (
            <span
              data-testid="screen-active-profile-pill"
              className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-white/95"
            >
              {getVideoResolutionSpec(c.resolvedScreenProfile.resolutionId).shortLabel}·
              {c.resolvedScreenProfile.frameRate}
            </span>
          )}
          <span className="sr-only">Демонстрация</span>
        </ToolbarSplitBtn>

        {!isDesktopCall && (
          <div className="sm:hidden flex flex-col items-center gap-1">
            <button
              type="button"
              data-testid="mic-settings-chevron"
              aria-expanded={c.openPopover === "mic"}
              onClick={() => togglePopover("mic")}
              title="Настройки звука и выбор устройств"
              aria-label="Настройки звука и выбор устройств"
              className={`flex h-12 w-12 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${c.openPopover === "mic" ? "border-accent/65 bg-accent/20 text-blue-200" : c.canPlayAudio ? "border-white/[0.24] bg-[#323a4b] text-white hover:bg-[#3d465a]" : "border-amber-400/50 bg-amber-500/20 text-amber-200"}`}
            >
              <Volume2 className="h-[18px] w-[18px]" />
            </button>
            <span className="text-[10px] font-medium text-zinc-300 whitespace-nowrap">Динамик</span>
          </div>
        )}

        <div className="relative ml-1 sm:ml-2 pl-2.5 sm:pl-3.5 border-l border-white/12 flex flex-col items-center gap-1">
          {c.breakout.activeBreakoutRoomId !== null && (
            <BreakoutLeavePopover
              open={c.openPopover === "leave"}
              activeRoomName={c.breakout.activeBreakoutRoomName}
              switchingRoom={Boolean(c.breakout.switchingRoomLabel)}
              onReturnToMain={() => {
                c.setOpenPopover(null);
                void c.breakout.joinBreakoutRoom(null).catch(() => {});
              }}
              onLeaveMeeting={() => {
                c.setOpenPopover(null);
                c.handleLeaveClick();
              }}
              onClose={() => c.setOpenPopover(null)}
            />
          )}
          <button
            type="button"
            data-testid="leave-meeting"
            aria-expanded={
              c.breakout.activeBreakoutRoomId !== null ? c.openPopover === "leave" : undefined
            }
            onClick={() =>
              c.breakout.activeBreakoutRoomId !== null
                ? togglePopover("leave")
                : c.handleLeaveClick()
            }
            title="Покинуть"
            className="inline-flex h-12 sm:h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 sm:px-6 text-xs font-medium text-white hover:bg-rose-500 transition active:scale-95 cursor-pointer"
          >
            <Phone className="h-[18px] w-[18px] rotate-[135deg]" />
            <span className="sr-only">Покинуть</span>
          </button>
          <span className="text-[10px] sm:text-[11px] font-medium text-zinc-300 whitespace-nowrap">
            Покинуть
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:justify-self-end">
        {isDesktopCall && (
          <>
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                data-testid="participant-count"
                onClick={() => togglePanel("participants")}
                title="Участники (P)"
                className={`relative flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 transition active:scale-95 cursor-pointer ${c.rightPanel === "participants" ? "border-accent/55 bg-accent/20 text-blue-300" : "border-white/[0.08] bg-surface-elevated text-zinc-100 hover:bg-surface-hover"}`}
              >
                <Users className="h-[18px] w-[18px]" />
                <span className="sr-only">Участников: </span>
                <span className="text-xs font-semibold tabular-nums">{c.participants.length}</span>
                {c.isHost && c.lobbyRequests.length > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400" />
                )}
              </button>
              <span className="text-[11px] font-medium text-zinc-300 whitespace-nowrap">
                Участники
              </span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                data-testid="toggle-chat-btn"
                onClick={() => togglePanel("chat")}
                title="Чат (C)"
                aria-label={
                  c.unreadChatCount > 0 ? `Чат (непрочитанных: ${c.unreadChatCount})` : "Чат"
                }
                className={`relative flex h-11 w-11 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${c.rightPanel === "chat" ? "border-accent/55 bg-accent/20 text-blue-300" : "border-white/[0.08] bg-surface-elevated text-zinc-100 hover:bg-surface-hover"}`}
              >
                <MessageCircle className="h-[18px] w-[18px]" />
                {c.unreadChatCount > 0 && (
                  <span
                    data-testid="meeting-chat-unread-badge"
                    className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold leading-none text-white shadow ring-2 ring-surface tabular-nums"
                  >
                    {c.unreadChatCount > 99 ? "99+" : c.unreadChatCount}
                  </span>
                )}
              </button>
              <span className="text-[11px] font-medium text-zinc-300 whitespace-nowrap">Чат</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                data-testid="toggle-plushkin-btn"
                onClick={() => togglePanel("plushkin")}
                title={
                  c.plushkin.activeAgent
                    ? `Плюшкин (${c.plushkin.activeAgent.mode === "active_voice" ? "Активный" : "Протокол"}) (A)`
                    : "Ассистент Плюшкин (A)"
                }
                aria-label="Ассистент Плюшкин"
                className={`relative flex h-11 w-11 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${c.rightPanel === "plushkin" ? "border-accent/55 bg-accent/20 text-blue-300" : c.plushkin.activeAgent ? "border-sky-400/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25" : "border-white/[0.08] bg-surface-elevated text-zinc-100 hover:bg-surface-hover"}`}
              >
                <Sparkles className="h-[18px] w-[18px]" />
                {c.plushkin.activeAgent && (
                  <span
                    className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${c.plushkin.activeAgent.status === "speaking" || c.plushkin.activeAgent.status === "thinking" ? "bg-blue-400 animate-ping" : "bg-emerald-400"}`}
                  />
                )}
              </button>
              <span className="text-[11px] font-medium text-zinc-300 whitespace-nowrap">
                Плюшкин
              </span>
            </div>
          </>
        )}
        <div className="relative hidden sm:flex flex-col items-center gap-1">
          {c.openPopover === "layout" && (
            <div
              data-testid="layout-popover"
              className="animate-lsm-popover absolute bottom-full right-0 z-50 mb-3 w-52 overflow-hidden rounded-xl border border-white/12 bg-surface p-1.5 text-zinc-100 shadow-2xl shadow-black/80"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-300">Раскладка</div>
              {layoutModes.map(([mode, label, Icon]) => (
                <button
                  key={mode}
                  type="button"
                  data-testid={`view-mode-${mode}`}
                  onClick={() => {
                    c.setViewMode(mode);
                    c.setOpenPopover(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs transition cursor-pointer ${c.viewMode === mode ? "bg-white/10 font-medium text-white" : "text-zinc-300 hover:bg-white/[0.06]"}`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Icon className="h-4 w-4 text-zinc-300" />
                    {label}
                  </span>
                  {c.viewMode === mode && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            data-testid="layout-menu-btn"
            aria-expanded={c.openPopover === "layout"}
            onClick={() => togglePopover("layout")}
            title="Раскладка"
            aria-label="Раскладка"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] transition active:scale-95 cursor-pointer ${c.openPopover === "layout" ? "border-white/20 bg-white/15 text-white" : "bg-surface-elevated text-zinc-100 hover:bg-surface-hover"}`}
          >
            <LayoutGrid className="h-[18px] w-[18px]" />
          </button>
          <span className="hidden sm:block text-[11px] font-medium text-zinc-300 whitespace-nowrap">
            Раскладка
          </span>
        </div>

        <div className="relative flex flex-col items-center gap-1">
          {c.openPopover === "more" && <MeetingMoreMenu connected={connected} />}
          <button
            type="button"
            data-testid="more-menu-btn"
            aria-expanded={c.openPopover === "more"}
            onClick={() => togglePopover("more")}
            title="Ещё"
            aria-label="Ещё"
            className={`flex h-12 w-12 sm:h-11 sm:w-11 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${c.openPopover === "more" ? "border-white/25 bg-white/15 text-white" : "border-white/[0.10] bg-transparent sm:bg-surface-elevated text-zinc-300 sm:text-zinc-100 hover:bg-white/[0.08] sm:hover:bg-surface-hover"}`}
          >
            <MoreVertical className="h-[18px] w-[18px]" />
          </button>
          <span className="text-[10px] sm:text-[11px] font-medium text-zinc-300 whitespace-nowrap">
            Ещё
          </span>
        </div>
      </div>
    </footer>
  );
}
