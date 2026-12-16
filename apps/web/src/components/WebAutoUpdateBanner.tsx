import { Loader2, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useFloatingBubbleDrag } from "../hooks/useFloatingBubbleDrag";
import {
  getSharedWebAutoUpdater,
  subscribeWebAutoUpdater,
  type WebUpdateState,
} from "../lib/webAutoUpdater";

const BUBBLE_SIZE = 52;

export function WebAutoUpdateBanner() {
  const [state, setState] = useState<WebUpdateState>(() => getSharedWebAutoUpdater().getState());
  const { dragging, positionStyle, consumeSuppressedClick, dragHandlers } = useFloatingBubbleDrag({
    size: BUBBLE_SIZE,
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
        className={`flex h-[52px] w-[52px] touch-none items-center justify-center rounded-full border backdrop-blur-md transition-transform ${
          isUpdating
            ? "border-sky-400/50 bg-surface/95 text-sky-300 shadow-[0_8px_24px_rgba(14,165,233,0.28)]"
            : "border-emerald-400/60 bg-surface/95 text-emerald-300 shadow-[0_8px_28px_rgba(16,185,129,0.34)]"
        } ${dragging ? "scale-105 cursor-grabbing" : "cursor-grab hover:scale-105"}`}
      >
        {isUpdating ? (
          <Loader2 className="pointer-events-none h-5 w-5 animate-spin" />
        ) : (
          <RotateCw className="pointer-events-none h-5 w-5" />
        )}
      </button>
    </div>
  );
}
