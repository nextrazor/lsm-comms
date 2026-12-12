import {
  isTrackReference,
  type TrackReference,
  type TrackReferenceOrPlaceholder,
  VideoTrack,
} from "@livekit/components-react";
import { ConnectionState, Track } from "livekit-client";
import {
  ChevronLeft,
  ChevronRight,
  Circle,
  Expand,
  GripHorizontal,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  Users,
  Video,
  VideoOff,
  WifiOff,
  X,
} from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

type WebKitVideoElement = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

export interface MinimizedCallOverlayProps {
  title: string;
  callStartedAt: number;
  connectionState: ConnectionState;
  reconnectPhase: string;
  participantCount: number;
  recordingActive: boolean;
  isMicrophoneEnabled: boolean;
  isCameraEnabled: boolean;
  micBusy: boolean;
  camBusy: boolean;
  screenTracks: TrackReference[];
  cameraTracks: TrackReferenceOrPlaceholder[];
  desktopHeaderSlot: HTMLElement | null;
  mobileHeaderSlot: HTMLElement | null;
  activeBreakoutRoomName?: string | null;
  onToggleMicrophone: () => void;
  onToggleCamera: () => void;
  onExpand: () => void;
  onLeave: () => void;
}

function formatDuration(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return hrs > 0
    ? `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${mins}:${String(secs).padStart(2, "0")}`;
}

