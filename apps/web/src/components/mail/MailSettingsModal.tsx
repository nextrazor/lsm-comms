import type { ExchangeMailSettingsDTO } from "@lsm/shared/client";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "../ui/Primitives";

export interface MailSettingsModalProps {
  open: boolean;
  settings: ExchangeMailSettingsDTO;
  saving?: boolean;
  onClose: () => void;
  onSave: (next: ExchangeMailSettingsDTO) => Promise<void>;
}

const ROW =
  "flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-canvas/60 p-3";
const SEL =
  "rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white focus:border-sky-500/60 focus:outline-none";

type MailBoolSettingKey =
  | "includeQuoteOnReply"
  | "groupByConversation"
  | "collapseQuotedText"
  | "autoLoadExternalImages"
  | "markReadOnOpen"
  | "signatureEnabled";

function BoolRow({
  checked,
  onChange,
  title,
  desc,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  desc: string;
  testId?: string;
}) {
  return (
    <label className={`${ROW} cursor-pointer`}>
      <div>
        <div className="font-medium text-slate-100">{title}</div>
        <div className="text-[11px] text-slate-400">{desc}</div>
      </div>
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded accent-[#3390ec]"
      />
    </label>
  );
}

export function MailSettingsModal({
  open,
  settings,
  saving = false,
  onClose,
  onSave,
}: MailSettingsModalProps) {
  const [draft, setDraft] = useState<ExchangeMailSettingsDTO>(settings);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setDraft(settings);
      setError(null);
    }
  }, [open, settings]);

  async function handleSave() {
    setError(null);
    try {
      await onSave(draft);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройки почты");
    }
  }

  const toggleBool = (k: MailBoolSettingKey) => (next: boolean) =>
    setDraft((d) => ({ ...d, [k]: next }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="mail-settings-modal"
      ariaLabel="Настройки почты и ответов"
      size="lg"
      icon={
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
          <SlidersHorizontal className="h-4 w-4" />
        </div>
      }
      title="Настройки почты и ответов"
      subtitle="Поведение ответов, группировка цепочек, подпись и отображение писем"
      bodyClassName="lsm-scroll flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs"
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-surface-elevated px-4 py-2 text-xs font-medium text-slate-200"
          >
            Отмена
          </button>
          <button
            type="button"
            data-testid="mail-settings-save-btn"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Сохранить настройки
          </button>
        </>
      }
    >
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-rose-200">
          {error}
        </div>
      )}
      <div className="space-y-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Возможности ответа
        </div>
        <div className={ROW}>
          <div>
            <div className="font-medium text-slate-100">Кнопка ответа по умолчанию</div>
            <div className="text-[11px] text-slate-400">
              Какое действие выполняется при нажатии основной кнопки ответа
            </div>
          </div>
          <select
            data-testid="mail-setting-default-reply"
            value={draft.defaultReplyAction}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                defaultReplyAction: e.target.value as "reply" | "reply_all",
              }))
            }
            className={SEL}
          >
            <option value="reply">Ответить</option>
            <option value="reply_all">Ответить всем</option>
          </select>
        </div>
        <div className={ROW}>
          <div>
            <div className="font-medium text-slate-100">Формат отправки по умолчанию</div>
            <div className="text-[11px] text-slate-400">
              HTML с форматированием или обычный текст
            </div>
          </div>
          <select
            data-testid="mail-setting-compose-format"
            value={draft.defaultComposeFormat}
            onChange={(e) =>
              setDraft((d) => ({ ...d, defaultComposeFormat: e.target.value as "html" | "text" }))
            }
            className={SEL}
          >
            <option value="html">HTML (форматированный)</option>
            <option value="text">Обычный текст</option>
          </select>
        </div>
        <BoolRow
          checked={draft.includeQuoteOnReply}
          onChange={toggleBool("includeQuoteOnReply")}
          testId="mail-setting-include-quote"
          title="Включать цитату при ответе"
          desc="Автоматически подставлять текст исходного письма в ответ"
        />
      </div>
      <div className="space-y-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Переписки и отображение писем
        </div>
        <BoolRow
          checked={draft.groupByConversation}
          onChange={toggleBool("groupByConversation")}
          testId="mail-setting-group-conversations"
          title="Группировать письма по перепискам"
          desc="Объединять ответы и исходные письма в единую цепочку"
        />
        <div className={ROW}>
          <div>
            <div className="font-medium text-slate-100">Тема области чтения HTML</div>
            <div className="text-[11px] text-slate-400">
              Светлый лист сохраняет оригинальную верстку писем Outlook
            </div>
          </div>
          <select
            data-testid="mail-setting-reader-theme"
            value={draft.readerTheme}
            onChange={(e) =>
              setDraft((d) => ({ ...d, readerTheme: e.target.value as "light" | "dark" }))
            }
            className={SEL}
          >
            <option value="light">Светлый лист</option>
            <option value="dark">Тёмная тема</option>
          </select>
        </div>
        <BoolRow
          checked={draft.collapseQuotedText}
          onChange={toggleBool("collapseQuotedText")}
          title="Сворачивать цитируемый текст"
          desc="Скрывать длинные цитаты под кнопкой «•••» при чтении"
        />
        <BoolRow
          checked={draft.autoLoadExternalImages}
          onChange={toggleBool("autoLoadExternalImages")}
          title="Автоматически загружать внешние изображения"
          desc="Если выключено, картинки загружаются только по кнопке «Показать»"
        />
        <BoolRow
          checked={draft.markReadOnOpen}
          onChange={toggleBool("markReadOnOpen")}
          title="Отмечать прочитанным при открытии"
          desc="Снимать статус «непрочитано» при выборе письма"
        />
      </div>
      <div className="space-y-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Подпись в письмах
        </div>
        <BoolRow
          checked={draft.signatureEnabled}
          onChange={toggleBool("signatureEnabled")}
          testId="mail-setting-signature-enabled"
          title="Добавлять подпись автоматически"
          desc="Подставляется в новые письма, ответы и пересылки"
        />
        {draft.signatureEnabled && (
          <textarea
            rows={4}
            data-testid="mail-setting-signature-text"
            value={draft.signatureText}
            onChange={(e) => setDraft((d) => ({ ...d, signatureText: e.target.value }))}
            placeholder={"С уважением,\nИмя Фамилия\nОтдел / Должность"}
            className="w-full rounded-xl border border-white/[0.08] bg-canvas p-3 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500/60 focus:outline-none"
          />
        )}
      </div>
    </Modal>
  );
}
