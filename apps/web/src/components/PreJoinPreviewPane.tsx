import { Loader2, Mic, MicOff, Video, VideoOff } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { PreJoinMediaConfig } from "../lib/mediaStudio";
import { BackgroundEffectPicker, MicLevelMeter } from "./ui/MediaControls";

export function PreJoinPreviewPane({
  videoElRef,
  config,
  setConfig,
  videoErr,
  audioErr,
  avatarInitial,
  effectBusy,
  effectWarning,
  setEffectWarning,
  micTrack,
  allowMemes,
}: {
  videoElRef: RefObject<HTMLVideoElement | null>;
  config: PreJoinMediaConfig;
  setConfig: Dispatch<SetStateAction<PreJoinMediaConfig>>;
  videoErr: string | null;
  audioErr: string | null;
  avatarInitial: string;
  effectBusy: boolean;
  effectWarning: string | null;
  setEffectWarning: (v: string | null) => void;
  micTrack: MediaStreamTrack | null | undefined;
  allowMemes: boolean;
}) {
  return (
    <div className="flex min-h-0 flex-col gap-2.5 lg:col-span-7">
      <div className="lsm-cinema-dark relative aspect-video lg:max-h-[296px] w-full shrink-0 overflow-hidden rounded-xl border border-line-strong bg-canvas shadow-lg">
        {config.videoEnabled && !videoErr ? (
          <video
            ref={videoElRef}
            autoPlay
            playsInline
            muted
            data-testid="prejoin-video"
            className="h-full w-full scale-x-[-1] object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full border border-line-strong bg-surface-elevated text-2xl font-semibold text-fg-secondary">
              {config.videoEnabled ? <VideoOff className="h-8 w-8 text-fg-muted" /> : avatarInitial}
            </div>
            <p className="text-sm text-fg-muted">{videoErr || "Камера выключена"}</p>
          </div>
        )}
        {effectBusy && config.videoEnabled && (
          <div className="absolute left-3 top-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/70 px-3 py-1 text-xs text-white backdrop-blur-md">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            Применяем фон...
          </div>
        )}
        <div className="absolute bottom-3.5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/20 bg-black/65 p-1.5 shadow-xl backdrop-blur-md">
          {[
            {
              id: "prejoin-toggle-mic",
              on: config.audioEnabled,
              toggle: () => setConfig((p) => ({ ...p, audioEnabled: !p.audioEnabled })),
              title: config.audioEnabled ? "Выключить микрофон" : "Включить микрофон",
              IconOn: Mic,
              IconOff: MicOff,
            },
            {
              id: "prejoin-toggle-camera",
              on: config.videoEnabled,
              toggle: () => setConfig((p) => ({ ...p, videoEnabled: !p.videoEnabled })),
              title: config.videoEnabled ? "Выключить камеру" : "Включить камеру",
              IconOn: Video,
              IconOff: VideoOff,
            },
          ].map(({ id, on, toggle, title, IconOn, IconOff }) => (
            <button
              key={id}
              type="button"
              data-testid={id}
              onClick={toggle}
              title={title}
              className={`flex h-11 w-11 items-center justify-center rounded-full border transition ${on ? "border-white/30 bg-[#323a4b]/95 text-white backdrop-blur-md shadow-lg hover:bg-[#3d465a]" : "border-rose-500/80 bg-rose-600 text-white hover:bg-rose-500"}`}
            >
              {on ? <IconOn className="h-5 w-5" /> : <IconOff className="h-5 w-5" />}
            </button>
          ))}
        </div>
      </div>
      <MicLevelMeter
        track={micTrack}
        enabled={config.audioEnabled}
        permissionError={audioErr}
        compact
      />
      <div
        data-testid="prejoin-bg-panel"
        className="lsm-scroll shrink-0 overflow-y-auto rounded-xl border border-line bg-surface-subtle p-3"
      >
        <BackgroundEffectPicker
          effect={config.backgroundEffect}
          onChange={(next) => {
            setEffectWarning(null);
            setConfig((p) => ({ ...p, backgroundEffect: next }));
          }}
          allowMemeBackgrounds={allowMemes}
          effectBusy={effectBusy}
          effectWarning={effectWarning}
          testIdPrefix="bg"
          compactRows
          collapsibleGallery
        />
      </div>
    </div>
  );
}
