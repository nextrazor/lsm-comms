import { ChevronDown, Monitor, SlidersHorizontal, Video } from "lucide-react";
import { useState } from "react";
import {
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  type PreJoinMediaConfig,
  type VideoStreamConfig,
} from "../lib/mediaStudio";
import { resolveVideoStreamProfile, type VideoStreamTarget } from "../lib/videoStreaming";
import { NoiseSuppressionControl, OutgoingMicVolumeSlider } from "./ui/MediaControls";
import { SectionCard } from "./ui/Primitives";
import { VideoStreamSettingsPanel } from "./VideoStreamSettingsPanel";

interface PreJoinAdvancedMediaCardProps {
  config: PreJoinMediaConfig;
  setConfig: React.Dispatch<React.SetStateAction<PreJoinMediaConfig>>;
  noiseBusy: boolean;
  noiseWarning: string | null;
}

export function PreJoinAdvancedMediaCard({
  config,
  setConfig,
  noiseBusy,
  noiseWarning,
}: PreJoinAdvancedMediaCardProps) {
  const [open, setOpen] = useState(false);
  const [streamTarget, setStreamTarget] = useState<VideoStreamTarget>("camera");

  const camProf = resolveVideoStreamProfile(
    config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG,
    "camera",
  );

  const nsMode = config.noiseSuppression?.mode ?? "standard";
  const nsShort =
    nsMode === "enhanced" ? "Усиленное ШП" : nsMode === "off" ? "Без ШП" : "Шумоподавление";

  return (
    <SectionCard className="p-0 overflow-hidden">
      <button
        type="button"
        data-testid="prejoin-advanced-audio-video-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-tint transition cursor-pointer"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-fg">
          <SlidersHorizontal className="h-3.5 w-3.5 text-accent shrink-0" />
          <span className="truncate">Звук и качество видео</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-fg-muted">
          <span className="hidden sm:inline tabular-nums">
            {nsShort} · {camProf.height}p
          </span>
          <span className="sm:hidden tabular-nums">{camProf.height}p</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-3">
          <div data-testid="prejoin-mic-volume-section">
            <OutgoingMicVolumeSlider
              config={config}
              onChange={setConfig}
              testIdPrefix="prejoin-mic-volume"
              compact
            />
          </div>
          <div
            className="border-t border-line pt-2.5"
            data-testid="prejoin-noise-suppression-section"
          >
            <NoiseSuppressionControl
              value={config.noiseSuppression}
              onChange={(ns) => setConfig((p) => ({ ...p, noiseSuppression: ns }))}
              busy={noiseBusy}
              warning={noiseWarning}
              testIdPrefix="prejoin-ns"
            />
          </div>
          <div className="space-y-1.5 border-t border-line pt-2.5">
            <div
              data-testid="prejoin-video-stream-section"
              className="flex items-center justify-between gap-2"
            >
              <span className="text-[11px] font-medium text-fg-secondary">Качество видео</span>
              <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
                {(
                  [
                    { id: "camera", label: "Камера", Icon: Video },
                    { id: "screen", label: "Экран", Icon: Monitor },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`prejoin-stream-target-${id}`}
                    onClick={() => setStreamTarget(id)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${streamTarget === id ? "bg-surface-elevated text-fg font-semibold shadow-xs ring-1 ring-line-strong" : "text-fg-muted hover:text-fg"}`}
                  >
                    <Icon className="h-3 w-3" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <VideoStreamSettingsPanel
              target={streamTarget}
              config={
                streamTarget === "screen"
                  ? (config.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG)
                  : (config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG)
              }
              onChange={(next: VideoStreamConfig) =>
                setConfig((p) => ({
                  ...p,
                  ...(streamTarget === "screen"
                    ? { screenShareStream: next }
                    : { cameraStream: next }),
                }))
              }
              variant="compact"
              testIdPrefix={`prejoin-stream-${streamTarget}`}
            />
          </div>
        </div>
      )}
    </SectionCard>
  );
}
