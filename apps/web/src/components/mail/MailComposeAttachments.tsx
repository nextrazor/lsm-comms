import type {
  ExchangeMailImportance,
  ForwardExchangeMailAttachmentRef,
  MailSignatureDTO,
  SendExchangeMailAttachmentInput,
} from "@lsm/shared/client";
import {
  ArrowLeft,
  CheckCheck,
  Loader2,
  Minus,
  Paperclip,
  PenSquare,
  Save,
  Send,
  X,
} from "lucide-react";
import type { ClipboardEvent, RefObject } from "react";
import { sanitizeEditorHtml } from "./emailSanitizer";
import { MailComposeScheduleTrigger } from "./MailComposeRecipients";
import { MailComposeSignaturePicker } from "./MailComposeSignaturePicker";
import { MailComposeToolbar } from "./MailComposeToolbar";
import { formatAttachmentBytes } from "./mailThreading";

export function MailComposeBodyEditor({
  composeFormat,
  editorRef,
  plainBody,
  activeFormats,
  activeFontSize = "3",
  onExecCommand,
  onInsertInlineImage,
  onRefreshFormats,
  onHtmlInput,
  onPlainInput,
}: {
  composeFormat: "html" | "text";
  editorRef: RefObject<HTMLElement | null>;
  plainBody: string;
  activeFormats: Record<string, boolean>;
  activeFontSize?: string;
  onExecCommand: (cmd: string, value?: string) => void;
  onInsertInlineImage: (file: File) => void;
  onRefreshFormats: () => void;
  onHtmlInput: (html: string, text: string) => void;
  onPlainInput: (text: string) => void;
}) {
  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const imgFile = Array.from(e.clipboardData?.files ?? []).find((f) =>
      f.type.startsWith("image/"),
    );
    if (imgFile) {
      e.preventDefault();
      onInsertInlineImage(imgFile);
      return;
    }
    const htmlClip = e.clipboardData?.getData("text/html");
    if (htmlClip) {
      e.preventDefault();
      onExecCommand("insertHTML", sanitizeEditorHtml(htmlClip, false));
    }
  };

  return (
    <div className="flex flex-1 min-h-[250px] flex-col rounded-xl border border-white/[0.08] bg-surface overflow-hidden">
      {composeFormat === "html" && (
        <MailComposeToolbar
          activeStates={activeFormats}
          activeFontSize={activeFontSize}
          onExecCommand={onExecCommand}
          onInsertInlineImage={onInsertInlineImage}
        />
      )}
      {composeFormat === "html" ? (
        <article
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          title="Текст письма"
          data-testid="mail-compose-body"
          onKeyUp={onRefreshFormats}
          onMouseUp={onRefreshFormats}
          onPaste={handlePaste}
          onInput={(e) => onHtmlInput(e.currentTarget.innerHTML, e.currentTarget.textContent || "")}
          data-placeholder="Напишите сообщение..."
          className="lsm-scroll flex-1 overflow-y-auto px-4 py-3 text-sm leading-relaxed text-slate-100 focus:outline-none [&_blockquote]:border-l-2 [&_blockquote]:border-sky-400/50 [&_blockquote]:pl-3 [&_blockquote]:text-slate-400 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-sky-400 [&_a]:underline empty:before:content-[attr(data-placeholder)] empty:before:text-slate-500"
        />
      ) : (
        <textarea
          data-testid="mail-compose-body"
          value={plainBody}
          onChange={(e) => onPlainInput(e.target.value)}
          placeholder="Напишите сообщение..."
          className="lsm-scroll flex-1 resize-none bg-transparent px-4 py-3 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none"
        />
      )}
    </div>
  );
}

