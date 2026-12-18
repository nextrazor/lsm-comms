import {
  TrackRefContext,
  type TrackReferenceOrPlaceholder,
  VideoTrack,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import { Maximize2, Minimize2, Monitor, PenTool } from "lucide-react";
import {
  type CSSProperties,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AUDIO_VOLUME_DEFAULT_PERCENT } from "../../lib/mediaStudio";
import {
  loadParticipantsStripHidden,
  saveParticipantsStripHidden,
} from "../../lib/meetingStripPref";
import {
  clampScreenAudioVolumePercent,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
} from "../../lib/participantAudioVolume";
import {
  BreakoutActiveBanner,
  BreakoutBroadcastBanner,
  BreakoutClosingBanner,
} from "../BreakoutOverlays";
import { CallReactionsLayer, CallToastStack } from "../CallReactionsLayer";
import { CallParticipantTile } from "./CallParticipantTile";
import { useMeetingCtx } from "./MeetingContext";
import { GridPaginationBar, ScreenShareAudioToolbar } from "./MeetingVolumeRow";
import { MobileCameraFlipBtn } from "./MobileCameraFlipBtn";
import { ParticipantSideStrip, ParticipantStripExpandTab } from "./ParticipantSideStrip";
import { ZoomableVideoViewport } from "./ZoomableVideoViewport";

const MeetingWhiteboardStage = lazy(() =>
  import("../whiteboard/MeetingWhiteboardStage").then((m) => ({
    default: m.MeetingWhiteboardStage,
  })),
);

export function VideoStage() {
  const c = useMeetingCtx();
  const screenStageRef = useRef<HTMLDivElement | null>(null);
  const [isScreenFs, setIsScreenFs] = useState(false);
  const [isScreenFallback, setIsScreenFallback] = useState(false);
  const [stripHidden, setStripHidden] = useState(loadParticipantsStripHidden);
  const hasScreen = Boolean(c.activeScreenTrack);

  const toggleStripHidden = useCallback(() => {
    setStripHidden((prev) => {
      const next = !prev;
      saveParticipantsStripHidden(next);
      return next;
    });
  }, []);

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
      pip?: boolean;
      fit?: "cover" | "contain";
      style?: CSSProperties;
      className?: string;
      zoomControlsClassName?: string;
    },
  ) => ({
    trackRef: tr,
    isHandRaised: c.raisedHands.has(tr.participant.identity),
    recentReaction: c.recentReactions[tr.participant.identity],
    isClownTarget: c.clownTarget?.identity === tr.participant.identity,
    ...extra,
    ...(extra?.pip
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
          canModerateParticipant: c.canModerateParticipant(tr.participant),
          moderating: Boolean(c.moderatingIdentity),
          onModerateParticipant: c.handleModerateParticipant,
          remoteNoiseSuppression: c.remoteNoiseSuppressions[tr.participant.identity],
          onChangeRemoteNoiseSuppression: c.handleModerateParticipantNoiseSuppression,
        }),
  });

  return (
    <div className="lsm-cinema-dark flex relative flex-1 min-w-0 flex-col bg-surface px-3 sm:px-5 py-3 sm:py-4 gap-3 overflow-hidden">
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

      {c.whiteboard.remoteBanner && !c.whiteboard.stageOpen && (
        <div
          data-testid="whiteboard-remote-banner"
          className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-3 py-1.5 text-xs text-emerald-100"
        >
          <span className="inline-flex items-center gap-2 truncate">
            <PenTool className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="truncate">{c.whiteboard.remoteBanner}</span>
          </span>
          <button
            type="button"
            onClick={c.whiteboard.openStage}
            className="shrink-0 rounded-lg bg-emerald-500/25 px-2.5 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/35 cursor-pointer"
          >
            Открыть доску
          </button>
        </div>
      )}

      {c.activeScreenTrack ? (
        <div className="relative flex flex-1 min-h-0 flex-row gap-3">
          <div
            ref={screenStageRef}
            role="application"
            aria-label="Демонстрация экрана"
            data-testid="screen-share-stage"
            data-fullscreen={isScreenFs ? "true" : "false"}
            className={`lsm-screen-stage flex items-center justify-center overflow-hidden ${isScreenFallback ? "fixed inset-0 z-50 rounded-none bg-black ring-0" : isScreenFs ? "relative flex-1 min-w-0 min-h-0 rounded-none bg-black ring-0" : "relative flex-1 min-w-0 min-h-0 rounded-2xl bg-canvas ring-1 ring-white/10"}`}
          >
            <ZoomableVideoViewport
              enabled
              resetKey={`${c.activeScreenTrack.participant.identity}-${c.activeScreenTrack.publication?.trackSid ?? "screen"}`}
              showIdleControls
              controlsClassName="top-3.5 right-3.5"
              onUnzoomedDoubleClick={() => void toggleFs()}
              testIdPrefix="screen-share"
            >
              <TrackRefContext.Provider value={c.activeScreenTrack}>
                <VideoTrack
                  trackRef={c.activeScreenTrack}
                  className="lsm-video-contain h-full w-full object-contain"
                />
              </TrackRefContext.Provider>
            </ZoomableVideoViewport>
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
                <ScreenShareAudioToolbar
                  isOwn={isOwn}
                  value={cur}
                  onToggleMute={toggleMute}
                  onChange={setVol}
                />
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
          <ParticipantSideStrip
            tracks={c.cameraTracks}
            hidden={stripHidden || isScreenFs}
            narrow={Boolean(c.rightPanel)}
            onToggleHidden={toggleStripHidden}
            renderTile={(tr) => (
              <CallParticipantTile
                key={`${tr.participant.identity}-${tr.source}`}
                {...tileProps(tr, {
                  compact: true,
                  className: "w-full aspect-[4/3] sm:aspect-video shrink-0",
                })}
              />
            )}
          />
          {stripHidden && !isScreenFs && c.cameraTracks.length > 0 && (
            <ParticipantStripExpandTab count={c.cameraTracks.length} onShow={toggleStripHidden} />
          )}
        </div>
      ) : c.whiteboard.stageOpen && c.whiteboard.activeBoardId ? (
        <div
          className="relative flex flex-1 min-h-0 flex-row gap-3"
          data-testid="whiteboard-stage-layout"
        >
          <div className="relative flex flex-1 min-w-0 min-h-0 overflow-hidden rounded-2xl bg-surface ring-1 ring-white/10">
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
                  Загрузка доски…
                </div>
              }
            >
              <MeetingWhiteboardStage
                token={c.userToken || c.outerProps.session.chatToken}
                meetingId={c.outerProps.session.meeting.id}
                conversationId={c.outerProps.session.meeting.conversationId}
                breakoutRoomId={c.breakout.activeBreakoutRoomId}
                breakoutRoomName={c.breakout.activeBreakoutRoomName}
                boards={c.whiteboard.boards}
                activeBoardId={c.whiteboard.activeBoardId}
                canModerateMeeting={c.canModerateMeeting}
                isEmployee={c.isEmployee}
                onSelectTab={c.whiteboard.selectTab}
                onCreateBoard={(tpl) => void c.whiteboard.createBoard(tpl)}
                onAttachExisting={c.whiteboard.attachExisting}
                onDeleteBoard={(id) => void c.whiteboard.deleteBoard(id)}
                onHideStage={c.whiteboard.hideStageLocally}
                onCloseStageForAll={c.whiteboard.closeStageForAll}
                onNotify={c.whiteboard.notify}
              />
            </Suspense>
          </div>
          <ParticipantSideStrip
            tracks={c.cameraTracks}
            hidden={stripHidden}
            narrow={Boolean(c.rightPanel)}
            onToggleHidden={toggleStripHidden}
            renderTile={(tr) => (
              <CallParticipantTile
                key={`${tr.participant.identity}-${tr.source}`}
                {...tileProps(tr, {
                  compact: true,
                  className: "w-full aspect-[4/3] sm:aspect-video shrink-0",
                })}
              />
            )}
          />
          {stripHidden && c.cameraTracks.length > 0 && (
            <ParticipantStripExpandTab count={c.cameraTracks.length} onShow={toggleStripHidden} />
          )}
        </div>
      ) : c.viewMode === "speaker" && c.speakerTrack ? (
        <div className="relative flex flex-1 min-h-0 flex-row gap-3" data-testid="speaker-stage">
          <CallParticipantTile
            {...tileProps(c.speakerTrack, {
              fit: "contain",
              className: "flex-1 min-w-0 min-h-0",
            })}
          />
          <ParticipantSideStrip
            tracks={c.otherCameraTracks}
            hidden={stripHidden}
            narrow={Boolean(c.rightPanel)}
            onToggleHidden={toggleStripHidden}
            renderTile={(tr) => (
              <CallParticipantTile
                key={`${tr.participant.identity}-${tr.source}`}
                {...tileProps(tr, {
                  compact: true,
                  className: "w-full aspect-[4/3] sm:aspect-video shrink-0",
                })}
              />
            )}
          />
          {stripHidden && c.otherCameraTracks.length > 0 && (
            <ParticipantStripExpandTab
              count={c.otherCameraTracks.length}
              onShow={toggleStripHidden}
            />
          )}
        </div>
      ) : (
        <div
          ref={c.videoGridContainerRef}
          data-testid="video-grid"
          className={`relative flex flex-1 min-h-0 w-full flex-wrap content-center items-center justify-center gap-3 overflow-hidden ${c.rightPanel ? "py-2" : ""}`}
        >
          {(() => {
            const isMobileOneOnOne =
              c.visibleCameraTracks.length === 2 &&
              Boolean(c.gridLayout && c.gridLayout.cols === 1 && c.gridLayout.tileWidth < 500) &&
              c.visibleCameraTracks.some((t) => t.participant.isLocal) &&
              c.visibleCameraTracks.some((t) => !t.participant.isLocal);
            if (isMobileOneOnOne) {
              const remoteTr = c.visibleCameraTracks.find((t) => !t.participant.isLocal)!;
              const localTr = c.visibleCameraTracks.find((t) => t.participant.isLocal)!;
              return (
                <>
                  <CallParticipantTile
                    key={`${remoteTr.participant.identity}-${remoteTr.source}`}
                    {...tileProps(remoteTr, {
                      compact: false,
                      className: "h-full w-full",
                      zoomControlsClassName: "top-3 right-14",
                    })}
                  />
                  <div className="absolute bottom-3.5 right-3.5 z-20 h-36 w-26 overflow-hidden rounded-2xl shadow-[0_14px_36px_rgba(0,0,0,0.75)] ring-1 ring-black/60">
                    <CallParticipantTile
                      key={`${localTr.participant.identity}-${localTr.source}`}
                      {...tileProps(localTr, {
                        compact: true,
                        pip: true,
                        className: "h-full w-full",
                      })}
                    />
                    <MobileCameraFlipBtn />
                  </div>
                </>
              );
            }
            return c.visibleCameraTracks.map((tr) => (
              <CallParticipantTile
                key={`${tr.participant.identity}-${tr.source}`}
                {...tileProps(tr, {
                  compact: c.isCompactGridTile,
                  style: c.gridTileStyle,
                  className: c.gridLayout ? "shrink-0" : "aspect-video w-full max-w-2xl",
                })}
              />
            ));
          })()}
        </div>
      )}

      {c.totalPages > 1 && !c.activeScreenTrack && c.viewMode === "grid" && (
        <GridPaginationBar
          safePage={c.safePage}
          totalPages={c.totalPages}
          onPrev={() => c.setPage((x) => Math.max(0, x - 1))}
          onNext={() => c.setPage((x) => Math.min(c.totalPages - 1, x + 1))}
        />
      )}
    </div>
  );
}
