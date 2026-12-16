import { AlertCircle, DownloadCloud, RotateCw } from "lucide-react";
import { useFloatingBubbleDrag } from "../hooks/useFloatingBubbleDrag";
import type { DesktopUpdaterStateSnapshot } from "../lib/desktopBridge";

export interface DesktopUpdateBannerProps {
  state: DesktopUpdaterStateSnapshot;
  onOpenUpdater: () => void;
  onDownloadUpdate?: () => void;
  onInstallUpdate?: () => void;
  onDismiss: () => void;
  mandatory: boolean;
  dismissed: boolean;
  embedded?: boolean;
}

const BUBBLE_SIZE = 56;
const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const BUBBLE_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
  "available",
  "downloading",
  "verifying",
  "downloaded",
  "installing",
  "error",
]);

function formatMb(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "0 МБ";
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function getTooltipText(state: DesktopUpdaterStateSnapshot, percent: number): string {
  const version = state.release?.version ? `v${state.release.version}` : "новая версия";
  if (state.status === "downloaded" && state.deferredInstall) {
    return `Обновление ${version} готово — установится автоматически после завершения звонка`;
  }
  if (state.status === "downloaded") {
    return `Обновление ${version} загружено — нажмите для обновления и перезапуска (или установится при закрытии)`;
  }
  if (state.status === "downloading") {
    const sizeInfo =
      state.totalBytes && state.totalBytes > 0
        ? ` (${formatMb(state.downloadedBytes)} / ${formatMb(state.totalBytes)})`
        : "";
    return `Загрузка обновления ${version}: ${percent}%${sizeInfo} · можно перетащить`;
  }
  if (state.status === "verifying") {
    return `Проверка целостности обновления ${version} (SHA-256)...`;
  }
  if (state.status === "installing") {
    return `Установка обновления ${version} и перезапуск...`;
  }
  if (state.status === "error") {
    return `Ошибка загрузки ${version}${state.errorMessage ? `: ${state.errorMessage}` : ""} — нажмите, чтобы повторить`;
  }
  return `Доступно обновление ${version} — нажмите для загрузки в фоне`;
}

/**
 * Floating draggable circular update indicator for Electron Desktop.
 * Shows download progress (%) while fetching in the background and switches to a
 * restart icon once verified; clicking installs and restarts without blocking work.
 */
export function DesktopUpdateBanner({
  state,
  onOpenUpdater,
  onDownloadUpdate,
  onInstallUpdate,
  dismissed,
}: DesktopUpdateBannerProps) {
  const { dragging, positionStyle, consumeSuppressedClick, dragHandlers } = useFloatingBubbleDrag({
    size: BUBBLE_SIZE,
    margin: 12,
    storageKey: "lsm_desktop_update_bubble_pos",
    defaultTop: 56,
    defaultRight: 16,
  });

  if (dismissed || !state.release || !BUBBLE_STATUSES.has(state.status)) {
    return null;
  }

  const clampedPercent = Math.max(0, Math.min(100, Math.round(state.percent)));
  const isDownloading = state.status === "downloading";
  const isVerifying = state.status === "verifying";
  const isReady = state.status === "downloaded";
  const isInstalling = state.status === "installing";
  const isError = state.status === "error";
  const ringPercent =
    isReady || isVerifying || isInstalling ? 100 : isDownloading ? clampedPercent : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - ringPercent / 100);
  const tooltip = getTooltipText(state, clampedPercent);

  const ringStrokeClass = isReady
    ? state.deferredInstall
      ? "stroke-amber-400"
      : "stroke-emerald-400"
    : isError
      ? "stroke-rose-400"
      : isVerifying
        ? "stroke-emerald-400"
        : "stroke-sky-400";

  const surfaceClass = isReady
    ? state.deferredInstall
      ? "border-amber-400/50 bg-surface/95 text-amber-300 shadow-[0_8px_28px_rgba(245,158,11,0.28)]"
      : "border-emerald-400/60 bg-surface/95 text-emerald-300 shadow-[0_8px_28px_rgba(16,185,129,0.34)]"
    : isError
      ? "border-rose-400/50 bg-surface/95 text-rose-300 shadow-[0_8px_24px_rgba(244,63,94,0.28)]"
      : "border-sky-400/45 bg-surface/95 text-sky-300 shadow-[0_8px_24px_rgba(14,165,233,0.25)]";

  const handleClick = () => {
    if (consumeSuppressedClick() || isInstalling) return;
    if (isReady) {
      if (onInstallUpdate) onInstallUpdate();
      else onOpenUpdater();
      return;
    }
    if (state.status === "available" || isError) {
      if (onDownloadUpdate) onDownloadUpdate();
      else onOpenUpdater();
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="desktop-update-banner"
      data-update-status={state.status}
      data-percent={String(clampedPercent)}
      data-draggable="true"
      style={positionStyle}
      className="fixed z-[125] select-none"
    >
      <button
        type="button"
        data-testid="desktop-update-bubble-btn"
        aria-label={tooltip}
        title={tooltip}
        onClick={handleClick}
        {...dragHandlers}
        className={`relative flex h-14 w-14 touch-none items-center justify-center rounded-full border backdrop-blur-md transition-transform ${surfaceClass} ${
          dragging ? "scale-105 cursor-grabbing" : "cursor-grab hover:scale-105"
        }`}
      >
        <svg
          width={BUBBLE_SIZE}
          height={BUBBLE_SIZE}
          viewBox={`0 0 ${BUBBLE_SIZE} ${BUBBLE_SIZE}`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -rotate-90"
        >
          <circle
            cx={BUBBLE_SIZE / 2}
            cy={BUBBLE_SIZE / 2}
            r={RING_RADIUS}
            fill="none"
            strokeWidth={3}
            className="stroke-current opacity-20"
          />
          {ringPercent > 0 && (
            <circle
              cx={BUBBLE_SIZE / 2}
              cy={BUBBLE_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              strokeWidth={3}
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={strokeDashoffset}
              className={`${ringStrokeClass} transition-[stroke-dashoffset] duration-150 ease-out`}
            />
          )}
        </svg>

        {isDownloading ? (
          <span
            data-testid="desktop-update-percent"
            className="pointer-events-none text-[12px] font-bold tabular-nums leading-none text-fg"
          >
            {clampedPercent}%
          </span>
        ) : isVerifying ? (
          <span
            data-testid="desktop-update-percent"
            className="pointer-events-none text-[11px] font-bold tabular-nums leading-none text-emerald-300 animate-pulse"
          >
            100%
          </span>
        ) : isReady ? (
          <RotateCw
            data-testid="desktop-update-restart-icon"
            className="pointer-events-none h-5 w-5"
          />
        ) : isInstalling ? (
          <RotateCw
            data-testid="desktop-update-restart-icon"
            className="pointer-events-none h-5 w-5 animate-spin"
          />
        ) : isError ? (
          <AlertCircle className="pointer-events-none h-5 w-5" />
        ) : (
          <DownloadCloud className="pointer-events-none h-5 w-5" />
        )}
      </button>
    </div>
  );
}
