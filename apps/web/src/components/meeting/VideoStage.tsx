import {
  isTrackReference,
  TrackRefContext,
  type TrackReferenceOrPlaceholder,
  VideoTrack,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import { Maximize2, Mic, MicOff, Minimize2, Monitor, Shield, Volume2, VolumeX } from "lucide-react";
import {
  type CSSProperties,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
} from "../../lib/mediaStudio";
import {
  clampScreenAudioVolumePercent,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  SCREEN_AUDIO_VOLUME_MAX_PERCENT,
  SCREEN_AUDIO_VOLUME_MIN_PERCENT,
} from "../../lib/participantAudioVolume";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import {
  BreakoutActiveBanner,
  BreakoutBroadcastBanner,
  BreakoutClosingBanner,
} from "../BreakoutOverlays";
import { CallReactionsLayer, CallToastStack } from "../CallReactionsLayer";
import { useDismissible } from "../ui/Primitives";
import { useMeetingCtx } from "./MeetingContext";
import { MeetingVolumeRow, volumeBadgeTone } from "./MeetingVolumeRow";
import { parseParticipantMeta } from "./meetingTypes";

const ClownMaskOverlay = lazy(() =>
  import("../ClownMaskOverlay").then((m) => ({ default: m.ClownMaskOverlay })),
);

const CallParticipantTile = memo(function CallParticipantTile({
  trackRef,
  isHandRaised,
  recentReaction,
  isClownTarget,
  compact = false,
  fit = "cover",
  style,
  className = "",
  localVolumePercent = AUDIO_VOLUME_DEFAULT_PERCENT,
  onChangeLocalVolume,
  hasScreenShareAudio = false,
  localScreenShareVolumePercent = SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  onChangeLocalScreenShareVolume,
  canModerateMicVolume = false,
  remoteMicVolumePercent = AUDIO_VOLUME_DEFAULT_PERCENT,
  onChangeRemoteMicVolume,
}: {
  trackRef: TrackReferenceOrPlaceholder;
  isHandRaised: boolean;
  recentReaction?: string;
  isClownTarget: boolean;
  compact?: boolean;
  fit?: "cover" | "contain";
  style?: CSSProperties;
  className?: string;
  localVolumePercent?: number;
  onChangeLocalVolume?: (identity: string, v: number) => void;
  hasScreenShareAudio?: boolean;
  localScreenShareVolumePercent?: number;
  onChangeLocalScreenShareVolume?: (identity: string, v: number) => void;
  canModerateMicVolume?: boolean;
  remoteMicVolumePercent?: number;
  onChangeRemoteMicVolume?: (identity: string, v: number, immediate?: boolean) => void;
}) {
  const tileRef = useRef<HTMLDivElement>(null);
  const volumePopoverRef = useRef<HTMLDivElement>(null);
  const [volumeMenuOpen, setVolumeMenuOpen] = useState(false);
  useDismissible(volumeMenuOpen, () => setVolumeMenuOpen(false), [volumePopoverRef]);

  const part = trackRef.participant;
  const { isSpeaking, isLocal, isMicrophoneEnabled } = part;
  const handleLocalVolume = useCallback(
    (v: number) => onChangeLocalVolume?.(part.identity, v),
    [onChangeLocalVolume, part.identity],
  );
  const handleScreenVolume = useCallback(
    (v: number) => onChangeLocalScreenShareVolume?.(part.identity, v),
    [onChangeLocalScreenShareVolume, part.identity],
  );
  const handleRemoteMicVolume = useCallback(
    (v: number, imm?: boolean) => onChangeRemoteMicVolume?.(part.identity, v, imm),
    [onChangeRemoteMicVolume, part.identity],
  );
  const name = part.name || part.identity;
  const { avatarUrl, isAiAgent } = parseParticipantMeta(part.identity, part.metadata);
  const showVol = !isLocal && !compact && Boolean(onChangeLocalVolume);
  const safeLocal = clampAudioVolumePercent(localVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
  const safeScreen = clampScreenAudioVolumePercent(
    localScreenShareVolumePercent,
    SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  );
  const safeRemoteMic = clampAudioVolumePercent(
    remoteMicVolumePercent,
    AUDIO_VOLUME_DEFAULT_PERCENT,
  );
  const hasCustom =
    safeLocal !== AUDIO_VOLUME_DEFAULT_PERCENT ||
    (hasScreenShareAudio && safeScreen !== SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
  const hasVideo =
    isTrackReference(trackRef) &&
    Boolean(trackRef.publication?.track) &&
    !trackRef.publication.isMuted;
  const dims = isTrackReference(trackRef) ? trackRef.publication?.dimensions : undefined;
  const useContain =
    fit === "contain" || Boolean(dims && dims.width > 0 && dims.height > dims.width);

  return (
    <div
      ref={tileRef}
      style={style}
      data-testid="participant-tile"
      className={`relative min-h-0 min-w-0 overflow-hidden rounded-2xl bg-surface-elevated transition-shadow duration-200 ${isSpeaking ? "shadow-[0_0_20px_rgba(52,211,153,0.2)]" : ""} ${className}`}
    >
      {isHandRaised && (
        <span
          data-testid="raised-hand-badge"
          className={`animate-lsm-pop pointer-events-none absolute top-3 z-20 inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/95 px-2.5 py-0.5 text-xs font-semibold text-zinc-950 shadow-lg ${showVol ? "right-14" : "right-3"}`}
        >
          ✋
        </span>
      )}
      {showVol && (
        <div
          ref={volumePopoverRef}
          role="toolbar"
          aria-label={`Управление громкостью ${name}`}
          className="absolute right-3 top-3 z-30"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
        >
          <button
            type="button"
            data-testid={`tile-volume-btn-${part.identity}`}
            aria-label={`Громкость ${name}`}
            aria-expanded={volumeMenuOpen}
            title={`Громкость собеседника: ${safeLocal}%`}
            onClick={() => setVolumeMenuOpen((p) => !p)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium backdrop-blur-md transition cursor-pointer ${volumeMenuOpen || hasCustom ? "border-sky-400/40 bg-surface/88 text-sky-200 shadow-lg" : "border-white/10 bg-surface/65 text-zinc-200 opacity-75 hover:opacity-100 hover:bg-surface/85"}`}
          >
            <Volume2 className="h-3.5 w-3.5 shrink-0" />
            {hasCustom && <span className="font-mono text-[10px]">{safeLocal}%</span>}
          </button>
          {volumeMenuOpen && (
            <div
              data-testid={`tile-volume-popover-${part.identity}`}
              className="animate-lsm-popover absolute right-0 top-full mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-white/15 bg-surface/96 p-3 text-zinc-100 shadow-2xl shadow-black/80 backdrop-blur-md space-y-3"
            >
              <MeetingVolumeRow
                icon={null}
                label="Микрофон (для меня)"
                labelClassName="text-zinc-200 text-[11px]"
                valueTestId={`tile-local-volume-value-${part.identity}`}
                sliderTestId={`tile-local-volume-slider-${part.identity}`}
                ariaLabel={`Локальная громкость ${name}`}
                value={safeLocal}
                min={AUDIO_VOLUME_MIN_PERCENT}
                max={AUDIO_VOLUME_MAX_PERCENT}
                defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
                onChange={handleLocalVolume}
                footer={
                  <div className="flex justify-between text-[10px] text-zinc-500">
                    <span>10%</span>
                    <span>Слышите только вы</span>
                    <span>150%</span>
                  </div>
                }
              />
              {hasScreenShareAudio && onChangeLocalScreenShareVolume && (
                <div className="border-t border-white/10 pt-2.5">
                  <MeetingVolumeRow
                    icon={<Monitor className="h-3 w-3 text-sky-400" />}
                    label="Звук стрима (для меня)"
                    labelClassName="text-sky-200 text-[11px]"
                    valueTestId={`tile-screen-volume-value-${part.identity}`}
                    sliderTestId={`tile-screen-volume-slider-${part.identity}`}
                    ariaLabel={`Громкость звука стрима ${name}`}
                    value={safeScreen}
                    min={SCREEN_AUDIO_VOLUME_MIN_PERCENT}
                    max={SCREEN_AUDIO_VOLUME_MAX_PERCENT}
                    defaultValue={SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT}
                    zeroDanger
                    onChange={handleScreenVolume}
                    footer={
                      <div className="flex justify-between text-[10px] text-zinc-500">
                        <span>0%</span>
                        <span>Отдельно от микрофона</span>
                        <span>150%</span>
                      </div>
                    }
                  />
                </div>
              )}
              {canModerateMicVolume && onChangeRemoteMicVolume && (
                <div className="border-t border-white/10 pt-2.5">
                  <MeetingVolumeRow
                    icon={<Shield className="h-3 w-3 text-amber-400" />}
                    label="Микрофон для всех"
                    labelClassName="text-amber-200 text-[11px]"
                    valueTestId={`tile-admin-mic-volume-value-${part.identity}`}
                    sliderTestId={`tile-admin-mic-volume-slider-${part.identity}`}
                    ariaLabel={`Громкость микрофона ${name} для всех`}
                    value={safeRemoteMic}
                    min={AUDIO_VOLUME_MIN_PERCENT}
                    max={AUDIO_VOLUME_MAX_PERCENT}
                    defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
                    accentClass="accent-amber-400"
                    badgeClassName="bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                    onChange={(v) => handleRemoteMicVolume(v, false)}
                    onPointerUp={(v) => handleRemoteMicVolume(v, true)}
                    footer={
                      <div className="flex justify-between text-[10px] text-zinc-500">
                        <span>10%</span>
                        <span>Меняет настройку участника</span>
                        <span>150%</span>
                      </div>
                    }
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {recentReaction && (
        <span
          aria-hidden="true"
          className="animate-lsm-pop pointer-events-none absolute left-3 top-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-surface/85 text-lg shadow-lg backdrop-blur-md"
        >
          {recentReaction}
        </span>
      )}
      {hasVideo && isTrackReference(trackRef) ? (
        <TrackRefContext.Provider value={trackRef}>
          <VideoTrack
            trackRef={trackRef}
            className={`h-full w-full ${useContain ? "lsm-video-contain object-contain" : "object-cover object-center"} ${isLocal && trackRef.source === Track.Source.Camera ? "-scale-x-100" : ""}`}
          />
        </TrackRefContext.Provider>
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-surface-elevated">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={name}
              loading="lazy"
              decoding="async"
              className={`rounded-full object-cover shadow-xl ring-1 ring-white/10 ${compact ? "h-12 w-12" : "h-24 w-24 sm:h-32 sm:w-32"}`}
            />
          ) : (
            <div
              className={`flex items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-xl ring-1 ring-white/10 select-none ${getAvatarGradient(part.identity || name)} ${compact ? "h-12 w-12 text-base" : "h-24 w-24 text-3xl sm:h-32 sm:w-32 sm:text-4xl"}`}
            >
              {getInitials(name)}
            </div>
          )}
        </div>
      )}
      <div
        title={name}
        className={`pointer-events-none absolute z-10 inline-flex items-center gap-2 rounded-lg bg-surface/72 text-white backdrop-blur-md ${compact ? "bottom-2 left-2 px-2 py-0.5 text-[11px]" : "bottom-3.5 left-3.5 px-2.5 py-1.5 text-xs"}`}
      >
        {isMicrophoneEnabled ? (
          <Mic
            className={`h-3.5 w-3.5 shrink-0 ${isSpeaking ? "text-emerald-400" : "text-zinc-200"}`}
          />
        ) : (
          <MicOff className="h-3.5 w-3.5 shrink-0 text-rose-400" />
        )}
        <span className="h-3 w-px bg-white/20" aria-hidden="true" />
        <span className="max-w-[160px] truncate font-medium leading-none">
          {isLocal ? "Вы" : name}
        </span>
        {isAiAgent && (
          <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-100">
            ИИ
          </span>
        )}
      </div>
      {isClownTarget && (
        <Suspense fallback={null}>
          <ClownMaskOverlay
            active={isClownTarget}
            containerRef={tileRef}
            targetIdentity={part.identity}
            targetName={name}
          />
        </Suspense>
      )}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-20 rounded-[inherit] transition-all duration-200 ${isSpeaking ? "border-2 border-emerald-400/90 shadow-[inset_0_0_20px_rgba(52,211,153,0.18)]" : "border border-white/[0.06]"}`}
      />
    </div>
  );
});

export function VideoStage() {
  const c = useMeetingCtx();
  const screenStageRef = useRef<HTMLDivElement | null>(null);
  const [isScreenFs, setIsScreenFs] = useState(false);
  const [isScreenFallback, setIsScreenFallback] = useState(false);
  const hasScreen = Boolean(c.activeScreenTrack);

  useEffect(() => {
    const sync = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fsEl = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      if (fsEl && screenStageRef.current && fsEl === screenStageRef.current) {
        setIsScreenFs(true);
        setIsScreenFallback(false);
      } else setIsScreenFs((prev) => (isScreenFallback ? prev : false));
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync as EventListener);
    };
  }, [isScreenFallback]);

  useEffect(() => {
    if (!isScreenFallback) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsScreenFallback(false);
        setIsScreenFs(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isScreenFallback]);

  useEffect(() => {
    if (hasScreen) return;
    setIsScreenFallback(false);
    setIsScreenFs(false);
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (
      (document.fullscreenElement ?? doc.webkitFullscreenElement ?? null) === screenStageRef.current
    ) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => {});
      else if (doc.webkitExitFullscreen)
        void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
    }
  }, [hasScreen]);

  const toggleFs = useCallback(async () => {
    const el = screenStageRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (!el) return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if ((document.fullscreenElement ?? doc.webkitFullscreenElement ?? null) === el) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (doc.webkitExitFullscreen) await Promise.resolve(doc.webkitExitFullscreen());
      } catch {
        /* ignore */
      }
      setIsScreenFs(false);
      setIsScreenFallback(false);
      return;
    }
    if (isScreenFallback) {
      setIsScreenFallback(false);
      setIsScreenFs(false);
      return;
    }
    try {
      if (typeof el.requestFullscreen === "function") {
        await el.requestFullscreen();
        setIsScreenFs(true);
        return;
      }
      if (typeof el.webkitRequestFullscreen === "function") {
        await Promise.resolve(el.webkitRequestFullscreen());
        setIsScreenFs(true);
        return;
      }
    } catch {
      /* fallback */
    }
    setIsScreenFallback(true);
    setIsScreenFs(true);
  }, [isScreenFallback]);

  const tileProps = (
    tr: TrackReferenceOrPlaceholder,
    extra?: {
      compact?: boolean;
      fit?: "cover" | "contain";
      style?: CSSProperties;
      className?: string;
    },
  ) => ({
    trackRef: tr,
    isHandRaised: c.raisedHands.has(tr.participant.identity),
    recentReaction: c.recentReactions[tr.participant.identity],
    isClownTarget: c.clownTarget?.identity === tr.participant.identity,
    ...extra,
    ...(extra?.compact
      ? {}
      : {
          localVolumePercent:
            c.localParticipantVolumes[tr.participant.identity] ?? AUDIO_VOLUME_DEFAULT_PERCENT,
          onChangeLocalVolume: c.onChangeLocalParticipantVolume,
          hasScreenShareAudio: c.participantHasScreenAudio(tr.participant),
          localScreenShareVolumePercent:
            c.localScreenShareVolumes[tr.participant.identity] ??
            SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
          onChangeLocalScreenShareVolume: c.onChangeLocalScreenShareVolume,
          canModerateMicVolume: c.canModerateVolumeForParticipant(tr.participant),
          remoteMicVolumePercent:
            c.remoteMicVolumes[tr.participant.identity]?.volumePercent ??
            AUDIO_VOLUME_DEFAULT_PERCENT,
          onChangeRemoteMicVolume: c.handleModerateParticipantMicVolume,
        }),
  });

  return (
    <div className="lsm-cinema-dark flex relative flex-1 min-w-0 flex-col bg-surface px-3 sm:px-5 py-2 gap-3 overflow-hidden">
      <CallToastStack toasts={c.toasts} onDismiss={c.dismissToast} />
      <CallReactionsLayer reactions={c.floatingReactions} />

      {(c.breakout.activeBreakoutRoomName ||
        (c.breakout.activeBreakoutRoomId !== null &&
          c.breakout.breakoutSession?.status === "closing") ||
        c.breakout.broadcastBanner) && (
        <div className="relative z-20 flex flex-col gap-2 shrink-0">
          <BreakoutActiveBanner
            activeRoomName={c.breakout.activeBreakoutRoomName}
            autoCloseAt={c.breakout.breakoutSession?.autoCloseAt ?? null}
            closingEndsAt={c.breakout.breakoutSession?.closingEndsAt ?? null}
            isClosing={c.breakout.breakoutSession?.status === "closing"}
            canManage={c.canModerateMeeting}
            allowReturnToMain={c.breakout.breakoutSession?.allowReturnToMain ?? true}
            helpRequested={c.activeRoomHasOpenHelp}
            switchingRoom={Boolean(c.breakout.switchingRoomLabel)}
            onAskHelp={() => void c.breakout.requestBreakoutHelp().catch(() => {})}
            onOpenPanel={() => c.setRightPanel("breakouts")}
            onReturnToMain={() => void c.breakout.joinBreakoutRoom(null).catch(() => {})}
          />
          <BreakoutClosingBanner
            visible={Boolean(
              c.breakout.activeBreakoutRoomId && c.breakout.breakoutSession?.status === "closing",
            )}
            closingEndsAt={c.breakout.breakoutSession?.closingEndsAt ?? null}
            canManage={c.canModerateMeeting}
            switchingRoom={Boolean(c.breakout.switchingRoomLabel)}
            onReturnNow={() => void c.breakout.joinBreakoutRoom(null).catch(() => {})}
            onCloseImmediately={
              c.canModerateMeeting
                ? () => void c.breakout.closeBreakoutSession(true).catch(() => {})
                : undefined
            }
          />
          <BreakoutBroadcastBanner
            broadcast={c.breakout.broadcastBanner}
            onDismiss={c.breakout.dismissBroadcast}
          />
        </div>
      )}

      {c.activeScreenTrack ? (
        <div className="flex flex-1 min-h-0 flex-col gap-3">
          <div
            ref={screenStageRef}
            role="application"
            aria-label="Демонстрация экрана"
            onDoubleClick={() => void toggleFs()}
            data-testid="screen-share-stage"
            data-fullscreen={isScreenFs ? "true" : "false"}
            className={`lsm-screen-stage flex items-center justify-center overflow-hidden ${isScreenFallback ? "fixed inset-0 z-50 rounded-none bg-black ring-0" : isScreenFs ? "relative flex-1 min-h-0 rounded-none bg-black ring-0" : "relative flex-1 min-h-0 rounded-2xl bg-canvas ring-1 ring-white/10"}`}
          >
            <TrackRefContext.Provider value={c.activeScreenTrack}>
              <VideoTrack
                trackRef={c.activeScreenTrack}
                className="lsm-video-contain h-full w-full object-contain"
              />
            </TrackRefContext.Provider>
            <div className="pointer-events-none absolute left-3.5 top-3.5 z-20 inline-flex items-center gap-1.5 rounded-lg bg-surface/80 px-3 py-1.5 text-xs font-medium text-sky-200 backdrop-blur-md">
              <Monitor className="h-3.5 w-3.5 text-sky-400" />
              Экран:{" "}
              {c.activeScreenTrack.participant.name || c.activeScreenTrack.participant.identity}
            </div>
            {(() => {
              const presenter = c.activeScreenTrack.participant;
              const isOwn = presenter.isLocal;
              const hasRemoteAudioTrack = Boolean(
                !isOwn && presenter.getTrackPublication(Track.Source.ScreenShareAudio)?.track,
              );
              if (isOwn ? !c.localScreenAudioTrack : !hasRemoteAudioTrack) return null;
              const cur = isOwn
                ? c.activeScreenShareAudioVolumePercent
                : clampScreenAudioVolumePercent(
                    c.localScreenShareVolumes[presenter.identity],
                    SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
                  );
              const setVol = (next: number) => {
                const cl = clampScreenAudioVolumePercent(next, SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
                if (isOwn) c.updateAudioVolConfig("screenShareAudioVolumePercent", cl);
                else {
                  if (cl > 0) c.lastNonZeroScreenVolRef.current[presenter.identity] = cl;
                  c.onChangeLocalScreenShareVolume(presenter.identity, cl);
                }
              };
              const toggleMute = () =>
                setVol(
                  cur > 0
                    ? 0
                    : (isOwn
                        ? c.lastNonZeroSelfScreenVolRef.current
                        : c.lastNonZeroScreenVolRef.current[presenter.identity]) ||
                        SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
                );
              return (
                <div
                  role="toolbar"
                  aria-label={isOwn ? "Громкость звука моего стрима" : "Громкость звука стрима"}
                  data-testid="screen-share-audio-volume-control"
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") e.stopPropagation();
                  }}
                  className="absolute bottom-3.5 left-3.5 z-20 flex items-center gap-2 rounded-xl border border-white/15 bg-surface/85 px-2.5 py-1.5 text-xs text-zinc-100 shadow-lg backdrop-blur-md"
                >
                  <button
                    type="button"
                    data-testid="screen-share-audio-mute-btn"
                    onClick={toggleMute}
                    title={cur === 0 ? "Включить звук стрима" : "Выключить звук стрима"}
                    aria-label={cur === 0 ? "Включить звук стрима" : "Выключить звук стрима"}
                    className={`rounded-md p-1 transition cursor-pointer ${cur === 0 ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30" : "text-sky-300 hover:bg-white/10"}`}
                  >
                    {cur === 0 ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <span className="hidden sm:inline text-[11px] font-medium text-zinc-300 whitespace-nowrap">
                    {isOwn ? "Звук стрима (для всех)" : "Звук стрима (для меня)"}
                  </span>
                  <input
                    type="range"
                    data-testid="screen-share-audio-volume-slider"
                    aria-label={
                      isOwn
                        ? "Громкость звука моего стрима для всех"
                        : "Громкость звука стрима для меня"
                    }
                    min={SCREEN_AUDIO_VOLUME_MIN_PERCENT}
                    max={SCREEN_AUDIO_VOLUME_MAX_PERCENT}
                    step={5}
                    value={cur}
                    onChange={(e) => setVol(Number(e.target.value))}
                    className="h-1.5 w-24 sm:w-28 cursor-pointer appearance-none rounded-lg bg-white/20 accent-sky-400"
                  />
                  <button
                    type="button"
                    data-testid="screen-share-audio-volume-value"
                    onClick={() => setVol(SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT)}
                    title="Сбросить громкость стрима на 100%"
                    className={`min-w-[38px] rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold transition cursor-pointer ${volumeBadgeTone(cur, true)}`}
                  >
                    {cur}%
                  </button>
                </div>
              );
            })()}
            <button
              type="button"
              data-testid="screen-share-fullscreen-btn"
              data-fullscreen={isScreenFs ? "true" : "false"}
              onClick={(e) => {
                e.stopPropagation();
                void toggleFs();
              }}
              title={
                isScreenFs
                  ? "Выйти из полноэкранного режима"
                  : "Развернуть показ экрана на весь экран"
              }
              aria-label={
                isScreenFs
                  ? "Выйти из полноэкранного режима"
                  : "Развернуть показ экрана на весь экран"
              }
              className="absolute bottom-3.5 right-3.5 z-20 inline-flex items-center gap-1.5 rounded-lg bg-surface/80 px-2.5 py-1.5 text-xs font-medium text-zinc-100 ring-1 ring-white/15 backdrop-blur-md transition hover:bg-surface-elevated cursor-pointer"
            >
              {isScreenFs ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Свернуть</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">На весь экран</span>
                </>
              )}
            </button>
          </div>
          <div className="lsm-scroll flex h-28 shrink-0 gap-2.5 overflow-x-auto pb-1">
            {c.cameraTracks.map((tr) => (
              <CallParticipantTile
                key={`${tr.participant.identity}-${tr.source}`}
                {...tileProps(tr, { compact: true, className: "h-full aspect-video shrink-0" })}
              />
            ))}
          </div>
        </div>
      ) : c.viewMode === "speaker" && c.speakerTrack ? (
        <div className="flex flex-1 min-h-0 flex-col gap-3" data-testid="speaker-stage">
          <CallParticipantTile
            {...tileProps(c.speakerTrack, { fit: "contain", className: "flex-1 min-h-0" })}
          />
          {c.otherCameraTracks.length > 0 && (
            <div className="lsm-scroll flex h-28 shrink-0 gap-2.5 overflow-x-auto pb-1">
              {c.otherCameraTracks.map((tr) => (
                <CallParticipantTile
                  key={`${tr.participant.identity}-${tr.source}`}
                  {...tileProps(tr, { compact: true, className: "h-full aspect-video shrink-0" })}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div
          ref={c.videoGridContainerRef}
          data-testid="video-grid"
          className="flex flex-1 min-h-0 w-full flex-wrap content-center items-center justify-center gap-3 overflow-hidden"
        >
          {c.visibleCameraTracks.map((tr) => (
            <CallParticipantTile
              key={`${tr.participant.identity}-${tr.source}`}
              {...tileProps(tr, {
                compact: c.isCompactGridTile,
                style: c.gridTileStyle,
                className: c.gridLayout ? "shrink-0" : "aspect-video w-full max-w-2xl",
              })}
            />
          ))}
        </div>
      )}

      {c.totalPages > 1 && !c.activeScreenTrack && c.viewMode === "grid" && (
        <div className="flex items-center justify-center gap-2 text-xs text-zinc-400">
          <button
            type="button"
            disabled={c.safePage === 0}
            onClick={() => c.setPage((x) => Math.max(0, x - 1))}
            className="rounded-full bg-white/[0.08] px-3 py-1 hover:bg-white/[0.14] disabled:opacity-40 transition cursor-pointer"
          >
            Назад
          </button>
          <span className="tabular-nums">
            Страница {c.safePage + 1} / {c.totalPages}
          </span>
          <button
            type="button"
            disabled={c.safePage >= c.totalPages - 1}
            onClick={() => c.setPage((x) => Math.min(c.totalPages - 1, x + 1))}
            className="rounded-full bg-white/[0.08] px-3 py-1 hover:bg-white/[0.14] disabled:opacity-40 transition cursor-pointer"
          >
            Вперед
          </button>
        </div>
      )}
    </div>
  );
}
