import type { DeviceTokenDTO, PushSubscriptionDTO } from "@lsm/shared/client";
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Download,
  Lock,
  Mail,
  MessageSquare,
  PhoneIncoming,
  Send,
  Shield,
  Smartphone,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { DESKTOP_DEVICE_TOKEN_KEY } from "../hooks/useDesktopDeviceSync";
import { getDesktopBridge } from "../lib/desktopBridge";
import { loadSavedMediaConfig } from "../lib/mediaPrefs";
import { playSpeakerTestTone } from "../lib/mediaStudio";
import {
  detectPushEnvironment,
  getCurrentBrowserPushEndpoint,
  subscribeCurrentDeviceToPush,
  unsubscribeCurrentDeviceFromPush,
} from "../lib/pushClient";
import { AppHandoffSettingsRow } from "./AppHandoffSettingsRow";
import { ConnectedDevicesSection } from "./ConnectedDevicesSection";
import { DesktopNotificationSettingsSection } from "./DesktopNotificationSettingsSection";
import { MeetingReminderSettingsSection } from "./MeetingReminderSettingsSection";
import { Button, Modal, SectionCard } from "./ui/Primitives";
import { type SettingsHubSection, SettingsTabBar } from "./ui/SettingsTabBar";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const PREF_ROWS = [
  {
    field: "notifyCalls",
    label: "Входящие и пропущенные звонки",
    icon: <PhoneIncoming className="h-3.5 w-3.5 text-emerald-400" />,
  },
  {
    field: "notifyMessages",
    label: "Новые сообщения в чатах",
    icon: <MessageSquare className="h-3.5 w-3.5 text-sky-400" />,
  },
  {
    field: "notifyMail",
    label: "Новые письма (Exchange)",
    icon: <Mail className="h-3.5 w-3.5 text-amber-400" />,
  },
  {
    field: "notifyMeetings",
    label: "Встречи и напоминания",
    icon: <CalendarClock className="h-3.5 w-3.5 text-cyan-400" />,
  },
  {
    field: "privacyHideContent",
    label: (
      <span>
        Скрывать текст сообщений{" "}
        <span className="text-[10.5px] text-fg-secondary/80">(приватность)</span>
      </span>
    ),
    icon: <Shield className="h-3.5 w-3.5 text-violet-400" />,
  },
] as const;

