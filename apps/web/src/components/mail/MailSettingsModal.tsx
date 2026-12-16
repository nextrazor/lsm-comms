import type { ExchangeMailSettingsDTO, ExchangeOofSettingsDTO } from "@lsm/shared/client";
import { Loader2, Plane, Server, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "../ui/Primitives";
import { buildIframeSrcDoc, sanitizeEmailHtml } from "./emailSanitizer";

export interface MailSettingsModalProps {
  open: boolean;
  settings: ExchangeMailSettingsDTO;
  saving?: boolean;
  onClose: () => void;
  onOpenExchangeSettings?: () => void;
  onSave: (next: ExchangeMailSettingsDTO) => Promise<void>;
  onLoadOof?: () => Promise<ExchangeOofSettingsDTO>;
  onSaveOof?: (next: ExchangeOofSettingsDTO) => Promise<void>;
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

function isoToLocalDatetimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MailSettingsModal({
  open,
  settings,
  saving = false,
  onClose,
  onOpenExchangeSettings,
  onSave,
  onLoadOof,
  onSaveOof,
}: MailSettingsModalProps) {
  const [draft, setDraft] = useState<ExchangeMailSettingsDTO>(settings);
  const [oofDraft, setOofDraft] = useState<ExchangeOofSettingsDTO>({
    state: "Disabled",
    startTime: null,
    endTime: null,
    internalReply: "",
    externalReply: "",
  });
  const [oofDirty, setOofDirty] = useState(false);
  const [oofLoading, setOofLoading] = useState(false);
  const [oofUnavailable, setOofUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setError(null);
    setOofDirty(false);
    setOofUnavailable(false);
    if (onLoadOof) {
      let active = true;
      setOofLoading(true);
      void onLoadOof()
        .then((res) => {
          if (active) setOofDraft(res);
        })
        .catch(() => {
          if (active) setOofUnavailable(true);
        })
        .finally(() => {
          if (active) setOofLoading(false);
        });
      return () => {
        active = false;
      };
    }
  }, [open, settings, onLoadOof]);

  async function handleSave() {
    setError(null);
    if (oofDirty && !oofUnavailable && oofDraft.state === "Scheduled") {
      if (!oofDraft.startTime || !oofDraft.endTime) {
        setError("Для автоответа по расписанию укажите даты начала и окончания");
        return;
      }
      if (Date.parse(oofDraft.endTime) <= Date.parse(oofDraft.startTime)) {
        setError("Дата окончания автоответа должна быть позже даты начала");
        return;
      }
    }
    try {
      await onSave(draft);
      if (oofDirty && onSaveOof && !oofUnavailable) {
        await onSaveOof(oofDraft);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройки почты");
    }
  }

  const toggleBool = (k: MailBoolSettingKey) => (next: boolean) =>
    setDraft((d) => ({ ...d, [k]: next }));
  const isDirty = oofDirty || JSON.stringify(draft) !== JSON.stringify(settings);

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      disabled={saving}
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
      footer={({ requestClose }) => (
        <>
          <button
            type="button"
            disabled={saving}
            onClick={requestClose}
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
      )}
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
        <div className={ROW}>
          <div>
            <div className="font-medium text-slate-100">Отмена отправки (задержка)</div>
            <div className="text-[11px] text-slate-400">
              Пауза перед отправкой письма, чтобы успеть нажать «Отменить»
            </div>
          </div>
          <select
            data-testid="mail-setting-undo-send"
            value={draft.undoSendSeconds ?? 0}
            onChange={(e) =>
              setDraft((d) => ({ ...d, undoSendSeconds: Number(e.target.value) || 0 }))
            }
            className={SEL}
          >
            <option value={0}>Выкл (мгновенно)</option>
            <option value={5}>5 секунд</option>
            <option value={10}>10 секунд</option>
          </select>
        </div>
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
              Авто адаптирует письма под тему приложения; светлый лист сохраняет верстку Outlook
            </div>
          </div>
          <select
            data-testid="mail-setting-reader-theme"
            value={draft.readerTheme}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                readerTheme: e.target.value as "auto" | "light" | "dark",
              }))
            }
            className={SEL}
          >
            <option value="auto">Авто (как приложение)</option>
            <option value="light">Светлый лист</option>
            <option value="dark">Тёмный лист</option>
          </select>
        </div>
        <BoolRow
          checked={draft.collapseQuotedText}
          onChange={toggleBool("collapseQuotedText")}
          title="Сворачивать цитируемый текст"
          desc="Скрывать длинные цитаты под кнопкой «•••» при чтении"
        />
        <div className={ROW}>
          <div>
            <div className="font-medium text-slate-100">Плотность списка писем</div>
            <div className="text-[11px] text-slate-400">
              Компактный режим вмещает больше переписок на одном экране
            </div>
          </div>
          <select
            data-testid="mail-setting-list-density"
            value={draft.listDensity ?? "comfortable"}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                listDensity: e.target.value as "comfortable" | "compact",
              }))
            }
            className={SEL}
          >
            <option value="comfortable">Обычная</option>
            <option value="compact">Компактная</option>
          </select>
        </div>
        <BoolRow
          checked={draft.autoLoadExternalImages}
          onChange={toggleBool("autoLoadExternalImages")}
          title="Автоматически загружать внешние изображения"
          desc="Если выключено, картинки загружаются только по кнопке «Показать» или для доверенных отправителей"
        />
        {(draft.trustedImageSenders?.length ?? 0) > 0 && (
          <div className={ROW}>
            <div>
              <div className="font-medium text-slate-100">
                Доверенные отправители для картинок ({draft.trustedImageSenders!.length})
              </div>
              <div className="text-[11px] text-slate-400 truncate max-w-[340px]">
                {draft.trustedImageSenders!.join(", ")}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDraft((d) => ({ ...d, trustedImageSenders: [] }))}
              className="shrink-0 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white transition"
            >
              Очистить
            </button>
          </div>
        )}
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
          <div className="space-y-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(draft.signatureIsHtml)}
                onChange={(e) => setDraft((d) => ({ ...d, signatureIsHtml: e.target.checked }))}
                className="h-3.5 w-3.5 rounded accent-[#3390ec]"
              />
              <span>HTML-подпись (поддерживает теги &lt;b&gt;, &lt;a&gt;, &lt;br&gt;)</span>
            </label>
            <textarea
              rows={4}
              data-testid="mail-setting-signature-text"
              value={draft.signatureText}
              onChange={(e) => setDraft((d) => ({ ...d, signatureText: e.target.value }))}
              placeholder={
                draft.signatureIsHtml
                  ? "<b>Имя Фамилия</b><br/>Отдел · <a href='https://company.local'>company.local</a>"
                  : "С уважением,\nИмя Фамилия\nОтдел / Должность"
              }
              className="w-full rounded-xl border border-white/[0.08] bg-canvas p-3 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500/60 focus:outline-none"
            />
            {draft.signatureIsHtml && draft.signatureText.trim() && (
              <div className="rounded-xl border border-white/[0.06] bg-surface-subtle p-2.5 text-xs text-slate-200 space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                  Предпросмотр подписи
                </div>
                <iframe
                  title="Предпросмотр HTML-подписи"
                  sandbox=""
                  srcDoc={buildIframeSrcDoc(
                    sanitizeEmailHtml(draft.signatureText, false, false).html,
                    typeof document !== "undefined" &&
                      document.documentElement.getAttribute("data-theme") === "light"
                      ? "light"
                      : "dark",
                    false,
                  )}
                  className="h-20 w-full rounded-lg border border-white/[0.06] bg-surface"
                />
              </div>
            )}
          </div>
        )}
      </div>
      {onLoadOof && (
        <div className="space-y-2.5" data-testid="mail-oof-section">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              <Plane className="h-3.5 w-3.5 text-sky-400" />
              Автоответ (Нет на месте / Out of Office)
            </span>
            {oofLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />}
          </div>
          {oofUnavailable ? (
            <div className="rounded-xl border border-white/[0.06] bg-canvas/60 p-3 text-[11px] text-slate-400">
              Сервер Exchange временно недоступен — параметры автоответа будут загружены при
              восстановлении связи.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className={ROW}>
                <div>
                  <div className="font-medium text-slate-100">Режим автоответа Exchange</div>
                  <div className="text-[11px] text-slate-400">
                    Автоматическое уведомление коллегам и внешним отправителям
                  </div>
                </div>
                <select
                  data-testid="mail-oof-state-select"
                  value={oofDraft.state}
                  onChange={(e) => {
                    setOofDirty(true);
                    setOofDraft((prev) => ({
                      ...prev,
                      state: e.target.value as ExchangeOofSettingsDTO["state"],
                    }));
                  }}
                  className={SEL}
                >
                  <option value="Disabled">Выключен</option>
                  <option value="Enabled">Включён</option>
                  <option value="Scheduled">По расписанию</option>
                </select>
              </div>
              {oofDraft.state === "Scheduled" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">Начало</span>
                    <input
                      type="datetime-local"
                      value={isoToLocalDatetimeInput(oofDraft.startTime)}
                      onChange={(e) => {
                        setOofDirty(true);
                        setOofDraft((prev) => ({
                          ...prev,
                          startTime: e.target.value ? new Date(e.target.value).toISOString() : null,
                        }));
                      }}
                      className="w-full rounded-lg border border-white/10 bg-canvas px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-400">Окончание</span>
                    <input
                      type="datetime-local"
                      value={isoToLocalDatetimeInput(oofDraft.endTime)}
                      onChange={(e) => {
                        setOofDirty(true);
                        setOofDraft((prev) => ({
                          ...prev,
                          endTime: e.target.value ? new Date(e.target.value).toISOString() : null,
                        }));
                      }}
                      className="w-full rounded-lg border border-white/10 bg-canvas px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                    />
                  </label>
                </div>
              )}
              {oofDraft.state !== "Disabled" && (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    data-testid="mail-oof-internal-reply"
                    value={oofDraft.internalReply}
                    onChange={(e) => {
                      setOofDirty(true);
                      setOofDraft((prev) => ({ ...prev, internalReply: e.target.value }));
                    }}
                    placeholder="Ответ коллегам внутри организации..."
                    className="w-full rounded-xl border border-white/[0.08] bg-canvas p-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500/60 focus:outline-none"
                  />
                  <textarea
                    rows={2}
                    data-testid="mail-oof-external-reply"
                    value={oofDraft.externalReply}
                    onChange={(e) => {
                      setOofDirty(true);
                      setOofDraft((prev) => ({ ...prev, externalReply: e.target.value }));
                    }}
                    placeholder="Ответ внешним отправителям (необязательно)..."
                    className="w-full rounded-xl border border-white/[0.08] bg-canvas p-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500/60 focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {onOpenExchangeSettings && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-surface-subtle px-3.5 py-2.5 text-xs">
          <div className="min-w-0">
            <div className="font-medium text-slate-100">Подключение сервера Exchange (EWS)</div>
            <div className="text-[11px] text-slate-400">
              Адрес сервера, авторизация и параметры синхронизации календаря
            </div>
          </div>
          <button
            type="button"
            data-testid="mail-ews-settings-btn"
            onClick={() => {
              onClose();
              onOpenExchangeSettings();
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-surface-hover transition"
          >
            <Server className="h-3.5 w-3.5" />
            <span>Настроить</span>
          </button>
        </div>
      )}
    </Modal>
  );
}
