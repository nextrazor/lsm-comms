import type { AttachmentDTO, MessageMediaLayout } from "@lsm/shared/client";
import { Download, FileText } from "lucide-react";
import { VoiceMessagePlayer } from "../VoiceMessagePlayer";
import { formatFileSize, withAuthToken } from "./chatUtils";

export function MessageAttachmentsBlock({
  attachments,
  layout = "auto",
  token,
  isOutgoing,
  onOpenLightbox,
  onMediaLoad,
}: {
  attachments: AttachmentDTO[];
  layout?: MessageMediaLayout;
  token: string;
  isOutgoing: boolean;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onMediaLoad: () => void;
}) {
  if (attachments.length === 0) return null;
  const imageAtts = attachments.filter((a) => a.kind === "image");
  const otherAtts = attachments.filter((a) => a.kind !== "image");
  const useGrid =
    layout === "grid" ? imageAtts.length > 1 : layout === "stack" ? false : imageAtts.length > 1;

  return (
    <div className="mt-1 space-y-2">
      {imageAtts.length > 0 && (
        <div className={useGrid ? "grid grid-cols-2 gap-1.5" : "space-y-1.5"}>
          {imageAtts.map((att) => (
            <div key={att.id} className="overflow-hidden rounded-xl">
              <button
                type="button"
                onClick={() => onOpenLightbox(att)}
                className="block w-full overflow-hidden rounded-xl text-left"
              >
                <img
                  src={withAuthToken(att.url, token)}
                  alt={att.fileName}
                  loading="lazy"
                  decoding="async"
                  data-testid="chat-image-thumb"
                  onLoad={onMediaLoad}
                  className={`cursor-pointer rounded-xl border border-white/10 object-cover transition-opacity hover:opacity-90 ${useGrid ? "h-40 w-full" : "max-h-72 w-full"}`}
                />
              </button>
            </div>
          ))}
        </div>
      )}
      {otherAtts.map((att) => {
        if (att.kind === "audio") {
          return (
            <VoiceMessagePlayer
              key={att.id}
              src={withAuthToken(att.url, token)}
              durationSec={att.durationSec}
              waveform={att.waveform}
              isOutgoing={isOutgoing}
              attachmentId={att.id}
              token={token}
              transcript={att.transcript}
              transcriptStatus={att.transcriptStatus}
              transcriptError={att.transcriptError}
              transcriptUpdatedAt={att.transcriptUpdatedAt}
            />
          );
        }
        if (att.kind === "video") {
          return (
            <div key={att.id} className="space-y-1">
              <video
                src={withAuthToken(att.url, token)}
                controls
                preload="metadata"
                data-testid="chat-video-player"
                onLoadedMetadata={onMediaLoad}
                className="max-h-64 w-full rounded-xl bg-black"
              />
              <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                <span className="truncate">{att.fileName}</span>
                <a
                  href={withAuthToken(att.url, token, true)}
                  download={att.fileName}
                  className="inline-flex shrink-0 items-center gap-1 text-sky-300 hover:text-sky-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  Скачать
                </a>
              </div>
            </div>
          );
        }
        return (
          <div
            key={att.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <FileText className="h-5 w-5 shrink-0 text-sky-300" />
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-slate-100">{att.fileName}</div>
                <div className="text-[11px] text-slate-400">{formatFileSize(att.sizeBytes)}</div>
              </div>
            </div>
            <a
              href={withAuthToken(att.url, token, true)}
              download={att.fileName}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/10 px-2.5 py-1 text-xs font-medium text-slate-100 transition-colors hover:bg-white/15"
            >
              <Download className="h-3.5 w-3.5" />
              Скачать
            </a>
          </div>
        );
      })}
    </div>
  );
}
