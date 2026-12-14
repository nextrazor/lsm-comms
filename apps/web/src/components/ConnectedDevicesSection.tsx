import type { DevicePlatform, DeviceTokenDTO, PushSubscriptionDTO } from "@lsm/shared/client";
import { Loader2, RefreshCw, Trash2 } from "lucide-react";
import { SectionCard } from "./ui/Primitives";

const PLATFORM_LABELS: Record<DevicePlatform, string> = {
  android_realtime: "Android • Self-Hosted",
  android_fcm: "Android • FCM",
  ios_realtime: "iOS • Realtime",
  ios_apns: "iOS • APNs",
  ios_voip: "iOS • CallKit",
  desktop_electron: "Desktop",
};

export function ConnectedDevicesSection({
  subscriptions,
  devices,
  currentEndpoint,
  currentDesktopToken,
  loading,
  busy,
  browserPermDenied,
  isDesktop,
  onRefresh,
  onDeleteSub,
  onDeleteDevice,
}: {
  subscriptions: PushSubscriptionDTO[];
  devices: DeviceTokenDTO[];
  currentEndpoint: string | null;
  currentDesktopToken: string | null;
  loading: boolean;
  busy: boolean;
  browserPermDenied: boolean;
  isDesktop: boolean;
  onRefresh: () => void;
  onDeleteSub: (sub: PushSubscriptionDTO) => void;
  onDeleteDevice: (dev: DeviceTokenDTO) => void;
}) {
  const totalCount = subscriptions.length + devices.length;
  return (
    <SectionCard className="space-y-2 bg-surface-elevated p-4">
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
        <span>Подключённые устройства ({totalCount})</span>
        <div className="flex items-center gap-2">
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" />}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Обновить список устройств"
            aria-label="Обновить список устройств"
            className="rounded p-1 text-fg-muted hover:bg-tint hover:text-fg transition"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {totalCount === 0 ? (
        <div className="px-2 py-2 text-xs text-fg-secondary">
          {isDesktop
            ? "Устройства появятся здесь автоматически после входа на клиентах."
            : browserPermDenied
              ? "Уведомления заблокированы в браузере. Разрешите уведомления в настройках сайта и нажмите «Проверить статус»."
              : "Нет подключённых устройств. Нажмите «Включить» выше, чтобы получать уведомления."}
        </div>
      ) : (
        <div className="space-y-2">
          {devices.map((dev) => {
            const isCurrent = Boolean(currentDesktopToken && dev.token === currentDesktopToken);
            return (
              <div
                key={`dev-${dev.id}`}
                data-testid={`registered-device-${dev.id}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-fg">
                    <span className="truncate">{dev.deviceLabel}</span>
                    <span className="rounded-full bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                      {PLATFORM_LABELS[dev.platform] ?? dev.platform}
                    </span>
                    {isCurrent && (
                      <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        Это устройство
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-fg-muted">
                    {dev.appVersion ? `v${dev.appVersion} • ` : ""}
                    Обновлено:{" "}
                    {new Date(dev.updatedAt).toLocaleString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {dev.privacyHideContent ? " • Скрытый текст" : ""}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDeleteDevice(dev)}
                  title="Удалить устройство"
                  aria-label={`Удалить ${dev.deviceLabel}`}
                  className="rounded-lg p-1.5 text-fg-muted hover:bg-rose-500/15 hover:text-rose-300 transition"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}

          {subscriptions.map((sub) => (
            <div
              key={sub.id}
              data-testid={`push-device-${sub.id}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-fg">
                  <span className="truncate">{sub.deviceLabel}</span>
                  <span className="rounded-full bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                    Web / PWA
                  </span>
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
                onClick={() => onDeleteSub(sub)}
                title="Удалить устройство"
                aria-label={`Удалить ${sub.deviceLabel}`}
                className="rounded-lg p-1.5 text-fg-muted hover:bg-rose-500/15 hover:text-rose-300 transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}