function CompactDuration({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
  );
  useEffect(() => {
    const sync = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    sync();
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
  return <span className="tabular-nums">{formatDuration(elapsed)}</span>;
}

const isActiveVideoTrackRef = (t: TrackReferenceOrPlaceholder): t is TrackReference =>
  isTrackReference(t) && Boolean(t.publication?.track) && !t.publication.isMuted;
const getTrackKey = (t: TrackReference) => `${t.participant.identity}:${t.source}`;

function supportsBrowserPiP(videoEl: HTMLVideoElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (videoEl) {
    const wk = videoEl as WebKitVideoElement;
    if (
      typeof wk.webkitSupportsPresentationMode === "function" &&
      wk.webkitSupportsPresentationMode("picture-in-picture")
    )
      return true;
    if (
      document.pictureInPictureEnabled &&
      typeof videoEl.requestPictureInPicture === "function" &&
      !videoEl.disablePictureInPicture
    )
      return true;
  }
  return Boolean(document.pictureInPictureEnabled);
}

function clampPos(x: number, y: number, w: number, h: number, m = 12) {
  if (typeof window === "undefined") return { x, y };
  return {
    x: Math.min(Math.max(m, x), Math.max(m, window.innerWidth - w - m)),
    y: Math.min(Math.max(m, y), Math.max(m, window.innerHeight - h - m)),
  };
}

export function MinimizedCallOverlay({
  title,
  callStartedAt,
  connectionState,
  reconnectPhase,
  participantCount,
  recordingActive,
  isMicrophoneEnabled,
  isCameraEnabled,
  micBusy,
  camBusy,
  screenTracks,
  cameraTracks,
  desktopHeaderSlot,
  mobileHeaderSlot,
  activeBreakoutRoomName = null,
  onToggleMicrophone,
  onToggleCamera,
  onExpand,
  onLeave,
}: MinimizedCallOverlayProps) {
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false,
  );
  const [floatingDismissed, setFloatingDismissed] = useState(false);
  const [expandedSize, setExpandedSize] = useState(false);
  const [pinnedTrackKey, setPinnedTrackKey] = useState<string | null>(null);
  const [nativePiPActive, setNativePiPActive] = useState(false);
  const [pipNotice, setPipNotice] = useState<string | null>(null);
  const [pipSupported, setPipSupported] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const videoContainerRef = useRef<HTMLElement>(null);
  const pipNoticeTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const activeVideoTracks = useMemo<TrackReference[]>(() => {
    const activeScreens = screenTracks.filter(isActiveVideoTrackRef);
    const activeCameras = cameraTracks.filter(isActiveVideoTrackRef);
    return [
      ...activeScreens,
      ...activeCameras.filter((t) => !t.participant.isLocal && t.participant.isSpeaking),
      ...activeCameras.filter((t) => !t.participant.isLocal && !t.participant.isSpeaking),
      ...activeCameras.filter((t) => t.participant.isLocal),
    ];
  }, [cameraTracks, screenTracks]);

  const hasActiveVideo = activeVideoTracks.length > 0;
  const featuredTrack = useMemo<TrackReference | null>(
    () =>
      activeVideoTracks.length === 0
        ? null
        : (pinnedTrackKey && activeVideoTracks.find((t) => getTrackKey(t) === pinnedTrackKey)) ||
          activeVideoTracks[0] ||
          null,
    [activeVideoTracks, pinnedTrackKey],
  );
  useEffect(() => {
    if (!hasActiveVideo) {
      setFloatingDismissed(false);
      setPinnedTrackKey(null);
    }
  }, [hasActiveVideo]);

  const fw = isMobileViewport ? 176 : expandedSize ? 460 : 340;
  const fh = isMobileViewport ? 124 : expandedSize ? 314 : 244;
  const [position, setPosition] = useState(() => {
    if (typeof window === "undefined") return { x: 16, y: 80 };
    const mob = window.matchMedia("(max-width: 767px)").matches;
    const w = mob ? 176 : 340;
    const h = mob ? 124 : 244;
    return clampPos(window.innerWidth - w - 16, window.innerHeight - h - (mob ? 84 : 20), w, h);
  });
  useEffect(() => {
    const syncBounds = () => setPosition((p) => clampPos(p.x, p.y, fw, fh));
    syncBounds();
    window.addEventListener("resize", syncBounds);
    return () => window.removeEventListener("resize", syncBounds);
  }, [fw, fh]);

  const handleDragStart = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (
        (e.pointerType === "mouse" && e.button !== 0) ||
        (e.target as HTMLElement | null)?.closest("button, a, input, select")
      )
        return;
      e.preventDefault();
      dragStateRef.current = {
        pointerId: e.pointerId,
        offsetX: e.clientX - position.x,
        offsetY: e.clientY - position.y,
      };
      setIsDragging(true);
    },
    [position.x, position.y],
  );

  useEffect(() => {
    if (!isDragging) return;
    let rafId = 0;
    let pending: { x: number; y: number } | null = null;
    const flush = () => {
      rafId = 0;
      if (pending) {
        setPosition(pending);
        pending = null;
      }
    };
    const onMove = (e: PointerEvent) => {
      const d = dragStateRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      pending = clampPos(e.clientX - d.offsetX, e.clientY - d.offsetY, fw, fh);
      if (rafId === 0) rafId = window.requestAnimationFrame(flush);
    };
    const onUp = (e: PointerEvent) => {
      const d = dragStateRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (pending) {
        setPosition(pending);
        pending = null;
      }
      dragStateRef.current = null;
      setIsDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [isDragging, fw, fh]);

  useEffect(() => {
    const onEnter = () => setNativePiPActive(true);
    const onLeave = () => setNativePiPActive(false);
    document.addEventListener("enterpictureinpicture", onEnter);
    document.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      document.removeEventListener("enterpictureinpicture", onEnter);
      document.removeEventListener("leavepictureinpicture", onLeave);
    };
  }, []);

  const showFloatingVideo = hasActiveVideo && Boolean(featuredTrack) && !floatingDismissed;
  const featuredTrackKey = featuredTrack ? getTrackKey(featuredTrack) : null;
  useEffect(() => {
    const videoEl =
      showFloatingVideo && featuredTrackKey
        ? (videoContainerRef.current?.querySelector("video") ?? null)
        : null;
    setPipSupported(supportsBrowserPiP(videoEl));
    if (!videoEl) return;
    const wk = videoEl as WebKitVideoElement;
    const onMode = () => setNativePiPActive(wk.webkitPresentationMode === "picture-in-picture");
    videoEl.addEventListener("webkitpresentationmodechanged", onMode);
    return () => {
      videoEl.removeEventListener("webkitpresentationmodechanged", onMode);
      if (
        wk.webkitPresentationMode === "picture-in-picture" &&
        typeof wk.webkitSetPresentationMode === "function"
      ) {
        try {
          wk.webkitSetPresentationMode("inline");
        } catch {
          /* ignore */
        }
      }
    };
  }, [showFloatingVideo, featuredTrackKey]);
  useEffect(
    () => () => {
      if (pipNoticeTimerRef.current) window.clearTimeout(pipNoticeTimerRef.current);
      if (document.pictureInPictureElement && typeof document.exitPictureInPicture === "function")
        void document.exitPictureInPicture().catch(() => {});
    },
    [],
  );

  const showPipNotice = useCallback((msg: string) => {
    setPipNotice(msg);
    if (pipNoticeTimerRef.current) window.clearTimeout(pipNoticeTimerRef.current);
    pipNoticeTimerRef.current = window.setTimeout(() => setPipNotice(null), 2800);
  }, []);
  const handleToggleNativePiP = useCallback(async () => {
    const videoEl = videoContainerRef.current?.querySelector("video") ?? null;
    if (!videoEl) return showPipNotice("Видеопоток ещё загружается");
    const wk = videoEl as WebKitVideoElement;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setNativePiPActive(false);
        return;
      }
      if (
        document.pictureInPictureEnabled &&
        typeof videoEl.requestPictureInPicture === "function"
      ) {
        if (videoEl.disablePictureInPicture) videoEl.disablePictureInPicture = false;
        await videoEl.requestPictureInPicture();
        setNativePiPActive(true);
        return;
      }
      if (
        typeof wk.webkitSupportsPresentationMode === "function" &&
        wk.webkitSupportsPresentationMode("picture-in-picture") &&
        typeof wk.webkitSetPresentationMode === "function"
      ) {
        const nextMode =
          wk.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
        wk.webkitSetPresentationMode(nextMode);
        setNativePiPActive(nextMode === "picture-in-picture");
        return;
      }
      showPipNotice("Системный PiP не поддерживается этим браузером — используется мини-окно");
    } catch {
      showPipNotice("Не удалось включить системный PiP — используется встроенное мини-окно");
    }
  }, [showPipNotice]);

  const cycleVideoTrack = useCallback(
    (delta: number) => {
      if (activeVideoTracks.length <= 1 || !featuredTrack) return;
      const idx = activeVideoTracks.findIndex((t) => getTrackKey(t) === getTrackKey(featuredTrack));
      const next =
        activeVideoTracks[(idx + delta + activeVideoTracks.length) % activeVideoTracks.length];
      if (next) setPinnedTrackKey(getTrackKey(next));
    },
    [activeVideoTracks, featuredTrack],
  );

  const isReconnecting =
    reconnectPhase === "reconnecting" ||
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.Connecting;
  const statusDot =
    reconnectPhase === "offline" ? (
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-rose-400" />
    ) : isReconnecting ? (
      <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
    ) : (
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
      </span>
    );
  const featuredLabel = featuredTrack
    ? `${featuredTrack.participant.isLocal ? "Вы" : featuredTrack.participant.name || featuredTrack.participant.identity}${featuredTrack.source === Track.Source.ScreenShare ? " • Экран" : ""}`
    : "";

  const micBtn = (testId?: string, sz = "h-7 w-7", ic = "h-3.5 w-3.5") => (
    <button
      type="button"
      data-testid={testId}
      disabled={micBusy}
      onClick={onToggleMicrophone}
      title={isMicrophoneEnabled ? "Выключить микрофон" : "Включить микрофон"}
      aria-label={isMicrophoneEnabled ? "Выключить микрофон" : "Включить микрофон"}
      className={`flex ${sz} items-center justify-center rounded-full transition cursor-pointer disabled:opacity-50 ${isMicrophoneEnabled ? "bg-white/10 text-white hover:bg-white/20" : "bg-rose-500/25 text-rose-200 hover:bg-rose-500/35"}`}
    >
      {isMicrophoneEnabled ? <Mic className={ic} /> : <MicOff className={ic} />}
    </button>
  );
  const camBtn = (testId?: string, sz = "h-7 w-7", ic = "h-3.5 w-3.5") => (
    <button
      type="button"
      data-testid={testId}
      disabled={camBusy}
      onClick={onToggleCamera}
      title={isCameraEnabled ? "Выключить камеру" : "Включить камеру"}
      aria-label={isCameraEnabled ? "Выключить камеру" : "Включить камеру"}
      className={`flex ${sz} items-center justify-center rounded-full transition cursor-pointer disabled:opacity-50 ${isCameraEnabled ? "bg-white/10 text-white hover:bg-white/20" : "bg-white/[0.06] text-emerald-200/70 hover:bg-white/15"}`}
    >
      {isCameraEnabled ? <Video className={ic} /> : <VideoOff className={ic} />}
    </button>
  );
  const leaveBtn = (testId?: string, sz = "h-7 w-7", ic = "h-3.5 w-3.5") => (
    <button
      type="button"
      data-testid={testId}
      onClick={onLeave}
      title="Завершить звонок"
      aria-label="Завершить звонок"
      className={`flex ${sz} items-center justify-center rounded-full bg-rose-600 text-white hover:bg-rose-500 transition cursor-pointer`}
    >
      <PhoneOff className={ic} />
    </button>
  );

  return (
    <>
      {desktopHeaderSlot &&
        createPortal(
          <div
            data-testid="minimized-call-header-bar"
            className="hidden md:flex items-center gap-2 rounded-full border border-emerald-500/35 bg-emerald-950/75 px-2.5 py-1 text-xs text-emerald-50 shadow-lg shadow-emerald-950/30 backdrop-blur-md max-w-full"
          >
            <button
              type="button"
              data-testid="minimized-call-expand-btn"
              onClick={onExpand}
              title="Развернуть созвон"
              className="flex min-w-0 items-center gap-2 rounded-full px-1 py-0.5 text-left hover:bg-white/[0.08] transition cursor-pointer"
            >
              {statusDot}
              <span className="truncate max-w-[160px] lg:max-w-[220px] font-semibold text-white">
                {title}
              </span>
              {activeBreakoutRoomName && (
                <span
                  data-testid="minimized-call-breakout-badge"
                  title={`Зал: ${activeBreakoutRoomName}`}
                  className="inline-flex max-w-[120px] truncate items-center rounded-full border border-sky-400/35 bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-200"
                >
                  Зал: {activeBreakoutRoomName}
                </span>
              )}
              <span className="text-[11px] font-medium text-emerald-300/90">
                <CompactDuration startedAt={callStartedAt} />
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-200/80">
                <Users className="h-3 w-3" />
                <span className="tabular-nums">{participantCount}</span>
              </span>
              {recordingActive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                  <Circle className="h-1.5 w-1.5 fill-rose-400 text-rose-400 animate-pulse" />
                  REC
                </span>
              )}
            </button>
            <span className="h-4 w-px bg-white/15 shrink-0" aria-hidden="true" />
            <div className="flex items-center gap-1 shrink-0">
              {micBtn("minimized-call-mic-btn")}
              {camBtn("minimized-call-cam-btn")}
              {hasActiveVideo && floatingDismissed && (
                <button
                  type="button"
                  data-testid="minimized-call-show-video-btn"
                  onClick={() => setFloatingDismissed(false)}
                  title="Показать плавающее окно видео"
                  aria-label="Показать плавающее окно видео"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500/25 text-sky-200 hover:bg-sky-500/35 transition cursor-pointer"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                data-testid="minimized-call-maximize-btn"
                onClick={onExpand}
                title="Развернуть созвон"
                aria-label="Развернуть созвон"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/25 text-emerald-100 hover:bg-emerald-500/40 transition cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              {leaveBtn("minimized-call-leave-btn")}
            </div>
          </div>,
          desktopHeaderSlot,
        )}
      {mobileHeaderSlot &&
        createPortal(
          <div
            data-testid="minimized-call-mobile-bar"
            className="flex md:hidden items-center justify-between gap-2 border-b border-emerald-500/30 bg-emerald-950/90 px-3 py-2 text-xs text-emerald-50 backdrop-blur-md"
          >
            <button
              type="button"
              data-testid="minimized-call-mobile-expand-btn"
              onClick={onExpand}
              className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
            >
              {statusDot}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate font-semibold text-white">{title}</span>
                  {activeBreakoutRoomName && (
                    <span
                      data-testid="minimized-call-mobile-breakout-badge"
                      className="shrink-0 max-w-[110px] truncate rounded-full border border-sky-400/35 bg-sky-500/20 px-1.5 py-0 text-[10px] font-medium text-sky-200"
                    >
                      Зал: {activeBreakoutRoomName}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-emerald-300/90">
                  <CompactDuration startedAt={callStartedAt} />
                  <span>•</span>
                  <span className="inline-flex items-center gap-0.5">
                    <Users className="h-3 w-3" />
                    {participantCount}
                  </span>
                  {recordingActive && <span className="font-semibold text-rose-300">REC</span>}
                </div>
              </div>
            </button>
            <div className="flex items-center gap-1.5 shrink-0">
              {micBtn("minimized-call-mobile-mic-btn", "h-8 w-8", "h-4 w-4")}
              {hasActiveVideo && (
                <button
                  type="button"
                  data-testid="minimized-call-mobile-pip-btn"
                  onClick={() =>
                    floatingDismissed ? setFloatingDismissed(false) : void handleToggleNativePiP()
                  }
                  title={
                    floatingDismissed
                      ? "Показать мини-видео (PiP)"
                      : nativePiPActive
                        ? "Выйти из PiP"
                        : "Открыть видео в режиме PiP"
                  }
                  aria-label="Режим PiP"
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${nativePiPActive || !floatingDismissed ? "bg-sky-500/30 text-sky-200" : "bg-white/12 text-white"}`}
                >
                  <PictureInPicture2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onExpand}
                title="Развернуть созвон"
                aria-label="Развернуть созвон"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/30 text-emerald-100 cursor-pointer"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
              {leaveBtn("minimized-call-mobile-leave-btn", "h-8 w-8", "h-4 w-4")}
            </div>
          </div>,
          mobileHeaderSlot,
        )}
      {showFloatingVideo && featuredTrack && (
        <div
          data-testid={isMobileViewport ? "mobile-call-pip-window" : "desktop-call-floating-modal"}
          data-dragging={isDragging ? "true" : "false"}
          data-native-pip={nativePiPActive ? "true" : "false"}
          style={{
            left: `${position.x}px`,
            top: `${position.y}px`,
            width: `${fw}px`,
            height: `${fh}px`,
          }}
          className={`lsm-cinema-dark fixed z-[60] flex flex-col overflow-hidden rounded-2xl border border-white/15 bg-surface/95 shadow-2xl shadow-black/70 backdrop-blur-xl select-none transition-shadow ${isDragging ? "ring-2 ring-sky-400/70 shadow-sky-950/50" : ""} ${nativePiPActive ? "opacity-0 pointer-events-none" : ""}`}
        >
          <div
            data-testid="floating-call-drag-handle"
            onPointerDown={handleDragStart}
            className={`flex shrink-0 items-center justify-between gap-1.5 border-b border-white/[0.08] bg-surface/95 px-2.5 py-1.5 touch-none ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              {!isMobileViewport && statusDot}
              <span className="truncate text-[11px] font-medium text-zinc-100">
                {activeBreakoutRoomName
                  ? `Зал: ${activeBreakoutRoomName} · ${isMobileViewport ? featuredLabel : title}`
                  : isMobileViewport
                    ? featuredLabel
                    : title}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {!isMobileViewport && (
                <button
                  type="button"
                  data-testid="floating-call-resize-btn"
                  onClick={() => setExpandedSize((p) => !p)}
                  title={expandedSize ? "Уменьшить окно" : "Увеличить окно"}
                  aria-label={expandedSize ? "Уменьшить окно" : "Увеличить окно"}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
                >
                  {expandedSize ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Expand className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              {pipSupported && (
                <button
                  type="button"
                  data-testid="floating-call-native-pip-btn"
                  onClick={() => void handleToggleNativePiP()}
                  title="Системный Picture-in-Picture"
                  aria-label="Системный Picture-in-Picture"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-sky-300 hover:bg-sky-500/20 hover:text-sky-200 transition cursor-pointer"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                data-testid="floating-call-expand-btn"
                onClick={onExpand}
                title="Развернуть созвон"
                aria-label="Развернуть созвон"
                className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="floating-call-dismiss-btn"
                onClick={() => setFloatingDismissed(true)}
                title="Свернуть окно в шапку"
                aria-label="Свернуть окно в шапку"
                className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <section
            ref={videoContainerRef}
            aria-label="Видео свернутого звонка"
            onPointerDown={isMobileViewport ? handleDragStart : undefined}
            onDoubleClick={onExpand}
            className={`relative flex-1 min-h-0 overflow-hidden bg-zinc-950 ${isMobileViewport ? "touch-none cursor-grab" : ""}`}
          >
            <VideoTrack
              trackRef={featuredTrack}
              className={`h-full w-full ${featuredTrack.source === Track.Source.ScreenShare ? "object-contain bg-black" : "object-cover"}`}
            />
            <div className="pointer-events-none absolute left-2 top-2 inline-flex max-w-[80%] items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
              {featuredTrack.source === Track.Source.ScreenShare && (
                <Monitor className="h-3 w-3 shrink-0 text-sky-400" />
              )}
              <span className="truncate">{featuredLabel}</span>
            </div>
            {activeVideoTracks.length > 1 && (
              <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-full bg-black/60 p-0.5 backdrop-blur-sm">
                <button
                  type="button"
                  onClick={() => cycleVideoTrack(-1)}
                  title="Предыдущее видео"
                  aria-label="Предыдущее видео"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-zinc-200 hover:bg-white/15 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 text-[10px] tabular-nums text-zinc-300">
                  {activeVideoTracks.findIndex(
                    (t) => getTrackKey(t) === getTrackKey(featuredTrack),
                  ) + 1}
                  /{activeVideoTracks.length}
                </span>
                <button
                  type="button"
                  onClick={() => cycleVideoTrack(1)}
                  title="Следующее видео"
                  aria-label="Следующее видео"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-zinc-200 hover:bg-white/15 cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {pipNotice && (
              <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg bg-zinc-900/90 px-2 py-1 text-center text-[10px] text-zinc-200 shadow-lg backdrop-blur-md">
                {pipNotice}
              </div>
            )}
          </section>
          {!isMobileViewport && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.08] bg-surface/95 px-2.5 py-1.5">
              <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                <CompactDuration startedAt={callStartedAt} />
                <span>•</span>
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3 w-3" />
                  <span className="tabular-nums">{participantCount}</span>
                </span>
              </div>
              <div className="flex items-center gap-1">
                {micBtn()}
                {camBtn()}
                {leaveBtn()}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
