import {
  type CalendarFeedInfoDTO,
  type ConnectExchangeInput,
  type ExchangeAccountDTO,
  type ExchangeAuthType,
  normalizeExchangeServerUrl,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  Mail,
  RefreshCw,
  Server,
  Shield,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { api } from "../api";
import { Modal } from "./ui/Primitives";

export interface ExchangeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  userEmail: string | null;
  account: ExchangeAccountDTO | null;
  initialTab?: "ews" | "ics";
  onAccountChanged: (account: ExchangeAccountDTO | null) => void;
  onSyncCompleted: () => void;
}

const INP =
  "w-full rounded-xl border border-white/[0.08] bg-canvas px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none";

export function ExchangeSettingsModal({
  open,
  onClose,
  token,
  userEmail,
  account,
  initialTab = "ews",
  onAccountChanged,
  onSyncCompleted,
}: ExchangeSettingsModalProps) {
  const [tab, setTab] = useState<"ews" | "ics">(initialTab);
  const [ewsUrl, setEwsUrl] = useState("");
  const [email, setEmail] = useState(userEmail ?? "");
  const [username, setUsername] = useState(userEmail ?? "");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [authType, setAuthType] = useState<ExchangeAuthType>("auto");
  const [allowSelfSignedTls, setAllowSelfSignedTls] = useState(true);
  const [pushMeetingsEnabled, setPushMeetingsEnabled] = useState(true);
  const [syncCalendarEnabled, setSyncCalendarEnabled] = useState(true);
  const [syncMailEnabled, setSyncMailEnabled] = useState(true);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feed, setFeed] = useState<CalendarFeedInfoDTO | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [rotatingFeed, setRotatingFeed] = useState(false);
  const [copiedField, setCopiedField] = useState<"webcal" | "https" | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setStatusMessage(null);
    setErrorMessage(null);
    setPassword("");
    setFeedLoading(true);
    api
      .getCalendarFeedToken(token)
      .then((r) => setFeed(r.feed))
      .catch(() => {})
      .finally(() => setFeedLoading(false));
  }, [open, initialTab, token]);

  useEffect(() => {
    if (!open) return;
    if (account) {
      setEwsUrl(account.ewsUrl);
      setEmail(account.email);
      setUsername(account.username);
      setUsernameTouched(true);
      setAuthType(account.authType);
      setAllowSelfSignedTls(account.allowSelfSignedTls);
      setPushMeetingsEnabled(account.pushMeetingsEnabled);
      setSyncCalendarEnabled(account.syncCalendarEnabled);
      setSyncMailEnabled(account.syncMailEnabled);
    } else {
      setEwsUrl("");
      setEmail(userEmail ?? "");
      setUsername(userEmail ?? "");
      setUsernameTouched(false);
      setAuthType("auto");
      setAllowSelfSignedTls(true);
      setPushMeetingsEnabled(true);
      setSyncCalendarEnabled(true);
      setSyncMailEnabled(true);
    }
  }, [open, account, userEmail]);

  const resolvedEwsPreview = (() => {
    try {
      return ewsUrl.trim() ? normalizeExchangeServerUrl(ewsUrl) : "";
    } catch {
      return "";
    }
  })();
  const buildPayload = (): ConnectExchangeInput => ({
    ewsUrl: ewsUrl.trim(),
    email: email.trim(),
    username: username.trim() || email.trim(),
    ...(password ? { password } : {}),
    authType,
    allowSelfSignedTls,
    pushMeetingsEnabled,
    syncCalendarEnabled,
    syncMailEnabled,
  });

  async function handleTest() {
    setTesting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await api.testExchangeConnection(token, buildPayload());
      setStatusMessage(
        `Подключение успешно! Календарь: «${res.calendarDisplayName}», непрочитанных во Входящих: ${res.inboxUnreadCount}.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Ошибка проверки подключения Exchange");
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await api.saveExchangeAccount(token, buildPayload());
      onAccountChanged(res.account);
      onSyncCompleted();
      setPassword("");
      setStatusMessage(
        `Exchange подключён и синхронизирован (${res.calendarSync ? `событий Outlook: ${res.calendarSync.importedCount}` : "календарь отключён"}, ${res.mailSync ? `писем: ${res.mailSync.inboxCount + res.mailSync.sentCount}` : "почта отключена"}).`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Не удалось сохранить настройки Exchange",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncNow() {
    if (!account) return;
    setSyncingNow(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const [cal, mail] = await Promise.all([
        account.syncCalendarEnabled ? api.syncExchangeCalendar(token) : null,
        account.syncMailEnabled ? api.syncExchangeMail(token) : null,
      ]);
      onAccountChanged((await api.getExchangeAccount(token)).account);
      onSyncCompleted();
      setStatusMessage(
        `Синхронизация завершена${cal ? ` • событий Outlook: ${cal.importedCount}` : ""}${mail ? ` • писем: ${mail.inboxCount + mail.sentCount}` : ""}.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Ошибка синхронизации");
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await api.disconnectExchangeAccount(token);
      onAccountChanged(null);
      onSyncCompleted();
      setStatusMessage("Аккаунт Exchange отключён, сохранённые учётные данные и кэш удалены.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Не удалось отключить аккаунт Exchange");
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleCopyFeed(kind: "webcal" | "https") {
    if (!feed) return;
    try {
      await navigator.clipboard.writeText(kind === "webcal" ? feed.webcalUrl : feed.httpsUrl);
      setCopiedField(kind);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setErrorMessage("Не удалось скопировать ссылку в буфер обмена");
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving && !testing) onClose();
      }}
      testId="exchange-settings-modal"
      ariaLabel="Интеграция с Outlook и Exchange"
      disabled={saving || testing}
      size="xl"
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      icon={
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
          <Server className="h-5 w-5" />
        </div>
      }
      title="Интеграция с Outlook и Exchange"
      subtitle="Личный аккаунт On-Premise Exchange (EWS) и календарная подписка .ics / webcal"
    >
      <div className="flex items-center gap-1 border-b border-white/[0.06] bg-surface-subtle px-5 py-2 shrink-0">
        {(
          [
            ["ews", "On-Premise Exchange (EWS)", Mail],
            ["ics", "Подписка Outlook (.ics / webcal)", Link2],
          ] as const
        ).map(([id, lbl, Icon]) => (
          <button
            key={id}
            type="button"
            data-testid={`exchange-tab-${id}`}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${tab === id ? "bg-selection text-white" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"}`}
          >
            <Icon className="h-3.5 w-3.5" />
            {lbl}
            {id === "ews" && account?.status === "connected" && (
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
            )}
          </button>
        ))}
      </div>
      <div className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4">
        {errorMessage && (
          <div
            role="alert"
            data-testid="exchange-modal-error"
            className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-xs text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}
        {statusMessage && (
          <div
            data-testid="exchange-modal-status"
            className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/50 p-3 text-xs text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>{statusMessage}</span>
          </div>
        )}
        {tab === "ews" ? (
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            {account && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-canvas/80 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${account.status === "connected" ? "bg-emerald-400" : "bg-amber-400"}`}
                  />
                  <span className="font-medium text-slate-100">
                    {account.status === "connected" ? "Подключено:" : "Требует внимания:"}{" "}
                    {account.email}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="exchange-sync-now-btn"
                  disabled={syncingNow}
                  onClick={() => void handleSyncNow()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${syncingNow ? "animate-spin" : ""}`} />
                  Синхронизировать сейчас
                </button>
              </div>
            )}
            <div className="space-y-3 rounded-2xl border border-white/[0.06] bg-surface-subtle/70 p-4">
              <div>
                <label
                  htmlFor="exchange-ews-url"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Сервер Exchange (как в Outlook) <span className="text-rose-400">*</span>
                </label>
                <input
                  id="exchange-ews-url"
                  type="text"
                  required
                  data-testid="exchange-ews-url"
                  value={ewsUrl}
                  onChange={(e) => setEwsUrl(e.target.value)}
                  placeholder="mail.company.ru"
                  className={INP}
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  {resolvedEwsPreview ? (
                    <>
                      Адрес EWS:{" "}
                      <span className="font-mono text-sky-300">{resolvedEwsPreview}</span>
                    </>
                  ) : (
                    "Достаточно ввести имя сервера (например, mail.company.ru) — путь /EWS/Exchange.asmx подставится автоматически."
                  )}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="exchange-email"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Корпоративный Email <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="exchange-email"
                    type="email"
                    required
                    data-testid="exchange-email"
                    value={email}
                    onChange={(e) => {
                      const n = e.target.value;
                      setEmail(n);
                      if (!usernameTouched) setUsername(n);
                    }}
                    placeholder="ivanov@company.ru"
                    className={INP}
                  />
                </div>
                <div>
                  <label
                    htmlFor="exchange-username"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Логин (email или DOMAIN\user) <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="exchange-username"
                    type="text"
                    required
                    data-testid="exchange-username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setUsernameTouched(true);
                    }}
                    placeholder="ivanov@company.ru или DOMAIN\ivanov"
                    className={INP}
                  />
                </div>
                <div>
                  <label
                    htmlFor="exchange-password"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Пароль Exchange {!account && <span className="text-rose-400">*</span>}
                  </label>
                  <input
                    id="exchange-password"
                    type="password"
                    required={!account}
                    data-testid="exchange-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      account ? "Оставьте пустым, чтобы не менять" : "Пароль от учётной записи"
                    }
                    className={INP}
                  />
                </div>
                <div>
                  <label
                    htmlFor="exchange-auth-type"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Авторизация EWS
                  </label>
                  <select
                    id="exchange-auth-type"
                    data-testid="exchange-auth-type"
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as ExchangeAuthType)}
                    className={INP}
                  >
                    <option value="auto">Авто (NTLM → Basic, рекомендуется)</option>
                    <option value="ntlm">NTLM (Windows / Active Directory)</option>
                    <option value="basic">Basic Auth over HTTPS</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  data-testid="exchange-allow-self-signed"
                  checked={allowSelfSignedTls}
                  onChange={(e) => setAllowSelfSignedTls(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-white/20 bg-canvas text-sky-500 focus:ring-sky-500"
                />
                <span>Доверять самоподписанному корпоративному SSL-сертификату</span>
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px] text-slate-300">
                <Shield className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span>
                  Пароль шифруется на сервере алгоритмом <strong>AES-256-GCM</strong> и никогда не
                  передаётся обратно в браузер.
                </span>
              </div>
            </div>
            <div className="space-y-2 rounded-2xl border border-white/[0.06] bg-surface-subtle/70 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Направления синхронизации
              </div>
              {(
                [
                  [
                    "Передавать встречи LSM.Comms в Outlook / Exchange",
                    "Создание, перенос, отмена и повторения автоматически отправляются в ваш Exchange",
                    pushMeetingsEnabled,
                    setPushMeetingsEnabled,
                  ],
                  [
                    "Загружать встречи из Outlook в календарь LSM.Comms",
                    "Внешние события Outlook отображаются в календаре с бейджем «Outlook» (без дублей)",
                    syncCalendarEnabled,
                    setSyncCalendarEnabled,
                  ],
                  [
                    "Синхронизировать почту Exchange (Входящие / Отправленные)",
                    "Чтение, поиск и отправка писем прямо во вкладке «Почта» в LSM.Comms",
                    syncMailEnabled,
                    setSyncMailEnabled,
                  ],
                ] as const
              ).map(([t, d, val, setVal]) => (
                <label
                  key={t}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.05] bg-canvas/70 px-3 py-2.5 text-xs cursor-pointer"
                >
                  <div>
                    <div className="font-medium text-slate-100">{t}</div>
                    <div className="text-[11px] text-slate-400">{d}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={val}
                    onChange={(e) => setVal(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-surface text-sky-500"
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                {account && (
                  <button
                    type="button"
                    data-testid="exchange-disconnect-btn"
                    disabled={disconnecting}
                    onClick={() => void handleDisconnect()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    {disconnecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Отключить
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="exchange-test-btn"
                  disabled={testing || saving}
                  onClick={() => void handleTest()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-2 text-xs font-medium text-slate-100 disabled:opacity-50"
                >
                  {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Проверить связь
                </button>
                <button
                  type="submit"
                  data-testid="exchange-save-btn"
                  disabled={saving || testing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Сохранить и
                  синхронизировать
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/[0.06] bg-surface-subtle/70 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <CalendarDays className="h-4 w-4 text-sky-400" />
                <span>Персональная календарная подписка (RFC 5545 / .ics)</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Подходит для локального <strong>Outlook (Windows / macOS)</strong>, Outlook Web и
                Apple Calendar даже без ввода пароля от Exchange. Все ваши запланированные встречи
                LSM.Comms (включая повторения и ссылки на ВКС) будут автоматически появляться в
                Outlook.
              </p>
              {feedLoading || !feed ? (
                <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                  Генерация ссылки подписки...
                </div>
              ) : (
                <div className="space-y-3">
                  {(
                    [
                      [
                        "webcal",
                        "Ссылка webcal:// (для быстрого добавления в Outlook Desktop)",
                        feed.webcalUrl,
                        true,
                      ],
                      ["https", "Прямая HTTPS-ссылка (.ics)", feed.httpsUrl, false],
                    ] as const
                  ).map(([kind, lbl, val, primary]) => (
                    <div key={kind}>
                      <label
                        htmlFor={`calendar-feed-${kind}-input`}
                        className="mb-1 block text-[11px] font-medium text-slate-400"
                      >
                        {lbl}
                      </label>
                      <div className="flex gap-2">
                        <input
                          id={`calendar-feed-${kind}-input`}
                          type="text"
                          readOnly
                          data-testid={`calendar-feed-${kind}-input`}
                          value={val}
                          className={`min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-canvas px-3 py-2 font-mono text-[11px] ${primary ? "text-sky-200" : "text-slate-300"}`}
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyFeed(kind)}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium ${primary ? "bg-accent text-white hover:bg-accent-hover" : "border border-white/10 bg-surface-elevated text-slate-200"}`}
                        >
                          {copiedField === kind ? (
                            <Check className={`h-3.5 w-3.5 ${primary ? "" : "text-emerald-400"}`} />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedField === kind && primary ? "Скопировано" : "Копировать"}
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                    <span>
                      Токен привязан к вашему аккаунту. Можно перевыпустить в любой момент.
                    </span>
                    <button
                      type="button"
                      data-testid="calendar-feed-rotate-btn"
                      disabled={rotatingFeed}
                      onClick={() => {
                        setRotatingFeed(true);
                        void api
                          .rotateCalendarFeedToken(token)
                          .then((r) => setFeed(r.feed))
                          .finally(() => setRotatingFeed(false));
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-slate-200"
                    >
                      <RefreshCw className={`h-3 w-3 ${rotatingFeed ? "animate-spin" : ""}`} />
                      Обновить токен
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-canvas/70 p-4 text-xs text-slate-300 space-y-1.5">
              <div className="font-semibold text-slate-100">
                Как подключить в локальном Outlook:
              </div>
              <ol className="list-decimal list-inside space-y-1 text-slate-400">
                <li>Откройте раздел «Календарь» в Outlook → «Добавить календарь».</li>
                <li>Выберите «Подписаться из Интернета» (Subscribe from web).</li>
                <li>Вставьте скопированную ссылку и задайте имя «LSM.Comms».</li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