export function MailComposeHeaderBar({
  modeLabel,
  accountEmail,
  autosaveStatus,
  importance,
  composeFormat,
  onChangeImportance,
  onChangeFormat,
  onMinimize,
  onMobileBack,
  onClose,
}: {
  modeLabel: string;
  accountEmail: string;
  autosaveStatus: string | null;
  importance: ExchangeMailImportance;
  composeFormat: "html" | "text";
  onChangeImportance: (v: ExchangeMailImportance) => void;
  onChangeFormat: (fmt: "html" | "text") => void;
  onMinimize?: () => void;
  onMobileBack?: () => void;
  onClose: () => void;
}) {
  return (
    <div className="shrink-0 flex items-center justify-between gap-2 border-b border-white/[0.06] bg-surface px-3.5 sm:px-5 py-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {onMobileBack && (
          <button
            type="button"
            data-testid="mobile-mail-back-btn"
            onClick={onMobileBack}
            aria-label="К списку писем"
            className="md:hidden inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-sky-300 hover:bg-white/[0.06]"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <PenSquare className="hidden sm:inline h-4 w-4 shrink-0 text-sky-400" />
        <span className="shrink-0 text-sm font-semibold text-white">{modeLabel}</span>
        <span className="hidden md:inline truncate text-xs text-slate-400" title={accountEmail}>
          от {accountEmail}
        </span>
        {autosaveStatus && (
          <span className="hidden xl:inline shrink-0 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            {autosaveStatus}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <select
          data-testid="mail-compose-importance"
          value={importance}
          onChange={(e) => onChangeImportance(e.target.value as ExchangeMailImportance)}
          title="Важность письма"
          className="min-h-0! h-7! rounded-lg! border-white/10! bg-surface-elevated! py-0! pl-2! pr-6! text-xs text-slate-200 focus:outline-none"
        >
          <option value="normal">Обычная</option>
          <option value="high">Высокая</option>
          <option value="low">Низкая</option>
        </select>
        <div className="lsm-segment-track inline-flex rounded-lg p-0.5 text-[11px]">
          {(["html", "text"] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => onChangeFormat(fmt)}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                composeFormat === fmt ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {fmt === "html" ? "Формат" : "Текст"}
            </button>
          ))}
        </div>
        {onMinimize && (
          <button
            type="button"
            data-testid="mail-compose-minimize-btn"
            onClick={onMinimize}
            title="Свернуть черновик (можно читать почту)"
            aria-label="Свернуть редактор"
            className="hidden md:inline-flex rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          data-testid="mail-compose-close-btn"
          onClick={onClose}
          aria-label="Закрыть редактор"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export function MailComposeAttachmentsSection({
  attachments,
  existingAttachments = [],
  quotedText,
  quotedHtml,
  includeQuote,
  onRemoveAttachment,
  onRemoveExistingAttachment,
  onToggleIncludeQuote,
}: {
  attachments: Array<SendExchangeMailAttachmentInput & { size: number }>;
  existingAttachments?: Array<ForwardExchangeMailAttachmentRef & { size: number }>;
  quotedText?: string | null;
  quotedHtml?: string | null;
  includeQuote: boolean;
  onRemoveAttachment: (idx: number) => void;
  onRemoveExistingAttachment?: (idx: number) => void;
  onToggleIncludeQuote: (checked: boolean) => void;
}) {
  const totalCount = attachments.length + existingAttachments.length;
  return (
    <>
      {totalCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-surface-subtle px-3 py-2">
          <span className="text-[11px] font-medium text-slate-400">
            Прикреплено ({totalCount}):
          </span>
          {existingAttachments.map((att, idx) => (
            <span
              key={`fwd-${att.messageId}-${att.attachmentId}`}
              data-testid={`mail-compose-existing-attachment-${idx}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs text-slate-200"
            >
              <Paperclip className="h-3 w-3 text-sky-400" />
              <span className="max-w-[200px] truncate font-medium">{att.name}</span>
              {att.size > 0 && (
                <span className="text-[10px] text-slate-400">
                  {formatAttachmentBytes(att.size)}
                </span>
              )}
              {onRemoveExistingAttachment && (
                <button
                  type="button"
                  onClick={() => onRemoveExistingAttachment(idx)}
                  aria-label={`Удалить вложение ${att.name}`}
                  className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
          {attachments.map((att, idx) => (
            <span
              key={`${att.name}-${att.size}-${att.contentBase64.slice(0, 16)}`}
              data-testid={`mail-compose-attachment-${idx}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-xs text-slate-200"
            >
              <Paperclip className="h-3 w-3 text-sky-400" />
              <span className="max-w-[200px] truncate font-medium">{att.name}</span>
              <span className="text-[10px] text-slate-400">{formatAttachmentBytes(att.size)}</span>
              <button
                type="button"
                onClick={() => onRemoveAttachment(idx)}
                aria-label={`Удалить вложение ${att.name}`}
                className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {(quotedText || quotedHtml) && (
        <div className="rounded-xl border border-white/[0.06] bg-surface-subtle p-2.5 space-y-2">
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              data-testid="mail-compose-include-quote-checkbox"
              checked={includeQuote}
              onChange={(e) => onToggleIncludeQuote(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#3390ec]"
            />
            <span>Включить цитату исходного письма</span>
          </label>
          {includeQuote && quotedText && (
            <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded-lg bg-canvas p-2.5 text-[11px] text-slate-400">
              {quotedText}
            </pre>
          )}
        </div>
      )}
    </>
  );
}

export function MailComposeGuardBanners({
  missingAttWarn,
  noSubjectWarn,
  confirmDiscardOpen,
  onAttachFile,
  onSendWithoutAttachment,
  onSendWithoutSubject,
  onDismissNoSubject,
  onSaveDraftAndClose,
  onDiscardAndClose,
  onCancelDiscard,
}: {
  missingAttWarn: boolean;
  noSubjectWarn: boolean;
  confirmDiscardOpen: boolean;
  onAttachFile: () => void;
  onSendWithoutAttachment: () => void;
  onSendWithoutSubject: () => void;
  onDismissNoSubject: () => void;
  onSaveDraftAndClose: () => void;
  onDiscardAndClose: () => void;
  onCancelDiscard: () => void;
}) {
  return (
    <>
      {missingAttWarn && (
        <div
          data-testid="mail-compose-missing-att-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-100"
        >
          <span>Вы упомянули вложение, но файлы не прикреплены. Отправить без вложений?</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onAttachFile}
              className="rounded-lg bg-accent px-2.5 py-1 font-medium text-white hover:bg-accent-hover"
            >
              Прикрепить файл
            </button>
            <button
              type="button"
              onClick={onSendWithoutAttachment}
              className="rounded-lg border border-white/15 px-2.5 py-1 text-slate-200 hover:bg-white/10"
            >
              Отправить без файла
            </button>
          </div>
        </div>
      )}

      {noSubjectWarn && (
        <div
          data-testid="mail-compose-no-subject-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-100"
        >
          <span>Тема письма не указана. Отправить письмо без темы?</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onDismissNoSubject}
              className="rounded-lg bg-accent px-2.5 py-1 font-medium text-white hover:bg-accent-hover"
            >
              Указать тему
            </button>
            <button
              type="button"
              data-testid="mail-compose-send-no-subject-btn"
              onClick={onSendWithoutSubject}
              className="rounded-lg border border-white/15 px-2.5 py-1 text-slate-200 hover:bg-white/10"
            >
              Отправить без темы
            </button>
          </div>
        </div>
      )}

      {confirmDiscardOpen && (
        <div
          data-testid="mail-compose-discard-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-100"
        >
          <span>Сохранить письмо в черновики перед закрытием?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSaveDraftAndClose}
              className="rounded-lg bg-accent px-3 py-1 font-semibold text-white hover:bg-accent-hover"
            >
              Сохранить черновик
            </button>
            <button
              type="button"
              onClick={onDiscardAndClose}
              className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-medium text-rose-200 hover:bg-rose-500/25"
            >
              Не сохранять
            </button>
            <button
              type="button"
              onClick={onCancelDiscard}
              className="rounded-lg px-2 py-1 text-slate-300 hover:bg-white/10"
            >
              Вернуться
            </button>
          </div>
        </div>
      )}
    </>
  );
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export function MailComposeFooterBar({
  fileInputRef,
  sending,
  requestReadReceipt = false,
  signatures = [],
  activeSignatureId = null,
  onSelectSignature,
  onOpenSignatureSettings,
  onToggleReadReceipt,
  onAddFiles,
  onSaveDraft,
  onScheduleSend,
  onCancel,
}: {
  fileInputRef: RefObject<HTMLInputElement | null>;
  sending: boolean;
  requestReadReceipt?: boolean;
  signatures?: MailSignatureDTO[];
  activeSignatureId?: string | null;
  onSelectSignature?: (sig: MailSignatureDTO | null) => void;
  onOpenSignatureSettings?: () => void;
  onToggleReadReceipt?: () => void;
  onAddFiles: (files: FileList | null) => void;
  onSaveDraft: () => void;
  onScheduleSend?: (scheduledAtIso: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] bg-surface px-4 sm:px-5 py-2.5">
      <div className="flex items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          data-testid="mail-compose-file-input"
          className="hidden"
          onChange={(e) => {
            onAddFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          data-testid="mail-compose-attach-btn"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition"
        >
          <Paperclip className="h-3.5 w-3.5 text-sky-400" />
          <span>Прикрепить</span>
        </button>
        <button
          type="button"
          data-testid="mail-compose-draft-btn"
          disabled={sending}
          onClick={onSaveDraft}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-surface-hover disabled:opacity-50 transition"
        >
          <Save className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Черновик</span>
        </button>
        {onSelectSignature && (
          <MailComposeSignaturePicker
            signatures={signatures}
            activeSignatureId={activeSignatureId}
            onSelectSignature={onSelectSignature}
            onOpenSettings={onOpenSignatureSettings}
          />
        )}
        {onToggleReadReceipt && (
          <button
            type="button"
            data-testid="mail-compose-read-receipt-btn"
            aria-pressed={requestReadReceipt}
            onClick={onToggleReadReceipt}
            title="Запросить уведомление о прочтении"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              requestReadReceipt
                ? "border-sky-500/45 bg-sky-500/15 text-sky-300"
                : "border-white/10 bg-surface-elevated text-slate-400 hover:text-slate-200"
            }`}
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Уведомление</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-surface-hover"
        >
          Отмена
        </button>
        <div className="flex items-center">
          <button
            type="submit"
            data-testid="mail-compose-send-btn"
            title={`Отправить (${IS_MAC ? "⌘" : "Ctrl+"}Enter)`}
            disabled={sending}
            className={`inline-flex items-center gap-1.5 ${onScheduleSend ? "rounded-l-xl" : "rounded-xl"} bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition`}
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>Отправить</span>
            <span className="hidden sm:inline rounded bg-white/15 px-1 py-0.5 font-mono text-[10px] leading-none text-white/85">
              {IS_MAC ? "⌘↵" : "Ctrl↵"}
            </span>
          </button>
          {onScheduleSend && (
            <MailComposeScheduleTrigger sending={sending} onScheduleSend={onScheduleSend} />
          )}
        </div>
      </div>
    </div>
  );
}
