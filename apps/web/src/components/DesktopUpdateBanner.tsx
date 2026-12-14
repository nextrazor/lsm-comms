import { DownloadCloud, RefreshCw } from "lucide-react";
import type { DesktopUpdaterStateSnapshot } from "../lib/desktopBridge";
import { Badge, Button } from "./ui/Primitives";

export interface DesktopUpdateBannerProps {
  state: DesktopUpdaterStateSnapshot;
  onOpenUpdater: () => void;
  onDismiss: () => void;
  mandatory: boolean;
  dismissed: boolean;
}

const BANNER_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
]);

function getStatusMessage(state: DesktopUpdaterStateSnapshot): string {
  if (state.status === "downloaded") return "Обновление скачано и готово к установке";
  if (state.status === "downloading") {
    return `Загрузка обновления (${Math.round(state.percent)}%)`;
  }
  if (state.status === "verifying") return "Проверка целостности (SHA-256)...";
  if (state.status === "installing") return "Установка обновления...";
  return "Доступна новая версия приложения — пора обновиться";
}

function getActionLabel(status: DesktopUpdaterStateSnapshot["status"]): string {
  if (status === "downloaded") return "Установить";
  if (status === "downloading" || status === "verifying" || status === "installing") {
    return "Подробнее";
  }
  return "Обновить";
}

/**
 * Floating bottom-right Desktop update prompt inside Electron shell.
 */
export function DesktopUpdateBanner({
  state,
  onOpenUpdater,
  onDismiss,
  mandatory,
  dismissed,
}: DesktopUpdateBannerProps) {
  if ((dismissed && !mandatory) || !state.release || !BANNER_STATUSES.has(state.status)) {
    return null;
  }

  const inProgress =
    state.status === "downloading" || state.status === "verifying" || state.status === "installing";
  const notes = state.release.releaseNotes.trim();
  const clampedPercent = Math.max(0, Math.min(100, Math.round(state.percent)));

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="desktop-update-banner"
      data-update-status={state.status}
      className="pointer-events-none fixed bottom-4 right-4 z-[115] w-[min(calc(100vw-2rem),25rem)]"
    >
      <div className="pointer-events-auto rounded-2xl border border-sky-500/35 bg-surface/95 p-3.5 text-fg shadow-2xl backdrop-blur-md">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/15 text-sky-400">
            {inProgress ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <DownloadCloud className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="accent" className="font-mono text-[10px]">
                v{state.currentVersion} → v{state.release.version}
              </Badge>
              {mandatory && (
                <Badge tone="warning" className="text-[10px]">
                  Обязательное
                </Badge>
              )}
            </div>
            <div className="mt-1.5 text-xs font-semibold leading-snug text-fg">
              {getStatusMessage(state)}
            </div>
            {notes && (
              <p className="mt-0.5 truncate text-[11px] text-fg-muted" title={notes}>
                {notes}
              </p>
            )}
            {state.status === "downloading" && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-tint-strong">
                <div
                  className="h-full rounded-full bg-sky-500 transition-all"
                  style={{ width: `${clampedPercent}%` }}
                />
              </div>
            )}
            <div className="mt-2.5 flex items-center gap-2">
              <Button
                variant={state.status === "downloaded" ? "success" : "primary"}
                size="xs"
                data-testid="desktop-update-open-btn"
                onClick={onOpenUpdater}
              >
                {getActionLabel(state.status)}
              </Button>
              {!mandatory && (
                <Button
                  variant="ghost"
                  size="xs"
                  data-testid="desktop-update-dismiss-btn"
                  onClick={onDismiss}
                >
                  Позже
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
