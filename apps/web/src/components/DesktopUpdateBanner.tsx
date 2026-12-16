import { ChevronDown, ChevronUp, DownloadCloud, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import type { DesktopUpdaterStateSnapshot } from "../lib/desktopBridge";
import { Badge, Button } from "./ui/Primitives";

export interface DesktopUpdateBannerProps {
  state: DesktopUpdaterStateSnapshot;
  onOpenUpdater: () => void;
  onDismiss: () => void;
  mandatory: boolean;
  dismissed: boolean;
  embedded?: boolean;
}

const BANNER_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
]);

function getStatusMessage(state: DesktopUpdaterStateSnapshot): string {
  if (state.status === "downloaded" && state.deferredInstall) {
    return "Обновление установится автоматически после завершения звонка";
  }
  if (state.status === "downloaded") return "Обновление скачано и готово к установке";
  if (state.status === "downloading") {
    return `Загрузка обновления (${Math.round(state.percent)}%)`;
  }
  if (state.status === "verifying") return "Проверка целостности (SHA-256)...";
  if (state.status === "installing") return "Установка обновления...";
  return "Доступна новая версия приложения — пора обновиться";
}

function getCollapsedLabel(state: DesktopUpdaterStateSnapshot): string {
  const version = state.release?.version ? `v${state.release.version}` : "Обновление";
  if (state.status === "downloading") return `${version} · ${Math.round(state.percent)}%`;
  if (state.status === "downloaded") return `${version} готово`;
  if (state.status === "verifying") return `${version} · проверка…`;
  if (state.status === "installing") return `${version} · установка…`;
  return `Обновление ${version}`;
}

function getActionLabel(status: DesktopUpdaterStateSnapshot["status"]): string {
  if (status === "downloaded") return "Установить";
  if (status === "downloading" || status === "verifying" || status === "installing") {
    return "Подробнее";
  }
  return "Обновить";
}

/**
 * Collapsible & dismissible Desktop update prompt inside Electron shell.
 * Positioned top-right (or embedded in the top-right notification stack) so it
 * never overlaps minimized call controls or bottom-right chat controls.
 */
export function DesktopUpdateBanner({
  state,
  onOpenUpdater,
  onDismiss,
  mandatory,
  dismissed,
  embedded = false,
}: DesktopUpdateBannerProps) {
  const releaseId = state.release?.id ?? null;
  const [collapsedReleaseId, setCollapsedReleaseId] = useState<string | null>(null);
  const collapsed = Boolean(releaseId && collapsedReleaseId === releaseId);
  const toggleCollapsed = () =>
    setCollapsedReleaseId((prev) => (prev === releaseId ? null : releaseId));

  if (dismissed || !state.release || !BANNER_STATUSES.has(state.status)) {
    return null;
  }

  const inProgress =
    state.status === "downloading" || state.status === "verifying" || state.status === "installing";
  const notes = state.release.releaseNotes.trim();
  const clampedPercent = Math.max(0, Math.min(100, Math.round(state.percent)));

  const wrapperClass = embedded
    ? "pointer-events-none w-full"
    : "pointer-events-none fixed top-14 right-4 z-[115] w-[min(calc(100vw-2rem),22rem)]";

  const controls = (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        data-testid="desktop-update-collapse-btn"
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
        title={collapsed ? "Развернуть" : "Свернуть"}
        onClick={toggleCollapsed}
        className="rounded-full p-1 text-fg-muted transition hover:bg-surface-hover hover:text-fg cursor-pointer"
      >
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5" />
        )}
      </button>
      <button
        type="button"
        data-testid="desktop-update-close-btn"
        aria-label="Закрыть уведомление"
        title="Закрыть"
        onClick={onDismiss}
        className="rounded-full p-1 text-fg-muted transition hover:bg-surface-hover hover:text-fg cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="desktop-update-banner"
      data-update-status={state.status}
      data-collapsed={collapsed ? "true" : "false"}
      className={wrapperClass}
    >
      {collapsed ? (
        <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-sky-500/35 bg-surface/95 px-3 py-2 text-fg shadow-xl backdrop-blur-md">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/15 text-sky-400">
            {inProgress ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="h-3.5 w-3.5" />
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsedReleaseId(null)}
            className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-fg hover:text-sky-300 transition cursor-pointer"
          >
            {getCollapsedLabel(state)}
          </button>
          {controls}
        </div>
      ) : (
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
              <div className="flex items-start justify-between gap-2">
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
                {controls}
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
      )}
    </div>
  );
}
