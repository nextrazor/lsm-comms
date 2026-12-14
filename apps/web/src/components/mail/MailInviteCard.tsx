import type { ExchangeMailAttachmentDTO, ExchangeMailInviteInfoDTO } from "@lsm/shared/client";
import {
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  MapPin,
  Paperclip,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "../ui/Primitives";
import { formatAttachmentBytes } from "./mailThreading";

function getAttachmentBadge(name: string, contentType = "") {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const mime = contentType.split(";")[0]!.trim().toLowerCase();
  if (ext === "pdf")
    return {
      label: "PDF",
      cls: "bg-rose-500/15 text-rose-300 border-rose-500/30",
      previewable:
        !mime || mime === "application/pdf" || mime === "application/octet-stream"
          ? ("pdf" as const)
          : null,
    };
  if (["xls", "xlsx", "csv"].includes(ext))
    return {
      label: ext.toUpperCase(),
      cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      previewable: null,
    };
  if (["doc", "docx", "rtf"].includes(ext))
    return {
      label: ext.toUpperCase(),
      cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
      previewable: null,
    };
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext))
    return {
      label: "IMG",
      cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
      previewable:
        !mime || /^image\/(?:png|jpe?g|gif|webp)$/.test(mime) || mime === "application/octet-stream"
          ? ("image" as const)
          : null,
    };
  return {
    label: ext ? ext.slice(0, 4).toUpperCase() : "FILE",
    cls: "bg-white/10 text-slate-300 border-white/15",
    previewable: null,
  };
}

function formatInviteRange(start: string | null, end: string | null): string | null {
  if (!start) return null;
  const s = new Date(start);
  if (Number.isNaN(s.getTime())) return null;
  const datePart = s.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    weekday: "short",
  });
  const startTime = s.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (end) {
    const e = new Date(end);
    if (!Number.isNaN(e.getTime())) {
      const endTime = e.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
      return `${datePart}, ${startTime}–${endTime}`;
    }
  }
  return `${datePart}, ${startTime}`;
}

