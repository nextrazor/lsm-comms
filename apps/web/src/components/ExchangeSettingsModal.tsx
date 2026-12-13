import {
  type CalendarFeedInfoDTO,
  type ConnectExchangeInput,
  type ExchangeAccountDTO,
  type ExchangeAuthType,
  normalizeExchangeServerUrl,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Link2,
  Mail,
  RefreshCw,
  Server,
  Shield,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { api } from "../api";
import { ExchangeIcsTab } from "./ExchangeIcsTab";
import { Button, Modal } from "./ui/Primitives";
import { type SettingsHubSection, SettingsTabBar } from "./ui/SettingsTabBar";

export interface ExchangeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  userEmail: string | null;
  account: ExchangeAccountDTO | null;
  initialTab?: "ews" | "ics";
  onAccountChanged: (account: ExchangeAccountDTO | null) => void;
  onSyncCompleted: () => void;
  onSwitchSettingsTab?: (tab: SettingsHubSection) => void;
}

const INP =
  "w-full rounded-xl border border-line-strong bg-surface px-3 py-1.5 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none";

export function ExchangeSettingsModal({
  open,
  onClose,
  token,
  userEmail,
  account,
  initialTab = "ews",
  onAccountChanged,
  onSyncCompleted,
  onSwitchSettingsTab,
}: ExchangeSettingsModalProps) {
  const [tab, setTab] = useState<"ews" | "ics">(initialTab);
  const [ewsUrl, setEwsUrl] = useState("");
  const [email, setEmail] = useState(userEmail ?? "");
  const [username, setUsername] = useState(userEmail ?? "");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authType, setAuthType] = useState<ExchangeAuthType>("auto");
  const [allowSelfSignedTls, setAllowSelfSignedTls] = useState(false);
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
      setAllowSelfSignedTls(false);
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

  const missingRequired = !ewsUrl.trim() || !email.trim() || (!account && !password.trim());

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
      className="max-h-[min(92vh,840px)]"
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      icon={<Server className="h-4 w-4" />}
      title="Настройки"
      subtitle="Интеграция с On-Premise Exchange (EWS) и календарная подписка .ics / webcal"
      footer={
        tab === "ews" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                data-testid="exchange-test-btn"
                title={
                  missingRequired
                    ? "Заполните сервер Exchange, email и пароль для проверки связи"
                    : "Проверить подключение к серверу Exchange"
                }
                disabled={testing || saving || missingRequired}
                loading={testing}
                className={missingRequired ? "lsm-btn-disabled" : undefined}
                onClick={() => void handleTest()}
              >
                Проверить связь
              </Button>
              {account && (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="exchange-disconnect-btn"
                  disabled={disconnecting}
                  loading={disconnecting}
                  icon={!disconnecting ? <Trash2 className="h-3.5 w-3.5" /> : undefined}
                  onClick={() => void handleDisconnect()}
                  className="border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20"
                >
                  Отключить
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="md" onClick={onClose}>
                Закрыть
              </Button>
              <Button
                type="submit"
                form="exchange-ews-form"
                variant="primary"
                size="md"
                data-testid="exchange-save-btn"
                title={
                  missingRequired ? "Заполните обязательные поля (*), чтобы сохранить" : undefined
                }
                disabled={saving || testing || missingRequired}
                loading={saving}
                className={missingRequired ? "lsm-btn-primary-disabled" : undefined}
              >
                Сохранить и синхронизировать
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button variant="secondary" size="md" onClick={onClose}>
              Закрыть
            </Button>
          </div>
        )
      }
    >
      <SettingsTabBar active="exchange" onSelect={onSwitchSettingsTab} />
      <div className="flex items-center gap-5 border-b border-line bg-surface px-5 pt-1 shrink-0">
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
            className={`relative inline-flex items-center gap-1.5 py-2 text-xs font-medium transition border-b-2 -mb-px ${tab === id ? "border-accent text-fg font-semibold" : "border-transparent text-fg-muted hover:text-fg"}`}
          >
            <Icon className={`h-3.5 w-3.5 ${tab === id ? "text-accent" : "text-fg-muted"}`} />
            {lbl}
            {id === "ews" && account?.status === "connected" && (
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
            )}
          </button>
        ))}
      </div>
      <div className="lsm-scroll flex-1 overflow-y-auto px-5 pt-3 pb-4 space-y-2.5">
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
          <form id="exchange-ews-form" onSubmit={(e) => void handleSave(e)} className="space-y-3">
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
            <div className="space-y-2 rounded-2xl border border-line bg-surface-subtle p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                  Подключение к серверу
                </div>
                {missingRequired && !account && (
                  <span className="text-[11px] text-fg-muted">Обязательные поля отмечены *</span>
                )}
              </div>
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
                  placeholder="Например, mail.company.ru"
                  className={INP}
                />
                <p className="mt-1 text-[11px] text-fg-muted">
                  {resolvedEwsPreview ? (
                    <>
                      Адрес EWS:{" "}
                      <span className="font-mono text-sky-300">{resolvedEwsPreview}</span>
                    </>
                  ) : (
                    "Путь /EWS/Exchange.asmx подставится автоматически."
                  )}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
                    className="mb-1 block text-xs font-medium text-fg-secondary"
                  >
                    Пароль Exchange {!account && <span className="text-rose-400">*</span>}
                  </label>
                  <div className="relative">
                    <input
                      id="exchange-password"
                      type={showPassword ? "text" : "password"}
                      required={!account}
                      data-testid="exchange-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        account ? "Оставьте пустым, чтобы не менять" : "Пароль от учётной записи"
                      }
                      className={`${INP} pr-9`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      title={showPassword ? "Скрыть пароль" : "Показать пароль"}
                      aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-fg-muted hover:text-fg transition"
                    >
                      {showPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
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
                    <option value="auto">Авто (NTLM → Basic)</option>
                    <option value="ntlm">NTLM (Windows / Active Directory)</option>
                    <option value="basic">Basic Auth over HTTPS</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-sky-500/20 bg-sky-500/5 px-3 py-1.5 text-[11px] text-fg-secondary">
                <Shield className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span>
                  Пароль шифруется на сервере алгоритмом <strong>AES-256-GCM</strong> и никогда не
                  передаётся обратно в браузер.
                </span>
              </div>
              <label className="flex items-start justify-between gap-3 border-t border-line pt-2 cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-fg">
                    Доверять самоподписанному корпоративному SSL-сертификату
                  </div>
                  <div className="mt-0.5 text-[11px] text-fg-muted">
                    Включите, если Exchange использует внутренний центр сертификации (CA)
                  </div>
                </div>
                <span className="relative mt-0.5 inline-flex shrink-0">
                  <input
                    type="checkbox"
                    data-testid="exchange-allow-self-signed"
                    checked={allowSelfSignedTls}
                    onChange={(e) => setAllowSelfSignedTls(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent ${allowSelfSignedTls ? "bg-accent justify-end" : "border border-line-strong bg-tint-strong justify-start"}`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full shadow-xs ${allowSelfSignedTls ? "bg-white" : "bg-white dark:bg-slate-400"}`}
                    />
                  </span>
                </span>
              </label>
            </div>
            <div className="space-y-1.5 rounded-2xl border border-line bg-surface-subtle p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                Направления синхронизации
              </div>
              <div className="divide-y divide-line">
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
                  <div
                    key={t}
                    className="flex items-center justify-between gap-3 py-2 first:pt-1 last:pb-0 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-fg">{t}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-fg-secondary">{d}</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={val}
                      aria-label={t}
                      onClick={() => setVal(!val)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${val ? "bg-accent justify-end" : "bg-tint-strong border border-line-strong justify-start"}`}
                    >
                      <span
                        className={`h-4 w-4 rounded-full shadow-xs ${val ? "bg-white" : "bg-white dark:bg-slate-400"}`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </form>
        ) : (
          <ExchangeIcsTab
            feed={feed}
            feedLoading={feedLoading}
            rotatingFeed={rotatingFeed}
            copiedField={copiedField}
            onCopyFeed={(kind) => void handleCopyFeed(kind)}
            onRotateFeed={() => {
              setRotatingFeed(true);
              void api
                .rotateCalendarFeedToken(token)
                .then((r) => setFeed(r.feed))
                .finally(() => setRotatingFeed(false));
            }}
          />
        )}
      </div>
    </Modal>
  );
}
