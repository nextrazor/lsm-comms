import type { ExchangeMailMessageDTO, SendExchangeMailAttachmentInput } from "@lsm/shared/client";
import { Forward, Loader2, Maximize2, Paperclip, Reply, ReplyAll, Send, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveReplyRecipients } from "../../hooks/mailDomainHelpers";
import { formatAttachmentBytes, readFileAsMailAttachment } from "./mailThreading";

export interface QuickReplyTransferDraft {
  bodyText: string;
  attachments: Array<SendExchangeMailAttachmentInput & { size: number }>;
}

export interface MailInlineQuickReplyProps {
  myEmail: string;
  targetMessage: ExchangeMailMessageDTO;
  defaultReplyAction: "reply" | "reply_all";
  sending: boolean;
  onQuickReply: (opts: {
    targetMessage: ExchangeMailMessageDTO;
    mode: "reply" | "reply_all";
    bodyText: string;
    attachments: SendExchangeMailAttachmentInput[];
  }) => Promise<void>;
  onOpenFullCompose: (
    msg: ExchangeMailMessageDTO,
    mode: "reply" | "reply_all" | "forward",
    carryOver?: QuickReplyTransferDraft,
  ) => void;
}

export function MailInlineQuickReply({
  myEmail,
  targetMessage,
  defaultReplyAction,
  sending,
  onQuickReply,
  onOpenFullCompose,
}: MailInlineQuickReplyProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"reply" | "reply_all">(defaultReplyAction);
  const [bodyText, setBodyText] = useState("");
  const [attachments, setAttachments] = useState<
    Array<SendExchangeMailAttachmentInput & { size: number }>
  >([]);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const draftsByMsgRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      boxRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, 50);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    const savedDraft = draftsByMsgRef.current.get(targetMessage.id) ?? "";
    setBodyText(savedDraft);
    setOpen(savedDraft.length > 0);
    setAttachments([]);
    setError(null);
    setMode(defaultReplyAction);
  }, [targetMessage.id, defaultReplyAction]);

  const resolvedRecipients = useMemo(
    () => resolveReplyRecipients(targetMessage, mode, myEmail),
    [targetMessage, mode, myEmail],
  );

  const nameByEmail = useMemo(() => {
    const map = new Map<string, string>();
    if (targetMessage.fromEmail && targetMessage.fromName) {
      map.set(targetMessage.fromEmail.toLowerCase(), targetMessage.fromName);
    }
    for (const r of [...targetMessage.toRecipients, ...targetMessage.ccRecipients]) {
      if (r.email && r.name && r.name !== r.email) {
        map.set(r.email.toLowerCase(), r.name);
      }
    }
    return map;
  }, [targetMessage]);

  const formatRecipientPreview = (emails: string[]) =>
    emails
      .map((em) => {
        const name = nameByEmail.get(em.toLowerCase());
        return name ? `${name} <${em}>` : em;
      })
      .join(", ");

  const handleAddFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    const added: Array<SendExchangeMailAttachmentInput & { size: number }> = [];
    for (const f of Array.from(files)) {
      if (f.size > 10 * 1024 * 1024) {
        setError(`Файл «${f.name}» превышает лимит 10 МБ`);
        continue;
      }
      added.push(await readFileAsMailAttachment(f));
    }
    setAttachments((prev) => {
      const merged = [...prev, ...added];
      if (merged.length > 20) {
        setError("Максимум 20 вложений на одно письмо");
        return merged.slice(0, 20);
      }
      return merged;
    });
  };

  const submit = async () => {
    const trimmed = bodyText.trim();
    if (!trimmed && attachments.length === 0) {
      setError("Введите текст ответа");
      return;
    }
    setError(null);
    try {
      await onQuickReply({
        targetMessage,
        mode,
        bodyText: trimmed,
        attachments: attachments.map(({ name, contentType, contentBase64 }) => ({
          name,
          contentType,
          contentBase64,
        })),
      });
      setBodyText("");
      draftsByMsgRef.current.delete(targetMessage.id);
      setAttachments([]);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить ответ");
    }
  };

  return (
    <div
      data-testid="mail-inline-reply"
      className="rounded-2xl border border-white/[0.08] bg-surface p-3.5 shadow-sm"
    >
      {!open ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="mail-inline-reply-trigger"
            onClick={() => {
              setMode(defaultReplyAction);
              setOpen(true);
              window.requestAnimationFrame(() => textareaRef.current?.focus());
            }}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-surface-elevated/80 px-3.5 py-2.5 text-left text-xs text-slate-400 hover:bg-surface-hover hover:text-slate-200 transition"
          >
            <Reply className="h-4 w-4 shrink-0 text-sky-400" />
            <span className="truncate">
              Быстрый ответ: {targetMessage.fromName || targetMessage.fromEmail}...
            </span>
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMode("reply_all");
                setOpen(true);
                window.requestAnimationFrame(() => textareaRef.current?.focus());
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-surface-elevated px-3 py-2 text-xs font-medium text-slate-200 hover:bg-surface-hover transition"
            >
              <ReplyAll className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ответить всем</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenFullCompose(targetMessage, "forward")}
              className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-surface-elevated px-3 py-2 text-xs font-medium text-slate-200 hover:bg-surface-hover transition"
            >
              <Forward className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Переслать</span>
            </button>
          </div>
        </div>
      ) : (
        <div ref={boxRef} data-testid="mail-inline-reply-box" className="scroll-mb-6 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="lsm-segment-track inline-flex rounded-lg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode("reply")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === "reply" ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Ответить отправителю
              </button>
              <button
                type="button"
                onClick={() => setMode("reply_all")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === "reply_all"
                    ? "lsm-segment-active"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Ответить всем
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="mail-inline-reply-expand-btn"
                onClick={() => {
                  const carry = { bodyText, attachments };
                  setBodyText("");
                  setAttachments([]);
                  draftsByMsgRef.current.delete(targetMessage.id);
                  setOpen(false);
                  onOpenFullCompose(targetMessage, mode, carry);
                }}
                title="Открыть в полном редакторе с сохранением текста и вложений"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-400 hover:bg-white/10 hover:text-white transition"
              >
                <Maximize2 className="h-3 w-3" />
                <span>Полный редактор</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Закрыть быстрый ответ"
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Transparent recipient preview so user sees exact To & CC before sending */}
          <div
            data-testid="mail-inline-reply-recipients"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-canvas/70 px-3 py-1.5 text-[11px] text-slate-400"
          >
            <span className="truncate">
              <strong className="font-medium text-slate-300">Кому:</strong>{" "}
              {formatRecipientPreview(resolvedRecipients.to) || "—"}
            </span>
            {resolvedRecipients.cc.length > 0 && (
              <span className="truncate">
                <strong className="font-medium text-slate-300">Копия:</strong>{" "}
                {formatRecipientPreview(resolvedRecipients.cc)}
              </span>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-1.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={3}
            data-testid="mail-inline-reply-input"
            value={bodyText}
            onChange={(e) => {
              const v = e.target.value;
              setBodyText(v);
              if (v.trim()) draftsByMsgRef.current.set(targetMessage.id, v);
              else draftsByMsgRef.current.delete(targetMessage.id);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !sending) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Напишите ответ... (⌘/Ctrl + Enter для отправки)"
            className="w-full resize-none rounded-xl border border-white/[0.08] bg-canvas px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
          />

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((att, idx) => (
                <span
                  key={`${att.name}-${att.size}-${att.contentBase64.slice(0, 16)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-xs text-slate-200"
                >
                  <Paperclip className="h-3 w-3 text-sky-400" />
                  <span className="max-w-[180px] truncate">{att.name}</span>
                  <span className="text-[10px] text-slate-400">
                    {formatAttachmentBytes(att.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded p-0.5 text-slate-400 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleAddFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white transition"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span>Прикрепить</span>
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBodyText("");
                  setAttachments([]);
                  setError(null);
                  draftsByMsgRef.current.delete(targetMessage.id);
                  setOpen(false);
                }}
                className="rounded-xl border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                Отмена
              </button>
              <button
                type="button"
                data-testid="mail-inline-reply-send-btn"
                disabled={sending || (!bodyText.trim() && attachments.length === 0)}
                onClick={() => void submit()}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold transition ${
                  sending || (!bodyText.trim() && attachments.length === 0)
                    ? "border border-white/15 bg-surface-elevated text-slate-400 cursor-not-allowed"
                    : "bg-accent text-white hover:bg-accent-hover"
                }`}
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>Отправить</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