const RSVP_STORAGE_KEY = "lsm.mail.rsvpStatus";
function loadRsvpChoice(messageId: string): "accept" | "tentative" | "decline" | null {
  try {
    const raw = window.localStorage.getItem(RSVP_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const v = map[messageId];
    return v === "accept" || v === "tentative" || v === "decline" ? v : null;
  } catch {
    return null;
  }
}
function saveRsvpChoice(messageId: string, choice: "accept" | "tentative" | "decline") {
  try {
    const raw = window.localStorage.getItem(RSVP_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[messageId] = choice;
    const entries = Object.entries(map).slice(-100);
    window.localStorage.setItem(RSVP_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore storage quota */
  }
}

export function MailInviteCard({
  messageId,
  attachment,
  nativeInvite,
  subject,
  organizer,
  downloadUrl,
  onDownloadAttachment,
  onAddToCalendar,
  onLoadInviteInfo,
  onRsvpInvite,
}: {
  messageId: string;
  attachment?: ExchangeMailAttachmentDTO | null;
  nativeInvite?: ExchangeMailInviteInfoDTO | null;
  subject?: string;
  organizer?: string | null;
  downloadUrl?: string;
  onDownloadAttachment?: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
  onAddToCalendar?: () => void;
  onLoadInviteInfo?: (
    messageId: string,
    attachmentId: string,
  ) => Promise<ExchangeMailInviteInfoDTO | null>;
  onRsvpInvite?: (messageId: string, response: "accept" | "tentative" | "decline") => Promise<void>;
}) {
  const [inviteInfo, setInviteInfo] = useState<ExchangeMailInviteInfoDTO | null>(
    () => nativeInvite ?? null,
  );
  const [rsvpBusy, setRsvpBusy] = useState<null | "accept" | "tentative" | "decline">(null);
  const [rsvpSent, setRsvpSent] = useState<null | "accept" | "tentative" | "decline">(
    () => nativeInvite?.responseStatus ?? loadRsvpChoice(messageId),
  );

  useEffect(() => {
    setInviteInfo(nativeInvite ?? null);
    setRsvpSent(nativeInvite?.responseStatus ?? loadRsvpChoice(messageId));
  }, [messageId, nativeInvite]);

  useEffect(() => {
    if (!attachment || !onLoadInviteInfo || nativeInvite?.start) return;
    let active = true;
    void onLoadInviteInfo(messageId, attachment.attachmentId)
      .then((info) => {
        if (active && info) setInviteInfo(info);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      active = false;
    };
  }, [messageId, attachment, nativeInvite?.start, onLoadInviteInfo]);

  const timeRange = formatInviteRange(inviteInfo?.start ?? null, inviteInfo?.end ?? null);
  const displayTitle = inviteInfo?.summary || subject;
  const displayOrganizer = inviteInfo?.organizer || organizer;

  const sendRsvp = async (choice: "accept" | "tentative" | "decline") => {
    if (!onRsvpInvite || rsvpBusy) return;
    setRsvpBusy(choice);
    try {
      await onRsvpInvite(messageId, choice);
      saveRsvpChoice(messageId, choice);
      setRsvpSent(choice);
    } finally {
      setRsvpBusy(null);
    }
  };

  return (
    <div
      data-testid="mail-ics-invite-card"
      className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300">
            <Calendar className="h-4 w-4" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-semibold text-white truncate">
              Приглашение на встречу{displayTitle ? `: ${displayTitle}` : ""}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-300">
              {timeRange && (
                <span className="inline-flex items-center gap-1 text-sky-200 font-medium">
                  <Clock className="h-3 w-3 shrink-0" />
                  {timeRange}
                </span>
              )}
              {inviteInfo?.location && (
                <span className="inline-flex items-center gap-1 truncate">
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                  {inviteInfo.location}
                </span>
              )}
              {displayOrganizer && (
                <span className="truncate text-slate-400">Организатор: {displayOrganizer}</span>
              )}
            </div>
          </div>
        </div>
        {attachment && onDownloadAttachment ? (
          <button
            type="button"
            onClick={() => void onDownloadAttachment(messageId, attachment)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:text-white transition"
          >
            <Download className="h-3 w-3" />
            <span>.ics</span>
          </button>
        ) : attachment && downloadUrl ? (
          <a
            href={downloadUrl}
            download={attachment.name}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:text-white transition"
          >
            <Download className="h-3 w-3" />
            <span>.ics</span>
          </a>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {onRsvpInvite && (
          <>
            <button
              type="button"
              data-testid="mail-invite-rsvp-accept"
              disabled={rsvpBusy !== null}
              onClick={() => void sendRsvp("accept")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                rsvpSent === "accept"
                  ? "bg-emerald-600 text-white"
                  : "border border-emerald-500/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
              }`}
            >
              {rsvpBusy === "accept" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Check className="h-3 w-3" />
              )}
              <span>Принять</span>
            </button>
            <button
              type="button"
              data-testid="mail-invite-rsvp-tentative"
              disabled={rsvpBusy !== null}
              onClick={() => void sendRsvp("tentative")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                rsvpSent === "tentative"
                  ? "bg-amber-600 text-white"
                  : "border border-amber-500/35 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
              }`}
            >
              {rsvpBusy === "tentative" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <HelpCircle className="h-3 w-3" />
              )}
              <span>Под вопросом</span>
            </button>
            <button
              type="button"
              data-testid="mail-invite-rsvp-decline"
              disabled={rsvpBusy !== null}
              onClick={() => void sendRsvp("decline")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                rsvpSent === "decline"
                  ? "bg-rose-600 text-white"
                  : "border border-rose-500/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
              }`}
            >
              {rsvpBusy === "decline" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <X className="h-3 w-3" />
              )}
              <span>Отклонить</span>
            </button>
          </>
        )}
        {onAddToCalendar && (
          <button
            type="button"
            onClick={onAddToCalendar}
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-surface-hover transition"
          >
            <CalendarPlus className="h-3 w-3" />
            <span>В календарь</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function EmailAttachmentsBar({
  messageId,
  visibleAtts,
  hasAttachments,
  getAttachmentUrl,
  onDownloadAttachment,
  onFetchAttachmentBlobUrl,
  onDownloadAll,
}: {
  messageId: string;
  visibleAtts: ExchangeMailAttachmentDTO[];
  hasAttachments: boolean;
  getAttachmentUrl?: (messageId: string, attachmentId: string, download?: boolean) => string;
  onDownloadAttachment?: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
  onFetchAttachmentBlobUrl?: (
    messageId: string,
    att: ExchangeMailAttachmentDTO,
  ) => Promise<string | null>;
  onDownloadAll: () => void;
}) {
  const [previewAtt, setPreviewAtt] = useState<{
    att: ExchangeMailAttachmentDTO;
    kind: "pdf" | "image";
    blobUrl: string | null;
    failed?: boolean;
  } | null>(null);

  useEffect(() => {
    const url = previewAtt?.blobUrl;
    return () => {
      if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    };
  }, [previewAtt?.blobUrl]);

  const openPreview = async (att: ExchangeMailAttachmentDTO, kind: "pdf" | "image") => {
    if (onFetchAttachmentBlobUrl) {
      setPreviewAtt({ att, kind, blobUrl: null, failed: false });
      const url = await onFetchAttachmentBlobUrl(messageId, att).catch(() => null);
      setPreviewAtt((cur) =>
        cur?.att.attachmentId === att.attachmentId ? { ...cur, blobUrl: url, failed: !url } : cur,
      );
    } else if (getAttachmentUrl) {
      setPreviewAtt({ att, kind, blobUrl: getAttachmentUrl(messageId, att.attachmentId, false) });
    }
  };

  if (visibleAtts.length === 0 && !hasAttachments) return null;

  return (
    <>
      <div
        data-testid="email-attachments-bar"
        className="rounded-xl border border-white/[0.06] bg-surface-subtle/60 px-3 py-2.5 space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
            <Paperclip className="h-3.5 w-3.5 text-sky-400" />
            Вложения{visibleAtts.length > 0 ? ` (${visibleAtts.length})` : ""}
          </span>
          {visibleAtts.length > 1 && (onDownloadAttachment || getAttachmentUrl) && (
            <button
              type="button"
              data-testid="mail-attachments-download-all-btn"
              onClick={onDownloadAll}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-sky-400 hover:bg-sky-500/15 transition"
            >
              <Download className="h-3 w-3" />
              <span>Скачать все</span>
            </button>
          )}
        </div>
        {visibleAtts.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {visibleAtts.map((att) => {
              const badge = getAttachmentBadge(att.name, att.contentType);
              const downloadHref = getAttachmentUrl?.(messageId, att.attachmentId, true);
              const isSheet = /\.(?:xlsx?|csv)$/i.test(att.name);
              return (
                <div
                  key={att.attachmentId}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated pl-2 pr-1.5 py-1 text-xs text-slate-200"
                >
                  <span
                    className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                  >
                    {isSheet ? <FileSpreadsheet className="h-2.5 w-2.5" /> : null}
                    {badge.label}
                  </span>
                  <span className="max-w-[190px] truncate font-medium" title={att.name}>
                    {att.name}
                  </span>
                  {att.size > 0 && (
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {formatAttachmentBytes(att.size)}
                    </span>
                  )}
                  {badge.previewable && (onFetchAttachmentBlobUrl || getAttachmentUrl) && (
                    <button
                      type="button"
                      onClick={() => void openPreview(att, badge.previewable!)}
                      title={`Предпросмотр ${att.name}`}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-sky-300 transition"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {onDownloadAttachment ? (
                    <button
                      type="button"
                      onClick={() => void onDownloadAttachment(messageId, att)}
                      data-testid={`mail-attachment-download-${att.attachmentId}`}
                      title={`Скачать ${att.name}`}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-sky-300 transition"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  ) : downloadHref ? (
                    <a
                      href={downloadHref}
                      download={att.name}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`mail-attachment-download-${att.attachmentId}`}
                      title={`Скачать ${att.name}`}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-sky-300 transition"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <span className="text-xs text-slate-400">Вложения доступны на сервере</span>
        )}
      </div>

      {previewAtt && (
        <Modal
          open
          onClose={() => setPreviewAtt(null)}
          testId="mail-attachment-preview-modal"
          ariaLabel={`Предпросмотр ${previewAtt.att.name}`}
          size="xl"
          title={previewAtt.att.name}
          subtitle={formatAttachmentBytes(previewAtt.att.size)}
          footer={
            onDownloadAttachment ? (
              <button
                type="button"
                onClick={() => void onDownloadAttachment(messageId, previewAtt.att)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
              >
                <Download className="h-3.5 w-3.5" />
                Скачать файл
              </button>
            ) : getAttachmentUrl ? (
              <a
                href={getAttachmentUrl(messageId, previewAtt.att.attachmentId, true)}
                download={previewAtt.att.name}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Скачать файл
              </a>
            ) : undefined
          }
        >
          {previewAtt.failed ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-xs text-slate-400">
              <span>Предпросмотр этого файла недоступен. Вы можете скачать его напрямую.</span>
            </div>
          ) : !previewAtt.blobUrl ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              Загружаем файл...
            </div>
          ) : previewAtt.kind === "image" ? (
            <div className="flex items-center justify-center bg-canvas rounded-xl p-4">
              <img
                src={previewAtt.blobUrl}
                alt={previewAtt.att.name}
                className="max-h-[65vh] rounded-lg object-contain"
              />
            </div>
          ) : (
            <iframe
              title={previewAtt.att.name}
              src={previewAtt.blobUrl}
              className="h-[65vh] w-full rounded-xl border border-white/10 bg-white"
            />
          )}
        </Modal>
      )}
    </>
  );
}
