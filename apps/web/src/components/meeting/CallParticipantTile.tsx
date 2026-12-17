import {
  isTrackReference,
  TrackRefContext,
  type TrackReferenceOrPlaceholder,
  VideoTrack,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import { Mic, MicOff, Monitor, Shield, Video, VideoOff, Volume2 } from "lucide-react";
import { type CSSProperties, lazy, memo, Suspense, useCallback, useRef, useState } from "react";
import type { NoiseSuppressionConfig } from "../../lib/mediaPrefs";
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
import { useDismissible } from "../ui/Primitives";
import { MeetingVolumeRow } from "./MeetingVolumeRow";
import { parseParticipantMeta } from "./meetingTypes";
import { RemoteNoiseSuppressionControl } from "./RemoteNoiseSuppressionControl";
import { ZoomableVideoViewport } from "./ZoomableVideoViewport";

const ClownMaskOverlay = lazy(() =>
  import("../ClownMaskOverlay").then((m) => ({ default: m.ClownMaskOverlay })),
);

export const CallParticipantTile = memo(function CallParticipantTile({
  trackRef,
  isHandRaised,
  recentReaction,
  isClownTarget,
  compact = false,
  pip = false,
  fit = "cover",
  zoomable,
  zoomControlsClassName = "bottom-3.5 right-3.5",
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
  canModerateParticipant = false,
  moderating = false,
  onModerateParticipant,
  remoteNoiseSuppression,
  onChangeRemoteNoiseSuppression,
}: {
  trackRef: TrackReferenceOrPlaceholder;
  isHandRaised: boolean;
  recentReaction?: string;
  isClownTarget: boolean;
  compact?: boolean;
  pip?: boolean;
  fit?: "cover" | "contain";
  zoomable?: boolean;
  zoomControlsClassName?: string;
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
  canModerateParticipant?: boolean;
  moderating?: boolean;
  onModerateParticipant?: (
    identity: string,
    name: string,
    action: "mute_participant" | "mute_video",
  ) => void;
  remoteNoiseSuppression?: NoiseSuppressionConfig;
  onChangeRemoteNoiseSuppression?: (
    identity: string,
    next: NoiseSuppressionConfig,
    immediate?: boolean,
  ) => void;
}) {
  const tileRef = useRef<HTMLDivElement>(null);
  const volumePopoverRef = useRef<HTMLDivElement>(null);
  const [volumeMenuOpen, setVolumeMenuOpen] = useState(false);
  useDismissible(volumeMenuOpen, () => setVolumeMenuOpen(false), [volumePopoverRef]);

  const part = trackRef.participant;
  const { isSpeaking, isLocal, isMicrophoneEnabled, isCameraEnabled } = part;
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
  const handleRemoteNoise = useCallback(
    (next: NoiseSuppressionConfig, imm?: boolean) =>
      onChangeRemoteNoiseSuppression?.(part.identity, next, imm),
    [onChangeRemoteNoiseSuppression, part.identity],
  );
  const name = part.name || part.identity;
  const { avatarUrl, isAiAgent } = parseParticipantMeta(part.identity, part.metadata);
  const showVol = !isLocal && !compact && Boolean(onChangeLocalVolume);
  const showModerateButtons = Boolean(
    canModerateParticipant && !isLocal && !compact && !pip && onModerateParticipant,
  );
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

  const canZoom = zoomable ?? (!compact && !pip);

  return (
    <div
      ref={tileRef}
      style={style}
      data-testid="participant-tile"
      className={`group relative min-h-0 min-w-0 overflow-hidden rounded-2xl bg-surface-elevated transition-shadow duration-200 ${className}`}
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
          aria-label={`Настройки звука ${name}`}
          className="absolute right-3 top-3 z-30"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
        >
          <button
            type="button"
            data-testid={`tile-volume-btn-${part.identity}`}
            aria-label={`Настройки звука ${name}`}
            aria-expanded={volumeMenuOpen}
            title={`Настройки звука: ${safeLocal}%`}
            onClick={() => setVolumeMenuOpen((p) => !p)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium backdrop-blur-md transition cursor-pointer ${volumeMenuOpen || hasCustom ? "border-sky-400/50 bg-black/80 text-sky-200 shadow-lg" : "border-white/20 bg-black/60 text-white hover:bg-black/80"}`}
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
              {canModerateParticipant && onChangeRemoteNoiseSuppression && (
                <div className="border-t border-white/10 pt-2.5">
                  <RemoteNoiseSuppressionControl
                    value={remoteNoiseSuppression}
                    testIdPrefix={`tile-admin-ns-${part.identity}`}
                    participantName={name}
                    onChange={handleRemoteNoise}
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
        <ZoomableVideoViewport
          enabled={canZoom}
          resetKey={`${part.identity}-${trackRef.publication?.trackSid ?? trackRef.source}`}
          controlsClassName={zoomControlsClassName}
          testIdPrefix={`tile-${part.identity}`}
        >
          <TrackRefContext.Provider value={trackRef}>
            <VideoTrack
              trackRef={trackRef}
              className={`h-full w-full ${useContain ? "lsm-video-contain object-contain" : "object-cover object-center"} ${isLocal && trackRef.source === Track.Source.Camera ? "-scale-x-100" : ""}`}
            />
          </TrackRefContext.Provider>
        </ZoomableVideoViewport>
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
      {pip ? (
        <div
          title={name}
          className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-surface/75 text-white backdrop-blur-md"
        >
          {isMicrophoneEnabled ? (
            <Mic className={`h-3 w-3 ${isSpeaking ? "text-emerald-400" : "text-zinc-200"}`} />
          ) : (
            <MicOff className="h-3 w-3 text-rose-400" />
          )}
        </div>
      ) : showModerateButtons ? (
        <div
          role="toolbar"
          aria-label={`Управление участником ${name}`}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
          className="absolute bottom-3.5 left-3.5 z-20 inline-flex items-center gap-1 rounded-lg bg-surface/80 px-2 py-1 text-xs text-white backdrop-blur-md ring-1 ring-white/10"
        >
          <button
            type="button"
            data-testid={`tile-mute-mic-btn-${part.identity}`}
            disabled={!isMicrophoneEnabled || moderating}
            onClick={() => onModerateParticipant?.(part.identity, name, "mute_participant")}
            title={
              isMicrophoneEnabled ? "Выключить микрофон участнику" : "Микрофон участника выключен"
            }
            aria-label={
              isMicrophoneEnabled ? `Выключить микрофон ${name}` : `Микрофон ${name} выключен`
            }
            className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
              isMicrophoneEnabled
                ? "cursor-pointer hover:bg-rose-500/25 hover:text-rose-300 disabled:opacity-40"
                : "cursor-default opacity-80"
            }`}
          >
            {isMicrophoneEnabled ? (
              <Mic
                className={`h-3.5 w-3.5 shrink-0 ${isSpeaking ? "text-emerald-400" : "text-zinc-200"}`}
              />
            ) : (
              <MicOff className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            )}
          </button>
          <button
            type="button"
            data-testid={`tile-mute-cam-btn-${part.identity}`}
            disabled={!isCameraEnabled || moderating}
            onClick={() => onModerateParticipant?.(part.identity, name, "mute_video")}
            title={isCameraEnabled ? "Выключить камеру участнику" : "Камера участника выключена"}
            aria-label={isCameraEnabled ? `Выключить камеру ${name}` : `Камера ${name} выключена`}
            className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
              isCameraEnabled
                ? "cursor-pointer hover:bg-rose-500/25 hover:text-rose-300 disabled:opacity-40"
                : "cursor-default opacity-70"
            }`}
          >
            {isCameraEnabled ? (
              <Video className="h-3.5 w-3.5 shrink-0 text-zinc-200" />
            ) : (
              <VideoOff className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            )}
          </button>
          <span title={name} className="max-w-[160px] truncate pl-0.5 font-medium leading-none">
            {name}
          </span>
        </div>
      ) : (
        <div
          title={name}
          className={`pointer-events-none absolute z-10 inline-flex items-center gap-1.5 rounded-lg bg-surface/76 text-white backdrop-blur-md ${compact ? "bottom-2 left-2 px-2 py-0.5 text-[11px]" : "bottom-3.5 left-3.5 px-2.5 py-1.5 text-xs"}`}
        >
          {isMicrophoneEnabled ? (
            <Mic
              className={`h-3.5 w-3.5 shrink-0 ${isSpeaking ? "text-emerald-400" : "text-zinc-200"}`}
            />
          ) : (
            <MicOff className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          )}
          <span className="max-w-[160px] truncate font-medium leading-none">
            {isLocal ? "Вы" : name}
          </span>
          {isAiAgent && (
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-100">
              ИИ
            </span>
          )}
        </div>
      )}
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
        className={`pointer-events-none absolute inset-0 z-20 rounded-[inherit] transition-all duration-200 ${isSpeaking ? "border-[1.5px] border-emerald-400/70" : pip ? "border border-white/35 shadow-[0_8px_24px_rgba(0,0,0,0.65)]" : "border border-white/[0.06]"}`}
      />
    </div>
  );
});
