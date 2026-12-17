import { Loader2, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useFloatingBubbleDrag } from "../hooks/useFloatingBubbleDrag";
import {
  getSharedWebAutoUpdater,
  subscribeWebAutoUpdater,
  type WebUpdateState,
} from "../lib/webAutoUpdater";

const ORB_SIZE = 52;

export function WebAutoUpdateBanner() {
  const [state, setState] = useState<WebUpdateState>(() => getSharedWebAutoUpdater().getState());
  const { containerRef, dragging, positionStyle, consumeSuppressedClick, dragHandlers } =
    useFloatingBubbleDrag({
      fallbackWidth: ORB_SIZE,
      fallbackHeight: ORB_SIZE,
      margin: 12,
      storageKey: "lsm_web_update_bubble_pos",
      defaultTop: 56,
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

  const visible =
    state.status === "updating" || state.status === "deferred" || state.status === "loop_blocked";
  if (!visible) return null;

  const isUpdating = state.status === "updating";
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
      data-draggable="true"
      style={positionStyle}
      className="fixed z-[126] select-none"
    >
      <button
        type="button"
        data-testid="web-autoupdate-apply-btn"
        aria-label={tooltip}
        title={tooltip}
        onClick={handleClick}
        {...dragHandlers}
        className={`flex h-[52px] w-[52px] touch-none items-center justify-center rounded-full outline-none transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
          isUpdating
            ? "bg-surface-elevated/95 text-accent shadow-[0_8px_22px_-4px_rgba(0,0,0,0.44),0_2px_6px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.09)] ring-1 ring-line focus-visible:ring-accent/60"
            : "bg-emerald-600 text-white shadow-[0_8px_22px_-4px_rgba(0,0,0,0.46),0_2px_6px_rgba(0,0,0,0.26),inset_0_1px_0_rgba(255,255,255,0.22)] hover:bg-emerald-500 focus-visible:ring-emerald-400/70"
        } ${dragging ? "scale-105 cursor-grabbing" : "cursor-pointer hover:scale-105 active:scale-95"}`}
      >
        {isUpdating ? (
          <Loader2 className="pointer-events-none h-5 w-5 animate-spin" strokeWidth={2.25} />
        ) : (
          <RotateCw className="pointer-events-none h-5 w-5" strokeWidth={2.25} />
        )}
      </button>
    </div>
  );
}
