import {
  type ExchangeMailSettingsDTO,
  getNormalizedMailSignatures,
  type MailSignatureDTO,
  syncLegacyMailSignatureFields,
} from "@lsm/shared/client";
import {
  Bold,
  Code2,
  ImagePlus,
  Italic,
  LayoutTemplate,
  Minus,
  Moon,
  PenLine,
  Plus,
  Sun,
  Trash2,
  Underline,
} from "lucide-react";
import { type ClipboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { buildIframeSrcDoc, sanitizeEditorHtml, sanitizeEmailHtml } from "./emailSanitizer";
import { MailSignatureBuilder, readOptimizedLogoDataUrl } from "./MailSignatureBuilder";

export interface MailSignatureEditorProps {
  draft: ExchangeMailSettingsDTO;
  accountEmail?: string;
  onChange: (updater: (prev: ExchangeMailSettingsDTO) => ExchangeMailSettingsDTO) => void;
}

const SEL_CLS =
  "rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white focus:border-sky-500/60 focus:outline-none";

function makeSigId(): string {
  return `sig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function MailSignatureEditor({ draft, accountEmail, onChange }: MailSignatureEditorProps) {
  const signatures = useMemo(() => getNormalizedMailSignatures(draft), [draft]);
  const [selectedId, setSelectedId] = useState<string>(() => signatures[0]?.id ?? "");
  const [editorMode, setEditorMode] = useState<"visual" | "builder" | "source">("visual");
  const [previewTheme, setPreviewTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === "light"
      ? "light"
      : "dark",
  );
  const [logoError, setLogoError] = useState<string | null>(null);

  const visualRef = useRef<HTMLDivElement | null>(null);
  const visualImgInputRef = useRef<HTMLInputElement | null>(null);

  const activeSig: MailSignatureDTO | null =
    signatures.find((s) => s.id === selectedId) ?? signatures[0] ?? null;

  useEffect(() => {
    if (activeSig && activeSig.id !== selectedId) {
      setSelectedId(activeSig.id);
    }
  }, [activeSig, selectedId]);

  useEffect(() => {
    if (
      editorMode === "visual" &&
      activeSig?.id &&
      activeSig.isHtml &&
      visualRef.current &&
      visualRef.current.innerHTML !== activeSig.html
    ) {
      visualRef.current.innerHTML = sanitizeEditorHtml(activeSig.html, true);
    }
  }, [editorMode, activeSig?.id, activeSig?.isHtml, activeSig?.html]);

  const updateSignatures = (
    nextList: MailSignatureDTO[],
    opts?: {
      defaultNewId?: string | null;
      defaultReplyId?: string | null;
      enableAuto?: boolean;
    },
  ) => {
    onChange((prev) =>
      syncLegacyMailSignatureFields({
        ...prev,
        signatureEnabled: opts?.enableAuto ?? prev.signatureEnabled,
        signatures: nextList,
        defaultNewSignatureId:
          opts?.defaultNewId !== undefined ? opts.defaultNewId : prev.defaultNewSignatureId,
        defaultReplySignatureId:
          opts?.defaultReplyId !== undefined ? opts.defaultReplyId : prev.defaultReplySignatureId,
      }),
    );
  };

  const handleCreateSignature = (openBuilder = false) => {
    if (signatures.length >= 10) return;
    const id = makeSigId();
    const nextSig: MailSignatureDTO = {
      id,
      name: signatures.length === 0 ? "Основная подпись" : `Подпись ${signatures.length + 1}`,
      html: "",
      isHtml: true,
    };
    updateSignatures([...signatures, nextSig], {
      enableAuto: true,
      defaultNewId: signatures.length === 0 ? id : undefined,
      defaultReplyId: signatures.length === 0 ? id : undefined,
    });
    setSelectedId(id);
    setEditorMode(openBuilder ? "builder" : "visual");
  };

  const handlePatchActive = (patch: Partial<MailSignatureDTO>) => {
    if (!activeSig) return;
    updateSignatures(signatures.map((s) => (s.id === activeSig.id ? { ...s, ...patch } : s)));
  };

  const handleDeleteActive = () => {
    if (!activeSig) return;
    const nextList = signatures.filter((s) => s.id !== activeSig.id);
    const nextDefaultNew =
      draft.defaultNewSignatureId === activeSig.id
        ? (nextList[0]?.id ?? null)
        : draft.defaultNewSignatureId;
    const nextDefaultReply =
      draft.defaultReplySignatureId === activeSig.id
        ? (nextList[0]?.id ?? null)
        : draft.defaultReplySignatureId;
    updateSignatures(nextList, { defaultNewId: nextDefaultNew, defaultReplyId: nextDefaultReply });
    setSelectedId(nextList[0]?.id ?? "");
  };

  const runVisualCmd = (cmd: string, value?: string) => {
    visualRef.current?.focus();
    document.execCommand(cmd, false, value);
    if (visualRef.current) {
      handlePatchActive({ html: visualRef.current.innerHTML, isHtml: true });
    }
  };

  const insertImageFileIntoVisual = (file: File) => {
    setLogoError(null);
    void readOptimizedLogoDataUrl(file)
      .then((dataUrl) => {
        runVisualCmd(
          "insertHTML",
          `<img src="${dataUrl}" alt="Логотип" width="80" style="display:inline-block;width:80px;max-width:100%;height:auto;border:0;" />`,
        );
      })
      .catch((err) => setLogoError(err instanceof Error ? err.message : "Ошибка вставки"));
  };

  const handleVisualPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const imgFile = Array.from(e.clipboardData?.files ?? []).find((f) =>
      f.type.startsWith("image/"),
    );
    if (imgFile) {
      e.preventDefault();
      insertImageFileIntoVisual(imgFile);
      return;
    }
    const htmlClip = e.clipboardData?.getData("text/html");
    if (htmlClip) {
      e.preventDefault();
      runVisualCmd("insertHTML", sanitizeEditorHtml(htmlClip, true));
    }
  };

  const handleApplyBuilderHtml = (builtHtml: string) => {
    if (!activeSig) {
      const id = makeSigId();
      updateSignatures([{ id, name: "Рабочая подпись", html: builtHtml, isHtml: true }], {
        enableAuto: true,
        defaultNewId: id,
        defaultReplyId: id,
      });
      setSelectedId(id);
    } else {
      handlePatchActive({ html: builtHtml, isHtml: true });
    }
    setEditorMode("visual");
  };

  const previewHtml = useMemo(() => {
    if (!activeSig?.html.trim()) return "";
    const content = activeSig.isHtml
      ? sanitizeEmailHtml(activeSig.html, true, false).html
      : `<pre style="margin:0;white-space:pre-wrap;font-family:inherit;">${activeSig.html.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`;
    return buildIframeSrcDoc(content, previewTheme, true);
  }, [activeSig?.html, activeSig?.isHtml, previewTheme]);

  return (
    <div id="mail-settings-signatures-section" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Подписи в письмах
        </div>
        {signatures.length < 10 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="mail-sig-new-builder-btn"
              onClick={() => handleCreateSignature(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25 transition"
            >
              <LayoutTemplate className="h-3 w-3" />
              Конструктор с логотипом
            </button>
            <button
              type="button"
              data-testid="mail-sig-add-btn"
              onClick={() => handleCreateSignature(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-surface-hover transition"
            >
              <Plus className="h-3 w-3" />
              Новая
            </button>
          </div>
        )}
      </div>

      <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-canvas/60 p-3 cursor-pointer">
        <div>
          <div className="font-medium text-slate-100">Автоматически добавлять подпись</div>
          <div className="text-[11px] text-slate-400">
            Также подпись всегда можно вставить или сменить кнопкой «Подпись» в окне письма
          </div>
        </div>
        <input
          type="checkbox"
          data-testid="mail-setting-signature-enabled"
          checked={draft.signatureEnabled}
          onChange={(e) => {
            const checked = e.target.checked;
            onChange((d) => ({ ...d, signatureEnabled: checked }));
          }}
          className="h-4 w-4 rounded accent-[#3390ec]"
        />
      </label>

      {signatures.length > 0 && draft.signatureEnabled && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-canvas/60 px-3 py-2">
            <span className="text-[11px] text-slate-300">Новые письма</span>
            <select
              data-testid="mail-sig-default-new"
              value={draft.defaultNewSignatureId ?? ""}
              onChange={(e) =>
                onChange((d) =>
                  syncLegacyMailSignatureFields({
                    ...d,
                    defaultNewSignatureId: e.target.value || null,
                  }),
                )
              }
              className={SEL_CLS}
            >
              <option value="">Без подписи</option>
              {signatures.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-canvas/60 px-3 py-2">
            <span className="text-[11px] text-slate-300">Ответы и пересылки</span>
            <select
              data-testid="mail-sig-default-reply"
              value={
                draft.defaultReplySignatureId === undefined
                  ? (draft.defaultNewSignatureId ?? "")
                  : (draft.defaultReplySignatureId ?? "")
              }
              onChange={(e) =>
                onChange((d) => ({
                  ...d,
                  defaultReplySignatureId: e.target.value || null,
                }))
              }
              className={SEL_CLS}
            >
              <option value="">Без подписи</option>
              {signatures.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {signatures.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-canvas/50 p-4 text-center space-y-2">
          <div className="text-xs font-medium text-slate-200">
            У вас пока нет сохранённых подписей
          </div>
          <div className="text-[11px] text-slate-400">
            Соберите корпоративную подпись с логотипом компании в конструкторе или вставьте готовую
            подпись из Outlook.
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleCreateSignature(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
            >
              <LayoutTemplate className="h-3.5 w-3.5" />
              Собрать с логотипом
            </button>
            <button
              type="button"
              onClick={() => handleCreateSignature(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition"
            >
              <PenLine className="h-3.5 w-3.5" />
              Создать вручную / вставить
            </button>
          </div>
        </div>
      ) : (
        activeSig && (
          <div className="rounded-xl border border-white/[0.08] bg-canvas/70 p-3 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {signatures.map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => setSelectedId(sig.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    sig.id === activeSig.id
                      ? "bg-accent text-white"
                      : "border border-white/10 bg-surface-elevated text-slate-300 hover:text-white"
                  }`}
                >
                  {sig.name}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                data-testid="mail-sig-name-input"
                value={activeSig.name}
                onChange={(e) => handlePatchActive({ name: e.target.value })}
                placeholder="Название подписи (например, Рабочая)"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-surface px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
              />
              <div className="lsm-segment-track inline-flex rounded-lg p-0.5 text-[11px]">
                {(
                  [
                    ["visual", "Редактор", PenLine],
                    ["builder", "Конструктор", LayoutTemplate],
                    ["source", "HTML / Текст", Code2],
                  ] as const
                ).map(([mode, label, Icon]) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`mail-sig-mode-${mode}`}
                    onClick={() => setEditorMode(mode)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      editorMode === mode
                        ? "lsm-segment-active"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                title="Удалить подпись"
                onClick={handleDeleteActive}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {logoError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-2.5 py-1.5 text-[11px] text-rose-200">
                {logoError}
              </div>
            )}

            {editorMode === "builder" && (
              <MailSignatureBuilder
                accountEmail={accountEmail}
                onError={setLogoError}
                onApplyHtml={handleApplyBuilderHtml}
              />
            )}

            {editorMode === "visual" && (
              <div className="rounded-xl border border-white/[0.08] bg-surface overflow-hidden">
                <div className="flex flex-wrap items-center gap-1 border-b border-white/[0.06] bg-surface-elevated/60 px-2 py-1">
                  {(
                    [
                      ["Жирный", "bold", Bold],
                      ["Курсив", "italic", Italic],
                      ["Подчёркнутый", "underline", Underline],
                    ] as const
                  ).map(([title, cmd, Icon]) => (
                    <button
                      key={cmd}
                      type="button"
                      title={title}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        runVisualCmd(cmd);
                      }}
                      className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                  <button
                    type="button"
                    title="Линия-разделитель"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      runVisualCmd(
                        "insertHTML",
                        '<hr style="border:none;border-top:2px solid #94a3b8;margin:6px 0;" />',
                      );
                    }}
                    className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    ref={visualImgInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) insertImageFileIntoVisual(f);
                    }}
                  />
                  <button
                    type="button"
                    title="Вставить логотип / картинку"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      visualImgInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-sky-300 hover:bg-white/10"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    Логотип
                  </button>
                  <span className="ml-auto text-[10px] text-slate-500">
                    Можно вставить подпись прямо из Outlook (Ctrl/⌘+V)
                  </span>
                </div>
                <article
                  ref={visualRef}
                  contentEditable
                  suppressContentEditableWarning
                  data-testid="mail-sig-visual-editor"
                  onPaste={handleVisualPaste}
                  onInput={(e) =>
                    handlePatchActive({ html: e.currentTarget.innerHTML, isHtml: true })
                  }
                  data-placeholder="Напишите подпись или вставьте из Outlook..."
                  className="min-h-[110px] max-h-[260px] overflow-y-auto p-3 text-xs leading-relaxed text-slate-100 focus:outline-none [&_a]:text-sky-400 [&_a]:underline empty:before:content-[attr(data-placeholder)] empty:before:text-slate-500"
                />
              </div>
            )}

            {editorMode === "source" && (
              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeSig.isHtml}
                    onChange={(e) => handlePatchActive({ isHtml: e.target.checked })}
                    className="h-3.5 w-3.5 rounded accent-[#3390ec]"
                  />
                  <span>HTML-разметка (поддерживает таблицы, ссылки и встроенные логотипы)</span>
                </label>
                <textarea
                  rows={5}
                  data-testid="mail-setting-signature-text"
                  value={activeSig.html}
                  onChange={(e) => handlePatchActive({ html: e.target.value })}
                  placeholder={
                    activeSig.isHtml
                      ? "<table>...</table> или <b>Имя Фамилия</b><br/>Отдел"
                      : "С уважением,\nИмя Фамилия\nОтдел / Должность"
                  }
                  className="w-full rounded-xl border border-white/[0.08] bg-canvas p-3 font-mono text-[11px] text-slate-100 placeholder-slate-500 focus:border-sky-500/60 focus:outline-none"
                />
              </div>
            )}

            {previewHtml && (
              <div className="rounded-xl border border-white/[0.06] bg-surface-subtle p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                    Предпросмотр подписи
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewTheme((t) => (t === "dark" ? "light" : "dark"))}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-surface-elevated px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
                  >
                    {previewTheme === "dark" ? (
                      <>
                        <Sun className="h-3 w-3" />
                        Светлый фон
                      </>
                    ) : (
                      <>
                        <Moon className="h-3 w-3" />
                        Тёмный фон
                      </>
                    )}
                  </button>
                </div>
                <iframe
                  title="Предпросмотр подписи"
                  sandbox=""
                  srcDoc={previewHtml}
                  className="h-36 w-full rounded-lg border border-white/[0.06] bg-surface"
                />
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
