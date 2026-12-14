import type {
  ExchangeAccountDTO,
  ExchangeContactDTO,
  ExchangeEmailAddressDTO,
  ExchangeMailImportance,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  ForwardExchangeMailAttachmentRef,
  PublicUser,
  SendExchangeMailAttachmentInput,
  SendExchangeMailInput,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getOpenModalCount } from "../../lib/useModalA11y";
import type { MailComposeInitial } from "../MailPanel";
import {
  MailComposeAttachmentsSection,
  MailComposeBodyEditor,
  MailComposeFooterBar,
  MailComposeGuardBanners,
  MailComposeHeaderBar,
} from "./MailComposeAttachments";
import { MailComposeRecipients } from "./MailComposeRecipients";
import {
  buildComposeSendPayload,
  computeComposeInitialBodies,
  computeComposeInitSignature,
  escComposeHtml,
  getComposeModeLabel,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  mergeUniqueRecipients,
  queryEditorFormatState,
  validateComposeInputs,
} from "./mailComposeUtils";
import { readFileAsMailAttachment, readFileListAsMailAttachments } from "./mailThreading";

export interface MailComposeViewProps {
  account: ExchangeAccountDTO;
  initial?: MailComposeInitial | null;
  contacts: PublicUser[];
  recentContacts: ExchangeEmailAddressDTO[];
  onSearchGal?: (q: string) => Promise<ExchangeContactDTO[]>;
  mailSettings: ExchangeMailSettingsDTO;
  sending: boolean;
  minimized?: boolean;
  onMinimize?: () => void;
  onMobileBack?: () => void;
  onDraftSummaryChange?: (info: { dirty: boolean; subject: string }) => void;
  onClose: () => void;
  onSendMail: (
    payload: SendExchangeMailInput,
    opts?: { silent?: boolean },
  ) => Promise<{ id?: string; message?: ExchangeMailMessageDTO | null } | undefined>;
}

