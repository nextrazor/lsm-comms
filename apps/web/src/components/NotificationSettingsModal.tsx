import type { PushSubscriptionDTO } from "@lsm/shared/client";
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Download,
  Loader2,
  Mail,
  MessageSquare,
  PhoneIncoming,
  Send,
  Shield,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import {
  detectPushEnvironment,
  getCurrentBrowserPushEndpoint,
  subscribeCurrentDeviceToPush,
  unsubscribeCurrentDeviceFromPush,
} from "../lib/pushClient";
import { Button, Modal, SectionCard } from "./ui/Primitives";

interface BeforeInstallPromptEvent extends Event {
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
    field: "privacyHideContent",
    label: (
      <span>
        Скрывать текст сообщений <span className="text-[10px] text-fg-muted">(приватность)</span>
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
}: {
  open: boolean;
  onClose: () => void;
  token: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  onTriggerInstallPrompt: () => Promise<void>;
}) {
  const [subscriptions, setSubscriptions] = useState<PushSubscriptionDTO[]>([]);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const env = detectPushEnvironment();

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [subsRes, endpoint] = await Promise.all([
        api.listPushSubscriptions(token),
        getCurrentBrowserPushEndpoint(),
      ]);
      setSubscriptions(subsRes.subscriptions);
      setCurrentEndpoint(endpoint);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить настройки уведомлений");
    } finally {
      setLoading(false);
    }
  }, [token]);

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

  const runPushToggle = async (enable: boolean) => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      if (enable) {
        const sub = await subscribeCurrentDeviceToPush(token);
        setCurrentEndpoint(sub.endpoint);
      } else {
        await unsubscribeCurrentDeviceFromPush(token);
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
    field: "notifyMessages" | "notifyCalls" | "notifyMail" | "privacyHideContent",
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
        await unsubscribeCurrentDeviceFromPush(token);
        setCurrentEndpoint(null);
      } else await api.deletePushSubscription(token, { id: sub.id });
      setSubscriptions((p) => p.filter((i) => i.id !== sub.id));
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
      size="lg"
      testId="notification-settings-modal"
      ariaLabel="Уведомления и мобильное PWA"
      title="Уведомления и мобильное PWA"
      subtitle="Фоновые Web Push для звонков, чатов и почты"
      icon={<BellRing className="h-4 w-4" />}
      bodyClassName="lsm-scroll flex-1 min-h-0 space-y-4 overflow-y-auto p-4"
    >
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}
      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{statusMessage}</span>
        </div>
      )}

      <SectionCard className="flex items-center justify-between gap-3 bg-surface-elevated">
        <div className="flex items-center gap-2.5">
          {soundEnabled ? (
            <Volume2 className="h-4 w-4 text-sky-400" />
          ) : (
            <VolumeX className="h-4 w-4 text-fg-muted" />
          )}
          <div>
            <div className="text-xs font-semibold text-fg">Звук в открытом приложении</div>
            <div className="text-[11px] text-fg-muted">
              Звуковой сигнал при новых сообщениях и событиях
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="modal-toggle-sound-btn"
          onClick={onToggleSound}
          className={`rounded-full border px-3 py-1 text-xs font-medium transition ${soundEnabled ? "border-sky-500/40 bg-sky-500/20 text-sky-300" : "border-line bg-tint text-fg-secondary"}`}
        >
          {soundEnabled ? "Вкл" : "Выкл"}
        </button>
      </SectionCard>

      <SectionCard className="space-y-3 bg-surface-elevated">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {currentSub ? (
              <Bell className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <BellOff className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
            )}
            <div>
              <div className="text-xs font-semibold text-fg">
                Фоновые Push-уведомления (Web Push)
              </div>
              <div className="mt-0.5 text-[11px] text-fg-muted">
                Приходят даже когда вкладка или PWA закрыты. При входящем звонке приходит
                высокоприоритетный push с кнопками «Принять / Отклонить».
              </div>
            </div>
          </div>
          {currentSub ? (
            <Button
              variant="ghost"
              size="sm"
              data-testid="disable-push-btn"
              disabled={busy}
              onClick={() => void runPushToggle(false)}
              className="shrink-0 border-rose-500/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
            >
              Отключить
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
        {env.needsIosInstall && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
            <strong>Для iPhone / iPad (iOS 16.4+):</strong> нажмите кнопку{" "}
            <span className="font-semibold">«Поделиться»</span> в Safari →{" "}
            <span className="font-semibold">«На экран Домой»</span>, затем откройте LSM.Comms с
            рабочего стола, чтобы включить фоновые Push-уведомления.
          </div>
        )}
        {!env.supported && !env.needsIosInstall && (
          <div className="rounded-lg border border-slate-500/30 bg-slate-800/60 p-2.5 text-[11px] text-slate-300">
            {!env.isSecureContext
              ? "Для Web Push и мобильных звонков требуется HTTPS-подключение (или localhost)."
              : "Этот браузер не поддерживает Web Push / Service Worker."}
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

      <SectionCard className="flex items-center justify-between gap-3 bg-surface-elevated">
        <div className="flex items-center gap-2.5">
          <Smartphone className="h-4 w-4 shrink-0 text-sky-400" />
          <div>
            <div className="text-xs font-semibold text-fg">Мобильное приложение (PWA)</div>
            <div className="text-[11px] text-fg-muted">
              {env.isStandalone
                ? "Приложение уже запущено в режиме PWA"
                : "Установите на экран телефона для полноэкранного режима без адресной строки"}
            </div>
          </div>
        </div>
        {deferredInstallPrompt && !env.isStandalone && (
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
        )}
      </SectionCard>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-fg-secondary">
          <span>Подключённые устройства ({subscriptions.length})</span>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" />}
        </div>
        {subscriptions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-fg-muted">
            Нет подключённых push-устройств.
          </p>
        ) : (
          subscriptions.map((sub) => (
            <div
              key={sub.id}
              data-testid={`push-device-${sub.id}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
                  <span className="truncate">{sub.deviceLabel}</span>
                  {sub.endpoint === currentEndpoint && (
                    <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      Это устройство
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[10px] text-fg-muted">
                  Добавлено:{" "}
                  {new Date(sub.createdAt).toLocaleString("ru-RU", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {sub.privacyHideContent ? " • Скрытый текст" : ""}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteSub(sub)}
                title="Удалить устройство"
                aria-label={`Удалить ${sub.deviceLabel}`}
                className="rounded-lg p-1.5 text-fg-muted hover:bg-rose-500/15 hover:text-rose-300 transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
