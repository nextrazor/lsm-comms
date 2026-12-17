import {
  applySignatureToHtmlBody,
  applySignatureToPlainBody,
  buildComposeSendPayload,
  computeComposeInitialBodies,
  computeComposeInitSignature,
  detectSignatureIdInHtml,
  type ExchangeMailImportance,
  type ExchangeMailSettingsDTO,
  getNormalizedMailSignatures,
  type MailComposeInitial,
  type MailSignatureDTO,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  resolveDefaultMailSignature,
  type SendExchangeMailInput,
  type SizedExistingMailAttachment,
  type SizedMailAttachment,
  validateComposeInputs,
} from "@lsm/shared/client";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const MAX_MAIL_ATTACHMENTS = 20;
const MAX_MAIL_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;

export interface UseMailComposeOptions {
  visible: boolean;
  initial: MailComposeInitial | null | undefined;
  mailSettings: ExchangeMailSettingsDTO;
  sending: boolean;
  onSend: (payload: SendExchangeMailInput) => Promise<
    | {
        ok: boolean;
        message: Parameters<typeof mapSavedDraftAttachments>[0] | null;
      }
    | undefined
  >;
  onClose: () => void;
}

export function useMailCompose({
  visible,
  initial,
  mailSettings,
  sending,
  onSend,
  onClose,
}: UseMailComposeOptions) {
  const [toList, setToList] = useState<string[]>([]);
  const [ccList, setCcList] = useState<string[]>([]);
  const [bccList, setBccList] = useState<string[]>([]);
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState("");
  const [bodyFormat, setBodyFormat] = useState<"html" | "text">(mailSettings.defaultComposeFormat);
  const [plainBody, setPlainBody] = useState("");
  const [htmlBody, setHtmlBody] = useState("");
  const [importance, setImportance] = useState<ExchangeMailImportance>("normal");
  const [requestReadReceipt, setRequestReadReceipt] = useState(false);
  const [includeQuote, setIncludeQuote] = useState(mailSettings.includeQuoteOnReply);
  const [attachments, setAttachments] = useState<SizedMailAttachment[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<SizedExistingMailAttachment[]>([]);
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [missingAttWarning, setMissingAttWarning] = useState(false);
  const [emptySubjectWarning, setEmptySubjectWarning] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const [autosaveAt, setAutosaveAt] = useState<string | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [activeSignatureId, setActiveSignatureId] = useState<string | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const signatures = useMemo(() => getNormalizedMailSignatures(mailSettings), [mailSettings]);

  const baselineRef = useRef("");
  const lastSavedKeyRef = useRef("");
  const autosaveLockRef = useRef(false);
  const latestPayloadRef = useRef<() => SendExchangeMailInput>(() => ({
    to: [],
    cc: [],
    bcc: [],
    subject: "",
    body: "",
    isHtml: false,
    importance: "normal",
    replyMode: "new",
    saveAsDraft: true,
  }));

  const _initSig = useMemo(() => computeComposeInitSignature(initial), [initial]);

  useEffect(() => {
    if (!visible) return;
    const computed = computeComposeInitialBodies(initial, mailSettings);
    const nextTo = initial?.to ?? [];
    const nextCc = initial?.cc ?? [];
    const nextBcc = initial?.bcc ?? [];
    setToList(nextTo);
    setCcList(nextCc);
    setBccList(nextBcc);
    setShowCcBcc(nextCc.length > 0 || nextBcc.length > 0);
    setSubject(initial?.subject ?? "");
    setBodyFormat(computed.format);
    setPlainBody(computed.fullText);
    setHtmlBody(computed.fullHtml);
    setImportance(initial?.importance ?? "normal");
    setRequestReadReceipt(Boolean(initial?.requestReadReceipt));
    setIncludeQuote(mailSettings.includeQuoteOnReply);
    setAttachments(initial?.attachments ?? []);
    setExistingAttachments(initial?.existingAttachments ?? []);
    setDraftId(initial?.draftId);
    setError(null);
    setMissingAttWarning(false);
    setEmptySubjectWarning(false);
    setConfirmDiscardOpen(false);
    setAutosaveStatus(initial?.draftId ? "saved" : "idle");
    setAutosaveAt(null);
    setActiveSignatureId(
      detectSignatureIdInHtml(computed.fullHtml) ??
        (!initial?.draftId && !initial?.bodyHtml
          ? (resolveDefaultMailSignature(mailSettings, initial?.mode ?? "new")?.id ?? null)
          : null),
    );
    const snap = JSON.stringify({
      to: nextTo,
      cc: nextCc,
      bcc: nextBcc,
      sub: initial?.subject ?? "",
      text: computed.fullText,
      html: computed.fullHtml,
    });
    baselineRef.current = snap;
    lastSavedKeyRef.current = snap;
  }, [initial, mailSettings, visible]);

  const buildPayload = useCallback(
    (saveAsDraft: boolean): SendExchangeMailInput =>
      buildComposeSendPayload({
        toList,
        ccList,
        bccList,
        subject,
        currentPlain: plainBody.trim(),
        currentHtml: htmlBody,
        isHtml: bodyFormat === "html",
        importance,
        includeQuote,
        quotedHtml: initial?.quotedHtml,
        quotedText: initial?.quotedText,
        replyToMessageId: initial?.replyToMessageId,
        replyMode: initial?.mode,
        saveAsDraft,
        draftId,
        requestReadReceipt,
        attachments,
        existingAttachments,
      }),
    [
      attachments,
      bccList,
      bodyFormat,
      ccList,
      draftId,
      existingAttachments,
      htmlBody,
      importance,
      includeQuote,
      initial?.mode,
      initial?.quotedHtml,
      initial?.quotedText,
      initial?.replyToMessageId,
      plainBody,
      requestReadReceipt,
      subject,
      toList,
    ],
  );

  latestPayloadRef.current = () => buildPayload(true);

  const isDirty = useMemo(() => {
    const snap = JSON.stringify({
      to: toList,
      cc: ccList,
      bcc: bccList,
      sub: subject,
      text: plainBody,
      html: htmlBody,
    });
    return snap !== baselineRef.current || attachments.length > 0;
  }, [attachments.length, bccList, ccList, htmlBody, plainBody, subject, toList]);

  const saveDraftInternal = useCallback(
    async (silent: boolean) => {
      if (autosaveLockRef.current || sending) return;
      const snap = JSON.stringify({
        to: toList,
        cc: ccList,
        bcc: bccList,
        sub: subject,
        text: plainBody,
        html: htmlBody,
        att: attachments.length,
      });
      if (silent && snap === lastSavedKeyRef.current) return;
      if (
        !toList.length &&
        !ccList.length &&
        !subject.trim() &&
        !plainBody.trim() &&
        !htmlBody.trim() &&
        attachments.length === 0
      ) {
        return;
      }
      autosaveLockRef.current = true;
      setAutosaveStatus("saving");
      try {
        const sentSet = new Set(attachments.map((a) => `${a.name}:${a.size}`));
        const res = await onSend(latestPayloadRef.current());
        if (res?.message) {
          setDraftId(res.message.id);
          const mapped = mapSavedDraftAttachments(res.message, attachments, sentSet);
          if (mapped) {
            setExistingAttachments(mapped.nextExisting);
            setAttachments(mapped.remainingLocal);
          }
        }
        lastSavedKeyRef.current = snap;
        setAutosaveStatus("saved");
        setAutosaveAt(
          new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
        );
      } catch (err) {
        setAutosaveStatus("error");
        if (!silent) {
          setError(err instanceof Error ? err.message : "Не удалось сохранить черновик");
        }
      } finally {
        autosaveLockRef.current = false;
      }
    },
    [attachments, bccList, ccList, htmlBody, onSend, plainBody, sending, subject, toList],
  );

  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => {
      void saveDraftInternal(true);
    }, 25_000);
    return () => clearInterval(timer);
  }, [saveDraftInternal, visible]);

  const totalAttachmentCount = attachments.length + existingAttachments.length;

  const pickFiles = useCallback(async () => {
    setError(null);
    setPickerBusy(true);
    try {
      const picked = await File.pickFileAsync({ multipleFiles: true });
      if (picked.canceled) return;
      const next: SizedMailAttachment[] = [];
      for (const f of picked.result) {
        if (totalAttachmentCount + next.length >= MAX_MAIL_ATTACHMENTS) {
          setError(`Максимум вложений: ${MAX_MAIL_ATTACHMENTS}`);
          break;
        }
        const size = f.size ?? 0;
        if (size > MAX_MAIL_ATTACHMENT_BYTES) {
          setError(`Файл «${f.name}» превышает лимит 10 МБ`);
          continue;
        }
        const contentBase64 = await f.base64();
        next.push({
          name: f.name || "attachment",
          contentType: f.type || "application/octet-stream",
          contentBase64,
          size,
        });
      }
      if (next.length > 0) setAttachments((cur) => [...cur, ...next]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выбрать файл");
    } finally {
      setPickerBusy(false);
    }
  }, [totalAttachmentCount]);

  const pickImages = useCallback(
    async (mode: "attachment" | "inline"): Promise<string[]> => {
      setError(null);
      setPickerBusy(true);
      try {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          setError("Нет доступа к фотогалерее");
          return [];
        }
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsMultipleSelection: true,
          base64: true,
          quality: 0.85,
        });
        if (res.canceled) return [];
        const addedUrls: string[] = [];
        const addedAtts: SizedMailAttachment[] = [];
        for (const asset of res.assets) {
          const b64 = asset.base64 ?? (await new File(asset.uri).base64());
          const size = asset.fileSize ?? Math.ceil((b64.length * 3) / 4);
          const mime = asset.mimeType || "image/jpeg";
          if (mode === "inline") {
            if (size > MAX_INLINE_IMAGE_BYTES) {
              setError("Встроенное изображение больше 4 МБ");
              continue;
            }
            addedUrls.push(`data:${mime};base64,${b64}`);
          } else {
            if (totalAttachmentCount + addedAtts.length >= MAX_MAIL_ATTACHMENTS) break;
            if (size > MAX_MAIL_ATTACHMENT_BYTES) {
              setError(`Изображение превышает 10 МБ`);
              continue;
            }
            addedAtts.push({
              name: asset.fileName || `photo-${Date.now()}.jpg`,
              contentType: mime,
              contentBase64: b64,
              size,
            });
          }
        }
        if (addedAtts.length > 0) setAttachments((cur) => [...cur, ...addedAtts]);
        return addedUrls;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось выбрать фото");
        return [];
      } finally {
        setPickerBusy(false);
      }
    },
    [totalAttachmentCount],
  );

  const submitSend = useCallback(
    async (opts?: {
      scheduledAt?: string;
      allowEmptySubject?: boolean;
      ignoreMissingAttachment?: boolean;
    }) => {
      setError(null);
      setEmptySubjectWarning(false);
      setMissingAttWarning(false);
      const check = validateComposeInputs({
        toList,
        ccList,
        bccList,
        subject,
        currentPlain: plainBody.trim(),
        currentHtml: htmlBody,
        isHtml: bodyFormat === "html",
        hasQuotedText: includeQuote && Boolean(initial?.quotedText || initial?.quotedHtml),
        attachmentsCount: totalAttachmentCount,
        allowEmptySubject: Boolean(opts?.allowEmptySubject),
      });
      if (check.error) {
        setError(check.error);
        return false;
      }
      if (check.warnNoSubject) {
        setEmptySubjectWarning(true);
        return false;
      }
      if (
        !opts?.ignoreMissingAttachment &&
        totalAttachmentCount === 0 &&
        mentionsMissingAttachment(subject, plainBody)
      ) {
        setMissingAttWarning(true);
        return false;
      }
      const payload = buildPayload(false);
      if (opts?.scheduledAt) payload.scheduledAt = opts.scheduledAt;
      try {
        await onSend(payload);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось отправить письмо");
        return false;
      }
    },
    [
      bccList,
      bodyFormat,
      buildPayload,
      ccList,
      htmlBody,
      includeQuote,
      initial?.quotedHtml,
      initial?.quotedText,
      onSend,
      plainBody,
      subject,
      toList,
      totalAttachmentCount,
    ],
  );

  const applySignature = useCallback(
    (sig: MailSignatureDTO | null) => {
      if (bodyFormat === "html") {
        const nextHtml = applySignatureToHtmlBody(htmlBody, sig, (raw) => raw);
        setHtmlBody(nextHtml);
        setPlainBody(applySignatureToPlainBody(plainBody, sig));
        setEditorRevision((r) => r + 1);
      } else {
        setPlainBody(applySignatureToPlainBody(plainBody, sig));
      }
      setActiveSignatureId(sig?.id ?? null);
    },
    [bodyFormat, htmlBody, plainBody],
  );

  const requestClose = useCallback(() => {
    if (isDirty) setConfirmDiscardOpen(true);
    else onClose();
  }, [isDirty, onClose]);

  return {
    toList,
    setToList,
    ccList,
    setCcList,
    bccList,
    setBccList,
    showCcBcc,
    setShowCcBcc,
    subject,
    setSubject,
    bodyFormat,
    setBodyFormat,
    plainBody,
    setPlainBody,
    htmlBody,
    setHtmlBody,
    importance,
    setImportance,
    requestReadReceipt,
    setRequestReadReceipt,
    includeQuote,
    setIncludeQuote,
    attachments,
    removeAttachment: (idx: number) => setAttachments((cur) => cur.filter((_, i) => i !== idx)),
    existingAttachments,
    removeExistingAttachment: (id: string) =>
      setExistingAttachments((cur) => cur.filter((a) => a.attachmentId !== id)),
    draftId,
    error,
    setError,
    missingAttWarning,
    emptySubjectWarning,
    confirmDiscardOpen,
    setConfirmDiscardOpen,
    autosaveStatus,
    autosaveAt,
    pickerBusy,
    signatures,
    activeSignatureId,
    editorRevision,
    applySignature,
    isDirty,
    pickFiles,
    pickImages,
    saveDraft: () => saveDraftInternal(false),
    submitSend,
    requestClose,
  };
}
