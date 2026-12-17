import { buildCorporateSignatureHtml } from "@lsm/shared/client";
import { ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const INPUT_CLS =
  "w-full rounded-lg border border-white/10 bg-canvas px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none";
const SEL_CLS =
  "rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white focus:border-sky-500/60 focus:outline-none";

/** Resize uploaded signature logo cleanly on canvas while preserving PNG alpha transparency. */
export async function readOptimizedLogoDataUrl(file: File): Promise<string> {
  if (!/^image\/(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(file.type)) {
    throw new Error("Поддерживаются изображения PNG, JPEG, GIF, WebP, BMP");
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error("Размер логотипа не должен превышать 4 МБ");
  }
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Ошибка чтения"));
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });
  if (file.type === "image/gif" || rawUrl.length <= 48_000) return rawUrl;
  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 320;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || maxDim) * scale));
      const h = Math.max(1, Math.round((img.height || maxDim) * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const mime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
      const out = mime === "image/jpeg" ? canvas.toDataURL(mime, 0.88) : canvas.toDataURL(mime);
      resolve(out.length < rawUrl.length ? out : rawUrl);
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

export interface MailSignatureBuilderProps {
  accountEmail?: string;
  onError: (msg: string | null) => void;
  onApplyHtml: (html: string) => void;
}

export function MailSignatureBuilder({
  accountEmail,
  onError,
  onApplyHtml,
}: MailSignatureBuilderProps) {
  const [tplLogo, setTplLogo] = useState<string | null>(null);
  const [tplLogoWidth, setTplLogoWidth] = useState(80);
  const [tplDivider, setTplDivider] = useState(true);
  const [tplGreeting, setTplGreeting] = useState("С уважением,");
  const [tplFullName, setTplFullName] = useState("");
  const [tplJobTitle, setTplJobTitle] = useState("");
  const [tplDepartment, setTplDepartment] = useState("");
  const [tplEmail, setTplEmail] = useState(accountEmail ?? "");
  const [tplPhoneLabel, setTplPhoneLabel] = useState("моб.");
  const [tplPhone, setTplPhone] = useState("");
  const [tplExtra, setTplExtra] = useState("");
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (accountEmail && !tplEmail) setTplEmail(accountEmail);
  }, [accountEmail, tplEmail]);

  const handleApply = () => {
    if (!tplFullName.trim() && !tplGreeting.trim() && !tplLogo) {
      onError("Заполните имя или добавьте логотип");
      return;
    }
    onError(null);
    onApplyHtml(
      buildCorporateSignatureHtml({
        logoDataUrl: tplLogo,
        logoWidth: tplLogoWidth,
        showTopDivider: tplDivider,
        greeting: tplGreeting,
        fullName: tplFullName,
        jobTitle: tplJobTitle,
        department: tplDepartment,
        email: tplEmail,
        phoneLabel: tplPhoneLabel,
        phone: tplPhone,
        extraLine: tplExtra,
      }),
    );
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-surface p-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={logoInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            onError(null);
            void readOptimizedLogoDataUrl(f)
              .then(setTplLogo)
              .catch((err) =>
                onError(err instanceof Error ? err.message : "Ошибка загрузки логотипа"),
              );
          }}
        />
        {tplLogo ? (
          <div className="relative flex items-center gap-2 rounded-lg border border-white/10 bg-canvas p-1.5">
            <img src={tplLogo} alt="Логотип" className="h-12 w-12 object-contain rounded" />
            <button
              type="button"
              onClick={() => setTplLogo(null)}
              aria-label="Убрать логотип"
              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
        <button
          type="button"
          data-testid="mail-sig-upload-logo-btn"
          onClick={() => logoInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/25 transition"
        >
          <ImagePlus className="h-3.5 w-3.5" />
          {tplLogo ? "Заменить логотип" : "Загрузить логотип"}
        </button>
        {tplLogo && (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
            <span>Ширина:</span>
            <select
              value={tplLogoWidth}
              onChange={(e) => setTplLogoWidth(Number(e.target.value) || 80)}
              className={SEL_CLS}
            >
              <option value={64}>64 px</option>
              <option value={80}>80 px</option>
              <option value={100}>100 px</option>
              <option value={128}>128 px</option>
            </select>
          </label>
        )}
        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer ml-auto">
          <input
            type="checkbox"
            checked={tplDivider}
            onChange={(e) => setTplDivider(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-[#3390ec]"
          />
          <span>Линия сверху</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="text"
          value={tplGreeting}
          onChange={(e) => setTplGreeting(e.target.value)}
          placeholder="Приветствие (С уважением,)"
          className={INPUT_CLS}
        />
        <input
          type="text"
          data-testid="mail-sig-builder-fullname"
          value={tplFullName}
          onChange={(e) => setTplFullName(e.target.value)}
          placeholder="Имя и фамилия (Новиков Роман)"
          className={INPUT_CLS}
        />
        <input
          type="text"
          value={tplJobTitle}
          onChange={(e) => setTplJobTitle(e.target.value)}
          placeholder="Должность (Руководитель направления...)"
          className={INPUT_CLS}
        />
        <input
          type="text"
          value={tplDepartment}
          onChange={(e) => setTplDepartment(e.target.value)}
          placeholder="Отдел и компания (Департамент ЦТМ, АО «ЛАНИТ»)"
          className={INPUT_CLS}
        />
        <input
          type="email"
          value={tplEmail}
          onChange={(e) => setTplEmail(e.target.value)}
          placeholder="Email (user@company.ru)"
          className={INPUT_CLS}
        />
        <div className="flex gap-1.5">
          <input
            type="text"
            value={tplPhoneLabel}
            onChange={(e) => setTplPhoneLabel(e.target.value)}
            placeholder="моб."
            className="w-16 rounded-lg border border-white/10 bg-canvas px-2 py-1.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
          />
          <input
            type="tel"
            value={tplPhone}
            onChange={(e) => setTplPhone(e.target.value)}
            placeholder="+7(906) 341-54-17"
            className={INPUT_CLS}
          />
        </div>
      </div>
      <input
        type="text"
        value={tplExtra}
        onChange={(e) => setTplExtra(e.target.value)}
        placeholder="Доп. строка или сайт (необязательно)"
        className={INPUT_CLS}
      />
      <div className="flex justify-end">
        <button
          type="button"
          data-testid="mail-sig-builder-apply-btn"
          onClick={handleApply}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition"
        >
          Сформировать подпись
        </button>
      </div>
    </div>
  );
}
