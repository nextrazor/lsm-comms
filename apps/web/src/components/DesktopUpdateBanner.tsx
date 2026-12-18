import {
  getUpdateBubbleDimensions,
  resolveDesktopUpdateBubbleStage,
  UPDATE_BUBBLE_ORB_SIZE,
  type UpdateBubbleStage,
} from "@lsm/shared/client";
import { ArrowDownToLine, Loader2, RotateCw, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { useDesktopUpdateBannerProps } from "../hooks/useDesktopUpdateNotice";
import { useFloatingBubbleDrag } from "../hooks/useFloatingBubbleDrag";
import {
  type ExitingBubbleGhost,
  type UpdateBubbleImpulse,
  useUpdateBubbleTransition,
} from "../hooks/useUpdateBubbleTransition";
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

const ORB_SIZE = UPDATE_BUBBLE_ORB_SIZE;
const RING_RADIUS = 21.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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

function getShellToneClass(stage: UpdateBubbleStage, deferredInstall?: boolean): string {
  if (stage === "ready" || (stage === "installing" && !deferredInstall)) {
    return "border border-emerald-400/30 bg-emerald-600 text-white shadow-[0_10px_24px_-4px_rgba(5,150,105,0.48),0_2px_6px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.24)] hover:bg-emerald-500";
  }
  if (stage === "deferred" || (stage === "installing" && deferredInstall)) {
    return "border border-amber-300/40 bg-amber-500 text-slate-950 shadow-[0_10px_24px_-4px_rgba(245,158,11,0.45),0_2px_6px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.28)] hover:bg-amber-400";
  }
  if (stage === "error") {
    return "border border-rose-400/35 bg-rose-600 text-white shadow-[0_10px_24px_-4px_rgba(225,29,72,0.48),0_2px_6px_rgba(0,0,0,0.26),inset_0_1px_0_rgba(255,255,255,0.2)] hover:bg-rose-500";
  }
  if (stage === "pill") {
    return "border border-line-strong bg-surface-elevated/95 text-fg shadow-[0_10px_28px_-4px_rgba(0,0,0,0.36),0_2px_6px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl";
  }
  return "border border-line bg-surface-elevated/95 text-fg shadow-[0_10px_28px_-4px_rgba(0,0,0,0.42),0_2px_6px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.09)] backdrop-blur-xl";
}

function getImpulseClass(impulse: UpdateBubbleImpulse): string {
  if (impulse === "enter") return "lsm-update-enter";
  if (impulse === "ready") return "lsm-update-pop-ready";
  if (impulse === "error") return "lsm-update-shake-error";
  return "";
}

function renderExitingGhost(ghost: ExitingBubbleGhost) {
  if (ghost.stage === "pill") {
    return (
      <div
        key={`ghost-${ghost.seq}`}
        aria-hidden="true"
        className="lsm-update-pill-out pointer-events-none absolute inset-0 flex items-center justify-between gap-1.5 pl-3.5 pr-1.5"
      >
        <span className="inline-flex items-center gap-2 text-[13px] font-medium leading-none tracking-[-0.01em] text-fg">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          <span className="whitespace-nowrap">Обновление</span>
        </span>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-fill text-white">
          <ArrowDownToLine className="h-3.5 w-3.5" strokeWidth={2.25} />
        </span>
      </div>
    );
  }
  if (ghost.stage === "downloading") {
    return (
      <div
        key={`ghost-${ghost.seq}`}
        aria-hidden="true"
        className="lsm-update-content-out pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <span className="inline-flex items-baseline tabular-nums leading-none text-fg">
          <span className="text-[13px] font-semibold tracking-tight">{ghost.percent}</span>
          <span className="ml-[0.5px] text-[9px] font-medium text-fg-muted">%</span>
        </span>
      </div>
    );
  }
  if (ghost.stage === "verifying") {
    return (
      <div
        key={`ghost-${ghost.seq}`}
        aria-hidden="true"
        className="lsm-update-content-out pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <Loader2 className="h-4 w-4 text-emerald-400" strokeWidth={2.25} />
      </div>
    );
  }
  return (
    <div
      key={`ghost-${ghost.seq}`}
      aria-hidden="true"
      className="lsm-update-content-out pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <RotateCw className="h-5 w-5" strokeWidth={2.25} />
    </div>
  );
}

/**
 * Staged floating draggable update indicator with spring morphing between states:
 * 1. Available: sleek draggable pill ("Обновление" + download icon; click label for changelog).
 * 2. Downloading/Verifying: concentric circular progress orb with smooth ring sweep & cross-fade.
 * 3. Downloaded/Deferred/Error: solid circular action orb with celebratory ripple or error shake.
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

  const stage =
    !dismissed && state.release
      ? resolveDesktopUpdateBubbleStage(state.status, state.deferredInstall)
      : null;
  const isPill = stage === "pill";
  const dimensions = getUpdateBubbleDimensions(stage ?? "pill");
  const clampedPercent = Math.max(0, Math.min(100, Math.round(state.percent)));

  const { containerRef, dragging, positionStyle, consumeSuppressedClick, dragHandlers } =
    useFloatingBubbleDrag({
      fallbackWidth: dimensions.width,
      fallbackHeight: dimensions.height,
      margin: 12,
      storageKey: "lsm_desktop_update_bubble_pos",
      defaultTop: isPill ? 56 : 50,
      defaultRight: 16,
    });

  const { transitionKind, impulse, exitingGhost, ripple } = useUpdateBubbleTransition(
    stage,
    clampedPercent,
  );
  const lastRingRef = useRef({ percent: 0, verifying: false });

  if (!stage || !state.release) {
    return null;
  }

  const release = state.release;
  const isDownloading = stage === "downloading";
  const isVerifying = stage === "verifying";
  const isReady = stage === "ready" || stage === "deferred";
  const isInstalling = stage === "installing";
  const isError = stage === "error";
  const isInteractiveOrb = isReady || isError;
  const showProgressRing = isDownloading || isVerifying;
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
  if (showProgressRing) {
    lastRingRef.current = { percent: ringPercent, verifying: isVerifying };
  }
  const effectiveRingPercent = showProgressRing ? ringPercent : lastRingRef.current.percent;
  const effectiveRingVerifying = showProgressRing ? isVerifying : lastRingRef.current.verifying;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - effectiveRingPercent / 100);
  const shellToneClass = getShellToneClass(stage, state.deferredInstall);
  const impulseClass = getImpulseClass(impulse);

  return (
    <>
      <div
        ref={containerRef}
        role="status"
        aria-live="polite"
        data-testid="desktop-update-banner"
        data-update-status={state.status}
        data-update-mode={isPill ? "pill" : "orb"}
        data-update-stage={stage}
        data-update-transition={transitionKind}
        data-percent={String(clampedPercent)}
        data-draggable="true"
        style={positionStyle}
        className={`lsm-update-host fixed z-[125] select-none ${
          dragging ? "lsm-update-host-dragging" : ""
        }`}
      >
        <div className={`relative ${impulseClass}`}>
          {ripple && (
            <span
              key={`ripple-${ripple.seq}`}
              aria-hidden="true"
              className={`lsm-update-ready-ripple pointer-events-none absolute inset-0 rounded-full ${
                ripple.tone === "amber" ? "lsm-update-ripple-amber" : "lsm-update-ripple-emerald"
              }`}
            />
          )}
          {isVerifying && (
            <span
              aria-hidden="true"
              className="lsm-update-verifying-halo pointer-events-none absolute -inset-1 rounded-full"
            />
          )}
          <div
            {...dragHandlers}
            style={{ width: `${dimensions.width}px`, height: `${dimensions.height}px` }}
            className={`lsm-update-shell relative overflow-hidden rounded-full touch-none ${shellToneClass} ${
              dragging
                ? "lsm-update-shell-dragging cursor-grabbing"
                : isInteractiveOrb
                  ? "lsm-update-shell-interactive cursor-pointer"
                  : isPill
                    ? "lsm-update-shell-pill cursor-grab"
                    : "cursor-grab"
            }`}
          >
            {exitingGhost && renderExitingGhost(exitingGhost)}

            <svg
              viewBox={`0 0 ${ORB_SIZE} ${ORB_SIZE}`}
              aria-hidden="true"
              className={`lsm-update-ring-svg pointer-events-none absolute left-1/2 top-1/2 h-[52px] w-[52px] ${
                showProgressRing ? "lsm-update-ring-visible" : "lsm-update-ring-hidden"
              }`}
            >
              <circle
                cx={ORB_SIZE / 2}
                cy={ORB_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={2.75}
                stroke="var(--lsm-tint-strong)"
              />
              {effectiveRingPercent > 0 && (
                <circle
                  cx={ORB_SIZE / 2}
                  cy={ORB_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth={2.75}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={strokeDashoffset}
                  stroke={effectiveRingVerifying ? "var(--lsm-live)" : "var(--lsm-accent)"}
                  className="lsm-update-ring-arc"
                />
              )}
            </svg>

            {isPill ? (
              <div
                key="stage-pill"
                className={`${transitionKind === "orb-to-pill" ? "lsm-update-pill-in" : ""} flex h-full w-full items-center justify-between gap-1.5 pl-3.5 pr-1.5`}
              >
                <button
                  type="button"
                  data-testid="desktop-update-changelog-btn"
                  title={`Что нового в v${release.version}`}
                  aria-label={`Что нового в обновлении v${release.version}`}
                  onClick={handleOpenChangelog}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full py-1 pr-1 text-[13px] font-medium leading-none tracking-[-0.01em] text-fg outline-none transition-colors hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <span
                    className="lsm-update-dot h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Обновление</span>
                </button>
                <button
                  type="button"
                  data-testid="desktop-update-download-btn"
                  title={`Скачать v${release.version} в фоне (${formatMb(release.sizeBytes)})`}
                  aria-label={`Скачать обновление v${release.version}`}
                  onClick={handlePillDownloadClick}
                  className="group flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent-fill text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] outline-none transition hover:bg-accent-hover active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  <ArrowDownToLine
                    className="pointer-events-none h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-y-[1px]"
                    strokeWidth={2.25}
                  />
                </button>
              </div>
            ) : isReady || isInstalling ? (
              <button
                key="stage-ready"
                type="button"
                data-testid="desktop-update-bubble-btn"
                aria-label={tooltip}
                title={tooltip}
                onClick={handleOrbClick}
                className="flex h-full w-full cursor-pointer items-center justify-center rounded-full outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80"
              >
                <span
                  className={
                    isInstalling
                      ? "inline-flex items-center justify-center"
                      : "lsm-update-icon-ready-in inline-flex items-center justify-center"
                  }
                >
                  <RotateCw
                    data-testid="desktop-update-restart-icon"
                    className={`pointer-events-none h-5 w-5 ${isInstalling ? "animate-spin" : ""}`}
                    strokeWidth={2.25}
                  />
                </span>
              </button>
            ) : isError ? (
              <button
                key="stage-error"
                type="button"
                data-testid="desktop-update-bubble-btn"
                aria-label={tooltip}
                title={tooltip}
                onClick={handleOrbClick}
                className="flex h-full w-full cursor-pointer items-center justify-center rounded-full outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80"
              >
                <span className="lsm-update-icon-pop-in inline-flex items-center justify-center">
                  <RotateCw className="pointer-events-none h-5 w-5" strokeWidth={2.25} />
                </span>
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
                className="relative flex h-full w-full items-center justify-center rounded-full"
              >
                {isVerifying ? (
                  <span
                    key="stage-verifying-icon"
                    className="lsm-update-icon-pop-in inline-flex items-center justify-center"
                  >
                    <Loader2
                      data-testid="desktop-update-verifying-icon"
                      className="pointer-events-none h-4 w-4 animate-spin text-emerald-400"
                      strokeWidth={2.25}
                    />
                  </span>
                ) : (
                  <span
                    key="stage-percent"
                    data-testid="desktop-update-percent"
                    className="lsm-update-content-in pointer-events-none inline-flex items-baseline tabular-nums leading-none text-fg"
                  >
                    <span className="text-[13px] font-semibold tracking-tight">
                      {clampedPercent}
                    </span>
                    <span className="ml-[0.5px] text-[9px] font-medium text-fg-muted">%</span>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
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
