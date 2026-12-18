import type { DeviceTokenDTO } from "@lsm/shared/client";
import {
  Bell,
  CalendarClock,
  Camera,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageSquare,
  Mic,
  Monitor,
  PhoneIncoming,
  RotateCcw,
  Send,
  Shield,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import {
  type DesktopMediaAccessStatus,
  type DesktopNotificationSettingsSnapshot,
  type DesktopOsPermissionsSnapshot,
  getDesktopBridge,
} from "../lib/desktopBridge";
import { Button, SectionCard } from "./ui/Primitives";

function formatMediaStatus(st: DesktopMediaAccessStatus): { label: string; ok: boolean } {
  if (st === "granted") return { label: "Разрешено", ok: true };
  if (st === "denied" || st === "restricted") return { label: "Запрещено в ОС", ok: false };
  if (st === "not-determined") return { label: "Не запрошено", ok: false };
  return { label: "Управляется ОС", ok: true };
}

export function DesktopNotificationSettingsSection({
  token,
  currentDesktopDevice,
  onDeviceUpdated,
  onStatusMessage,
  onError,
}: {
  token: string;
  currentDesktopDevice: DeviceTokenDTO | null;
  onDeviceUpdated: (device: DeviceTokenDTO) => void;
  onStatusMessage: (msg: string | null) => void;
  onError: (msg: string | null) => void;
}) {
  const bridge = getDesktopBridge();
  const [settings, setSettings] = useState<DesktopNotificationSettingsSnapshot | null>(null);
  const [osPerms, setOsPerms] = useState<DesktopOsPermissionsSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resettingScreen, setResettingScreen] = useState(false);

  const loadDesktopState = useCallback(async () => {
    if (!bridge) return;
    try {
      const [s, p] = await Promise.all([
        bridge.getNotificationSettings?.() ?? Promise.resolve(null),
        bridge.getOsPermissions?.() ?? Promise.resolve(null),
      ]);
      if (s) setSettings(s);
      if (p) setOsPerms(p);
    } catch {
      /* ignore */
    }
  }, [bridge]);

  useEffect(() => {
    void loadDesktopState();
    const handleFocus = () => void loadDesktopState();
    const handleVisibility = () => {
      if (!document.hidden) void loadDesktopState();
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadDesktopState]);

  if (!bridge) return null;

  const updateSetting = async (
    patch: Partial<Omit<DesktopNotificationSettingsSnapshot, "deviceId">>,
  ) => {
    setBusy(true);
    onError(null);
    try {
      const updated = await bridge.updateNotificationSettings?.(patch);
      if (updated) setSettings(updated);
      const serverPatch: Record<string, boolean> = {};
      for (const k of [
        "notifyCalls",
        "notifyMessages",
        "notifyMail",
        "notifyMeetings",
        "privacyHideContent",
      ] as const) {
        if (typeof patch[k] === "boolean") serverPatch[k] = patch[k];
      }
      if (currentDesktopDevice && Object.keys(serverPatch).length > 0) {
        const res = await api.updateDeviceToken(token, currentDesktopDevice.id, serverPatch);
        onDeviceUpdated(res.device);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось сохранить настройки Desktop");
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    onError(null);
    onStatusMessage(null);
    try {
      const localRes = await bridge.sendTestNotification?.();
      const apiRes = await api.sendTestPush(token).catch(() => null);
      if (localRes && !localRes.ok) {
        onError(localRes.error || "Системные уведомления отключены в настройках ОС.");
      } else if (apiRes?.result) {
        onStatusMessage(
          `Тестовое уведомление отправлено (Desktop + ${apiRes.result.delivered} устр.).`,
        );
      } else {
        onStatusMessage("Тестовое системное уведомление отправлено.");
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка проверки уведомлений");
    } finally {
      setTesting(false);
    }
  };

  const handleResetMacScreen = async () => {
    if (!bridge.resetOsScreenPermission) {
      await bridge.openOsSettings?.("screen");
      return;
    }
    setResettingScreen(true);
    onError(null);
    onStatusMessage(null);
    try {
      const res = await bridge.resetOsScreenPermission();
      await loadDesktopState();
      if (res.status === "granted") {
        onStatusMessage("Доступ к записи экрана активен.");
      } else if (res.ok) {
        onStatusMessage(
          "Старое разрешение сброшено. Включите LSM.Comms в Системных настройках macOS и перезапустите приложение.",
        );
      } else {
        onError(
          res.error ||
            "Удалите LSM.Comms из списка «Запись экрана» кнопкой «−», добавьте заново и перезапустите приложение.",
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось обновить доступ к записи экрана");
    } finally {
      setResettingScreen(false);
    }
  };

  const isMac = (osPerms?.platform ?? bridge.platform) === "darwin";
  const showMacScreenRecovery = Boolean(isMac && osPerms && osPerms.screen !== "granted");

  return (
    <>
      <SectionCard className="space-y-3 bg-surface-elevated p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-fg">Системные уведомления Desktop</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    osPerms?.notificationsSupported !== false
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-rose-500/15 text-rose-300"
                  }`}
                >
                  {osPerms?.notificationsSupported !== false ? "Активны" : "Не поддерживаются"}
                </span>
              </div>
              <div className="mt-0.5 text-xs text-fg-muted">
                Постоянный канал уведомлений для звонков, сообщений и корпоративной почты
              </div>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            data-testid="desktop-open-os-notif-btn"
            icon={<ExternalLink className="h-3.5 w-3.5" />}
            onClick={() => void bridge.openOsSettings?.("notifications")}
          >
            Настройки ОС
          </Button>
        </div>

        {settings && (
          <div className="space-y-2 border-t border-line pt-3">
            {[
              {
                key: "notifyCalls" as const,
                label: "Входящие и пропущенные звонки",
                icon: <PhoneIncoming className="h-3.5 w-3.5 text-emerald-400" />,
              },
              {
                key: "notifyMessages" as const,
                label: "Новые сообщения в чатах",
                icon: <MessageSquare className="h-3.5 w-3.5 text-sky-400" />,
              },
              {
                key: "notifyMail" as const,
                label: "Новые письма (Exchange)",
                icon: <Mail className="h-3.5 w-3.5 text-amber-400" />,
              },
              {
                key: "notifyMeetings" as const,
                label: "Встречи и напоминания",
                icon: <CalendarClock className="h-3.5 w-3.5 text-cyan-400" />,
              },
              {
                key: "privacyHideContent" as const,
                label: "Скрывать текст сообщений и имя звонящего",
                icon: <Shield className="h-3.5 w-3.5 text-violet-400" />,
              },
              {
                key: "focusOnIncomingCall" as const,
                label: "Выводить окно поверх при входящем звонке",
                icon: <Monitor className="h-3.5 w-3.5 text-cyan-400" />,
              },
              {
                key: "minimizeToTray" as const,
                label: "Сворачивать в трей при закрытии окна (для приёма звонков)",
                icon: <Bell className="h-3.5 w-3.5 text-fg-secondary" />,
              },
              {
                key: "openAtLogin" as const,
                label: "Запускать при входе в систему",
                icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />,
              },
            ].map((row) => (
              <label
                key={row.key}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-surface/70 px-3 py-2 text-xs"
              >
                <span className="flex items-center gap-2 text-fg-secondary">
                  {row.icon}
                  {row.label}
                </span>
                <input
                  type="checkbox"
                  checked={settings[row.key]}
                  disabled={busy}
                  onChange={() => void updateSetting({ [row.key]: !settings[row.key] })}
                  className="h-4 w-4 accent-[#3390ec]"
                />
              </label>
            ))}
          </div>
        )}

        <div className="pt-1">
          <Button
            variant="secondary"
            size="sm"
            data-testid="send-test-push-btn"
            loading={testing}
            icon={!testing ? <Send className="h-3.5 w-3.5" /> : undefined}
            onClick={() => void handleTest()}
            className="border-sky-500/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
          >
            Отправить тестовое уведомление
          </Button>
        </div>
      </SectionCard>

      {osPerms && (
        <SectionCard className="space-y-2.5 bg-surface-elevated p-4">
          <div className="text-xs font-semibold text-fg">Разрешения системы для звонков</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                {
                  kind: "microphone" as const,
                  label: "Микрофон",
                  status: osPerms.microphone,
                  icon: <Mic className="h-3.5 w-3.5 text-sky-400" />,
                  canPrompt: isMac && osPerms.microphone === "not-determined",
                },
                {
                  kind: "camera" as const,
                  label: "Камера",
                  status: osPerms.camera,
                  icon: <Camera className="h-3.5 w-3.5 text-emerald-400" />,
                  canPrompt: isMac && osPerms.camera === "not-determined",
                },
                {
                  kind: "screen" as const,
                  label: "Запись экрана",
                  status: osPerms.screen,
                  icon: <Monitor className="h-3.5 w-3.5 text-violet-400" />,
                  canPrompt: isMac && osPerms.screen !== "granted",
                },
              ] as const
            ).map((item) => {
              const st = formatMediaStatus(item.status);
              return (
                <div
                  key={item.kind}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
                      {item.icon}
                      {item.label}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                        st.ok
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {st.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {item.canPrompt && (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={item.kind === "screen" && resettingScreen}
                        onClick={async () => {
                          if (item.kind === "screen") {
                            await handleResetMacScreen();
                            return;
                          }
                          await bridge.requestOsMediaAccess?.(item.kind);
                          await loadDesktopState();
                        }}
                      >
                        {item.kind === "screen" && item.status !== "not-determined"
                          ? "Обновить"
                          : "Запросить"}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void bridge.openOsSettings?.(item.kind)}
                    >
                      Открыть ОС
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          {showMacScreenRecovery && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90">
              <span>
                На macOS после обновления переключатель «Запись экрана» может выглядеть включённым,
                но оставаться устаревшим. Нажмите «Обновить», включите LSM.Comms в настройках macOS
                и перезапустите приложение.
              </span>
              {bridge.relaunchApp && (
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="desktop-relaunch-app-btn"
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() => void bridge.relaunchApp?.()}
                >
                  Перезапустить
                </Button>
              )}
            </div>
          )}
        </SectionCard>
      )}
    </>
  );
}
