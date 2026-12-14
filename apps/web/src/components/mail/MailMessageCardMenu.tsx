import type { ExchangeMailMessageDTO } from "@lsm/shared/client";
import {
  Code2,
  Download,
  Eye,
  FileText,
  Forward,
  Loader2,
  Mail,
  MailOpen,
  Moon,
  MoreVertical,
  Reply,
  ReplyAll,
  Sun,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "../ui/Primitives";

export interface MailMessageCardMenuProps {
  msg: ExchangeMailMessageDTO;
  isMulti: boolean;
  hasHtml: boolean;
  isOpen: boolean;
  effectiveCardTheme: "light" | "dark";
  curCardMode: "html" | "text" | null;
  onToggleOpen: () => void;
  onClose: () => void;
  onReply: (mode: "reply" | "reply_all" | "forward") => void;
  onToggleTheme: () => void;
  onToggleMode: () => void;
  onOpenHeaders: () => void;
  onDownloadEml?: () => void;
  onToggleRead: () => void;
  onDelete: () => void;
}

export function MailMessageCardMenu({
  msg,
  isMulti,
  hasHtml,
  isOpen,
  effectiveCardTheme,
  curCardMode,
  onToggleOpen,
  onClose,
  onReply,
  onToggleTheme,
  onToggleMode,
  onOpenHeaders,
  onDownloadEml,
  onToggleRead,
  onDelete,
}: MailMessageCardMenuProps) {
  return (
    <div className="relative">
      <button
        type="button"
        data-testid={`mail-card-menu-btn-${msg.id}`}
        aria-label="Действия с письмом"
        onClick={(e) => {
          e.stopPropagation();
          onToggleOpen();
        }}
        className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
      >
        <MoreVertical className="h-3.5 w-3.5" />
      </button>
      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 top-8 z-30 w-56 rounded-xl border border-white/10 bg-surface-elevated p-1.5 shadow-2xl space-y-0.5 text-xs"
        >
          {isMulti && (
            <>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReply("reply");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                <Reply className="h-3.5 w-3.5" />
                Ответить на это письмо
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReply("reply_all");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                <ReplyAll className="h-3.5 w-3.5" />
                Ответить всем
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReply("forward");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                <Forward className="h-3.5 w-3.5" />
                Переслать
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
            </>
          )}
          {hasHtml && (
            <>
              <button
                type="button"
                data-testid="email-theme-toggle-btn"
                onClick={() => {
                  onClose();
                  onToggleTheme();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                {effectiveCardTheme === "light" ? (
                  <Moon className="h-3.5 w-3.5" />
                ) : (
                  <Sun className="h-3.5 w-3.5" />
                )}
                {effectiveCardTheme === "light" ? "Тёмный лист" : "Светлый лист"}
              </button>
              <button
                type="button"
                data-testid="email-mode-toggle-btn"
                onClick={() => {
                  onClose();
                  onToggleMode();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                {curCardMode === "text" ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <FileText className="h-3.5 w-3.5" />
                )}
                {curCardMode === "text" ? "Показать HTML" : "Показать как текст"}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenHeaders();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
          >
            <Code2 className="h-3.5 w-3.5" />
            Исходные заголовки
          </button>
          {onDownloadEml && (
            <button
              type="button"
              data-testid="mail-download-eml-btn"
              onClick={() => {
                onClose();
                onDownloadEml();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" />
              Скачать (.eml)
            </button>
          )}
          {isMulti && (
            <>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onToggleRead();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-white/10"
              >
                {msg.isRead ? (
                  <Mail className="h-3.5 w-3.5" />
                ) : (
                  <MailOpen className="h-3.5 w-3.5" />
                )}
                {msg.isRead ? "Отметить непрочитанным" : "Отметить прочитанным"}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onDelete();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Удалить это письмо
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function MailHeadersModal({
  msg,
  onLoadHeaders,
  onClose,
}: {
  msg: ExchangeMailMessageDTO;
  onLoadHeaders?: (messageId: string) => Promise<Array<{ name: string; value: string }>>;
  onClose: () => void;
}) {
  const [smtpHeaders, setSmtpHeaders] = useState<Array<{ name: string; value: string }>>(
    msg.internetHeaders ?? [],
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!onLoadHeaders) return;
    let active = true;
    setLoading(true);
    void onLoadHeaders(msg.id)
      .then((list) => {
        if (active && list.length > 0) setSmtpHeaders(list);
      })
      .catch(() => {
        /* fallback to envelope metadata */
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [msg.id, onLoadHeaders]);

  const lines =
    smtpHeaders.length > 0
      ? smtpHeaders.map((h) => `${h.name}: ${h.value}`)
      : [
          `Message-ID: ${msg.internetMessageId || "—"}`,
          `In-Reply-To: ${msg.inReplyTo || "—"}`,
          `Conversation-ID: ${msg.conversationId || "—"}`,
          `Thread-Key: ${msg.threadKey}`,
          `Date: ${msg.receivedAt}`,
          `From: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail || ""}>` : msg.fromEmail || "—"}`,
          `To: ${msg.toRecipients.map((r) => (r.name ? `${r.name} <${r.email}>` : r.email)).join(", ") || "—"}`,
          ...(msg.ccRecipients.length > 0
            ? [
                `Cc: ${msg.ccRecipients.map((r) => (r.name ? `${r.name} <${r.email}>` : r.email)).join(", ")}`,
              ]
            : []),
          `Importance: ${msg.importance}`,
          `Folder: ${msg.folder}`,
          `EWS-Item-ID: ${msg.ewsItemId}`,
        ];

  return (
    <Modal
      open
      onClose={onClose}
      testId="mail-headers-modal"
      ariaLabel="Исходные заголовки письма"
      size="md"
      title="Исходные заголовки письма (SMTP / MIME)"
      subtitle={msg.subject}
    >
      {loading && (
        <div className="mb-2 flex items-center gap-1.5 text-[11px] text-slate-400">
          <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
          Загружаем полные SMTP-заголовки с Exchange...
        </div>
      )}
      <pre className="lsm-scroll max-h-80 overflow-auto rounded-xl border border-white/[0.08] bg-canvas p-3 text-[11px] leading-relaxed text-slate-300 font-mono whitespace-pre-wrap break-all">
        {lines.join("\n")}
      </pre>
    </Modal>
  );
}
