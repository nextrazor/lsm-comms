import {
  resolveWebUpdateBubbleStage,
  UPDATE_BUBBLE_ORB_SIZE,
  type UpdateBubbleStage,
} from "@lsm/shared/client";
import { Loader2, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useFloatingBubbleDrag } from "../hooks/useFloatingBubbleDrag";
import {
  type UpdateBubbleImpulse,
  useUpdateBubbleTransition,
} from "../hooks/useUpdateBubbleTransition";
import {
  getSharedWebAutoUpdater,
  subscribeWebAutoUpdater,
  type WebUpdateState,
} from "../lib/webAutoUpdater";

const ORB_SIZE = UPDATE_BUBBLE_ORB_SIZE;

function getWebShellToneClass(stage: UpdateBubbleStage): string {
  if (stage === "verifying") {
    return "border border-line bg-surface-elevated/95 text-accent shadow-[0_8px_22px_-4px_rgba(0,0,0,0.44),0_2px_6px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.09)] backdrop-blur-xl";
  }
  if (stage === "deferred") {
    return "border border-amber-300/40 bg-amber-500 text-slate-950 shadow-[0_10px_24px_-4px_rgba(245,158,11,0.45),0_2px_6px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.28)] hover:bg-amber-400";
  }
  return "border border-emerald-400/30 bg-emerald-600 text-white shadow-[0_10px_24px_-4px_rgba(5,150,105,0.48),0_2px_6px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.24)] hover:bg-emerald-500";
}

function getImpulseClass(impulse: UpdateBubbleImpulse): string {
  if (impulse === "enter") return "lsm-update-enter";
  if (impulse === "ready") return "lsm-update-pop-ready";
  return "";
}

export function WebAutoUpdateBanner() {
  const [state, setState] = useState<WebUpdateState>(() => getSharedWebAutoUpdater().getState());
  const { containerRef, dragging, positionStyle, consumeSuppressedClick, dragHandlers } =
    useFloatingBubbleDrag({
      fallbackWidth: ORB_SIZE,
      fallbackHeight: ORB_SIZE,
      margin: 12,
      storageKey: "lsm_web_update_bubble_pos",
      defaultTop: 50,
      defaultRight: 16,
    });

  useEffect(() => {
    const updater = getSharedWebAutoUpdater();
    const unsub = subscribeWebAutoUpdater(setState);
    updater.start();
    return () => {
      unsub();
      updater.stop();
    };
  }, []);

  const stage = resolveWebUpdateBubbleStage(state.status);
  const { transitionKind, impulse, exitingGhost, ripple } = useUpdateBubbleTransition(stage);

  if (!stage) return null;

  const isUpdating = stage === "verifying";
  const tooltip = isUpdating
    ? "Обновление приложения — перезагрузка с новыми данными..."
    : state.status === "deferred"
      ? "Доступна новая версия — применится после звонка или нажмите для перезапуска"
      : "Доступна новая версия — нажмите, чтобы обновить и перезапустить";

  const handleClick = () => {
    if (consumeSuppressedClick() || isUpdating) return;
    void getSharedWebAutoUpdater().applyUpdateNow({
      immediate: true,
      bypassLoopGuard: true,
      bypassBusy: true,
    });
  };

  return (
    <div
      ref={containerRef}
      role="status"
      aria-live="polite"
      data-testid="web-autoupdate-banner"
      data-update-status={state.status}
      data-update-stage={stage}
      data-update-transition={transitionKind}
      data-draggable="true"
      style={positionStyle}
      className={`lsm-update-host fixed z-[126] select-none ${
        dragging ? "lsm-update-host-dragging" : ""
      }`}
    >
      <div className={`relative ${getImpulseClass(impulse)}`}>
        {ripple && (
          <span
            key={`ripple-${ripple.seq}`}
            aria-hidden="true"
            className={`lsm-update-ready-ripple pointer-events-none absolute inset-0 rounded-full ${
              ripple.tone === "amber" ? "lsm-update-ripple-amber" : "lsm-update-ripple-emerald"
            }`}
          />
        )}
        {isUpdating && (
          <span
            aria-hidden="true"
            className="lsm-update-updating-halo pointer-events-none absolute -inset-1 rounded-full"
          />
        )}
        <div
          {...dragHandlers}
          style={{ width: `${ORB_SIZE}px`, height: `${ORB_SIZE}px` }}
          className={`lsm-update-shell relative overflow-hidden rounded-full touch-none ${getWebShellToneClass(stage)} ${
            dragging
              ? "lsm-update-shell-dragging cursor-grabbing"
              : isUpdating
                ? "cursor-grab"
                : "lsm-update-shell-interactive cursor-pointer"
          }`}
        >
          {exitingGhost && (
            <div
              key={`ghost-${exitingGhost.seq}`}
              aria-hidden="true"
              className="lsm-update-content-out pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              {exitingGhost.stage === "verifying" ? (
                <Loader2 className="h-5 w-5" strokeWidth={2.25} />
              ) : (
                <RotateCw className="h-5 w-5" strokeWidth={2.25} />
              )}
            </div>
          )}
          <button
            type="button"
            data-testid="web-autoupdate-apply-btn"
            aria-label={tooltip}
            title={tooltip}
            onClick={handleClick}
            className="flex h-full w-full cursor-pointer items-center justify-center rounded-full outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80"
          >
            {isUpdating ? (
              <span
                key="web-updating-icon"
                className="lsm-update-icon-pop-in inline-flex items-center justify-center"
              >
                <Loader2 className="pointer-events-none h-5 w-5 animate-spin" strokeWidth={2.25} />
              </span>
            ) : (
              <span
                key="web-ready-icon"
                className="lsm-update-icon-ready-in inline-flex items-center justify-center"
              >
                <RotateCw className="pointer-events-none h-5 w-5" strokeWidth={2.25} />
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