export function MailComposeView({
  account,
  initial,
  contacts,
  recentContacts,
  onSearchGal,
  mailSettings,
  sending,
  minimized = false,
  onMinimize,
  onMobileBack,
  onDraftSummaryChange,
  onClose,
  onSendMail,
}: MailComposeViewProps) {
  const [toList, setToList] = useState<string[]>([]);
  const [ccList, setCcList] = useState<string[]>([]);
  const [bccList, setBccList] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState("");
  const [plainBody, setPlainBody] = useState("");
  const [htmlBody, setHtmlBody] = useState("");
  const [composeFormat, setComposeFormat] = useState<"html" | "text">(
    mailSettings.defaultComposeFormat,
  );
  const [importance, setImportance] = useState<ExchangeMailImportance>("normal");
  const [requestReadReceipt, setRequestReadReceipt] = useState(false);
  const [includeQuote, setIncludeQuote] = useState(mailSettings.includeQuoteOnReply);
  const [attachments, setAttachments] = useState<
    Array<SendExchangeMailAttachmentInput & { size: number }>
  >([]);
  const [existingAttachments, setExistingAttachments] = useState<
    Array<ForwardExchangeMailAttachmentRef & { size: number }>
  >([]);
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [autosaveStatus, setAutosaveStatus] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [missingAttWarn, setMissingAttWarn] = useState(false);
  const [noSubjectWarn, setNoSubjectWarn] = useState(false);
  const [contactModalTarget, setContactModalTarget] = useState<"to" | "cc" | "bcc" | null>(null);
  const [activeFormats, setActiveFormats] = useState<Record<string, boolean>>({});
  const [activeFontSize, setActiveFontSize] = useState("3");

  const editorRef = useRef<HTMLDivElement | null>(null);
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mailSettingsRef = useRef(mailSettings);
  mailSettingsRef.current = mailSettings;
  const dirtySinceSaveRef = useRef(false);
  const autosaveInFlightRef = useRef<Promise<void> | null>(null);
  const draftIdRef = useRef<string | undefined>(undefined);
  draftIdRef.current = draftId;
  const toListRef = useRef(toList);
  toListRef.current = toList;
  const ccListRef = useRef(ccList);
  ccListRef.current = ccList;
  const bccListRef = useRef(bccList);
  bccListRef.current = bccList;
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const existingAttsRef = useRef(existingAttachments);
  existingAttsRef.current = existingAttachments;

  const initSig = useMemo(() => computeComposeInitSignature(initial), [initial]);

  const initialRef = useRef(initial);
  initialRef.current = initial;
  useEffect(() => {
    if (!initSig) return;
    const init = initialRef.current;
    const st = mailSettingsRef.current;
    const { fullText, fullHtml, format } = computeComposeInitialBodies(init, st);
    setToList(init?.to ?? []);
    setCcList(init?.cc ?? []);
    setBccList(init?.bcc ?? []);
    setShowCc((init?.cc?.length ?? 0) > 0);
    setShowBcc((init?.bcc?.length ?? 0) > 0);
    setSubject(init?.subject ?? "");
    setPlainBody(fullText);
    setHtmlBody(fullHtml);
    setComposeFormat(format);
    setImportance(init?.importance ?? "normal");
    setRequestReadReceipt(Boolean(init?.requestReadReceipt));
    setIncludeQuote(init?.mode === "forward" ? true : st.includeQuoteOnReply);
    setAttachments(init?.attachments ?? []);
    setExistingAttachments(init?.existingAttachments ?? []);
    setDraftId(init?.draftId);
    setAutosaveStatus(null);
    setComposeError(null);
    setConfirmDiscardOpen(false);
    dirtySinceSaveRef.current = false;
    if (editorRef.current) editorRef.current.innerHTML = fullHtml;
  }, [initSig]);

  useEffect(() => {
    if (composeFormat === "html" && editorRef.current && editorRef.current.innerHTML !== htmlBody) {
      editorRef.current.innerHTML = htmlBody;
    }
  }, [composeFormat, htmlBody]);

  const refreshActiveFormats = useCallback(() => {
    if (composeFormat !== "html" || typeof document.queryCommandState !== "function") return;
    const { formats, fontSize } = queryEditorFormatState();
    setActiveFormats(formats);
    setActiveFontSize(fontSize);
  }, [composeFormat]);

  const hasUnsavedContent = Boolean(
    subject.trim() ||
      plainBody.replace(/^--\n[\s\S]*$/m, "").trim() ||
      attachments.length > 0 ||
      existingAttachments.length > 0 ||
      toList.length > 0,
  );

  useEffect(() => {
    onDraftSummaryChange?.({
      dirty: hasUnsavedContent,
      subject: subject.trim() || "Новое письмо",
    });
  }, [hasUnsavedContent, subject, onDraftSummaryChange]);

  const requestClose = () => {
    if (hasUnsavedContent && dirtySinceSaveRef.current && !sending) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };

  const runRichCmd = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand("styleWithCSS", false, "true");
    } catch {
      /* ignore */
    }
    document.execCommand(cmd, false, value);
    if (cmd === "fontSize" && value) setActiveFontSize(value);
    if (editorRef.current) {
      setHtmlBody(editorRef.current.innerHTML);
      setPlainBody(editorRef.current.textContent || "");
      dirtySinceSaveRef.current = true;
    }
    refreshActiveFormats();
  };

  const handleAddFiles = async (files: FileList | null) => {
    const { added, error } = await readFileListAsMailAttachments(files);
    if (error) setComposeError(error);
    if (added.length > 0) {
      dirtySinceSaveRef.current = true;
      setAttachments((prev) => {
        const merged = [...prev, ...added];
        if (merged.length > 20) {
          setComposeError("Максимум 20 вложений на одно письмо");
          return merged.slice(0, 20);
        }
        return merged;
      });
    }
  };

  const buildPayload = (
    saveAsDraft: boolean,
    allowEmptySubject = false,
  ): SendExchangeMailInput | null => {
    const currentPlain =
      composeFormat === "html"
        ? (editorRef.current?.textContent ?? plainBody).trim()
        : plainBody.trim();
    const currentHtml =
      composeFormat === "html" ? (editorRef.current?.innerHTML ?? htmlBody).trim() : "";

    const curTo = toListRef.current;
    const curCc = ccListRef.current;
    const curBcc = bccListRef.current;
    const curAtts = attachmentsRef.current;
    const curExisting = existingAttsRef.current;
    if (!saveAsDraft) {
      const check = validateComposeInputs({
        toList: curTo,
        ccList: curCc,
        bccList: curBcc,
        subject,
        currentPlain,
        currentHtml,
        isHtml: composeFormat === "html",
        hasQuotedText: Boolean(initial?.quotedText),
        attachmentsCount: curAtts.length + curExisting.length,
        allowEmptySubject,
      });
      if (check.error) {
        setComposeError(check.error);
        return null;
      }
      if (check.warnNoSubject) {
        setNoSubjectWarn(true);
        return null;
      }
    }

    return buildComposeSendPayload({
      toList: curTo,
      ccList: curCc,
      bccList: curBcc,
      subject,
      currentPlain,
      currentHtml,
      isHtml: composeFormat === "html",
      importance,
      includeQuote,
      quotedHtml: initial?.quotedHtml,
      quotedText: initial?.quotedText,
      replyToMessageId: initial?.replyToMessageId,
      replyMode: initial?.mode,
      saveAsDraft,
      draftId: draftIdRef.current,
      requestReadReceipt,
      attachments: curAtts,
      existingAttachments: curExisting,
    });
  };

  async function submitCompose(
    saveAsDraft: boolean,
    keepOpen = false,
    skipAttCheck = false,
    allowEmptySubject = false,
    scheduledAt?: string,
  ) {
    const inflight = autosaveInFlightRef.current;
    if (saveAsDraft && keepOpen && inflight !== null) return;
    if (!keepOpen && inflight !== null) {
      await inflight.catch(() => {});
    }
    setComposeError(null);
    const basePayload = buildPayload(saveAsDraft, allowEmptySubject);
    if (!basePayload) return;
    const payload = scheduledAt ? { ...basePayload, scheduledAt } : basePayload;
    setNoSubjectWarn(false);
    if (
      !saveAsDraft &&
      !skipAttCheck &&
      attachments.length === 0 &&
      existingAttachments.length === 0 &&
      mentionsMissingAttachment(subject, plainBody)
    ) {
      setMissingAttWarn(true);
      return;
    }
    setMissingAttWarn(false);
    const sentLocalSnapshot = new Set(attachmentsRef.current.map((a) => `${a.name}:${a.size}`));
    const run = (async () => {
      try {
        const res = await onSendMail(payload, { silent: saveAsDraft && keepOpen });
        dirtySinceSaveRef.current = false;
        if (saveAsDraft && keepOpen) {
          if (res?.id) {
            draftIdRef.current = res.id;
            setDraftId(res.id);
          }
          if (res?.message) {
            draftIdRef.current = res.message.id;
            setDraftId(res.message.id);
            const mapped = mapSavedDraftAttachments(
              res.message,
              attachmentsRef.current,
              sentLocalSnapshot,
            );
            if (mapped) {
              existingAttsRef.current = mapped.nextExisting;
              setExistingAttachments(mapped.nextExisting);
              attachmentsRef.current = mapped.remainingLocal;
              setAttachments(mapped.remainingLocal);
            }
          }
          setAutosaveStatus(
            `Черновик сохранён в ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`,
          );
          return;
        }
        setConfirmDiscardOpen(false);
        onClose();
      } catch (err) {
        setComposeError(err instanceof Error ? err.message : "Не удалось отправить письмо");
      }
    })();
    if (saveAsDraft && keepOpen) {
      autosaveInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (autosaveInFlightRef.current === run) autosaveInFlightRef.current = null;
      }
    } else {
      await run;
    }
  }

  const autosaveStateRef = useRef({
    submit: () => void submitCompose(true, true),
    hasText: false,
  });
  autosaveStateRef.current = {
    submit: () => void submitCompose(true, true),
    hasText: Boolean(subject.trim() || plainBody.replace(/^--\n[\s\S]*$/m, "").trim()),
  };

  // Stable 25s autosave interval (never reset on keystrokes!)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!dirtySinceSaveRef.current || sending || !autosaveStateRef.current.hasText) return;
      autosaveStateRef.current.submit();
    }, 25_000);
    return () => window.clearInterval(timer);
  }, [sending]);

  const handleInsertInlineImage = async (file: File) => {
    if (!/^image\/(?:png|jpe?g|gif|webp)$/i.test(file.type) || file.size > 4 * 1024 * 1024) {
      setComposeError("Поддерживаются изображения PNG, JPEG, GIF, WebP до 4 МБ");
      return;
    }
    const att = await readFileAsMailAttachment(file);
    const dataUrl = `data:${att.contentType};base64,${att.contentBase64}`;
    runRichCmd(
      "insertHTML",
      `<img src="${dataUrl}" alt="${escComposeHtml(att.name)}" style="max-width:100%;height:auto;border-radius:8px;margin:6px 0;" />`,
    );
  };

  const composeKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  composeKeyRef.current = (e: KeyboardEvent) => {
    if (minimized || contactModalTarget !== null || getOpenModalCount() > 0) return;
    if (e.key === "Escape") {
      e.preventDefault();
      requestClose();
    } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !sending) {
      e.preventDefault();
      void submitCompose(false);
    }
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => composeKeyRef.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const composeModeLabel = getComposeModeLabel(initial?.mode, draftId);

  return (
    <form
      data-testid="mail-compose-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submitCompose(false);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void handleAddFiles(e.dataTransfer.files);
      }}
      className={`relative flex flex-1 min-h-0 flex-col bg-canvas ${dragOver ? "ring-2 ring-inset ring-sky-400" : ""}`}
    >
      <MailComposeHeaderBar
        modeLabel={composeModeLabel}
        accountEmail={account.email}
        autosaveStatus={autosaveStatus}
        importance={importance}
        composeFormat={composeFormat}
        onChangeImportance={setImportance}
        onChangeFormat={(fmt) => {
          if (fmt === "text" && composeFormat === "html") {
            setPlainBody(editorRef.current?.textContent ?? plainBody);
          } else if (fmt === "html" && composeFormat === "text") {
            setHtmlBody(`<div>${escComposeHtml(plainBody).replace(/\n/g, "<br/>")}</div>`);
          }
          setComposeFormat(fmt);
        }}
        onMinimize={onMinimize}
        onMobileBack={onMobileBack ? requestClose : undefined}
        onClose={requestClose}
      />

      <MailComposeGuardBanners
        missingAttWarn={missingAttWarn}
        noSubjectWarn={noSubjectWarn}
        confirmDiscardOpen={confirmDiscardOpen}
        onAttachFile={() => {
          setMissingAttWarn(false);
          fileInputRef.current?.click();
        }}
        onSendWithoutAttachment={() => void submitCompose(false, false, true, true)}
        onSendWithoutSubject={() => void submitCompose(false, false, false, true)}
        onDismissNoSubject={() => {
          setNoSubjectWarn(false);
          subjectInputRef.current?.focus();
        }}
        onSaveDraftAndClose={() => void submitCompose(true)}
        onDiscardAndClose={onClose}
        onCancelDiscard={() => setConfirmDiscardOpen(false)}
      />

      <div className="lsm-scroll flex flex-1 min-h-0 flex-col overflow-y-auto px-4 sm:px-5 py-3 space-y-2.5">
        {composeError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
            {composeError}
          </div>
        )}

        <MailComposeRecipients
          toList={toList}
          ccList={ccList}
          bccList={bccList}
          showCc={showCc}
          showBcc={showBcc}
          contacts={contacts}
          recentContacts={recentContacts}
          contactModalTarget={contactModalTarget}
          onSearchGal={onSearchGal}
          onChangeTo={(next) => {
            dirtySinceSaveRef.current = true;
            toListRef.current = next;
            setToList(next);
          }}
          onChangeCc={(next) => {
            dirtySinceSaveRef.current = true;
            ccListRef.current = next;
            setCcList(next);
          }}
          onChangeBcc={(next) => {
            dirtySinceSaveRef.current = true;
            bccListRef.current = next;
            setBccList(next);
          }}
          onShowCc={() => setShowCc(true)}
          onShowBcc={() => setShowBcc(true)}
          onOpenContactModal={setContactModalTarget}
          onCloseContactModal={() => setContactModalTarget(null)}
          onConfirmContacts={(target, picked) => {
            dirtySinceSaveRef.current = true;
            if (target === "to") setToList((p) => mergeUniqueRecipients(p, picked));
            else if (target === "cc") {
              setShowCc(true);
              setCcList((p) => mergeUniqueRecipients(p, picked));
            } else {
              setShowBcc(true);
              setBccList((p) => mergeUniqueRecipients(p, picked));
            }
          }}
        />

        <input
          ref={subjectInputRef}
          id="mail-compose-subject"
          type="text"
          aria-label="Тема письма"
          data-testid="mail-compose-subject"
          value={subject}
          onChange={(e) => {
            dirtySinceSaveRef.current = true;
            setNoSubjectWarn(false);
            setSubject(e.target.value);
          }}
          placeholder="Тема письма"
          className="w-full rounded-xl border border-white/[0.08] bg-surface px-3.5 py-2 text-sm font-medium text-slate-100 placeholder:font-normal placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
        />

        <MailComposeBodyEditor
          composeFormat={composeFormat}
          editorRef={editorRef}
          plainBody={plainBody}
          activeFormats={activeFormats}
          activeFontSize={activeFontSize}
          onExecCommand={runRichCmd}
          onInsertInlineImage={(f) => void handleInsertInlineImage(f)}
          onRefreshFormats={refreshActiveFormats}
          onHtmlInput={(html, text) => {
            dirtySinceSaveRef.current = true;
            setHtmlBody(html);
            setPlainBody(text);
          }}
          onPlainInput={(text) => {
            dirtySinceSaveRef.current = true;
            setPlainBody(text);
          }}
        />

        <MailComposeAttachmentsSection
          attachments={attachments}
          existingAttachments={existingAttachments}
          quotedText={initial?.quotedText}
          quotedHtml={initial?.quotedHtml}
          includeQuote={includeQuote}
          onRemoveAttachment={(idx) => {
            dirtySinceSaveRef.current = true;
            setAttachments((prev) => prev.filter((_, i) => i !== idx));
          }}
          onRemoveExistingAttachment={(idx) => {
            dirtySinceSaveRef.current = true;
            setExistingAttachments((prev) => prev.filter((_, i) => i !== idx));
          }}
          onToggleIncludeQuote={setIncludeQuote}
        />
      </div>

      <MailComposeFooterBar
        fileInputRef={fileInputRef}
        sending={sending}
        requestReadReceipt={requestReadReceipt}
        onToggleReadReceipt={() => setRequestReadReceipt((v) => !v)}
        onAddFiles={(files) => void handleAddFiles(files)}
        onSaveDraft={() => void submitCompose(true)}
        onScheduleSend={(iso) => void submitCompose(false, false, false, false, iso)}
        onCancel={requestClose}
      />
    </form>
  );
}