export function NotificationSettingsModal({
  open,
  onClose,
  token,
  soundEnabled,
  onToggleSound,
  deferredInstallPrompt,
  onTriggerInstallPrompt,
  onSwitchSettingsTab,
  showExchangeTab = true,
}: {
  open: boolean;
  onClose: () => void;
  token: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  onTriggerInstallPrompt: () => Promise<void>;
  onSwitchSettingsTab?: (tab: SettingsHubSection) => void;
  showExchangeTab?: boolean;
}) {
  const [subscriptions, setSubscriptions] = useState<PushSubscriptionDTO[]>([]);
  const [devices, setDevices] = useState<DeviceTokenDTO[]>([]);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [soundTesting, setSoundTesting] = useState(false);
  const [pwaHelpOpen, setPwaHelpOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const isDesktop = Boolean(getDesktopBridge());
  const env = detectPushEnvironment();
  const browserPerm =
    !isDesktop && typeof Notification !== "undefined"
      ? Notification.permission
      : ("unsupported" as const);
  let currentDesktopToken: string | null = null;
  try {
    currentDesktopToken = isDesktop ? localStorage.getItem(DESKTOP_DEVICE_TOKEN_KEY) : null;
  } catch {
    currentDesktopToken = null;
  }

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [subsRes, endpoint, devicesRes] = await Promise.all([
        api.listPushSubscriptions(token),
        isDesktop ? Promise.resolve(null) : getCurrentBrowserPushEndpoint(),
        api.listDeviceTokens(token).catch(() => ({ devices: [] as DeviceTokenDTO[] })),
      ]);
      setSubscriptions(subsRes.subscriptions);
      setCurrentEndpoint(endpoint);
      setDevices(devicesRes.devices);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить настройки уведомлений");
    } finally {
      setLoading(false);
    }
  }, [token, isDesktop]);

  useEffect(() => {
    if (open) {
      setStatusMessage(null);
      void loadState();
    }
  }, [open, loadState]);
  if (!open) return null;

  const currentSub = currentEndpoint
    ? (subscriptions.find((s) => s.endpoint === currentEndpoint) ?? null)
    : null;
  const currentDesktopDevice = currentDesktopToken
    ? (devices.find((d) => d.token === currentDesktopToken) ?? null)
    : null;

  const runPushToggle = async (enable: boolean) => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      if (enable) {
        const sub = await subscribeCurrentDeviceToPush(token);
        setCurrentEndpoint(sub.endpoint);
      } else {
        await unsubscribeCurrentDeviceFromPush(token, { optOut: true });
        setCurrentEndpoint(null);
      }
      await loadState();
      setStatusMessage(
        enable
          ? "Push-уведомления на этом устройстве включены."
          : "Push-уведомления на этом устройстве отключены.",
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : enable
            ? "Не удалось включить push-уведомления"
            : "Не удалось отключить push-уведомления",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePref = async (
    sub: PushSubscriptionDTO,
    field:
      | "notifyMessages"
      | "notifyCalls"
      | "notifyMail"
      | "notifyMeetings"
      | "privacyHideContent",
  ) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.updatePushSubscription(token, sub.id, { [field]: !sub[field] });
      setSubscriptions((p) => p.map((i) => (i.id === sub.id ? res.subscription : i)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройку");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSub = async (sub: PushSubscriptionDTO) => {
    setBusy(true);
    setError(null);
    try {
      if (sub.endpoint === currentEndpoint) {
        await unsubscribeCurrentDeviceFromPush(token, { optOut: true });
        setCurrentEndpoint(null);
      } else await api.deletePushSubscription(token, { id: sub.id });
      setSubscriptions((p) => p.filter((i) => i.id !== sub.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить устройство");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDevice = async (dev: DeviceTokenDTO) => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteDeviceToken(token, { id: dev.id });
      setDevices((p) => p.filter((i) => i.id !== dev.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить устройство");
    } finally {
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setTestBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const { result } = await api.sendTestPush(token);
      if (result.attempted === 0)
        setStatusMessage("Нет активных push-подписок. Сначала включите push-уведомления.");
      else if (result.delivered > 0)
        setStatusMessage(
          `Тестовый push отправлен (доставлено на ${result.delivered} из ${result.attempted} устр.).`,
        );
      else
        setError(
          `Не удалось доставить push (ошибок: ${result.failed}, удалено устаревших: ${result.removed}).`,
        );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка отправки тестового push");
    } finally {
      setTestBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="sm:max-h-[min(calc(var(--lsm-vh,100dvh)-2rem),800px)]"
      testId="notification-settings-modal"
      ariaLabel="Уведомления и устройства"
      title="Настройки"
      subtitle={
        isDesktop
          ? "Звуки, системные уведомления Desktop и подключённые устройства"
          : "Звуки, фоновые Web Push для звонков и мобильное приложение PWA"
      }
      icon={<BellRing className="h-4 w-4" />}
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      footer={
        <div className="flex items-center justify-end">
          <Button variant="secondary" size="md" onClick={onClose}>
            Закрыть
          </Button>
        </div>
      }
    >
      <SettingsTabBar
        active="notifications"
        onSelect={onSwitchSettingsTab}
        showExchange={showExchangeTab}
      />
      <div className="lsm-scroll flex-1 min-h-0 space-y-3.5 overflow-y-auto p-3.5 sm:p-5">
        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}
        {statusMessage && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{statusMessage}</span>
          </div>
        )}

        <SectionCard className="flex flex-wrap items-center justify-between gap-3 bg-surface-elevated p-3.5 sm:p-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tint text-accent">
              {soundEnabled ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4 text-fg-muted" />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-fg">Звук в открытом приложении</div>
              <div className="mt-0.5 text-xs text-fg-muted">
                Звуковой сигнал при новых сообщениях, звонках и событиях
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {soundEnabled && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Volume2 className="h-3.5 w-3.5" />}
                disabled={soundTesting}
                onClick={async () => {
                  if (soundTesting) return;
                  setSoundTesting(true);
                  try {
                    await playSpeakerTestTone(loadSavedMediaConfig().audioOutputDeviceId);
                  } catch {
                    /* ignore */
                  } finally {
                    setSoundTesting(false);
                  }
                }}
              >
                {soundTesting ? "Звук..." : "Проверить"}
              </Button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={soundEnabled}
              aria-label="Звук в открытом приложении"
              data-testid="modal-toggle-sound-btn"
              onClick={onToggleSound}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${soundEnabled ? "bg-accent justify-end" : "bg-tint-strong border border-line-strong justify-start"}`}
            >
              <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
            </button>
          </div>
        </SectionCard>

        <MeetingReminderSettingsSection token={token} onError={setError} />

        {isDesktop ? (
          <DesktopNotificationSettingsSection
            token={token}
            currentDesktopDevice={currentDesktopDevice}
            onDeviceUpdated={(dev) => setDevices((p) => p.map((x) => (x.id === dev.id ? dev : x)))}
            onStatusMessage={setStatusMessage}
            onError={setError}
          />
        ) : (
          <>
            <SectionCard className="space-y-2.5 bg-surface-elevated p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${currentSub ? "bg-emerald-500/15 text-emerald-400" : "bg-tint text-fg-muted"}`}
                  >
                    {currentSub ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate text-xs font-semibold text-fg">
                      Фоновые Push-уведомления (Web Push)
                    </span>
                    <span
                      title={
                        browserPerm === "denied"
                          ? "Уведомления заблокированы в настройках браузера"
                          : undefined
                      }
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        browserPerm === "granted"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : browserPerm === "denied"
                            ? "border border-rose-500/35 bg-rose-500/20 text-rose-200"
                            : "bg-tint text-fg-muted"
                      }`}
                    >
                      {browserPerm === "granted"
                        ? "Разрешены"
                        : browserPerm === "denied"
                          ? "Заблокированы"
                          : browserPerm === "unsupported"
                            ? "Не поддерживаются"
                            : "Не запрошено"}
                    </span>
                  </div>
                </div>
                {currentSub ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="disable-push-btn"
                    disabled={busy}
                    onClick={() => void runPushToggle(false)}
                    className="shrink-0 border-rose-500/35 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                  >
                    Отключить
                  </Button>
                ) : browserPerm === "denied" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="enable-push-btn"
                    onClick={() => void loadState()}
                    className="shrink-0"
                  >
                    Проверить статус
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="enable-push-btn"
                    disabled={busy || env.needsIosInstall || !env.supported}
                    onClick={() => void runPushToggle(true)}
                    className="shrink-0"
                  >
                    {busy ? "Подключение..." : "Включить"}
                  </Button>
                )}
              </div>
              <div className="text-xs leading-relaxed text-fg-muted">
                Доставляются даже при закрытой вкладке или PWA. При входящем звонке приходит
                высокоприоритетный push с кнопками «Принять / Отклонить».
              </div>
              {!currentSub && browserPerm === "denied" && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-[11px] leading-relaxed text-amber-100">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>
                    Браузер заблокировал уведомления для этого сайта. Нажмите на значок настроек
                    слева от адресной строки →{" "}
                    <span className="font-semibold">«Уведомления» → «Разрешить»</span>, затем
                    нажмите «Проверить статус».
                  </span>
                </div>
              )}
              {env.needsIosInstall && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                  <strong>Для iPhone / iPad (iOS 16.4+):</strong> нажмите кнопку{" "}
                  <span className="font-semibold">«Поделиться»</span> в Safari →{" "}
                  <span className="font-semibold">«На экран Домой»</span>, затем откройте LSM.Comms
                  с рабочего стола, чтобы включить фоновые Push-уведомления.
                </div>
              )}
              {!env.supported && !env.needsIosInstall && (
                <div className="rounded-lg border border-slate-500/30 bg-slate-800/60 p-2.5 text-[11px] text-slate-300">
                  {!env.isSecureContext
                    ? "Для Web Push и мобильных звонков требуется HTTPS-подключение (или localhost)."
                    : "Этот браузер не поддерживает Web Push / Service Worker."}
                </div>
              )}
              {!currentSub && env.supported && !env.needsIosInstall && (
                <div className="space-y-2 border-t border-line pt-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary">
                    {browserPerm === "denied" && (
                      <Lock className="h-3 w-3 shrink-0 text-fg-muted" />
                    )}
                    <span>После включения вы сможете отдельно настроить:</span>
                  </div>
                  <ul className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                    {PREF_ROWS.map((row) => (
                      <li
                        key={row.field}
                        className="flex items-center gap-2 py-0.5 text-xs text-fg-secondary"
                      >
                        <span
                          className={`shrink-0 ${browserPerm === "denied" ? "grayscale opacity-75" : "opacity-90"}`}
                        >
                          {row.icon}
                        </span>
                        <span className="truncate">{row.label}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {currentSub && (
                <div className="space-y-2 border-t border-line pt-3">
                  <div className="text-[11px] font-medium text-fg-secondary">
                    Что присылать на это устройство:
                  </div>
                  {PREF_ROWS.map((row) => (
                    <label
                      key={row.field}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-surface/70 px-3 py-2 text-xs"
                    >
                      <span className="flex items-center gap-2 text-fg-secondary">
                        {row.icon}
                        {row.label}
                      </span>
                      <input
                        type="checkbox"
                        checked={currentSub[row.field]}
                        disabled={busy}
                        onChange={() => void handleTogglePref(currentSub, row.field)}
                        className="h-4 w-4 accent-[#3390ec]"
                      />
                    </label>
                  ))}
                  <div className="pt-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="send-test-push-btn"
                      loading={testBusy}
                      icon={!testBusy ? <Send className="h-3.5 w-3.5" /> : undefined}
                      onClick={() => void handleSendTest()}
                      className="border-sky-500/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                    >
                      Отправить тестовое уведомление
                    </Button>
                  </div>
                </div>
              )}
            </SectionCard>

            <SectionCard className="space-y-2.5 bg-surface-elevated p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tint text-accent">
                    <Smartphone className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-fg">Мобильное приложение (PWA)</div>
                    <div className="mt-0.5 text-xs text-fg-muted">
                      {env.isStandalone
                        ? "Приложение уже запущено в режиме PWA"
                        : "Полноэкранный режим без адресной строки и быстрый доступ с рабочего стола"}
                    </div>
                  </div>
                </div>
                {deferredInstallPrompt && !env.isStandalone ? (
                  <Button
                    variant="success"
                    size="sm"
                    data-testid="install-pwa-btn"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => void onTriggerInstallPrompt()}
                    className="shrink-0"
                  >
                    Установить
                  </Button>
                ) : !env.isStandalone ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPwaHelpOpen((v) => !v)}
                    className="shrink-0"
                  >
                    {pwaHelpOpen ? "Скрыть" : "Как установить"}
                  </Button>
                ) : null}
              </div>
              {pwaHelpOpen && !env.isStandalone && (
                <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs leading-relaxed text-fg-secondary space-y-1">
                  <div>
                    <strong>iOS (Safari):</strong> «Поделиться» → «На экран Домой».
                  </div>
                  <div>
                    <strong>Android / Chrome / Edge:</strong> меню браузера ⋮ → «Установить
                    приложение».
                  </div>
                </div>
              )}
            </SectionCard>
            {!env.isStandalone && <AppHandoffSettingsRow />}
          </>
        )}

        <ConnectedDevicesSection
          subscriptions={subscriptions}
          devices={devices}
          currentEndpoint={currentEndpoint}
          currentDesktopToken={currentDesktopToken}
          loading={loading}
          busy={busy}
          browserPermDenied={browserPerm === "denied"}
          isDesktop={isDesktop}
          onRefresh={() => void loadState()}
          onDeleteSub={(sub) => void handleDeleteSub(sub)}
          onDeleteDevice={(dev) => void handleDeleteDevice(dev)}
        />
      </div>
    </Modal>
  );
}
