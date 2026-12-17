import { ArrowDownToLine, Loader2, RotateCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { useDesktopUpdateBannerProps } from "../hooks/useDesktopUpdateNotice";
import { useFloatingBubbleDrag } from "../hooks/useFloatingBubbleDrag";
import type { DesktopUpdaterStateSnapshot } from "../lib/desktopBridge";
import { Badge, Button, Modal } from "./ui/Primitives";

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

const ORB_SIZE = 52;
const RING_RADIUS = 21.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const INDICATOR_STATUSES = new Set<DesktopUpdaterStateSnapshot["status"]>([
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
    return `Обновление ${version} готово — установится после завершения звонка`;
  }
  if (state.status === "downloaded") {
    return `Обновление ${version} готово — нажмите для перезапуска (или установится при закрытии)`;
  }
  if (state.status === "downloading") {
    const sizeInfo =
      state.totalBytes && state.totalBytes > 0
        ? ` · ${formatMb(state.downloadedBytes)} / ${formatMb(state.totalBytes)}`
        : "";
    return `Загрузка ${version}: ${percent}%${sizeInfo}`;
  }
  if (state.status === "verifying") {
    return `Проверка целостности ${version} (SHA-256)...`;
  }
  if (state.status === "installing") {
    return `Установка ${version} и перезапуск...`;
  }
  if (state.status === "error") {
    return `Ошибка загрузки ${version}${state.errorMessage ? `: ${state.errorMessage}` : ""} — нажмите, чтобы повторить`;
  }
  return `Доступно обновление ${version}`;
}

/**
 * Staged floating draggable update indicator:
 * 1. Available: sleek draggable pill ("Обновление" + download icon; click label for changelog).
 * 2. Downloading/Verifying: crisp concentric circular progress orb with percentage.
 * 3. Downloaded: clean circular restart button (or auto-installs silently on app quit).
 */
export function DesktopUpdateBanner({
  state,
  onOpenUpdater,
  onDownloadUpdate,
  onInstallUpdate,
  mandatory,
  dismissed,
}: DesktopUpdateBannerProps) {
  const [changelogOpen, setChangelogOpen] = useState(false);

  const isPill = state.status === "available";
  const { containerRef, dragging, positionStyle, consumeSuppressedClick, dragHandlers } =
    useFloatingBubbleDrag({
      fallbackWidth: isPill ? 148 : ORB_SIZE,
      fallbackHeight: isPill ? 40 : ORB_SIZE,
      margin: 12,
      storageKey: "lsm_desktop_update_bubble_pos",
      defaultTop: 56,
      defaultRight: 16,
    });

  if (dismissed || !state.release || !INDICATOR_STATUSES.has(state.status)) {
    return null;
  }

  const release = state.release;
  const clampedPercent = Math.max(0, Math.min(100, Math.round(state.percent)));
  const isDownloading = state.status === "downloading";
  const isVerifying = state.status === "verifying";
  const isReady = state.status === "downloaded";
  const isInstalling = state.status === "installing";
  const isError = state.status === "error";
  const tooltip = getTooltipText(state, clampedPercent);
  const notes = release.releaseNotes.trim();

  const triggerDownload = () => {
    setChangelogOpen(false);
    if (onDownloadUpdate) onDownloadUpdate();
    else onOpenUpdater();
  };

  const triggerInstall = () => {
    if (onInstallUpdate) onInstallUpdate();
    else onOpenUpdater();
  };

  const handleOpenChangelog = () => {
    if (consumeSuppressedClick()) return;
    setChangelogOpen(true);
  };

  const handlePillDownloadClick = () => {
    if (consumeSuppressedClick()) return;
    triggerDownload();
  };

  const handleOrbClick = () => {
    if (consumeSuppressedClick() || isInstalling) return;
    if (isReady) {
      triggerInstall();
      return;
    }
    if (isError) {
      triggerDownload();
    }
  };

  const ringPercent = isVerifying ? 100 : isDownloading ? clampedPercent : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - ringPercent / 100);

  return (
    <>
      <div
        ref={containerRef}
        role="status"
        aria-live="polite"
        data-testid="desktop-update-banner"
        data-update-status={state.status}
        data-update-mode={isPill ? "pill" : "orb"}
        data-percent={String(clampedPercent)}
        data-draggable="true"
        style={positionStyle}
        className="fixed z-[125] select-none"
      >
        {isPill ? (
          <div
            {...dragHandlers}
            className={`inline-flex h-10 touch-none items-center gap-1.5 rounded-full border border-line-strong bg-surface-elevated/95 pl-3.5 pr-1.5 shadow-[0_10px_28px_-4px_rgba(0,0,0,0.36),0_2px_6px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl transition-transform ${
              dragging ? "scale-[1.03] cursor-grabbing" : "cursor-grab"
            }`}
          >
            <button
              type="button"
              data-testid="desktop-update-changelog-btn"
              title={`Что нового в v${release.version}`}
              aria-label={`Что нового в обновлении v${release.version}`}
              onClick={handleOpenChangelog}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full py-1 pr-1 text-[13px] font-medium leading-none tracking-[-0.01em] text-fg outline-none transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <span className="whitespace-nowrap">Обновление</span>
            </button>
            <button
              type="button"
              data-testid="desktop-update-download-btn"
              title={`Скачать v${release.version} в фоне (${formatMb(release.sizeBytes)})`}
              aria-label={`Скачать обновление v${release.version}`}
              onClick={handlePillDownloadClick}
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent-fill text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] outline-none transition hover:bg-accent-hover active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <ArrowDownToLine className="pointer-events-none h-3.5 w-3.5" strokeWidth={2.25} />
            </button>
          </div>
        ) : isReady || isInstalling ? (
          <button
            type="button"
            data-testid="desktop-update-bubble-btn"
            aria-label={tooltip}
            title={tooltip}
            onClick={handleOrbClick}
            {...dragHandlers}
            className={`relative flex h-[52px] w-[52px] touch-none items-center justify-center rounded-full shadow-[0_8px_22px_-4px_rgba(0,0,0,0.46),0_2px_6px_rgba(0,0,0,0.26),inset_0_1px_0_rgba(255,255,255,0.22)] outline-none transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
              state.deferredInstall
                ? "bg-amber-500 text-slate-950 hover:bg-amber-400"
                : "bg-emerald-600 text-white hover:bg-emerald-500"
            } ${dragging ? "scale-105 cursor-grabbing" : "cursor-pointer hover:scale-105 active:scale-95"}`}
          >
            <RotateCw
              data-testid="desktop-update-restart-icon"
              className={`pointer-events-none h-5 w-5 ${isInstalling ? "animate-spin" : ""}`}
              strokeWidth={2.25}
            />
          </button>
        ) : isError ? (
          <button
            type="button"
            data-testid="desktop-update-bubble-btn"
            aria-label={tooltip}
            title={tooltip}
            onClick={handleOrbClick}
            {...dragHandlers}
            className={`relative flex h-[52px] w-[52px] touch-none items-center justify-center rounded-full bg-rose-600 text-white shadow-[0_8px_22px_-4px_rgba(0,0,0,0.46),0_2px_6px_rgba(0,0,0,0.26),inset_0_1px_0_rgba(255,255,255,0.2)] outline-none transition-transform hover:bg-rose-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
              dragging
                ? "scale-105 cursor-grabbing"
                : "cursor-pointer hover:scale-105 active:scale-95"
            }`}
          >
            <RotateCw className="pointer-events-none h-5 w-5" strokeWidth={2.25} />
          </button>
        ) : (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clampedPercent}
            data-testid="desktop-update-bubble-btn"
            aria-label={tooltip}
            title={tooltip}
            {...dragHandlers}
            className={`relative flex h-[52px] w-[52px] touch-none items-center justify-center rounded-full bg-surface-elevated/95 shadow-[0_10px_28px_-4px_rgba(0,0,0,0.42),0_2px_6px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.09)] backdrop-blur-xl transition-transform ${
              dragging ? "scale-105 cursor-grabbing" : "cursor-grab"
            }`}
          >
            <svg
              viewBox={`0 0 ${ORB_SIZE} ${ORB_SIZE}`}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
            >
              <circle
                cx={ORB_SIZE / 2}
                cy={ORB_SIZE / 2}
                r={ORB_SIZE / 2 - 0.5}
                fill="none"
                strokeWidth={1}
                stroke="var(--lsm-border)"
              />
              <circle
                cx={ORB_SIZE / 2}
                cy={ORB_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={2.75}
                stroke="var(--lsm-tint-strong)"
              />
              {ringPercent > 0 && (
                <circle
                  cx={ORB_SIZE / 2}
                  cy={ORB_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth={2.75}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={strokeDashoffset}
                  stroke={isVerifying ? "var(--lsm-live)" : "var(--lsm-accent)"}
                  className="transition-[stroke-dashoffset] duration-150 ease-out"
                />
              )}
            </svg>
            {isVerifying ? (
              <Loader2
                data-testid="desktop-update-verifying-icon"
                className="pointer-events-none h-4 w-4 animate-spin text-emerald-400"
                strokeWidth={2.25}
              />
            ) : (
              <span
                data-testid="desktop-update-percent"
                className="pointer-events-none inline-flex items-baseline tabular-nums leading-none text-fg"
              >
                <span className="text-[13px] font-semibold tracking-tight">{clampedPercent}</span>
                <span className="ml-[0.5px] text-[9px] font-medium text-fg-muted">%</span>
              </span>
            )}
          </div>
        )}
      </div>

      <Modal
        open={changelogOpen && isPill}
        onClose={() => setChangelogOpen(false)}
        size="sm"
        testId="desktop-update-changelog-modal"
        title={
          state.currentVersion === release.version
            ? `Обновление v${release.version} (#${release.versionCode})`
            : `Обновление v${release.version}`
        }
        subtitle={
          state.currentVersion === release.version && state.currentBuild
            ? `v${state.currentVersion} (#${state.currentBuild}) → v${release.version} (#${release.versionCode}) · ${formatMb(release.sizeBytes)}`
            : `v${state.currentVersion} → v${release.version} · ${formatMb(release.sizeBytes)}`
        }
        icon={
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Sparkles className="h-4.5 w-4.5" />
          </div>
        }
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              data-testid="desktop-update-modal-later-btn"
              onClick={() => setChangelogOpen(false)}
            >
              Позже
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="desktop-update-modal-download-btn"
              onClick={triggerDownload}
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              Скачать
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {mandatory && (
            <Badge tone="warning" className="text-[11px]">
              Рекомендуемое обновление
            </Badge>
          )}
          <div className="max-h-56 overflow-y-auto rounded-xl border border-line bg-surface-subtle p-3.5 text-[13px] leading-relaxed whitespace-pre-wrap text-fg-secondary lsm-scroll">
            {notes || "Исправления ошибок и улучшения стабильности приложения."}
          </div>
          <p className="text-xs leading-relaxed text-fg-dim">
            Загрузка пройдёт в фоне — вы сможете продолжить работу и перезапустить приложение в
            удобный момент или при закрытии.
          </p>
        </div>
      </Modal>
    </>
  );
}

/**
 * Self-contained host that subscribes to high-frequency updater progress directly so
 * parent workspace views never re-render while an update downloads.
 */
export function DesktopUpdateBannerHost() {
  const bannerProps = useDesktopUpdateBannerProps();
  if (!bannerProps) return null;
  return <DesktopUpdateBanner {...bannerProps} />;
}
